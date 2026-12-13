// 标签收纳（Tab Stash）核心纯逻辑：分类、标签、备注、去重、积灰提醒、回收站、会话快照、分批节流计划与旧版「稍后看」无损迁移。
// 不依赖 DOM；存取在 api.storage.local 可用时提供异步封装。普通全局脚本，供后台 / 弹窗 / 全屏工作台 / Node 单元测试共用。

const ccTabStash = (() => {
  const SCHEMA_VERSION = 1
  const STORAGE_KEY = 'tabStash'
  const INBOX_ID = 'inbox'
  const MAX_ITEMS = 3000
  const MAX_TRASH = 300
  const TRASH_TTL_MS = 30 * 86400 * 1000
  const MAX_SNAPSHOTS = 15

  const DEFAULT_PREFS = Object.freeze({
    closeAfterStash: true,
    skipPinned: true,
    skipAudible: true,
    dedupeMode: 'merge', // 'merge' | 'skip' | 'allow'
    openMode: 'group', // 'group' | 'current' | 'newwin'
    burnAfterOpen: false,
    throttleThreshold: 5,
    throttleBatchSize: 3,
    throttleDelayMs: 450,
    staleDays: 30,
    autoSnapshotMinutes: 30,
    syncDirEnabled: false,
  })

  const DEFAULT_CATEGORIES = [
    { id: INBOX_ID, name: '稍后看 / 收集箱', icon: '📥', color: 'amber', pinned: true, order: 0, builtIn: true },
  ]

  let seq = 0
  function makeId(prefix = 'ts', now = Date.now()) {
    seq = (seq + 1) % 10000
    return `${prefix}_${now.toString(36)}_${seq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  }

  function isStashableUrl(url) {
    return /^https?:\/\//i.test(String(url || '').trim())
  }

  /** 规范化去重键：忽略 #hash 与末尾斜杠。 */
  function canonUrlKey(url) {
    const raw = String(url || '').trim()
    try {
      const u = new URL(raw)
      u.hash = ''
      return u.href.replace(/\/$/, '')
    } catch {
      return raw.replace(/#.*$/, '').replace(/\/$/, '')
    }
  }

  function extractHost(url) {
    try {
      return new URL(String(url || '')).hostname.toLowerCase()
    } catch {
      return ''
    }
  }

  function normalizeTags(tags) {
    const arr = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[,，\s#]+/) : []
    const out = []
    const seen = new Set()
    for (const raw of arr) {
      const t = String(raw || '').trim().replace(/^#+/, '').slice(0, 24)
      if (!t || seen.has(t.toLowerCase())) continue
      seen.add(t.toLowerCase())
      out.push(t)
      if (out.length >= 12) break
    }
    return out
  }

  function normalizePrefs(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}
    const num = (v, def, min, max) => {
      const n = Number(v)
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def
    }
    const dedupeMode = ['merge', 'skip', 'allow'].includes(r.dedupeMode) ? r.dedupeMode : DEFAULT_PREFS.dedupeMode
    const openMode = ['group', 'current', 'newwin'].includes(r.openMode) ? r.openMode : DEFAULT_PREFS.openMode
    return {
      closeAfterStash: typeof r.closeAfterStash === 'boolean' ? r.closeAfterStash : DEFAULT_PREFS.closeAfterStash,
      skipPinned: typeof r.skipPinned === 'boolean' ? r.skipPinned : DEFAULT_PREFS.skipPinned,
      skipAudible: typeof r.skipAudible === 'boolean' ? r.skipAudible : DEFAULT_PREFS.skipAudible,
      dedupeMode,
      openMode,
      burnAfterOpen: typeof r.burnAfterOpen === 'boolean' ? r.burnAfterOpen : DEFAULT_PREFS.burnAfterOpen,
      throttleThreshold: num(r.throttleThreshold, DEFAULT_PREFS.throttleThreshold, 2, 50),
      throttleBatchSize: num(r.throttleBatchSize, DEFAULT_PREFS.throttleBatchSize, 1, 15),
      throttleDelayMs: num(r.throttleDelayMs, DEFAULT_PREFS.throttleDelayMs, 100, 3000),
      staleDays: num(r.staleDays, DEFAULT_PREFS.staleDays, 3, 365),
      autoSnapshotMinutes: num(r.autoSnapshotMinutes, DEFAULT_PREFS.autoSnapshotMinutes, 0, 1440),
      syncDirEnabled: typeof r.syncDirEnabled === 'boolean' ? r.syncDirEnabled : DEFAULT_PREFS.syncDirEnabled,
    }
  }

  function normalizeCategory(c, idx = 0) {
    const id = String(c?.id || '').trim() || makeId('cat')
    const builtIn = id === INBOX_ID
    return {
      id,
      name: String(c?.name || (builtIn ? '稍后看 / 收集箱' : '未命名分类')).trim().slice(0, 40) || '未命名分类',
      icon: String(c?.icon || (builtIn ? '📥' : '📁')).slice(0, 8),
      color: ['amber', 'cyan', 'purple', 'rose', 'green', 'slate'].includes(c?.color) ? c.color : builtIn ? 'amber' : 'cyan',
      pinned: builtIn ? true : !!c?.pinned,
      order: Number.isFinite(Number(c?.order)) ? Number(c.order) : idx,
      builtIn,
    }
  }

  function normalizeItem(it, validCatIds, now = Date.now()) {
    const url = String(it?.url || '').trim()
    if (!isStashableUrl(url)) return null
    const catId = validCatIds.has(it?.catId) ? it.catId : INBOX_ID
    const createdAt = Number.isFinite(Number(it?.createdAt ?? it?.at)) ? Number(it?.createdAt ?? it?.at) : now
    const updatedAt = Number.isFinite(Number(it?.updatedAt)) ? Number(it.updatedAt) : createdAt
    const lastOpenedAt = Number.isFinite(Number(it?.lastOpenedAt)) ? Number(it.lastOpenedAt) : 0
    return {
      id: String(it?.id || '').trim() || makeId('ts', createdAt),
      catId,
      url,
      key: canonUrlKey(url),
      title: String(it?.title || url).trim().slice(0, 240) || url,
      favIconUrl: String(it?.favIconUrl || it?.icon || '').slice(0, 2000),
      host: extractHost(url),
      tags: normalizeTags(it?.tags),
      note: String(it?.note || '').trim().slice(0, 1000),
      tabGroup: String(it?.tabGroup || '').trim().slice(0, 60),
      createdAt,
      updatedAt,
      lastOpenedAt,
      seen: !!it?.seen,
      deletedAt: Number.isFinite(Number(it?.deletedAt)) ? Number(it.deletedAt) : undefined,
    }
  }

  function normalizeSnapshot(s, now = Date.now()) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.tabs)) return null
    const tabs = s.tabs
      .filter((t) => isStashableUrl(t?.url))
      .slice(0, 300)
      .map((t) => ({
        url: String(t.url).trim(),
        title: String(t.title || t.url).trim().slice(0, 200),
        favIconUrl: String(t.favIconUrl || '').slice(0, 1000),
        pinned: !!t.pinned,
        tabGroup: String(t.tabGroup || '').trim().slice(0, 60),
      }))
    if (!tabs.length) return null
    return {
      id: String(s.id || '').trim() || makeId('snap', now),
      at: Number.isFinite(Number(s.at)) ? Number(s.at) : now,
      reason: ['auto', 'manual', 'beforeStash'].includes(s.reason) ? s.reason : 'auto',
      winCount: Math.max(1, Number(s.winCount) || 1),
      tabs,
    }
  }

  /** 归一化整个状态；若尚未初始化且存在旧版 later 列表，自动无损迁移至「稍后看 / 收集箱」。 */
  function normalizeState(raw, legacyLater = null, now = Date.now()) {
    const r = raw && typeof raw === 'object' ? raw : {}
    const catList = Array.isArray(r.categories) ? r.categories.map((c, i) => normalizeCategory(c, i)) : []
    const catMap = new Map()
    for (const c of catList) if (!catMap.has(c.id)) catMap.set(c.id, c)
    if (!catMap.has(INBOX_ID)) catMap.set(INBOX_ID, normalizeCategory(DEFAULT_CATEGORIES[0], 0))
    const categories = [...catMap.values()].sort((a, b) => (b.builtIn - a.builtIn) || (b.pinned - a.pinned) || (a.order - b.order))
    const validCatIds = new Set(categories.map((c) => c.id))

    let items = []
    if (Array.isArray(r.items)) {
      for (const it of r.items) {
        const n = normalizeItem(it, validCatIds, now)
        if (n) {
          delete n.deletedAt
          items.push(n)
        }
      }
    } else if (!raw && Array.isArray(legacyLater) && legacyLater.length) {
      for (const old of legacyLater) {
        const n = normalizeItem({ url: old.url, title: old.title, favIconUrl: old.icon, createdAt: old.at, seen: old.seen, catId: INBOX_ID }, validCatIds, now)
        if (n) {
          delete n.deletedAt
          items.push(n)
        }
      }
    }
    items = items.slice(0, MAX_ITEMS)

    const trash = []
    if (Array.isArray(r.trash)) {
      for (const it of r.trash) {
        const n = normalizeItem(it, validCatIds, now)
        if (!n) continue
        const deletedAt = n.deletedAt || now
        if (now - deletedAt > TRASH_TTL_MS) continue
        trash.push({ ...n, deletedAt })
      }
    }

    const snapshots = []
    if (Array.isArray(r.snapshots)) {
      for (const s of r.snapshots) {
        const n = normalizeSnapshot(s, now)
        if (n) snapshots.push(n)
      }
    }

    return {
      schemaVersion: SCHEMA_VERSION,
      categories,
      items,
      trash: trash.slice(0, MAX_TRASH),
      snapshots: snapshots.slice(0, MAX_SNAPSHOTS),
      prefs: normalizePrefs(r.prefs),
      updatedAt: Number.isFinite(Number(r.updatedAt)) ? Number(r.updatedAt) : now,
    }
  }

  /** 过滤可收起的浏览器标签页：自动跳过内置页、固定页、播音页。 */
  function filterStashableTabs(tabs, prefs = DEFAULT_PREFS) {
    const p = normalizePrefs(prefs)
    const stashable = []
    let skippedPinned = 0
    let skippedAudible = 0
    let skippedSystem = 0
    for (const t of Array.isArray(tabs) ? tabs : []) {
      if (!isStashableUrl(t?.url)) {
        skippedSystem++
        continue
      }
      if (p.skipPinned && t.pinned) {
        skippedPinned++
        continue
      }
      if (p.skipAudible && t.audible) {
        skippedAudible++
        continue
      }
      stashable.push(t)
    }
    return { stashable, skippedPinned, skippedAudible, skippedSystem }
  }

  /** 批量添加标签到指定分类，内置去重策略（merge / skip / allow）。 */
  function addItems(state, rawItems, opts = {}) {
    const now = opts.now ?? Date.now()
    const base = normalizeState(state, null, now)
    const validCatIds = new Set(base.categories.map((c) => c.id))
    const targetCat = validCatIds.has(opts.catId) ? opts.catId : INBOX_ID
    const dedupeMode = opts.dedupeMode || base.prefs.dedupeMode
    const items = [...base.items]
    const byKey = new Map()
    items.forEach((it, idx) => {
      if (!byKey.has(it.key)) byKey.set(it.key, idx)
    })

    let added = 0
    let merged = 0
    let skipped = 0
    let invalid = 0
    const inserted = []

    for (const raw of Array.isArray(rawItems) ? rawItems : [rawItems]) {
      const catId = validCatIds.has(raw?.catId) ? raw.catId : targetCat
      const n = normalizeItem({ ...raw, catId, createdAt: raw?.createdAt ?? now, updatedAt: now }, validCatIds, now)
      if (!n) {
        invalid++
        continue
      }
      delete n.deletedAt
      const existIdx = byKey.get(n.key)
      if (existIdx !== undefined && dedupeMode !== 'allow') {
        if (dedupeMode === 'skip') {
          skipped++
          continue
        }
        // merge：保留原有备注与标签并合并新标签，提到最前
        const old = items[existIdx]
        const combined = {
          ...old,
          catId: opts.moveOnMerge ? catId : old.catId,
          title: n.title || old.title,
          favIconUrl: n.favIconUrl || old.favIconUrl,
          tags: normalizeTags([...(old.tags || []), ...(n.tags || [])]),
          note: old.note || n.note,
          tabGroup: n.tabGroup || old.tabGroup,
          updatedAt: now,
          seen: false,
        }
        items.splice(existIdx, 1)
        items.unshift(combined)
        byKey.clear()
        items.forEach((it, idx) => { if (!byKey.has(it.key)) byKey.set(it.key, idx) })
        merged++
      } else {
        inserted.push(n)
        added++
      }
    }

    // 新加入的按输入顺序放在最前面，同时内部去重（非 allow）
    const finalNew = []
    const batchKeys = new Set()
    for (const n of inserted) {
      if (dedupeMode !== 'allow' && batchKeys.has(n.key)) {
        skipped++
        added--
        continue
      }
      batchKeys.add(n.key)
      finalNew.push(n)
    }

    const nextItems = [...finalNew, ...items].slice(0, MAX_ITEMS)
    return {
      state: { ...base, items: nextItems, updatedAt: now },
      added,
      merged,
      skipped,
      invalid,
    }
  }

  function addCategory(state, { name, icon = '📁', color = 'cyan', pinned = false }, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const cleanName = String(name || '').trim().slice(0, 40)
    if (!cleanName) return { state: base, category: null }
    const cat = normalizeCategory({ id: makeId('cat', now), name: cleanName, icon, color, pinned, order: base.categories.length }, base.categories.length)
    return {
      state: { ...base, categories: [...base.categories, cat], updatedAt: now },
      category: cat,
    }
  }

  function updateCategory(state, catId, patch, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const categories = base.categories.map((c, idx) => (c.id === catId ? normalizeCategory({ ...c, ...patch, id: c.id, builtIn: c.builtIn }, idx) : c))
    return { ...base, categories, updatedAt: now }
  }

  function deleteCategory(state, catId, now = Date.now()) {
    const base = normalizeState(state, null, now)
    if (catId === INBOX_ID) return base
    const categories = base.categories.filter((c) => c.id !== catId)
    const items = base.items.map((it) => (it.catId === catId ? { ...it, catId: INBOX_ID, updatedAt: now } : it))
    return { ...base, categories, items, updatedAt: now }
  }

  function updateItem(state, itemId, patch, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const validCatIds = new Set(base.categories.map((c) => c.id))
    const items = base.items.map((it) => {
      if (it.id !== itemId) return it
      const next = {
        ...it,
        ...(patch.title !== undefined ? { title: String(patch.title).trim().slice(0, 240) || it.title } : {}),
        ...(patch.note !== undefined ? { note: String(patch.note).trim().slice(0, 1000) } : {}),
        ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
        ...(patch.catId !== undefined && validCatIds.has(patch.catId) ? { catId: patch.catId } : {}),
        ...(patch.seen !== undefined ? { seen: !!patch.seen } : {}),
        ...(patch.tabGroup !== undefined ? { tabGroup: String(patch.tabGroup || '').trim().slice(0, 60) } : {}),
        updatedAt: now,
      }
      return next
    })
    return { ...base, items, updatedAt: now }
  }

  function moveItems(state, itemIds, targetCatId, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const validCatIds = new Set(base.categories.map((c) => c.id))
    if (!validCatIds.has(targetCatId)) return base
    const idSet = new Set(itemIds)
    const items = base.items.map((it) => (idSet.has(it.id) ? { ...it, catId: targetCatId, updatedAt: now } : it))
    return { ...base, items, updatedAt: now }
  }

  function reorderItem(state, dragId, targetId, now = Date.now()) {
    const base = normalizeState(state, null, now)
    if (dragId === targetId) return base
    const items = [...base.items]
    const from = items.findIndex((x) => x.id === dragId)
    const to = items.findIndex((x) => x.id === targetId)
    if (from < 0 || to < 0) return base
    const [moved] = items.splice(from, 1)
    items.splice(to, 0, moved)
    return { ...base, items, updatedAt: now }
  }

  /** 软删除至回收站（30 天内可恢复）。 */
  function deleteItems(state, itemIds, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const idSet = new Set(itemIds)
    const removed = []
    const kept = []
    for (const it of base.items) {
      if (idSet.has(it.id)) removed.push({ ...it, deletedAt: now })
      else kept.push(it)
    }
    if (!removed.length) return base
    const trash = [...removed, ...base.trash].slice(0, MAX_TRASH)
    return { ...base, items: kept, trash, updatedAt: now }
  }

  function restoreFromTrash(state, itemIds, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const idSet = new Set(itemIds)
    const validCatIds = new Set(base.categories.map((c) => c.id))
    const restored = []
    const remainTrash = []
    for (const it of base.trash) {
      if (idSet.has(it.id)) {
        const clean = { ...it, catId: validCatIds.has(it.catId) ? it.catId : INBOX_ID, updatedAt: now }
        delete clean.deletedAt
        restored.push(clean)
      } else {
        remainTrash.push(it)
      }
    }
    if (!restored.length) return base
    return { ...base, items: [...restored, ...base.items].slice(0, MAX_ITEMS), trash: remainTrash, updatedAt: now }
  }

  function purgeTrash(state, itemIds = null, now = Date.now()) {
    const base = normalizeState(state, null, now)
    if (!itemIds) return { ...base, trash: [], updatedAt: now }
    const idSet = new Set(itemIds)
    return { ...base, trash: base.trash.filter((x) => !idSet.has(x.id)), updatedAt: now }
  }

  /** 标记已打开；若开启“阅后即焚（burnAfterOpen）”则移入回收站。 */
  function markOpened(state, itemIds, { burnAfterOpen = false, now = Date.now() } = {}) {
    const base = normalizeState(state, null, now)
    if (burnAfterOpen) return deleteItems(base, itemIds, now)
    const idSet = new Set(itemIds)
    const items = base.items.map((it) => (idSet.has(it.id) ? { ...it, seen: true, lastOpenedAt: now } : it))
    return { ...base, items, updatedAt: now }
  }

  /** 全库一键去重：同 key 合并保留最早备注与并集标签。 */
  function dedupeAll(state, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const map = new Map()
    const out = []
    let removed = 0
    for (const it of base.items) {
      const prev = map.get(it.key)
      if (!prev) {
        const copy = { ...it }
        map.set(it.key, copy)
        out.push(copy)
      } else {
        prev.tags = normalizeTags([...(prev.tags || []), ...(it.tags || [])])
        if (!prev.note && it.note) prev.note = it.note
        if (!prev.favIconUrl && it.favIconUrl) prev.favIconUrl = it.favIconUrl
        prev.updatedAt = Math.max(prev.updatedAt, it.updatedAt)
        removed++
      }
    }
    return { state: { ...base, items: out, updatedAt: now }, removed }
  }

  /** 按域名自动归类：把同域名 >= minCount 条的条目自动归入以域名命名的分类。 */
  function autoGroupByDomain(state, { itemIds = null, minCount = 2, now = Date.now() } = {}) {
    let cur = normalizeState(state, null, now)
    const idSet = itemIds ? new Set(itemIds) : null
    const counts = new Map()
    for (const it of cur.items) {
      if (idSet && !idSet.has(it.id)) continue
      const h = it.host || extractHost(it.url)
      if (!h) continue
      counts.set(h, (counts.get(h) || 0) + 1)
    }
    let moved = 0
    let createdCats = 0
    for (const [host, cnt] of counts.entries()) {
      if (cnt < minCount) continue
      const label = host.replace(/^www\./, '')
      let cat = cur.categories.find((c) => c.name.toLowerCase() === label.toLowerCase())
      if (!cat) {
        const r = addCategory(cur, { name: label, icon: '🌐', color: 'cyan' }, now)
        cur = r.state
        cat = r.category
        createdCats++
      }
      const targetIds = cur.items.filter((it) => (!idSet || idSet.has(it.id)) && (it.host || extractHost(it.url)) === host && it.catId !== cat.id).map((it) => it.id)
      if (targetIds.length) {
        cur = moveItems(cur, targetIds, cat.id, now)
        moved += targetIds.length
      }
    }
    return { state: cur, moved, createdCats }
  }

  /** 判断某条是否属于「积灰（stale）」：超过 staleDays 天从未打开或距离上次打开已超期。 */
  function isStaleItem(item, staleDays = 30, now = Date.now()) {
    const ref = item.lastOpenedAt > 0 ? item.lastOpenedAt : item.createdAt
    return now - ref >= staleDays * 86400 * 1000
  }

  /** 查询条目（支持智能视图 all / stale / trash、分类、标签、关键词、已打开/未打开筛选）。 */
  function queryItems(state, { view = 'all', catId = '', tag = '', q = '', now = Date.now(), openFilter = 'all', openKeys = null } = {}) {
    const base = normalizeState(state, null, now)
    const source = view === 'trash' ? base.trash : base.items
    const query = String(q || '').trim().toLowerCase()
    const tagLower = String(tag || '').trim().toLowerCase()
    const openSet = openKeys && typeof openKeys.has === 'function' ? openKeys : Array.isArray(openKeys) ? new Set(openKeys) : null
    return source.filter((it) => {
      if (view === 'stale' && !isStaleItem(it, base.prefs.staleDays, now)) return false
      if (view === 'category' && catId && it.catId !== catId) return false
      if (tagLower && !(it.tags || []).some((t) => t.toLowerCase() === tagLower)) return false
      if (openSet && openFilter === 'open' && !openSet.has(it.key)) return false
      if (openSet && openFilter === 'closed' && openSet.has(it.key)) return false
      if (query) {
        const hay = `${it.title} ${it.url} ${it.host} ${it.note} ${it.tabGroup} ${(it.tags || []).join(' ')}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })
  }

  function addSnapshot(state, snapshot, now = Date.now()) {
    const base = normalizeState(state, null, now)
    const norm = normalizeSnapshot({ ...snapshot, at: snapshot?.at ?? now }, now)
    if (!norm) return base
    const snapshots = [norm, ...base.snapshots].slice(0, MAX_SNAPSHOTS)
    return { ...base, snapshots, updatedAt: now }
  }

  function snapshotToCategory(state, snapId, name = '', now = Date.now()) {
    const base = normalizeState(state, null, now)
    const snap = base.snapshots.find((s) => s.id === snapId)
    if (!snap) return { state: base, category: null, added: 0 }
    const d = new Date(snap.at)
    const defName = `快照 ${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const { state: s1, category } = addCategory(base, { name: name || defName, icon: '🛡️', color: 'purple' }, now)
    const res = addItems(s1, snap.tabs, { catId: category.id, dedupeMode: 'allow', now })
    return { state: res.state, category, added: res.added }
  }

  /** 生成分批节流打开计划，防一次性打开几十个页面导致内存飙升。 */
  function planBatchOpen(items, prefs = DEFAULT_PREFS) {
    const p = normalizePrefs(prefs)
    const valid = (Array.isArray(items) ? items : []).filter((it) => isStashableUrl(it?.url))
    const throttled = valid.length > p.throttleThreshold
    const batchSize = throttled ? p.throttleBatchSize : Math.max(1, valid.length)
    const batches = []
    for (let i = 0; i < valid.length; i += batchSize) batches.push(valid.slice(i, i + batchSize))
    return {
      total: valid.length,
      throttled,
      mode: p.openMode,
      batchSize,
      delayMs: throttled ? p.throttleDelayMs : 0,
      batches,
    }
  }

  /** 估算释放内存（按平均每标签 ~115 MB 估算）。 */
  function estimateSavedMemory(tabCount) {
    const mb = Math.max(0, Math.round(Number(tabCount || 0) * 115))
    return {
      mb,
      label: mb >= 1024 ? `~${(mb / 1024).toFixed(1)} GB` : `~${mb} MB`,
    }
  }

  function getTagCounts(state) {
    const base = normalizeState(state)
    const counts = new Map()
    for (const it of base.items) {
      for (const t of it.tags || []) counts.set(t, (counts.get(t) || 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }

  async function loadState() {
    if (typeof api === 'undefined' || !api?.storage?.local) return normalizeState(null)
    const raw = await api.storage.local.get([STORAGE_KEY, 'later'])
    const hadStash = !!raw[STORAGE_KEY]
    const state = normalizeState(raw[STORAGE_KEY], raw.later)
    // 首次从旧版 later 自动迁移时落盘一次
    if (!hadStash && Array.isArray(raw.later) && raw.later.length) {
      await api.storage.local.set({ [STORAGE_KEY]: state })
    }
    return state
  }

  async function saveState(state) {
    const norm = normalizeState(state)
    if (typeof api !== 'undefined' && api?.storage?.local) {
      await api.storage.local.set({ [STORAGE_KEY]: norm })
    }
    return norm
  }

  return {
    SCHEMA_VERSION,
    STORAGE_KEY,
    INBOX_ID,
    DEFAULT_PREFS,
    makeId,
    isStashableUrl,
    canonUrlKey,
    extractHost,
    normalizeTags,
    normalizePrefs,
    normalizeState,
    filterStashableTabs,
    addItems,
    addCategory,
    updateCategory,
    deleteCategory,
    updateItem,
    moveItems,
    reorderItem,
    deleteItems,
    restoreFromTrash,
    purgeTrash,
    markOpened,
    dedupeAll,
    autoGroupByDomain,
    isStaleItem,
    queryItems,
    addSnapshot,
    snapshotToCategory,
    planBatchOpen,
    estimateSavedMemory,
    getTagCounts,
    loadState,
    saveState,
  }
})()
