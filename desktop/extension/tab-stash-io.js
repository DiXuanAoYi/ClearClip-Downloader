// 标签收纳多格式文本导入导出：Markdown / OneTab 纯文本 / JSON / Netscape 书签 HTML / 本地目录落盘文件生成。
// 纯函数，无 DOM 依赖，可单元测试。依赖 tab-stash-logic.js（可选，缺失时自带轻量兜底）。

const ccTabStashIO = (() => {
  const escHtml = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')

  const unescHtml = (s) =>
    String(s || '')
      .replace(/&quot;/g, '"')
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&amp;/g, '&')

  const escMdTitle = (s) => String(s || '').replace(/[\r\n]+/g, ' ').replace(/([\[\]])/g, '\\$1').trim()

  function safeFileName(name, fallback = 'category') {
    const cleaned = String(name || '')
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48)
    return cleaned || fallback
  }

  function formatDate(ts = Date.now()) {
    const d = new Date(ts)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  /** 导出为结构化 Markdown（按分类分组，包含标签与备注）。 */
  function toMarkdown(state, opts = {}) {
    const items = opts.items || state.items || []
    const cats = state.categories || []
    const byCat = new Map()
    for (const c of cats) byCat.set(c.id, [])
    for (const it of items) {
      const list = byCat.get(it.catId) || byCat.get('inbox') || []
      list.push(it)
      byCat.set(it.catId, list)
    }

    const lines = [`# ${opts.title || '清影标签收纳导出'} (${formatDate(opts.now)})`, '']
    for (const c of cats) {
      const group = byCat.get(c.id) || []
      if (!group.length) continue
      lines.push(`## ${c.icon || '📁'} ${c.name} (${group.length})`)
      for (const it of group) {
        const title = escMdTitle(it.title || it.url)
        const tags = Array.isArray(it.tags) && it.tags.length ? ' ' + it.tags.map((t) => `\`#${t}\``).join(' ') : ''
        lines.push(`- [${title}](${it.url})${tags}`)
        if (it.note) lines.push(`  > 备注：${String(it.note).replace(/\r?\n/g, ' ')}`)
      }
      lines.push('')
    }
    return lines.join('\n').trim() + '\n'
  }

  /** 导出为 OneTab 兼容纯文本（每行 `URL | 标题`）。 */
  function toOneTabText(items) {
    return (Array.isArray(items) ? items : [])
      .map((it) => `${it.url} | ${String(it.title || it.url).replace(/[\r\n]+/g, ' ').trim()}`)
      .join('\n')
  }

  /** 导出为完整 JSON 备份。 */
  function toJson(state, opts = {}) {
    const payload = {
      schemaVersion: state.schemaVersion || 1,
      exportedAt: new Date(opts.now || Date.now()).toISOString(),
      categories: state.categories || [],
      items: opts.items || state.items || [],
    }
    return JSON.stringify(payload, null, 2)
  }

  /** 导出为标准 Netscape 书签 HTML（可直接导入 Chrome / Edge / Firefox 书签）。 */
  function toBookmarkHtml(state, opts = {}) {
    const items = opts.items || state.items || []
    const cats = state.categories || []
    const byCat = new Map()
    for (const it of items) {
      if (!byCat.has(it.catId)) byCat.set(it.catId, [])
      byCat.get(it.catId).push(it)
    }

    const lines = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>ClearClip Tab Stash</TITLE>',
      '<H1>清影标签收纳</H1>',
      '<DL><p>',
    ]
    for (const c of cats) {
      const group = byCat.get(c.id) || []
      if (!group.length) continue
      lines.push(`  <DT><H3>${escHtml(c.name)}</H3>`)
      lines.push('  <DL><p>')
      for (const it of group) {
        const addDate = Math.floor((it.createdAt || Date.now()) / 1000)
        lines.push(`    <DT><A HREF="${escHtml(it.url)}" ADD_DATE="${addDate}">${escHtml(it.title || it.url)}</A>`)
      }
      lines.push('  </DL><p>')
    }
    lines.push('</DL><p>')
    return lines.join('\n') + '\n'
  }

  /** 生成本地文件夹实时同步要写入的文件映射（文件名 → 文本内容）。 */
  function toFolderFiles(state, now = Date.now()) {
    const files = {}
    files['index.json'] = toJson(state, { now })
    const cats = state.categories || []
    cats.forEach((c, idx) => {
      const group = (state.items || []).filter((it) => it.catId === c.id)
      const prefix = String(idx + 1).padStart(2, '0')
      const fname = `${prefix}-${safeFileName(c.name, c.id)}.md`
      const lines = [`# ${c.icon || '📁'} ${c.name}`, '', `> 更新时间：${formatDate(now)} · 共 ${group.length} 条`, '']
      for (const it of group) {
        const tags = Array.isArray(it.tags) && it.tags.length ? ' ' + it.tags.map((t) => `\`#${t}\``).join(' ') : ''
        lines.push(`- [${escMdTitle(it.title || it.url)}](${it.url})${tags}`)
        if (it.note) lines.push(`  > 备注：${String(it.note).replace(/\r?\n/g, ' ')}`)
      }
      files[fname] = lines.join('\n').trim() + '\n'
    })
    return files
  }

  /** 自动识别导入文本格式。 */
  function detectFormat(text) {
    const s = String(text || '').trim()
    if (!s) return 'unknown'
    if (s.startsWith('{') || s.startsWith('[')) {
      try {
        JSON.parse(s)
        return 'json'
      } catch {
        // fall through
      }
    }
    if (/NETSCAPE-Bookmark-file/i.test(s) || /<A\s+[^>]*HREF=/i.test(s)) return 'html'
    if (/^\s*-\s+\[.+?\]\(https?:\/\/[^\s)]+\)/m.test(s)) return 'markdown'
    if (/^https?:\/\/\S+\s*\|\s*.+/m.test(s)) return 'onetab'
    if (/https?:\/\/\S+/i.test(s)) return 'urls'
    return 'unknown'
  }

  /** 自动解析多种格式文本，返回统一结构 `{ format, categories, items }`。 */
  function parseImport(text) {
    const format = detectFormat(text)
    const s = String(text || '').trim()
    if (format === 'unknown') return { format, categories: [], items: [] }

    if (format === 'json') {
      const data = JSON.parse(s)
      if (Array.isArray(data)) {
        return {
          format,
          categories: [],
          items: data.filter((x) => x && /^https?:\/\//i.test(x.url || '')).map((x) => ({
            url: x.url,
            title: x.title || x.url,
            tags: x.tags || [],
            note: x.note || '',
            catName: x.catName || '',
            catId: x.catId || '',
            createdAt: x.createdAt || x.at,
          })),
        }
      }
      const cats = Array.isArray(data.categories) ? data.categories : []
      const catNameById = new Map(cats.map((c) => [c.id, c.name]))
      const items = (Array.isArray(data.items) ? data.items : [])
        .filter((x) => x && /^https?:\/\//i.test(x.url || ''))
        .map((x) => ({
          url: x.url,
          title: x.title || x.url,
          tags: x.tags || [],
          note: x.note || '',
          catId: x.catId || '',
          catName: catNameById.get(x.catId) || '',
          createdAt: x.createdAt || x.at,
        }))
      return { format, categories: cats, items }
    }

    if (format === 'html') {
      const items = []
      const lines = s.split(/\r?\n/)
      let curCat = ''
      for (const line of lines) {
        const h3 = line.match(/<H3[^>]*>(.*?)<\/H3>/i)
        if (h3) {
          curCat = unescHtml(h3[1]).trim()
          continue
        }
        const a = line.match(/<A\s+[^>]*HREF="([^"]+)"[^>]*>(.*?)<\/A>/i)
        if (a && /^https?:\/\//i.test(a[1])) {
          items.push({ url: unescHtml(a[1]).trim(), title: unescHtml(a[2]).trim() || a[1], catName: curCat })
        }
      }
      return { format, categories: [], items }
    }

    if (format === 'markdown') {
      const items = []
      let curCat = ''
      for (const rawLine of s.split(/\r?\n/)) {
        const line = rawLine.trim()
        const h2 = line.match(/^##\s+(?:[^\w\u4e00-\u9fa5]*\s*)?(.+?)(?:\s*\(\d+\))?$/)
        if (h2) {
          curCat = h2[1].trim()
          continue
        }
        const m = line.match(/^[-*]\s+\[(.+?)\]\((https?:\/\/[^\s)]+)\)(.*)$/)
        if (m) {
          const title = m[1].replace(/\\([\[\]])/g, '$1').trim()
          const url = m[2].trim()
          const rest = m[3] || ''
          const tags = [...rest.matchAll(/`#([^`]+)`/g)].map((x) => x[1].trim())
          items.push({ url, title, tags, note: '', catName: curCat })
          continue
        }
        const noteM = line.match(/^>\s*(?:备注[：:]\s*)?(.+)$/)
        if (noteM && items.length && !items[items.length - 1].note) {
          items[items.length - 1].note = noteM[1].trim()
        }
      }
      return { format, categories: [], items }
    }

    if (format === 'onetab') {
      const items = []
      for (const rawLine of s.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) continue
        const m = line.match(/^(https?:\/\/\S+?)(?:\s*\|\s*(.*))?$/)
        if (m) items.push({ url: m[1].trim(), title: (m[2] || '').trim() || m[1].trim() })
      }
      return { format, categories: [], items }
    }

    // 兜底：批量 URL 列表
    const urls = [...s.matchAll(/https?:\/\/[^\s<>"')]+/gi)].map((m) => m[0])
    const unique = [...new Set(urls)]
    return { format: 'urls', categories: [], items: unique.map((url) => ({ url, title: url })) }
  }

  return {
    safeFileName,
    toMarkdown,
    toOneTabText,
    toJson,
    toBookmarkHtml,
    toFolderFiles,
    detectFormat,
    parseImport,
  }
})()
