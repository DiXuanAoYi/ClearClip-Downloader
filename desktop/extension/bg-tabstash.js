// 标签收纳（Tab Stash）后台能力：多范围收起与关闭、分批节流批量打开、Chrome 标签组还原、定时会话快照、桌面端 AI 智能分类。
// 依赖：shared.js, clean-link.js, tab-stash-logic.js, tab-stash-io.js。

const TABSTASH_SNAP_ALARM = 'cc-tabstash-snap'

/** 串行化后台对 tabStash 的读-改-写，避免定时快照 / AI 分类 / 手动收起并发覆盖丢数据。 */
let tabStashTail = Promise.resolve()
function mutateTabStash(fn) {
  const run = async () => {
    const st = await ccTabStash.loadState()
    const out = await fn(st)
    if (out && out.state) await ccTabStash.saveState(out.state)
    return out
  }
  const p = tabStashTail.then(run, run)
  tabStashTail = p.catch(() => {})
  return p
}

/** 打开或聚焦独立全屏工作台（tabs.html），新建时插在当前标签页的下一个位置。 */
async function openTabStashPage(hash = '', refTab = null) {
  const baseUrl = api.runtime.getURL('tabs.html')
  const targetUrl = hash ? `${baseUrl}#${hash}` : baseUrl
  try {
    const open = await api.tabs.query({ url: baseUrl + '*' })
    if (open.length) {
      const t = open[0]
      await api.tabs.update(t.id, { active: true, ...(hash ? { url: targetUrl } : {}) })
      if (t.windowId != null) await api.windows?.update(t.windowId, { focused: true }).catch(() => {})
      return t
    }
  } catch (e) {
    logErr('openTabStashPage query', e)
  }
  const tab = refTab || (await api.tabs.query({ active: true, currentWindow: true }).catch(() => []))[0]
  const createOpts = { url: targetUrl }
  if (tab && typeof tab.index === 'number') {
    createOpts.index = tab.index + 1
    if (tab.windowId != null) createOpts.windowId = tab.windowId
  }
  return api.tabs.create(createOpts)
}

/** 读取某个 Chrome 标签组的标题（Firefox 或无 tabGroups 权限时返回空串）。 */
async function getTabGroupTitle(groupId) {
  if (groupId == null || groupId < 0 || !api.tabGroups?.get) return ''
  try {
    const g = await api.tabGroups.get(groupId)
    return String(g?.title || '').trim()
  } catch {
    return ''
  }
}

/** 按范围抓取标签页并收起入库；默认关闭已收起的标签（自动跳过固定页与播音页）。 */
async function stashTabs(opts = {}) {
  const st = await ccTabStash.loadState()
  const scope = opts.scope || 'window' // 'current' | 'highlighted' | 'right' | 'window' | 'allWindows'
  const closeAfter = typeof opts.closeAfter === 'boolean' ? opts.closeAfter : st.prefs.closeAfterStash
  const skipPinned = typeof opts.skipPinned === 'boolean' ? opts.skipPinned : st.prefs.skipPinned
  const skipAudible = typeof opts.skipAudible === 'boolean' ? opts.skipAudible : st.prefs.skipAudible
  const catId = opts.catId || ccTabStash.INBOX_ID

  const curWinTabs = await api.tabs.query({ currentWindow: true })
  const activeTab = curWinTabs.find((t) => t.active) || curWinTabs[0]
  let candidates = []
  if (scope === 'current') {
    candidates = activeTab ? [activeTab] : []
  } else if (scope === 'highlighted') {
    candidates = curWinTabs.filter((t) => t.highlighted)
    if (!candidates.length && activeTab) candidates = [activeTab]
  } else if (scope === 'right') {
    const idx = activeTab ? activeTab.index : -1
    candidates = idx >= 0 ? curWinTabs.filter((t) => t.index > idx) : []
  } else if (scope === 'allWindows') {
    candidates = await api.tabs.query({})
  } else {
    candidates = curWinTabs
  }

  // 单页收起时允许收起固定页/播音页（用户明确点“仅当前页”）
  const effectivePrefs = scope === 'current' ? { ...st.prefs, skipPinned: false, skipAudible: false } : { ...st.prefs, skipPinned, skipAudible }
  const { stashable, skippedPinned, skippedAudible, skippedSystem } = ccTabStash.filterStashableTabs(candidates, effectivePrefs)
  if (!stashable.length) {
    return {
      added: 0,
      merged: 0,
      skipped: 0,
      closed: 0,
      skippedPinned,
      skippedAudible,
      skippedSystem,
      savedMem: ccTabStash.estimateSavedMemory(0),
      empty: true,
    }
  }

  // 收集 Chrome 标签组名称与清理追踪参数
  const groupCache = new Map()
  const prepared = []
  for (const t of stashable) {
    let tabGroup = ''
    if (t.groupId != null && t.groupId >= 0) {
      if (!groupCache.has(t.groupId)) groupCache.set(t.groupId, await getTabGroupTitle(t.groupId))
      tabGroup = groupCache.get(t.groupId) || ''
    }
    const cleanUrl = typeof tidyUrl === 'function' ? await tidyUrl(t.url) : t.url
    prepared.push({
      url: cleanUrl,
      title: t.title || cleanUrl,
      favIconUrl: t.favIconUrl || '',
      tabGroup,
    })
  }

  const res = await mutateTabStash((cur) => {
    let nextState = cur
    if (prepared.length >= 3) {
      nextState = ccTabStash.addSnapshot(nextState, {
        reason: 'beforeStash',
        winCount: scope === 'allWindows' ? new Set(stashable.map((t) => t.windowId)).size : 1,
        tabs: prepared.map((p) => ({ url: p.url, title: p.title, favIconUrl: p.favIconUrl, tabGroup: p.tabGroup })),
      })
    }
    return ccTabStash.addItems(nextState, prepared, { catId })
  })

  let closed = 0
  if (closeAfter) {
    const closeIds = stashable.map((t) => t.id).filter((id) => typeof id === 'number')
    // 若会关掉当前窗口的全部标签，先打开标签收纳工作台保底，防止整个浏览器窗口意外关闭
    const winIds = new Set(stashable.map((t) => t.windowId))
    for (const wid of winIds) {
      const allInWin = await api.tabs.query({ windowId: wid }).catch(() => [])
      const closingInWin = new Set(stashable.filter((t) => t.windowId === wid).map((t) => t.id))
      if (allInWin.length > 0 && allInWin.every((t) => closingInWin.has(t.id))) {
        await api.tabs.create({ windowId: wid, url: api.runtime.getURL('tabs.html'), active: true }).catch(() => {})
      }
    }
    if (closeIds.length) {
      await api.tabs.remove(closeIds).catch((e) => logErr('stashTabs remove', e))
      closed = closeIds.length
    }
  }

  return {
    added: res.added,
    merged: res.merged,
    skipped: res.skipped,
    closed,
    skippedPinned,
    skippedAudible,
    skippedSystem,
    savedMem: ccTabStash.estimateSavedMemory(closed || prepared.length),
  }
}

/** 批量打开标签页：支持当前窗口 / 新窗口 / 还原为 Chrome 原生标签组，并自动分批节流防内存飙升。 */
async function batchOpenTabs(opts = {}) {
  const st = await ccTabStash.loadState()
  const mode = opts.mode || st.prefs.openMode
  const burnAfterOpen = typeof opts.burnAfterOpen === 'boolean' ? opts.burnAfterOpen : st.prefs.burnAfterOpen
  const list = Array.isArray(opts.items) && opts.items.length
    ? opts.items
    : Array.isArray(opts.itemIds) && opts.itemIds.length
      ? st.items.filter((it) => opts.itemIds.includes(it.id))
      : []

  const plan = ccTabStash.planBatchOpen(list, { ...st.prefs, openMode: mode })
  if (!plan.total) return { opened: 0, throttled: false, mode }

  let targetWindowId = null
  const createdIds = []

  if (mode === 'newwin' && api.windows?.create) {
    const first = plan.batches[0][0]
    const win = await api.windows.create({ url: first.url, focused: true })
    targetWindowId = win?.id ?? null
    if (win?.tabs?.[0]?.id != null) createdIds.push(win.tabs[0].id)
    plan.batches[0] = plan.batches[0].slice(1)
  }

  for (let bi = 0; bi < plan.batches.length; bi++) {
    const batch = plan.batches[bi]
    for (const it of batch) {
      try {
        const createOpts = {
          url: it.url,
          active: false,
          ...(targetWindowId != null ? { windowId: targetWindowId } : {}),
        }
        const t = await api.tabs.create(createOpts)
        if (t?.id != null) createdIds.push(t.id)
      } catch (e) {
        logErr('batchOpenTabs create', e)
      }
    }
    if (plan.delayMs > 0 && bi < plan.batches.length - 1) {
      await new Promise((r) => setTimeout(r, plan.delayMs))
    }
  }

  // 还原为 Chrome 原生标签组（仅当浏览器支持 tabs.group 且打开 >= 1 个标签）
  let grouped = false
  if (mode === 'group' && createdIds.length && typeof api.tabs?.group === 'function') {
    try {
      const groupId = await api.tabs.group({ tabIds: createdIds })
      if (api.tabGroups?.update && opts.groupTitle) {
        await api.tabGroups.update(groupId, { title: String(opts.groupTitle).slice(0, 32) }).catch(() => {})
      }
      grouped = true
    } catch (e) {
      logErr('batchOpenTabs group', e)
    }
  }

  const idsToMark = (opts.itemIds && opts.itemIds.length ? opts.itemIds : list.map((x) => x.id)).filter(Boolean)
  if (idsToMark.length) {
    await mutateTabStash((latest) => ({
      state: ccTabStash.markOpened(latest, idsToMark, { burnAfterOpen }),
    }))
  }

  return { opened: createdIds.length, throttled: plan.throttled, mode, grouped }
}

/** 抓取所有窗口的网页快照，用于防崩溃与误关恢复。 */
async function takeWindowSnapshot(reason = 'auto') {
  const allTabs = await api.tabs.query({}).catch(() => [])
  const webTabs = allTabs.filter((t) => ccTabStash.isStashableUrl(t.url))
  if (!webTabs.length) return { saved: false, count: 0 }

  const sig = webTabs.map((t) => t.url).join('\n')
  const winCount = new Set(webTabs.map((t) => t.windowId)).size || 1
  const out = await mutateTabStash((st) => {
    const prev = st.snapshots[0]
    if (reason === 'auto' && prev && prev.tabs.map((t) => t.url).join('\n') === sig) {
      return { saved: false, count: webTabs.length, unchanged: true }
    }
    const next = ccTabStash.addSnapshot(st, {
      reason,
      winCount,
      tabs: webTabs.map((t) => ({ url: t.url, title: t.title || t.url, favIconUrl: t.favIconUrl || '', pinned: !!t.pinned })),
    })
    return { state: next, saved: true, count: webTabs.length, winCount }
  })
  return { saved: !!out.saved, count: out.count, ...(out.unchanged ? { unchanged: true } : { winCount: out.winCount }) }
}

/** 获取当前窗口各收起范围的实时数量预览（供弹窗按钮显示“14 页 · 约省 1.6 GB”）。 */
async function getWindowPreview() {
  const st = await ccTabStash.loadState()
  const curWinTabs = await api.tabs.query({ currentWindow: true }).catch(() => [])
  const activeTab = curWinTabs.find((t) => t.active) || curWinTabs[0]
  const winRes = ccTabStash.filterStashableTabs(curWinTabs, st.prefs)
  const rightTabs = activeTab ? curWinTabs.filter((t) => t.index > activeTab.index) : []
  const rightRes = ccTabStash.filterStashableTabs(rightTabs, st.prefs)
  const hlTabs = curWinTabs.filter((t) => t.highlighted)
  const hlRes = ccTabStash.filterStashableTabs(hlTabs, st.prefs)
  return {
    windowCount: winRes.stashable.length,
    windowMem: ccTabStash.estimateSavedMemory(winRes.stashable.length),
    rightCount: rightRes.stashable.length,
    highlightedCount: hlRes.stashable.length,
    currentStashable: !!(activeTab && ccTabStash.isStashableUrl(activeTab.url)),
    skippedPinned: winRes.skippedPinned,
    skippedAudible: winRes.skippedAudible,
  }
}

/** 调用清影桌面端 AI 或浏览器直连 AI 对指定条目进行智能分类建议并自动应用。 */
async function aiCategorizeItems(itemIds = []) {
  const st = await ccTabStash.loadState()
  const targets = (itemIds.length ? st.items.filter((x) => itemIds.includes(x.id)) : st.items.filter((x) => x.catId === ccTabStash.INBOX_ID)).slice(0, 40)
  if (!targets.length) return { moved: 0, createdCats: 0, note: '没有需要分类的标签页' }

  const existingCats = st.categories.map((c) => c.name).join('、')
  const lines = targets.map((t, i) => ({ startMs: i * 1000, text: `${i + 1}. [${t.host || ''}] ${t.title || t.url}` }))
  const prompt = [
    '请把文稿列表里的网页按主题归类。',
    `已有分类：${existingCats}。优先归入已有分类，实在不合适可新建简短中文分类名（2-6字）。`,
    '只输出严格 JSON 数组，不要任何解释文字或时间戳，格式：[{"i":1,"cat":"分类名","tags":["标签1"]}]',
  ].join('\n')

  const req = {
    kind: 'ask',
    title: '标签智能分类',
    lang: '中文',
    lines,
    question: prompt,
    system: '你是一个浏览器标签页分类助手。请严格按用户要求的 JSON 数组格式输出，不要附带任何解释或时间戳。',
  }
  const hasDirect = typeof ccDirectAI !== 'undefined'
  const start = hasDirect ? await ccDirectAI.run(req, () => call('/api/v1/ai/run', req)) : await call('/api/v1/ai/run', req)
  const jobId = start?.id
  if (!jobId) throw new Error('未返回 AI 任务编号，请在清影桌面端或直连设置里配置大模型')

  // 轮询任务结果（最长 45 秒）
  const isDirect = hasDirect && ccDirectAI.isDirectId(jobId)
  let answer = ''
  let finished = false
  for (let k = 0; k < 45; k++) {
    await new Promise((r) => setTimeout(r, 1000))
    const job = isDirect ? ccDirectAI.getJob(jobId) : await call(`/api/v1/ai/job?id=${encodeURIComponent(jobId)}`)
    if (job.state === 'done') {
      const res = job.result
      answer = typeof res === 'string' ? res : String(res?.answer ?? res?.text ?? job.text ?? '')
      finished = true
      break
    }
    if (job.state === 'error' || job.state === 'cancelled') {
      throw new Error(job.error || 'AI 分类未完成')
    }
  }
  if (!finished) throw new Error('AI 分类超时，请稍后重试')

  let parsed = hasDirect && typeof ccDirectAI.extractJson === 'function' ? ccDirectAI.extractJson(answer) : null
  if (!Array.isArray(parsed)) {
    const m = answer.match(/\[[\s\S]*\]/)
    if (!m) throw new Error('AI 返回格式无法解析，请稍后重试')
    try {
      parsed = JSON.parse(m[0])
    } catch {
      throw new Error('AI 返回的 JSON 格式无效，请稍后重试')
    }
  }
  if (!Array.isArray(parsed)) throw new Error('AI 返回格式不正确')

  const applied = await mutateTabStash((cur0) => {
    let cur = cur0
    let moved = 0
    let createdCats = 0
    for (const row of parsed) {
      const idx = Number(row?.i) - 1
      const item = targets[idx]
      const catName = String(row?.cat || '').trim().slice(0, 24)
      if (!item || !catName) continue
      let cat = cur.categories.find((c) => c.name.toLowerCase() === catName.toLowerCase())
      if (!cat) {
        const r = ccTabStash.addCategory(cur, { name: catName, icon: '✨', color: 'cyan' })
        cur = r.state
        cat = r.category
        createdCats++
      }
      if (cat) {
        cur = ccTabStash.updateItem(cur, item.id, {
          catId: cat.id,
          ...(Array.isArray(row.tags) && row.tags.length ? { tags: [...(item.tags || []), ...row.tags] } : {}),
        })
        moved++
      }
    }
    return { state: cur, moved, createdCats }
  })
  return { moved: applied.moved, createdCats: applied.createdCats }
}

async function ensureTabStashSnapshotAlarm() {
  if (!api.alarms?.create) return
  try {
    const st = await ccTabStash.loadState()
    const mins = st.prefs.autoSnapshotMinutes
    await api.alarms.clear(TABSTASH_SNAP_ALARM)
    if (mins > 0) api.alarms.create(TABSTASH_SNAP_ALARM, { periodInMinutes: Math.max(5, mins) })
  } catch (e) {
    logErr('tabstash alarm', e)
  }
}

if (api.alarms?.onAlarm) {
  api.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === TABSTASH_SNAP_ALARM) {
      takeWindowSnapshot('auto').catch((e) => logErr('auto snapshot', e))
    }
  })
}

if (api.storage?.onChanged) {
  api.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ccTabStash.STORAGE_KEY in ch) {
      const oldMin = ch[ccTabStash.STORAGE_KEY]?.oldValue?.prefs?.autoSnapshotMinutes
      const newMin = ch[ccTabStash.STORAGE_KEY]?.newValue?.prefs?.autoSnapshotMinutes
      if (oldMin !== newMin) ensureTabStashSnapshotAlarm()
    }
  })
}

ensureTabStashSnapshotAlarm()
