// 与清影桌面端通信：桌面端在“设置 → 手机与浏览器扩展”开启后，在本机端口提供接口。
const api = globalThis.browser ?? globalThis.chrome
/** 会话级存储（浏览器重启后清空）；旧版 Firefox 没有 storage.session 就退回 local。 */
const sessionStore = api.storage.session || api.storage.local

/** 记一条调试日志：不打扰用户，但“静默吞掉”的错误至少留个痕迹（后台控制台里筛选 [cc]；与内容脚本里 ccUI.log 对应）。 */
function logErr(where, e) {
  try {
    console.debug('[cc]', where, e?.message || e)
  } catch {
    // 控制台不可用
  }
}

/** 执行 fn（同步或异步），出错记日志并返回 fallback。 */
async function safeRun(fn, fallback, where = 'safe') {
  try {
    return await fn()
  } catch (e) {
    logErr(where, e)
    return fallback
  }
}

async function getConfig() {
  const c = await api.storage.local.get(['port', 'token', 'device', 'autoSync', 'syncSites', 'syncSitesOff', 'lastSync'])
  c.syncSites = c.syncSites || []
  c.syncSitesOff = c.syncSitesOff || []
  c.autoSync = c.autoSync !== false // 默认开启
  c.lastSync = c.lastSync || {}
  if (!c.device) {
    c.device = 'ext-' + Math.random().toString(36).slice(2, 12)
    await api.storage.local.set({ device: c.device })
  }
  return c
}

/** 某网站是否开启了登录状态变化自动同步（默认对所有正常网站开启，用户在 syncSitesOff 里明确取消才排除）。 */
function isSiteAutoSync(c, site) {
  if (!site || !c?.autoSync) return false
  return !(c.syncSitesOff || []).includes(site)
}

async function call(path, body) {
  const c = await getConfig()
  if (!c.port || !c.token) throw Object.assign(new Error('请先在扩展设置里填写清影的端口和访问令牌'), { code: 'unconfigured' })
  let r
  try {
    r = await fetch(`http://127.0.0.1:${c.port}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Token': c.token, 'X-Device': c.device },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw Object.assign(new Error('连接不到清影。请确认清影正在运行，并已开启“手机与浏览器扩展”。'), { code: 'offline' })
  }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
  return j
}

async function sendUrl(url) {
  const c = await getConfig()
  return call('/api/send', { text: url, device: c.device, name: browserName() })
}

function browserName() {
  const ua = navigator.userAgent
  if (/Edg\//.test(ua)) return 'Edge 浏览器扩展'
  if (/Firefox\//.test(ua)) return 'Firefox 浏览器扩展'
  return 'Chrome 浏览器扩展'
}

function registrable(host) {
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host
  const parts = host.split('.').filter(Boolean)
  if (parts.length <= 2) return parts.join('.')
  const n = parts.length
  const two = parts[n - 1].length === 2 && ['com', 'net', 'org', 'gov', 'edu', 'co', 'ac'].includes(parts[n - 2])
  return parts.slice(two ? -3 : -2).join('.')
}

async function syncCookies(pageUrl, label, auto = false) {
  const u = new URL(pageUrl)
  const site = registrable(u.hostname)
  // Cookie 是可选权限：没授权时给出可操作的说明，不是一句“没有 Cookie”
  if (!api.cookies?.getAll || !(await ccPerms.hasCookies(site))) throw ccPerms.permError('cookies')
  const cookies = await api.cookies.getAll({ domain: site })
  if (!cookies.length) throw new Error('这个网站没有 Cookie，请先在浏览器里登录')
  const r = await call('/api/cookies', { url: pageUrl, label: label || '', auto, cookies: cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expirationDate: c.expirationDate ?? null, secure: c.secure, httpOnly: c.httpOnly, hostOnly: c.hostOnly })) })
  const { lastSync = {} } = await api.storage.local.get('lastSync')
  lastSync[site] = Date.now()
  await api.storage.local.set({ lastSync })
  return r
}

const AUTO_COOKIE_TTL_MS = 30 * 60 * 1000

/**
 * 点「发送当前页面」前顺手静默同步该网站的登录 Cookie：
 * - 从未同步过，或距离上次同步已超过 30 分钟时自动刷新一次；
 * - 没授权 Cookie 权限、没有 Cookie 或同步失败都安静跳过，不打断发送。
 * 存储里 autoFirstSync 设为 false 可关闭。
 */
async function firstTimeSync(pageUrl) {
  try {
    const u = new URL(pageUrl)
    if (!/^https?:$/.test(u.protocol)) return null
    const site = registrable(u.hostname)
    const { autoFirstSync, lastSync = {} } = await api.storage.local.get(['autoFirstSync', 'lastSync'])
    if (autoFirstSync === false) return null
    if (lastSync[site] && Date.now() - lastSync[site] < AUTO_COOKIE_TTL_MS) return null
    return await syncCookies(pageUrl, '', true)
  } catch (e) {
    logErr('firstTimeSync', e)
    return null
  }
}

/**
 * 通过 clearclip://wake 自定义协议唤起已关闭的桌面端主程序，并轮询等待本机接口就绪（最多约 6 秒）。
 */
async function wakeDesktop(timeoutMs = 30000) {
  // 浏览器对自定义协议链接要弹“要打开清影吗？”确认框，且确认框属于这个标签页：
  // 所以标签页必须是前台可见的、并且等用户点完确认再关（以前是后台标签 1.5 秒后就关，确认框根本没机会出现）。
  let tmpTab = null
  try {
    if (api.tabs?.create) tmpTab = await api.tabs.create({ url: 'clearclip://wake', active: true })
  } catch (e) {
    logErr('wakeDesktop', e)
  }
  const closeTab = () => {
    if (tmpTab?.id != null) api.tabs.remove(tmpTab.id).catch(() => {})
  }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 600))
    try {
      await call('/api/ping')
      closeTab()
      return true
    } catch {
      /* 继续等主程序启动 */
    }
  }
  closeTab()
  return false
}

/** 请后台脚本去唤起清影：弹出的标签页会让弹窗关闭，所以等待和轮询必须放在后台脚本里。 */
async function wakeViaBackground() {
  try {
    const r = await api.runtime.sendMessage({ type: 'cc-wake' })
    return !!r?.ok
  } catch {
    return false
  }
}

/** 检查清影是否在运行、设置是否正确。返回 { ok, message } */
async function checkConnection() {
  const c = await getConfig()
  if (!c.port || !c.token) return { ok: false, message: '还没有设置端口和访问令牌' }
  try {
    const r = await call('/api/ping')
    if (r.lang) await api.storage.local.set({ appLang: r.lang })
    return { ok: true, message: `已连接清影 ${r.version}` }
  } catch (e) {
    return { ok: false, message: e.message }
  }
}

function timeAgo(ms) {
  const d = Math.floor((Date.now() - ms) / 1000)
  if (d < 60) return '刚刚'
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`
  return `${Math.floor(d / 86400)} 天前`
}

/** 接管浏览器下载的设置（takeover.js 里的 normalizeTakeover 负责补全默认值）。 */
async function getTakeover() {
  const { takeover } = await api.storage.local.get('takeover')
  return normalizeTakeover(takeover)
}

/** 发送网页 / 链接之前去掉追踪参数（可在设置里关闭）。文件地址、嗅探到的媒体地址带签名，不要经过这里。 */
async function tidyUrl(url) {
  try {
    if (!(await getFeatures()).cleanLink) return url
    const rules = await getSiteRules()
    return cleanUrl(url, rules.extraParams.split(/[\s,]+/).filter(Boolean)).url
  } catch (e) {
    logErr('tidyUrl', e)
    return url
  }
}

/** 读取扩展自身版本号（manifest.version），并自动填充页面内所有 [data-ext-ver] 徽标。 */
function getExtVersion() {
  try {
    return api?.runtime?.getManifest?.()?.version || ''
  } catch {
    return ''
  }
}

function renderExtVersion() {
  if (typeof document === 'undefined') return
  const ver = getExtVersion()
  if (!ver) return
  document.querySelectorAll('[data-ext-ver]').forEach((el) => {
    el.textContent = `v${ver}`
    if (!el.title) el.title = `清影浏览器扩展版本 v${ver}`
  })
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderExtVersion, { once: true })
  } else {
    renderExtVersion()
  }
}
