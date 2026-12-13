// 页面媒体总览 2.0（Media Hub）的纯筛选、去重、分组与多格式链接导出逻辑（无 DOM 依赖，可单元测试）。
// 挂在 globalThis.ccOverviewLogic。
;(() => {
  if (globalThis.ccOverviewLogic) return

  const STRIP_PARAMS = new Set([
    'w',
    'h',
    'width',
    'height',
    'size',
    'quality',
    'q',
    'fmt',
    'format',
    'dpr',
    'resize',
    'x-oss-process',
    'imageview2',
    'auto',
    'fit',
  ])

  function extOfItem(it, extOfUrl) {
    const raw = String(it?.fmt || (typeof extOfUrl === 'function' ? extOfUrl(it?.url || '') : '') || '')
      .toLowerCase()
      .replace(/^\./, '')
    if (raw === 'jpeg') return 'jpg'
    return raw
  }

  function ratioOfItem(it) {
    const w = Number(it?.w) || 0
    const h = Number(it?.h) || 0
    if (w <= 0 || h <= 0) return 'unknown'
    const r = w / h
    if (r >= 2.1) return 'ultra'
    if (r > 1.15) return 'land'
    if (r < 0.87) return 'port'
    return 'sq'
  }

  function domainOfUrl(u) {
    try {
      return new URL(String(u || '')).hostname.replace(/^www\./i, '') || '本地/其他'
    } catch {
      return '本地/其他'
    }
  }

  function dedupKey(u) {
    const s = String(u || '')
    try {
      const url = new URL(s)
      const kept = []
      url.searchParams.forEach((v, k) => {
        if (!STRIP_PARAMS.has(k.toLowerCase())) kept.push([k, v])
      })
      kept.sort((a, b) => a[0].localeCompare(b[0]))
      const q = kept.map(([k, v]) => `${k}=${v}`).join('&')
      const path = url.pathname.replace(/(_\d+x\d+|@\d+x)(?=\.[a-z0-9]+$)/i, '')
      return `${url.origin}${path}${q ? `?${q}` : ''}`
    } catch {
      return s.split('?')[0]
    }
  }

  function filterAndSortItems(items, opts = {}) {
    const list = Array.isArray(items) ? items : []
    const kind = opts.kind || 'all'
    const q = String(opts.query || '').trim().toLowerCase()
    const minSize = Math.max(0, Number(opts.minSize) || 0)
    const formats = Array.isArray(opts.formats)
      ? opts.formats.map((x) => String(x).toLowerCase()).filter(Boolean)
      : opts.formats instanceof Set
        ? [...opts.formats].map((x) => String(x).toLowerCase()).filter(Boolean)
        : []
    const fmtSet = new Set(formats)
    const ratio = opts.ratio || 'all'
    const sort = opts.sort || 'default'
    const dedup = Boolean(opts.dedup)
    const extOfUrl = opts.extOfUrl

    let out = list.filter((it) => {
      if (!it) return false
      if (kind !== 'all') {
        if (kind === 'icon') {
          const ext = extOfItem(it, extOfUrl)
          const isSmall = it.kind === 'image' && Math.max(it.w || 0, it.h || 0) > 0 && Math.max(it.w || 0, it.h || 0) <= 128
          if (ext !== 'svg' && ext !== 'ico' && !isSmall) return false
        } else if (it.kind !== kind) {
          return false
        }
      }
      if (q) {
        const hay = `${it.name || ''} ${it.alt || ''} ${it.url || ''} ${it.fmt || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (it.kind === 'image' && minSize > 0) {
        const big = Math.max(Number(it.w) || 0, Number(it.h) || 0)
        if (big > 0 && big < minSize) return false
      }
      if (fmtSet.size > 0) {
        const ext = extOfItem(it, extOfUrl)
        if (!fmtSet.has(ext)) return false
      }
      if (ratio !== 'all' && it.kind === 'image') {
        const r = ratioOfItem(it)
        if (ratio === 'land') {
          if (r !== 'land' && r !== 'ultra') return false
        } else if (r !== ratio) {
          return false
        }
      }
      return true
    })

    if (dedup) {
      const byKey = new Map()
      const order = []
      for (const it of out) {
        const k = dedupKey(it.url)
        const area = (Number(it.w) || 0) * (Number(it.h) || 0)
        const prev = byKey.get(k)
        if (!prev) {
          const entry = { best: it, area, count: 1 }
          byKey.set(k, entry)
          order.push(entry)
        } else {
          prev.count++
          if (area > prev.area) {
            prev.best = it
            prev.area = area
          }
        }
      }
      out = order.map((e) => (e.count > 1 ? { ...e.best, _variants: e.count } : e.best))
    }

    if (sort === 'res') {
      out = [...out].sort((a, b) => (b.w || 0) * (b.h || 0) - (a.w || 0) * (a.h || 0))
    } else if (sort === 'size') {
      out = [...out].sort((a, b) => (b.bytes || 0) - (a.bytes || 0))
    } else if (sort === 'name') {
      out = [...out].sort((a, b) => String(a.name || a.url || '').localeCompare(String(b.name || b.url || ''), 'zh-CN'))
    }
    return out
  }

  function groupItemsByDomain(items) {
    const map = new Map()
    for (const it of items || []) {
      const dom = domainOfUrl(it?.url)
      if (!map.has(dom)) map.set(dom, [])
      map.get(dom).push(it)
    }
    return [...map.entries()]
      .map(([domain, list]) => ({ domain, items: list }))
      .sort((a, b) => b.items.length - a.items.length)
  }

  function formatLinksExport(items, mode = 'url') {
    const list = Array.isArray(items) ? items : []
    if (mode === 'markdown') {
      return list
        .map((it) => {
          const nm = String(it.name || it.alt || 'media').replace(/[\[\]]/g, '')
          return it.kind === 'image' ? `![${nm}](${it.url})` : `[${nm}](${it.url})`
        })
        .join('\n')
    }
    if (mode === 'html') {
      return list
        .map((it) => {
          const esc = (s) => String(s || '').replace(/"/g, '&quot;').replace(/</g, '&lt;')
          const nm = esc(it.name || it.alt || 'media')
          const u = esc(it.url)
          return it.kind === 'image' ? `<img src="${u}" alt="${nm}" />` : `<a href="${u}">${nm}</a>`
        })
        .join('\n')
    }
    return list.map((it) => it.url).join('\n')
  }

  globalThis.ccOverviewLogic = {
    extOfItem,
    ratioOfItem,
    domainOfUrl,
    dedupKey,
    filterAndSortItems,
    groupItemsByDomain,
    formatLinksExport,
  }
})()
