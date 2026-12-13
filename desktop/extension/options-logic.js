// 全屏设置中心纯逻辑：配置安全导出/导入（自动剔除令牌与密钥）、存储占用分类统计、统一站点规则展平。
// 不依赖浏览器接口，可单元测试。
const ccOptions = (() => {
  const SAFE_CONFIG_KEYS = [
    'features',
    'siteRules',
    'audioCfg',
    'ovNaming',
    'subLayerPrefs',
    'capturePostAction',
    'takeover',
    'noteLimit',
    'transCfg',
    'writeCfg',
    'videoCfg',
    'learnPrefs',
    'shotEngine',
  ]

  const STORAGE_BUCKETS = [
    { id: 'vsumSessions', label: '视频摘要缓存', keys: ['vsumSessions'], cache: true },
    { id: 'subCache', label: '双语字幕缓存', keys: ['subLayerCache'], cache: true },
    { id: 'transCache', label: '网页翻译缓存', keys: ['transCache'], cache: true },
    { id: 'hlData', label: '网页高亮与批注', keys: ['hlData'], cache: false },
    { id: 'tabStash', label: '标签收纳与稍后看', keys: ['tabStash', 'later'], cache: false },
    { id: 'vsumNotes', label: '视频与截图笔记', keys: ['vsumNotes'], cache: false },
    { id: 'transHistory', label: '翻译窗历史', keys: ['transHistory'], cache: true },
  ]

  function sanitizeTransCfg(raw) {
    if (!raw || typeof raw !== 'object') return undefined
    const copy = { ...raw }
    // 剔除所有可能包含 API 密钥的字段
    for (const k of Object.keys(copy)) {
      if (/key|token|secret|auth|pass/i.test(k)) delete copy[k]
    }
    return copy
  }

  /** 生成可安全分享/迁移的配置快照（不含清影令牌、Cookie 与翻译 API 密钥）。 */
  function exportConfigSnapshot(allStorage) {
    const src = allStorage && typeof allStorage === 'object' ? allStorage : {}
    const data = {}
    for (const k of SAFE_CONFIG_KEYS) {
      if (src[k] === undefined) continue
      data[k] = k === 'transCfg' ? sanitizeTransCfg(src[k]) : src[k]
    }
    return {
      app: 'ClearClip-Extension',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      data,
    }
  }

  /** 校验并提取待导入的配置键值（仅白名单内的安全配置项）。 */
  function validateImportSnapshot(raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: '配置文件格式无效（不是 JSON 对象）' }
    const payload = raw.data && typeof raw.data === 'object' ? raw.data : raw
    const patch = {}
    let count = 0
    for (const k of SAFE_CONFIG_KEYS) {
      if (payload[k] === undefined) continue
      patch[k] = k === 'transCfg' ? sanitizeTransCfg(payload[k]) : payload[k]
      count++
    }
    if (!count) return { ok: false, error: '文件里没有可识别的清影扩展配置项' }
    return { ok: true, patch, count }
  }

  function byteLen(v) {
    try {
      return new TextEncoder().encode(JSON.stringify(v)).length
    } catch {
      return 0
    }
  }

  function fmtBytes(n) {
    if (n >= 1048576) return `${(n / 1048576).toFixed(2)} MB`
    if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
    return `${n} B`
  }

  /** 按功能模块统计 storage.local 空间占用。 */
  function summarizeStorage(allStorage) {
    const src = allStorage && typeof allStorage === 'object' ? allStorage : {}
    const known = new Set()
    const buckets = STORAGE_BUCKETS.map((b) => {
      let bytes = 0
      for (const k of b.keys) {
        known.add(k)
        if (src[k] !== undefined) bytes += byteLen(src[k])
      }
      return { ...b, bytes }
    })
    let otherBytes = 0
    for (const [k, v] of Object.entries(src)) {
      if (!known.has(k)) otherBytes += byteLen(v)
    }
    buckets.push({ id: 'other', label: '设置与其他数据', keys: [], cache: false, bytes: otherBytes })
    const total = buckets.reduce((a, b) => a + b.bytes, 0)
    return { total, buckets }
  }

  /** 把分散在 siteRules.off / siteRules.on 和 audioCfg.sitePresets 里的站点规则汇总成按域名索引的表格数据。 */
  function flattenSiteRules(siteRules, audioCfg) {
    const map = new Map()
    const ensure = (host) => {
      const h = String(host || '').trim().toLowerCase()
      if (!h) return null
      if (!map.has(h)) map.set(h, { host: h, off: [], on: [], audioPreset: '' })
      return map.get(h)
    }
    const r = siteRules && typeof siteRules === 'object' ? siteRules : {}
    for (const [feat, list] of Object.entries(r.off || {})) {
      for (const h of Array.isArray(list) ? list : []) {
        const row = ensure(h)
        if (row && !row.off.includes(feat)) row.off.push(feat)
      }
    }
    for (const [feat, list] of Object.entries(r.on || {})) {
      for (const h of Array.isArray(list) ? list : []) {
        const row = ensure(h)
        if (row && !row.on.includes(feat)) row.on.push(feat)
      }
    }
    for (const h of Array.isArray(r.unlockOn) ? r.unlockOn : []) {
      const row = ensure(h)
      if (row && !row.on.includes('unlock')) row.on.push('unlock')
    }
    for (const [h, pid] of Object.entries(audioCfg?.sitePresets || {})) {
      const row = ensure(h)
      if (row) row.audioPreset = String(pid || '')
    }
    return [...map.values()].sort((a, b) => a.host.localeCompare(b.host))
  }

  return { SAFE_CONFIG_KEYS, STORAGE_BUCKETS, exportConfigSnapshot, validateImportSnapshot, summarizeStorage, flattenSiteRules, fmtBytes }
})()
globalThis.ccOptions = ccOptions
