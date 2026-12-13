// 网页高亮与摘录管理页：按网页分组，支持颜色/标签筛选、个人批注、Text Fragment 定位跳转、单页/全库导出 Markdown 及同步清影摘录。
;(() => {
  const $ = (id) => document.getElementById(id)
  const SEL = globalThis.ccSel
  let all = {}
  let editingId = ''

  const save = () => api.storage.local.set({ hlData: all })
  const setMsg = (t, cls = '') => {
    $('msg').textContent = t
    $('msg').className = cls
  }

  function download(name, text) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    a.download = name
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }

  function cleanTags(raw) {
    const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，\s]+/) : []
    return [...new Set(arr.map((t) => String(t || '').trim().slice(0, 24)).filter(Boolean))].slice(0, 10)
  }

  /** 生成浏览器原生 Text Fragment 跳转链接（#:~:text=...），直接高亮滚到原句。 */
  function fragmentUrl(url, text) {
    try {
      const u = new URL(url)
      const snippet = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 120)
      if (!snippet) return url
      u.hash = `:~:text=${encodeURIComponent(snippet)}`
      return u.href
    } catch {
      return url
    }
  }

  function fillFacets() {
    const curCol = $('colorFilter').value
    const curTag = $('tagFilter').value
    const cols = new Set()
    const tags = new Map()
    for (const list of Object.values(all)) {
      for (const it of list || []) {
        if (it.color) cols.add(it.color)
        for (const t of cleanTags(it.tags)) tags.set(t, (tags.get(t) || 0) + 1)
      }
    }
    $('colorFilter').replaceChildren(new Option('全部颜色', ''))
    for (const c of cols) $('colorFilter').append(new Option(SEL.colorOf(c).name || c, c))
    $('colorFilter').value = cols.has(curCol) ? curCol : ''

    $('tagFilter').replaceChildren(new Option('全部标签', ''))
    for (const [t, n] of [...tags.entries()].sort((a, b) => b[1] - a[1])) $('tagFilter').append(new Option(`#${t} (${n})`, t))
    $('tagFilter').value = tags.has(curTag) ? curTag : ''
  }

  function matchItem(it, g, q, col, tag) {
    if (col && it.color !== col) return false
    if (tag && !cleanTags(it.tags).includes(tag)) return false
    if (q) {
      const hay = `${g.title || ''} ${it.text || ''} ${it.note || ''} ${cleanTags(it.tags).join(' ')}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  }

  function buildGroupMarkdown(g, items) {
    const base = [`# ${g.title || g.url}`, `> 来源：${g.url}`, '']
    for (const it of items) {
      const tgs = cleanTags(it.tags).map((t) => `#${t}`).join(' ')
      base.push(`- ${it.text}${tgs ? ` ${tgs}` : ''}`)
      if (it.note) base.push(`  > 批注：${it.note}`)
    }
    return base.join('\n') + '\n'
  }

  function getFilteredGroups() {
    const q = $('q').value.trim().toLowerCase()
    const col = $('colorFilter').value
    const tag = $('tagFilter').value
    return SEL.groupByPage(all)
      .map((g) => ({ ...g, items: g.list.filter((it) => matchItem(it, g, q, col, tag)) }))
      .filter((g) => g.items.length > 0)
  }

  function render() {
    fillFacets()
    const groups = getFilteredGroups()
    const total = Object.values(all).reduce((n, l) => n + l.length, 0)
    $('sum').textContent = `共 ${total} 条，${Object.keys(all).length} 个网页`
    $('empty').classList.toggle('hidden', groups.length > 0)
    const box = $('list')
    box.replaceChildren()
    for (const g of groups) {
      const pg = document.createElement('div')
      pg.className = 'pg'
      const h3 = document.createElement('h3')
      const a = document.createElement('a')
      a.href = g.url
      a.target = '_blank'
      a.rel = 'noreferrer'
      a.textContent = g.title
      h3.append(a)
      const u = document.createElement('div')
      u.className = 'u'
      u.textContent = g.url
      pg.append(h3, u)
      for (const it of g.items) {
        const row = document.createElement('div')
        row.className = 'it'
        const dot = document.createElement('mark')
        dot.style.background = SEL.colorOf(it.color).bg
        dot.title = SEL.colorOf(it.color).name
        const b = document.createElement('div')
        b.className = 'b'
        const t = document.createElement('div')
        t.className = 't'
        t.textContent = it.text
        b.append(t)

        const tags = cleanTags(it.tags)
        if (tags.length) {
          const tgBox = document.createElement('div')
          tgBox.className = 'tags'
          for (const tg of tags) {
            const sp = document.createElement('span')
            sp.className = 'tag'
            sp.textContent = `#${tg}`
            sp.onclick = () => {
              $('tagFilter').value = tg
              render()
            }
            tgBox.append(sp)
          }
          b.append(tgBox)
        }
        if (it.note) {
          const nt = document.createElement('div')
          nt.className = 'note'
          nt.textContent = `批注：${it.note}`
          b.append(nt)
        }
        if (editingId === it.id) {
          const ed = document.createElement('div')
          ed.className = 'ed'
          const tIn = document.createElement('input')
          tIn.placeholder = '标签（逗号分隔）'
          tIn.value = tags.join(', ')
          const nIn = document.createElement('input')
          nIn.placeholder = '写下你的批注…'
          nIn.value = it.note || ''
          const sv = document.createElement('button')
          sv.className = 'small'
          sv.textContent = '保存'
          sv.onclick = async () => {
            it.tags = cleanTags(tIn.value)
            it.note = nIn.value.trim().slice(0, 1000)
            editingId = ''
            await save()
            render()
          }
          ed.append(tIn, nIn, sv)
          b.append(ed)
        }

        const ac = document.createElement('div')
        ac.className = 'ac'
        const jump = document.createElement('a')
        jump.className = 'lnk'
        jump.href = fragmentUrl(g.url, it.text)
        jump.target = '_blank'
        jump.rel = 'noreferrer'
        jump.textContent = '定位'
        jump.title = '打开原网页并高亮滚动到此段文字'
        const editBtn = document.createElement('button')
        editBtn.className = 'sec small'
        editBtn.textContent = editingId === it.id ? '取消' : '批注'
        editBtn.onclick = () => {
          editingId = editingId === it.id ? '' : it.id
          render()
        }
        const del = document.createElement('button')
        del.className = 'sec small'
        del.textContent = '删除'
        del.onclick = async () => {
          all[g.url] = (all[g.url] || []).filter((x) => x.id !== it.id)
          if (!all[g.url].length) delete all[g.url]
          await save()
          render()
        }
        ac.append(jump, editBtn, del)
        row.append(dot, b, ac)
        pg.append(row)
      }
      const tb = document.createElement('div')
      tb.className = 'tb'
      const exp = document.createElement('button')
      exp.className = 'sec small'
      exp.textContent = '导出 Markdown'
      exp.onclick = () => download(`${g.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '摘录'}.md`, buildGroupMarkdown(g, g.items))
      const cp = document.createElement('button')
      cp.className = 'sec small'
      cp.textContent = '复制 Markdown'
      cp.onclick = () => navigator.clipboard.writeText(buildGroupMarkdown(g, g.items)).then(() => (cp.textContent = '已复制'))
      const syncOne = document.createElement('button')
      syncOne.className = 'sec small'
      syncOne.textContent = '存清影摘录'
      syncOne.onclick = async () => {
        const r = await api.runtime.sendMessage({ type: 'cc-note', text: buildGroupMarkdown(g, g.items) }).catch(() => null)
        setMsg(r?.ok ? '已同步到清影摘录' : r?.error || '同步失败', r?.ok ? 'ok' : 'err')
      }
      const rm = document.createElement('button')
      rm.className = 'sec small'
      rm.textContent = '删除整页高亮'
      rm.onclick = async () => {
        delete all[g.url]
        await save()
        render()
      }
      tb.append(exp, cp, syncOne, rm)
      pg.append(tb)
      box.append(pg)
    }
  }

  $('expAll').onclick = () => {
    const groups = getFilteredGroups()
    if (!groups.length) return setMsg('没有可导出的高亮', 'err')
    const md = groups.map((g) => buildGroupMarkdown(g, g.items)).join('\n\n')
    download(`clearclip-highlights-${new Date().toISOString().slice(0, 10)}.md`, md)
    setMsg(`已导出 ${groups.length} 个网页的高亮`, 'ok')
  }
  $('syncAll').onclick = async () => {
    const groups = getFilteredGroups()
    if (!groups.length) return setMsg('没有可同步的高亮', 'err')
    const md = groups.map((g) => buildGroupMarkdown(g, g.items)).join('\n\n')
    const r = await api.runtime.sendMessage({ type: 'cc-note', text: md }).catch(() => null)
    setMsg(r?.ok ? '已同步到清影摘录' : r?.error || '同步失败', r?.ok ? 'ok' : 'err')
  }

  ;(async () => {
    all = (await api.storage.local.get('hlData')).hlData || {}
    $('q').addEventListener('input', render)
    $('colorFilter').addEventListener('change', render)
    $('tagFilter').addEventListener('change', render)
    render()
  })()
})()
