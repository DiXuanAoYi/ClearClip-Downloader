try {
  // 文件清单的唯一来源是 files-manifest.js（manifest.json 的 background.scripts 由单元测试保证与它一致）
  importScripts('files-manifest.js')
  importScripts(...ccFiles.BG_SCRIPTS.filter((f) => f !== 'files-manifest.js'))
} catch (e) {
  // Firefox 以 background.scripts 加载（没有 importScripts），脚本已在 manifest 中先加载；Chrome 里加载失败不能吞掉
  if (typeof importScripts === 'function') throw e
}

function notify(title, message) {
  api.notifications.create({ type: 'basic', iconUrl: 'icons/128.png', title, message })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

ccDefer.on('badge', (tabId) => paintBadge(Number(tabId)))

// ---------- 右键菜单 ----------

// 菜单项由 bg-menus.js 的 buildMenus 创建

/** 把浏览器里的一个文件地址交给清影下载（带 Referer、Cookie、文件名）。item：{ url, finalUrl?, referrer?, filename?, fileSize?, mime? } */
async function grabUrl(item, extra = {}) {
  let cookie = ''
  try {
    // Cookie 是可选权限：没授权就不带 Cookie（公开文件照样能下）
    if (api.cookies?.getAll) cookie = cookieHeader(await api.cookies.getAll({ url: item.finalUrl || item.url }))
  } catch (e) {
    logErr('grabUrl cookies', e) // 没有 Cookie 权限或地址无效：不带 Cookie
  }
  return call('/api/grab', { ...grabPayload(item, cookie, navigator.userAgent, browserName()), ...extra })
}

// 读—改—写要排队：同时有几个下载被接管时，后到的不能覆盖先到的
const grabQueue = makeSerial()
function rememberGrab(entry) {
  return grabQueue(async () => {
    const { recentGrabs = [] } = await api.storage.local.get('recentGrabs')
    recentGrabs.unshift({ at: Date.now(), ...entry })
    recentGrabs.length = Math.min(recentGrabs.length, 20)
    await api.storage.local.set({ recentGrabs })
  })
}

/** 在扩展图标上短暂显示结果（✓ 已发送 / ! 失败）：系统通知可能被关掉或被专注模式拦住，图标上的标记总是看得到。 */
async function flashBadge(tabId, ok) {
  const action = api.action || api.browserAction
  if (tabId === undefined || tabId < 0) return
  try {
    await action.setBadgeText({ tabId, text: ok ? '✓' : '!' })
    await action.setBadgeBackgroundColor({ tabId, color: ok ? '#2e9e5b' : '#d64545' })
    ccDefer.schedule(`badge:${tabId}`, 4000).catch(() => {})
  } catch (e) {
    logErr('flashBadge', e) // 标签页可能已关闭
  }
}

/** 右键菜单的结果：通知 + 图标标记 + 记到弹窗的“最近发送”里。 */
async function menuResult(tab, ok, shown, message, name) {
  notify(ok ? '已发送到清影' : '发送失败', message)
  await flashBadge(tab?.id, ok)
  if (shown) await rememberGrab({ url: shown, name, ok, error: ok ? undefined : message })
}

/** 打开扩展设置页（独立标签页，比弹窗宽松）；已经开着就切过去。 */
async function openSetup() {
  const url = api.runtime.getURL('popup.html#settings')
  try {
    const [open] = await api.tabs.query({ url: api.runtime.getURL('popup.html') + '*' })
    if (open) {
      await api.tabs.update(open.id, { active: true, url })
      if (open.windowId != null) await api.windows?.update(open.windowId, { focused: true })
    } else {
      await api.tabs.create({ url })
    }
  } catch {
    await api.runtime.openOptionsPage?.()
  }
}

api.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!['cc-link', 'cc-media', 'cc-page'].includes(info.menuItemId)) return
  const page = info.pageUrl || tab?.url || ''
  let shown = ''
  try {
    let r
    // reveal：这是用户明确点的菜单，电脑上的清影把主窗口带到前台
    const c = await getConfig()
    const send = (text) => call('/api/send', { text, device: c.device, name: browserName(), reveal: true })
    if (info.menuItemId === 'cc-link') {
      shown = info.linkUrl
      r = linkAction(info.linkUrl) === 'grab' ? await grabUrl({ url: info.linkUrl, referrer: page }, { reveal: true }) : await send(await tidyUrl(info.linkUrl))
    } else if (info.menuItemId === 'cc-media') {
      const src = info.srcUrl || ''
      if (!/^https?:/i.test(src)) {
        // blob: 等地址交给清影也下不了：改为发送所在网页，由清影解析
        shown = page
        r = await send(await tidyUrl(page))
      } else if (info.mediaType === 'image') {
        shown = src
        r = await grabUrl({ url: src, referrer: page }, { reveal: true })
      } else {
        // 视频 / 音频：作为媒体发送，带上所在网页作为 Referer
        shown = src
        r = await send(sniffedPayload({ url: src }, page, tab?.title))
      }
    } else if (info.menuItemId === 'cc-page') {
      shown = page
      await firstTimeSync(page)
      const st = await streamForPage(tab)
      if (st && !st.item) throw new Error('这个网站要先在页面里把视频播放起来，扩展才能识别到视频流；播放后再发送。')
      if (st) shown = st.item.url
      r = st ? await send(sniffedPayload(st.item, page, tab?.title)) : await send(await tidyUrl(page))
    }
    if (!shown) return
    const pairing = r.state === 'pending_pair'
    await menuResult(tab, !pairing, shown, pairing ? '第一次使用：请在电脑上点“允许”完成配对' : shortUrl(shown), r.fileNames?.[0])
  } catch (e) {
    // 还没填端口和令牌：直接打开设置页，不让用户对着没反应的菜单猜原因
    if (e?.code === 'unconfigured') await openSetup()
    await menuResult(tab, false, shown, String(e?.message || e || '操作失败'))
  }
})

// ---------- 自动同步 Cookie：默认对所有已授权网站开启（用户在 syncSitesOff 取消勾选的除外），Cookie 变化后安静 10 秒同步给清影。----------

const MIN_INTERVAL = 5 * 60 * 1000
const COOKIE_QUIET_MS = 10000

/** Cookie 是可选权限：授权前 api.cookies 不存在，授权后（permissions.onAdded）再挂上监听。 */
let cookieWatchBound = false
function bindCookieWatch() {
  if (cookieWatchBound || !api.cookies?.onChanged) return
  cookieWatchBound = true
  api.cookies.onChanged.addListener(onCookieChanged)
}
api.permissions?.onAdded?.addListener(() => bindCookieWatch())
bindCookieWatch()

async function onCookieChanged({ cookie }) {
  const c = await getConfig()
  if (!c.autoSync) return
  const site = registrable(cookie.domain.replace(/^\./, ''))
  if (!isSiteAutoSync(c, site)) return
  // 去抖：Cookie 安静 10 秒后同步。待办存进存储并设了 alarm，后台被回收也不会丢
  ccDefer.schedule(`cookie-sync:${site}`, COOKIE_QUIET_MS).catch((e) => console.warn('schedule cookie sync failed', e))
}

ccDefer.on('cookie-sync', async (site) => {
  const now = await getConfig()
  if (!site || !isSiteAutoSync(now, site) || Date.now() - (now.lastSync[site] || 0) < MIN_INTERVAL) return
  try {
    await syncCookies(`https://${site}/`, '', true)
  } catch {
    // 清影没有运行或网站已退出登录：下次变化时再试
  }
})

// ---------- 接管浏览器下载 ----------

/** 暂时不接管：弹窗里“暂停接管”，或刚刚按住 Alt 点击过。 */
async function takeoverBypassed() {
  const { pausedUntil = 0 } = await api.storage.local.get('pausedUntil')
  const { bypassUntil = 0 } = await sessionStore.get('bypassUntil')
  return Date.now() < Math.max(pausedUntil, bypassUntil)
}

// 弹窗请求唤起已关闭的清影：标签页一打开弹窗就会消失，所以等待放在这里
api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'cc-wake' && ccGuard.fromSelf(sender, api.runtime.id)) {
    wakeDesktop().then(
      (ok) => sendResponse({ ok }),
      () => sendResponse({ ok: false }),
    )
    return true
  }
  return undefined
})

// 内容脚本报告：按住 Alt 点击了页面，接下来几秒内的下载留给浏览器
api.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'cc-bypass' && ccGuard.fromSelf(sender, api.runtime.id)) sessionStore.set({ bypassUntil: Date.now() + 6000 })
})

/** 浏览器刚开始下载时，文件名往往还没确定：等一会儿，最多约 0.7 秒。 */
async function settledItem(item) {
  let cur = item
  for (let i = 0; i < 9 && !cur.filename; i++) {
    await sleep(80)
    const [n] = await api.downloads.search({ id: item.id })
    if (!n || n.state !== 'in_progress') return null
    cur = n
  }
  return cur
}

/** 刚交还给浏览器、或刚处理过的地址：一段时间内不再接管，免得来回折腾 */
const HANDLED_MS = 10 * 60 * 1000
async function wasHandled(url) {
  const { handledDl = {} } = await sessionStore.get('handledDl')
  const t = handledDl[url]
  return !!t && Date.now() - t < HANDLED_MS
}
const handledQueue = makeSerial()
function markHandled(url) {
  return handledQueue(async () => {
    const { handledDl = {} } = await sessionStore.get('handledDl')
    const now = Date.now()
    for (const k of Object.keys(handledDl)) if (now - handledDl[k] > HANDLED_MS) delete handledDl[k]
    handledDl[url] = now
    await sessionStore.set({ handledDl })
  })
}

const takingIds = new Set()

/** 按接管设置控制浏览器自带下载弹窗（Chrome / Edge 117+ 需 downloads.ui 可选权限；不支持的浏览器静默忽略）。 */
async function syncDownloadUi() {
  const dl = api.downloads
  if (!dl?.setUiOptions && !dl?.setShelfEnabled) return
  try {
    const cfg = await getTakeover()
    const { pausedUntil = 0 } = await api.storage.local.get('pausedUntil')
    const hide = cfg.enabled && cfg.hideBrowserUi !== false && Date.now() >= pausedUntil
    const ok = await ccPerms.has({ permissions: ['downloads.ui'] })
    if (!ok && hide) return
    if (dl.setUiOptions) await dl.setUiOptions({ enabled: !hide })
    else if (dl.setShelfEnabled) dl.setShelfEnabled(!hide)
  } catch (e) {
    logErr('syncDownloadUi', e)
  }
}

async function takeOver(item, fromDetermining = false) {
  if (!item || takingIds.has(item.id)) return
  takingIds.add(item.id)
  try {
    const cfg = await getTakeover()
    if (!cfg.enabled || (await takeoverBypassed())) return
    // 扩展发起的下载（包括我们自己交还给浏览器的）不接管
    if (item.byExtensionId) return
    // 只处理刚开始的新下载：浏览器启动时重新报出来的历史下载（已完成 / 做了一半的）不能碰
    if (!isFreshDownload(item, Date.now())) return
    const quickInfo = { ...item, fileSize: item.totalBytes > 0 ? item.totalBytes : item.fileSize, byExtension: !!item.byExtensionId }
    let cur = item
    let info = quickInfo
    // 未拿到真实文件名时（例如 Firefox 的 onCreated，或尚未解析完 Content-Disposition），
    // 必须先等浏览器拿到 filename 再拦截，否则发给清影会丢文件名落成 .bin
    if (!fromDetermining && (!cur.filename || !shouldTake(cfg, quickInfo).take)) {
      cur = await settledItem(item)
      if (!cur || cur.byExtensionId) return
      if (!isFreshDownload(cur, Date.now())) return
      info = { ...cur, fileSize: cur.totalBytes > 0 ? cur.totalBytes : cur.fileSize, byExtension: !!cur.byExtensionId }
      if (!shouldTake(cfg, info).take) return
    } else if (!shouldTake(cfg, info).take) {
      return
    }
    const url = info.finalUrl || info.url
    if (await wasHandled(url)) return

    // 清影没开 / 没配对：别取消浏览器的下载，让它照常下，也不提示“已交还”
    try {
      await call('/api/ping')
    } catch {
      return
    }

    // 先停掉浏览器自己的下载，再交给清影；清影没接住就交还给浏览器
    try {
      await api.downloads.cancel(item.id)
    } catch {
      return // 已经完成或无法取消：留给浏览器
    }
    // 确认真的是被我们取消的（而不是已经下完）再清理；下完了的文件绝不删
    const [after] = await api.downloads.search({ id: item.id }).catch(() => [])
    if (!after || after.state === 'complete') return
    try {
      await api.downloads.erase({ id: item.id })
      if (after.state !== 'complete') await api.downloads.removeFile?.(item.id)
    } catch (e) {
      logErr('takeOver erase', e) // 部分浏览器取消后没有文件可删
    }
    await markHandled(url)
    const name = String(cur.filename || '').split(/[\\/]/).pop()
    try {
      const r = await grabUrl(info)
      await rememberGrab({ url, name, ok: true })
      if (cfg.notify) {
        notify('已交给清影下载', r.fileNames?.[0] || name || shortUrl(info.url))
      } else {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true }).catch(() => [])
        if (tab?.id != null) await flashBadge(tab.id, true)
      }
    } catch (e) {
      await rememberGrab({ url, name, ok: false })
      notify('清影没有接住这个下载，已交还给浏览器', e.message)
      await giveBack(info.url, name)
    }
  } finally {
    setTimeout(() => takingIds.delete(item.id), 3000)
  }
}

async function giveBack(url, name) {
  try {
    await api.downloads.download({ url, filename: name || undefined, conflictAction: 'uniquify' })
  } catch {
    await api.downloads.download({ url }).catch(() => {})
  }
}

if (api.downloads) {
  // Chrome / Edge：统一在 onDeterminingFilename 拦截——此时服务器 Content-Disposition 文件名已确定，
  // 且仍在写盘和弹出下载气泡之前；避免 onCreated 抢跑把空 filename 发给清影导致全变成 .bin。
  if (api.downloads.onDeterminingFilename?.addListener) {
    api.downloads.onDeterminingFilename.addListener((item, suggest) => {
      try { suggest() } catch { /* ignore */ }
      takeOver(item, true).catch((e) => console.warn('takeover determining failed', e))
    })
  } else {
    // Firefox 等不支持 onDeterminingFilename 的浏览器回退到 onCreated + settledItem
    api.downloads.onCreated.addListener((item) => {
      takeOver(item, false).catch((e) => console.warn('takeover failed', e))
    })
  }
  api.storage?.onChanged?.addListener((ch, area) => {
    if (area === 'local' && ('takeover' in ch || 'pausedUntil' in ch)) syncDownloadUi()
  })
  api.permissions?.onAdded?.addListener(() => syncDownloadUi())
  api.permissions?.onRemoved?.addListener(() => syncDownloadUi())
  syncDownloadUi()
}

// ---------- 视频嗅探 ----------

const enriching = new Set()

async function fetchText(url) {
  const r = await fetch(url, { credentials: 'include' })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return (await r.text()).slice(0, 2_000_000)
}

/** 取回 m3u8 / mpd 清单，得到时长、清晰度、预估大小和是否加密。失败就算了，列表里只是少一些信息。 */
async function enrich(tabId, item) {
  if (item.kind !== 'hls' && item.kind !== 'dash') return
  const key = sniffId(item.url)
  if (enriching.has(key)) return
  enriching.add(key)
  try {
    const detail = await describeManifest(item.kind, item.url, fetchText)
    if (detail) await setSniffDetail(tabId, item.url, detail)
  } catch (e) {
    logErr('enrich', e) // 清单需要特殊的请求头或已失效
  } finally {
    enriching.delete(key)
  }
}

api.webRequest.onResponseStarted.addListener(
  async (d) => {
    try {
      if (d.tabId < 0 || d.statusCode >= 400) return
      const h = {}
      for (const x of d.responseHeaders || []) h[x.name.toLowerCase()] = x.value || ''
      const media = classifyMedia(d.url, h['content-type'], h['content-length'], h['content-range'])
      if (!media) return
      const item = { url: d.url, kind: media.kind, size: media.size, at: Date.now() }
      await addSniffed(d.tabId, item)
      await paintBadge(d.tabId)
      enrich(d.tabId, item)
    } catch (e) {
      logErr('onResponseStarted', e)
    }
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
)

// 换了页面：清空这个标签页之前的记录
api.tabs.onUpdated.addListener(async (tabId, change) => {
  try {
    if (change.status === 'loading' && change.url) {
      await clearSniffed(tabId)
      await paintBadge(tabId)
    }
  } catch (e) {
    logErr('tabs.onUpdated', e)
  }
})
api.tabs.onRemoved.addListener((tabId) => {
  clearSniffed(tabId).catch((e) => logErr('tabs.onRemoved', e))
})

ensureAlarm()
pollOnce().catch(() => {})
// 后台刚被唤醒：补做被回收时丢掉的延迟任务
ccDefer.flush().catch((e) => console.warn('defer flush failed', e))
