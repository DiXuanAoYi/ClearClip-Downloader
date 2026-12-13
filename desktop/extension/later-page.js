// 稍后看独立全屏管理页：搜索、标签/站点/状态筛选、编辑备注与标签、批量发送到清影、导出 Markdown/HTML 书签。
;(() => {
  const $ = (id) => document.getElementById(id)
  let list = []
  let editingUrl = ''

  const setMsg = (t, cls = '') => {
    $('msg').textContent = t
    $('msg').className = cls
  }

  function downloadFile(name, text, mime) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: mime }))
    a.download = name
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }

  function fillFacets() {
    const curTag = $('tagSel').value
    const curHost = $('hostSel').value
    const tags = new Map()
    const hosts = new Map()
    for (const x of list) {
      for (const t of cleanLaterTags(x.tags)) tags.set(t, (tags.get(t) || 0) + 1)
      const h = laterHost(x.url)
      if (h) hosts.set(h, (hosts.get(h) || 0) + 1)
    }
    $('tagSel').replaceChildren(new Option('全部标签', ''))
    for (const [t, n] of [...tags.entries()].sort((a, b) => b[1] - a[1])) $('tagSel').append(new Option(`#${t} (${n})`, t))
    $('tagSel').value = tags.has(curTag) ? curTag : ''

    $('hostSel').replaceChildren(new Option('全部站点', ''))
    for (const [h, n] of [...hosts.entries()].sort((a, b) => b[1] - a[1])) $('hostSel').append(new Option(`${h} (${n})`, h))
    $('hostSel').value = hosts.has(curHost) ? curHost : ''
  }

  function filtered() {
    return laterFilter(list, {
      q: $('q').value,
      tag: $('tagSel').value,
      host: $('hostSel').value,
      state: $('state').value,
    })
  }

  function render() {
    fillFacets()
    const items = filtered()
    $('sum').textContent = `共 ${list.length} 条（未看 ${laterUnseen(list)}）`
    $('empty').classList.toggle('hidden', items.length > 0)
    const box = $('list')
    box.replaceChildren()
    for (const x of items) {
      const row = document.createElement('div')
      row.className = `l-item${x.seen ? ' seen' : ''}`
      const body = document.createElement('div')
      body.className = 'l-body'
      const a = document.createElement('a')
      a.className = 'l-title'
      a.href = x.url
      a.target = '_blank'
      a.rel = 'noreferrer'
      a.textContent = x.title || x.url
      a.onclick = async () => {
        if (!x.seen) {
          list = laterSeen(list, x.url, true)
          await saveLater(list)
          render()
        }
      }
      const u = document.createElement('div')
      u.className = 'l-url'
      u.textContent = `${laterHost(x.url)} · ${new Date(x.at || Date.now()).toLocaleDateString()} · ${x.url}`
      body.append(a, u)

      const tags = cleanLaterTags(x.tags)
      if (tags.length) {
        const meta = document.createElement('div')
        meta.className = 'l-meta'
        for (const t of tags) {
          const sp = document.createElement('span')
          sp.className = 'l-tag'
          sp.textContent = `#${t}`
          sp.onclick = () => {
            $('tagSel').value = t
            render()
          }
          meta.append(sp)
        }
        body.append(meta)
      }
      if (x.note) {
        const nt = document.createElement('div')
        nt.className = 'l-note'
        nt.textContent = x.note
        body.append(nt)
      }

      if (editingUrl === x.url) {
        const ed = document.createElement('div')
        ed.className = 'l-edit'
        const tIn = document.createElement('input')
        tIn.placeholder = '标签（逗号或空格分隔）'
        tIn.value = tags.join(', ')
        const nIn = document.createElement('input')
        nIn.placeholder = '备注…'
        nIn.value = x.note || ''
        const sv = document.createElement('button')
        sv.className = 'small'
        sv.textContent = '保存'
        sv.onclick = async () => {
          list = laterUpdateMeta(list, x.url, { tags: tIn.value, note: nIn.value })
          editingUrl = ''
          await saveLater(list)
          render()
        }
        ed.append(tIn, nIn, sv)
        body.append(ed)
      }

      const acts = document.createElement('div')
      acts.className = 'l-acts'
      const editBtn = document.createElement('button')
      editBtn.className = 'sec small'
      editBtn.textContent = editingUrl === x.url ? '取消' : '标签/备注'
      editBtn.onclick = () => {
        editingUrl = editingUrl === x.url ? '' : x.url
        render()
      }
      const seenBtn = document.createElement('button')
      seenBtn.className = 'sec small'
      seenBtn.textContent = x.seen ? '标未看' : '标已看'
      seenBtn.onclick = async () => {
        list = laterSeen(list, x.url, !x.seen)
        await saveLater(list)
        render()
      }
      const sendBtn = document.createElement('button')
      sendBtn.className = 'sec small'
      sendBtn.textContent = '发清影'
      sendBtn.onclick = async () => {
        const r = await api.runtime.sendMessage({ type: 'cc-send-items', items: [{ kind: 'video', url: x.url, name: x.title }] }).catch(() => null)
        setMsg(r?.ok ? `已发送：${x.title || x.url}` : r?.error || '发送失败', r?.ok ? 'ok' : 'err')
      }
      const delBtn = document.createElement('button')
      delBtn.className = 'sec small'
      delBtn.textContent = '删除'
      delBtn.onclick = async () => {
        list = laterRemove(list, x.url)
        await saveLater(list)
        render()
      }
      acts.append(editBtn, seenBtn, sendBtn, delBtn)
      row.append(body, acts)
      box.append(row)
    }
  }

  $('q').oninput = render
  $('state').onchange = render
  $('tagSel').onchange = render
  $('hostSel').onchange = render
  $('clearSeen').onclick = async () => {
    list = list.filter((x) => !x.seen)
    await saveLater(list)
    render()
    setMsg('已清理所有已看条目', 'ok')
  }
  $('expMd').onclick = () => downloadFile(`clearclip-later-${new Date().toISOString().slice(0, 10)}.md`, laterToMarkdown(filtered()), 'text/markdown;charset=utf-8')
  $('expHtml').onclick = () => downloadFile(`clearclip-later-${new Date().toISOString().slice(0, 10)}.html`, laterToBookmarksHtml(filtered()), 'text/html;charset=utf-8')
  $('sendAll').onclick = async () => {
    const items = filtered().slice(0, 100)
    if (!items.length) return setMsg('当前筛选列表为空', 'err')
    setMsg(`正在发送 ${items.length} 条到清影…`)
    const r = await api.runtime.sendMessage({ type: 'cc-send-items', items: items.map((x) => ({ kind: 'video', url: x.url, name: x.title })) }).catch(() => null)
    setMsg(r?.ok ? `已批量发送 ${r.sent || items.length} 条到清影` : r?.error || '发送失败', r?.ok ? 'ok' : 'err')
  }

  ;(async () => {
    list = await getLater()
    render()
  })()
})()
