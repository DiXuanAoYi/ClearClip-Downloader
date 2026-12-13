// 清影 · 标签收纳全屏工作台主逻辑（tabs.html）。
// 依赖：shared.js, clean-link.js, tab-stash-logic.js, tab-stash-io.js, tabs-fs.js。

(() => {
  const $ = (id) => document.getElementById(id)

  let state = ccTabStash.normalizeState(null)
  let activeView = 'all' // 'all' | 'stale' | 'snapshots' | 'trash' | 'category'
  let activeCatId = ''
  let activeTag = ''
  let searchQ = ''
  let openFilter = 'all' // 'all' | 'open' | 'closed'
  let openTabMap = new Map() // canonUrlKey -> { id, windowId, url }
  let openRefreshTimer = null
  let activeFmt = 'md'
  let editingId = ''
  const selectedIds = new Set()
  let dragItemId = ''
  let toastTimer = null

  function toast(text) {
    const el = $('toast')
    el.textContent = text
    el.classList.remove('hidden')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800)
  }

  function relTime(ts) {
    if (!ts) return ''
    const diff = Math.max(0, Date.now() - ts)
    const min = Math.floor(diff / 60000)
    if (min < 1) return '刚刚'
    if (min < 60) return `${min} 分钟前`
    const hr = Math.floor(min / 60)
    if (hr < 24) return `${hr} 小时前`
    const d = Math.floor(hr / 24)
    return `${d} 天前`
  }

  async function sendBg(payload) {
    const r = await api.runtime.sendMessage({ type: 'cc-tabstash', ...payload }).catch((e) => ({ ok: false, error: e.message }))
    if (!r?.ok) throw new Error(r?.error || '操作未完成')
    return r
  }

  async function persist(nextState, msgText = '') {
    state = await ccTabStash.saveState(nextState)
    renderAll()
    if (msgText) toast(msgText)
    if (state.prefs.syncDirEnabled && ccTabStashFS.supported()) {
      ccTabStashFS.syncToDirectory(state, false).then(() => updateFsUi()).catch(() => {})
    }
  }

  async function refreshOpenTabs() {
    const next = new Map()
    try {
      const tabs = await api.tabs.query({})
      for (const t of tabs || []) {
        if (!t?.url || !ccTabStash.isStashableUrl(t.url)) continue
        const info = { id: t.id, windowId: t.windowId, url: t.url }
        const k1 = ccTabStash.canonUrlKey(t.url)
        if (k1 && !next.has(k1)) next.set(k1, info)
        if (typeof cleanUrl === 'function') {
          try {
            const k2 = ccTabStash.canonUrlKey(cleanUrl(t.url).url)
            if (k2 && !next.has(k2)) next.set(k2, info)
          } catch {}
        }
      }
    } catch {}
    openTabMap = next
  }

  function scheduleRefreshOpenTabs() {
    clearTimeout(openRefreshTimer)
    openRefreshTimer = setTimeout(async () => {
      await refreshOpenTabs()
      renderTopStats()
      renderList()
    }, 150)
  }

  async function focusOrOpenItem(it) {
    const openTab = openTabMap.get(it.key)
    if (openTab) {
      try {
        await api.tabs.update(openTab.id, { active: true })
        if (openTab.windowId != null) await api.windows?.update(openTab.windowId, { focused: true }).catch(() => {})
        return true
      } catch {
        // 标签可能刚被关闭，回退到新建
        await refreshOpenTabs()
      }
    }
    await api.tabs.create({ url: it.url })
    return false
  }

  function getVisibleItems() {
    if (activeView === 'snapshots') return []
    return ccTabStash.queryItems(state, {
      view: activeView,
      catId: activeCatId,
      tag: activeTag,
      q: searchQ,
      openFilter: activeView === 'trash' ? 'all' : openFilter,
      openKeys: new Set(openTabMap.keys()),
    })
  }

  function renderTopStats() {
    const total = state.items.length
    const openCount = state.items.filter((it) => openTabMap.has(it.key)).length
    $('statTotal').textContent = total
    if ($('statOpen')) $('statOpen').textContent = openCount
    $('statRam').textContent = ccTabStash.estimateSavedMemory(total).label
    $('staleDaysLbl').textContent = state.prefs.staleDays
    $('cntAll').textContent = total
    $('cntStale').textContent = ccTabStash.queryItems(state, { view: 'stale' }).length
    $('cntSnaps').textContent = state.snapshots.length
    $('cntTrash').textContent = state.trash.length
  }

  function renderSidebar() {
    document.querySelectorAll('.ts-side .ts-nav-btn[data-view]').forEach((b) => {
      b.classList.toggle('on', b.dataset.view === activeView)
    })

    const catBox = $('catList')
    catBox.innerHTML = ''
    for (const c of state.categories) {
      const cnt = state.items.filter((x) => x.catId === c.id).length
      const row = document.createElement('div')
      row.className = 'ts-cat-row'
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'ts-nav-btn' + (activeView === 'category' && activeCatId === c.id ? ' on' : '')
      const label = document.createElement('span')
      label.textContent = `${c.icon || '📁'} ${c.name}`
      const badge = document.createElement('b')
      badge.textContent = cnt
      btn.append(label, badge)
      btn.onclick = () => {
        activeView = 'category'
        activeCatId = c.id
        selectedIds.clear()
        renderAll()
      }

      // 支持拖拽卡片到左侧分类直接移动
      btn.ondragover = (e) => {
        if (!dragItemId) return
        e.preventDefault()
        btn.classList.add('drag-over')
      }
      btn.ondragleave = () => btn.classList.remove('drag-over')
      btn.ondrop = async (e) => {
        e.preventDefault()
        btn.classList.remove('drag-over')
        if (!dragItemId) return
        const ids = selectedIds.has(dragItemId) ? [...selectedIds] : [dragItemId]
        dragItemId = ''
        await persist(ccTabStash.moveItems(state, ids, c.id), `已移动 ${ids.length} 项到「${c.name}」`)
      }

      row.append(btn)
      if (!c.builtIn) {
        const del = document.createElement('button')
        del.type = 'button'
        del.className = 'ts-cat-del'
        del.title = '删除分类（里面的标签会安全移回收集箱）'
        del.textContent = '×'
        del.onclick = async () => {
          if (!confirm(`确定删除分类「${c.name}」？里面的标签会安全移回“稍后看 / 收集箱”。`)) return
          if (activeView === 'category' && activeCatId === c.id) {
            activeView = 'all'
            activeCatId = ''
          }
          await persist(ccTabStash.deleteCategory(state, c.id), `已删除分类「${c.name}」`)
        }
        row.append(del)
      }
      catBox.append(row)
    }

    // 批量移动下拉框同步
    const moveSel = $('batchMoveSel')
    moveSel.innerHTML = '<option value="">移动到分类…</option>'
    for (const c of state.categories) {
      const opt = document.createElement('option')
      opt.value = c.id
      opt.textContent = `${c.icon || '📁'} ${c.name}`
      moveSel.append(opt)
    }

    // 标签云
    const tagBox = $('tagCloud')
    tagBox.innerHTML = ''
    const tags = ccTabStash.getTagCounts(state)
    $('btnClearTag').classList.toggle('hidden', !activeTag)
    if (!tags.length) {
      const empty = document.createElement('span')
      empty.className = 'mute'
      empty.style.fontSize = '11.5px'
      empty.textContent = '暂无标签（编辑条目可添加）'
      tagBox.append(empty)
    } else {
      for (const [tag, count] of tags) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'ts-tag-btn' + (activeTag === tag ? ' on' : '')
        b.textContent = `#${tag} ${count}`
        b.onclick = () => {
          activeTag = activeTag === tag ? '' : tag
          selectedIds.clear()
          renderAll()
        }
        tagBox.append(b)
      }
    }

    // 偏好设置同步
    $('prefClose').checked = state.prefs.closeAfterStash
    $('prefSkipPin').checked = state.prefs.skipPinned
    $('prefSkipAud').checked = state.prefs.skipAudible
    $('prefStaleDays').value = state.prefs.staleDays
    $('prefSnapMin').value = state.prefs.autoSnapshotMinutes
    $('prefThrottle').value = state.prefs.throttleThreshold
    $('openModeSel').value = state.prefs.openMode
    $('burnAfterOpen').checked = state.prefs.burnAfterOpen
    $('prefAutoSyncDir').checked = state.prefs.syncDirEnabled
  }

  function renderSnapshots() {
    const box = $('itemList')
    box.innerHTML = ''
    $('batchBar').classList.add('hidden')
    if (!state.snapshots.length) {
      box.innerHTML = '<div class="ts-empty">还没有窗口快照。点右上角“存窗口快照”或开启自动快照，即可防崩溃/防误关。</div>'
      return
    }
    const reasonText = { auto: '自动快照', manual: '手动快照', beforeStash: '收起前备份' }
    for (const s of state.snapshots) {
      const card = document.createElement('div')
      card.className = 'ts-item'
      const body = document.createElement('div')
      body.className = 'ts-item-body'
      const titleRow = document.createElement('div')
      titleRow.className = 'ts-item-title-row'
      const b = document.createElement('b')
      b.textContent = `🛡️ ${new Date(s.at).toLocaleString()}（${reasonText[s.reason] || '快照'}）`
      const badge = document.createElement('span')
      badge.className = 'tag'
      badge.textContent = `${s.winCount} 窗口 · ${s.tabs.length} 标签`
      titleRow.append(b, badge)
      const preview = document.createElement('div')
      preview.className = 'mute'
      preview.style.fontSize = '12px'
      preview.textContent = s.tabs.slice(0, 4).map((t) => t.title || t.url).join('  ·  ') + (s.tabs.length > 4 ? ` … 等 ${s.tabs.length} 页` : '')
      body.append(titleRow, preview)

      const acts = document.createElement('div')
      acts.className = 'ts-item-acts'
      const openBtn = document.createElement('button')
      openBtn.className = 'small'
      openBtn.textContent = '整窗恢复'
      openBtn.onclick = async () => {
        try {
          const r = await sendBg({ op: 'batch-open', items: s.tabs, mode: 'newwin', groupTitle: '快照恢复' })
          toast(`已在新窗口恢复 ${r.opened} 个标签${r.throttled ? '（分批节流加载）' : ''}`)
        } catch (e) {
          toast(e.message)
        }
      }
      const saveBtn = document.createElement('button')
      saveBtn.className = 'sec small'
      saveBtn.textContent = '转为永久分类'
      saveBtn.onclick = async () => {
        const res = ccTabStash.snapshotToCategory(state, s.id)
        if (res.category) {
          activeView = 'category'
          activeCatId = res.category.id
          await persist(res.state, `已保存为分类「${res.category.name}」（${res.added} 页）`)
        }
      }
      acts.append(openBtn, saveBtn)
      card.append(body, acts)
      box.append(card)
    }
  }

  function renderList() {
    if (activeView === 'snapshots') return renderSnapshots()
    $('batchBar').classList.remove('hidden')
    const isTrash = activeView === 'trash'
    $('normalBatchActs').classList.toggle('hidden', isTrash)
    $('trashBatchActs').classList.toggle('hidden', !isTrash)

    const list = getVisibleItems()
    const visibleIdSet = new Set(list.map((x) => x.id))
    for (const id of [...selectedIds]) if (!visibleIdSet.has(id)) selectedIds.delete(id)

    $('selAll').checked = list.length > 0 && selectedIds.size === list.length
    $('selSummary').textContent = selectedIds.size ? `已选 ${selectedIds.size} / ${list.length} 项` : `共 ${list.length} 项`
    $('btnBatchOpen').textContent = selectedIds.size ? `▶ 批量打开 (已选 ${selectedIds.size} 页)` : `▶ 批量打开 (${list.length} 页)`
    $('btnBatchOpen').disabled = list.length === 0

    const box = $('itemList')
    box.innerHTML = ''
    if (!list.length) {
      box.innerHTML = `<div class="ts-empty">${isTrash ? '回收站是空的。' : '当前筛选条件下没有标签页。点击右上角「+ 收起当前窗口」开始收纳。'}</div>`
      return
    }

    const catById = new Map(state.categories.map((c) => [c.id, c]))
    for (const it of list) {
      const openTab = !isTrash ? openTabMap.get(it.key) : null
      const card = document.createElement('div')
      card.className = 'ts-item' + (selectedIds.has(it.id) ? ' selected' : '') + (openTab ? ' is-open' : '')
      card.draggable = !isTrash

      if (!isTrash) {
        card.ondragstart = () => {
          dragItemId = it.id
          card.classList.add('dragging')
        }
        card.ondragend = () => {
          dragItemId = ''
          card.classList.remove('dragging')
          document.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'))
        }
        card.ondragover = (e) => {
          if (!dragItemId || dragItemId === it.id) return
          e.preventDefault()
          card.classList.add('drag-over')
        }
        card.ondragleave = () => card.classList.remove('drag-over')
        card.ondrop = async (e) => {
          e.preventDefault()
          card.classList.remove('drag-over')
          if (!dragItemId || dragItemId === it.id) return
          const from = dragItemId
          dragItemId = ''
          await persist(ccTabStash.reorderItem(state, from, it.id))
        }
      }

      const chk = document.createElement('input')
      chk.type = 'checkbox'
      chk.checked = selectedIds.has(it.id)
      chk.style.marginTop = '5px'
      chk.onchange = () => {
        if (chk.checked) selectedIds.add(it.id)
        else selectedIds.delete(it.id)
        renderList()
      }

      const fav = document.createElement('div')
      fav.className = 'ts-fav'
      if (it.favIconUrl && /^https?:\/\//i.test(it.favIconUrl)) {
        const img = document.createElement('img')
        img.src = it.favIconUrl
        img.alt = ''
        img.onerror = () => { fav.textContent = (it.host || '?')[0].toUpperCase() }
        fav.append(img)
      } else {
        fav.textContent = (it.host || '?')[0].toUpperCase()
      }

      const body = document.createElement('div')
      body.className = 'ts-item-body'
      const titleRow = document.createElement('div')
      titleRow.className = 'ts-item-title-row'
      const link = document.createElement('a')
      link.className = 'ts-item-link'
      link.href = it.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = it.title || it.url
      link.onclick = async (e) => {
        if (!isTrash && openTab) {
          e.preventDefault()
          await focusOrOpenItem(it)
          await persist(ccTabStash.markOpened(state, [it.id], { burnAfterOpen: state.prefs.burnAfterOpen }))
          return
        }
        if (!isTrash) {
          await persist(ccTabStash.markOpened(state, [it.id], { burnAfterOpen: state.prefs.burnAfterOpen }))
        }
      }
      titleRow.append(link)
      if (openTab) {
        const openTag = document.createElement('span')
        openTag.className = 'ts-badge-open'
        openTag.textContent = '● 已打开'
        titleRow.append(openTag)
      }
      if (!isTrash && ccTabStash.isStaleItem(it, state.prefs.staleDays)) {
        const staleTag = document.createElement('span')
        staleTag.className = 'tag hot'
        staleTag.textContent = '积灰提醒'
        titleRow.append(staleTag)
      }
      if (it.tabGroup) {
        const grpTag = document.createElement('span')
        grpTag.className = 'tag'
        grpTag.textContent = `组: ${it.tabGroup}`
        titleRow.append(grpTag)
      }

      const meta = document.createElement('div')
      meta.className = 'ts-item-meta'
      const cat = catById.get(it.catId) || state.categories[0]
      const hostSpan = document.createElement('span')
      hostSpan.className = 'mono'
      hostSpan.textContent = it.host || it.url
      const catSpan = document.createElement('span')
      catSpan.textContent = `· ${cat.icon || '📁'} ${cat.name}`
      const timeSpan = document.createElement('span')
      timeSpan.textContent = `· ${relTime(isTrash ? it.deletedAt : it.updatedAt || it.createdAt)}`
      meta.append(hostSpan, catSpan, timeSpan)
      for (const t of it.tags || []) {
        const tg = document.createElement('span')
        tg.className = 'tag'
        tg.textContent = `#${t}`
        meta.append(tg)
      }

      body.append(titleRow, meta)
      if (it.note) {
        const noteEl = document.createElement('div')
        noteEl.className = 'ts-item-note'
        noteEl.textContent = `📝 ${it.note}`
        body.append(noteEl)
      }

      const acts = document.createElement('div')
      acts.className = 'ts-item-acts'
      if (isTrash) {
        const restoreBtn = document.createElement('button')
        restoreBtn.className = 'sec small'
        restoreBtn.textContent = '恢复'
        restoreBtn.onclick = () => persist(ccTabStash.restoreFromTrash(state, [it.id]), '已恢复到原分类')
        const purgeBtn = document.createElement('button')
        purgeBtn.className = 'sec small'
        purgeBtn.textContent = '彻底删除'
        purgeBtn.onclick = () => persist(ccTabStash.purgeTrash(state, [it.id]), '已彻底删除')
        acts.append(restoreBtn, purgeBtn)
      } else {
        const openBtn = document.createElement('button')
        openBtn.className = 'sec small'
        openBtn.textContent = '打开'
        if (openTab) openBtn.title = '切换到已打开的标签页'
        openBtn.onclick = async () => {
          await focusOrOpenItem(it)
          await persist(ccTabStash.markOpened(state, [it.id], { burnAfterOpen: state.prefs.burnAfterOpen }))
        }
        const editBtn = document.createElement('button')
        editBtn.className = 'sec small'
        editBtn.textContent = '编辑'
        editBtn.onclick = () => openEditModal(it)
        const delBtn = document.createElement('button')
        delBtn.className = 'sec small'
        delBtn.textContent = '删除'
        delBtn.onclick = () => persist(ccTabStash.deleteItems(state, [it.id]), '已移入回收站')
        acts.append(openBtn, editBtn, delBtn)
      }

      card.append(chk, fav, body, acts)
      box.append(card)
    }
  }

  function renderAll() {
    renderTopStats()
    renderSidebar()
    renderList()
    if (!$('ioModal').classList.contains('hidden')) renderExportPreview()
  }

  // ---------- 导出 / 导入 / 本地目录同步 ----------

  function currentExportPayload() {
    const ext = { md: 'md', txt: 'txt', json: 'json', html: 'html' }[activeFmt] || 'md'
    const mime = { md: 'text/markdown', txt: 'text/plain', json: 'application/json', html: 'text/html' }[activeFmt] || 'text/plain'
    let content = ''
    if (activeFmt === 'md') content = ccTabStashIO.toMarkdown(state)
    else if (activeFmt === 'txt') content = ccTabStashIO.toOneTabText(state.items)
    else if (activeFmt === 'json') content = ccTabStashIO.toJson(state)
    else content = ccTabStashIO.toBookmarkHtml(state)
    return { content, ext, mime }
  }

  function renderExportPreview() {
    const { content } = currentExportPayload()
    $('exportPreview').textContent = content
    $('exportMeta').textContent = `共 ${state.items.length} 条记录 · ${content.length.toLocaleString()} 字符`
  }

  async function updateFsUi() {
    const supported = ccTabStashFS.supported()
    $('fsSyncCard').classList.toggle('hidden', !supported)
    $('syncPill').classList.toggle('hidden', !supported)
    if (!supported) return
    const h = await ccTabStashFS.getHandle()
    if (h) {
      const granted = await ccTabStashFS.ensurePermission(h, false)
      $('fsStatusBadge').textContent = granted ? '已同步就绪' : '待重新授权'
      $('fsStatusBadge').className = granted ? 'tag hot' : 'tag'
      $('fsDirName').textContent = `已绑定目录：${h.name}/`
      $('btnSyncNow').disabled = false
      $('btnUnbindDir').classList.remove('hidden')
      $('syncPill').textContent = `📁 ${h.name}/`
    } else {
      $('fsStatusBadge').textContent = '未绑定'
      $('fsStatusBadge').className = 'tag'
      $('fsDirName').textContent = '尚未选择目录'
      $('btnSyncNow').disabled = true
      $('btnUnbindDir').classList.add('hidden')
      $('syncPill').textContent = '📁 本地目录：未绑定'
    }
  }

  function openEditModal(it) {
    editingId = it.id
    $('editTitle').value = it.title
    $('editTags').value = (it.tags || []).join(' ')
    $('editNote').value = it.note || ''
    const sel = $('editCat')
    sel.innerHTML = ''
    for (const c of state.categories) {
      const opt = document.createElement('option')
      opt.value = c.id
      opt.textContent = `${c.icon || '📁'} ${c.name}`
      sel.append(opt)
    }
    sel.value = it.catId
    $('editModal').classList.remove('hidden')
  }

  // ---------- 事件绑定 ----------

  document.querySelectorAll('.ts-side .ts-nav-btn[data-view]').forEach((b) => {
    b.onclick = () => {
      activeView = b.dataset.view
      activeCatId = ''
      selectedIds.clear()
      renderAll()
    }
  })

  $('btnClearTag').onclick = () => { activeTag = ''; renderAll() }
  $('searchInput').oninput = (e) => { searchQ = e.target.value; renderList() }
  document.querySelectorAll('#openFilterGroup button[data-open]').forEach((btn) => {
    btn.onclick = () => {
      openFilter = btn.dataset.open || 'all'
      document.querySelectorAll('#openFilterGroup button[data-open]').forEach((b) => b.classList.toggle('on', b === btn))
      selectedIds.clear()
      renderList()
    }
  })

  $('btnNewCat').onclick = async () => {
    const name = prompt('请输入新分类名称：')
    if (!name || !name.trim()) return
    const r = ccTabStash.addCategory(state, { name: name.trim(), icon: '📁' })
    if (r.category) {
      activeView = 'category'
      activeCatId = r.category.id
      await persist(r.state, `已新建分类「${r.category.name}」`)
    }
  }

  $('btnStashWin').onclick = async () => {
    try {
      const targetCat = activeView === 'category' && activeCatId ? activeCatId : ccTabStash.INBOX_ID
      const r = await sendBg({ op: 'stash', scope: 'window', catId: targetCat })
      if (r.empty) return toast('当前窗口没有可收起的网页（已自动跳过系统页、固定页和播音页）')
      state = await ccTabStash.loadState()
      renderAll()
      toast(`已收起 ${r.added + r.merged} 页，关闭 ${r.closed} 页（约释放 ${r.savedMem.label} 内存）`)
    } catch (e) {
      toast(e.message)
    }
  }

  $('btnAiSort').onclick = async () => {
    try {
      toast('正在调用清影桌面端 AI 分析分类…')
      const ids = selectedIds.size ? [...selectedIds] : []
      const r = await sendBg({ op: 'ai-categorize', itemIds: ids })
      state = await ccTabStash.loadState()
      renderAll()
      toast(r.note || `✨ AI 已自动归类 ${r.moved} 条标签${r.createdCats ? `，新建 ${r.createdCats} 个分类` : ''}`)
    } catch (e) {
      toast(`AI 智能分类失败：${e.message}`)
    }
  }

  $('btnDomainGroup').onclick = async () => {
    const ids = selectedIds.size ? [...selectedIds] : null
    const r = ccTabStash.autoGroupByDomain(state, { itemIds: ids, minCount: 2 })
    if (!r.moved) return toast('没有找到同域名 >= 2 条可自动聚类的标签')
    await persist(r.state, `已按域名归类 ${r.moved} 条标签（新建 ${r.createdCats} 个分类）`)
  }

  $('btnTakeSnap').onclick = async () => {
    try {
      const r = await sendBg({ op: 'snapshot', reason: 'manual' })
      state = await ccTabStash.loadState()
      renderAll()
      toast(r.saved ? `已保存窗口快照（${r.count} 个标签）` : '当前没有可快照的网页')
    } catch (e) {
      toast(e.message)
    }
  }

  $('selAll').onchange = (e) => {
    const list = getVisibleItems()
    selectedIds.clear()
    if (e.target.checked) list.forEach((x) => selectedIds.add(x.id))
    renderList()
  }

  $('btnBatchOpen').onclick = async () => {
    const list = getVisibleItems()
    const targets = selectedIds.size ? list.filter((x) => selectedIds.has(x.id)) : list
    if (!targets.length) return
    const cat = state.categories.find((c) => c.id === activeCatId)
    try {
      const r = await sendBg({
        op: 'batch-open',
        itemIds: targets.map((x) => x.id),
        mode: state.prefs.openMode,
        burnAfterOpen: state.prefs.burnAfterOpen,
        groupTitle: cat ? cat.name : '清影标签',
      })
      state = await ccTabStash.loadState()
      selectedIds.clear()
      renderAll()
      toast(`已批量打开 ${r.opened} 个标签${r.throttled ? '（已分批节流防卡死）' : ''}${r.grouped ? ' · 已归入标签组' : ''}`)
    } catch (e) {
      toast(e.message)
    }
  }

  $('batchMoveSel').onchange = async (e) => {
    const targetCat = e.target.value
    e.target.value = ''
    if (!targetCat) return
    const list = getVisibleItems()
    const ids = selectedIds.size ? [...selectedIds] : list.map((x) => x.id)
    if (!ids.length) return
    selectedIds.clear()
    await persist(ccTabStash.moveItems(state, ids, targetCat), `已移动 ${ids.length} 条记录`)
  }

  $('btnBatchCopyMd').onclick = async () => {
    const list = getVisibleItems()
    const targets = selectedIds.size ? list.filter((x) => selectedIds.has(x.id)) : list
    if (!targets.length) return
    const md = ccTabStashIO.toMarkdown(state, { items: targets })
    await navigator.clipboard.writeText(md)
    toast(`已复制 ${targets.length} 条记录的 Markdown 到剪贴板`)
  }

  $('btnDedupe').onclick = async () => {
    const r = ccTabStash.dedupeAll(state)
    if (!r.removed) return toast('全库扫描完成，没有重复链接')
    await persist(r.state, `已合并去重 ${r.removed} 条重复链接`)
  }

  $('btnBatchDel').onclick = async () => {
    const ids = [...selectedIds]
    if (!ids.length) return toast('请先勾选要删除的标签')
    selectedIds.clear()
    await persist(ccTabStash.deleteItems(state, ids), `已将 ${ids.length} 条移入回收站`)
  }

  $('btnTrashRestore').onclick = async () => {
    const ids = selectedIds.size ? [...selectedIds] : state.trash.map((x) => x.id)
    if (!ids.length) return
    selectedIds.clear()
    await persist(ccTabStash.restoreFromTrash(state, ids), `已恢复 ${ids.length} 条记录`)
  }

  $('btnTrashEmpty').onclick = async () => {
    if (!state.trash.length) return
    if (!confirm('确定永久清空回收站？此操作不可撤销。')) return
    selectedIds.clear()
    await persist(ccTabStash.purgeTrash(state), '已清空回收站')
  }

  // 偏好设置即时保存
  const bindPref = (id, fn) => {
    $(id).onchange = async () => {
      const next = ccTabStash.normalizeState({ ...state, prefs: { ...state.prefs, ...fn() } })
      await persist(next, '偏好设置已保存')
    }
  }
  bindPref('prefClose', () => ({ closeAfterStash: $('prefClose').checked }))
  bindPref('prefSkipPin', () => ({ skipPinned: $('prefSkipPin').checked }))
  bindPref('prefSkipAud', () => ({ skipAudible: $('prefSkipAud').checked }))
  bindPref('prefStaleDays', () => ({ staleDays: Number($('prefStaleDays').value) }))
  bindPref('prefSnapMin', () => ({ autoSnapshotMinutes: Number($('prefSnapMin').value) }))
  bindPref('prefThrottle', () => ({ throttleThreshold: Number($('prefThrottle').value) }))
  bindPref('openModeSel', () => ({ openMode: $('openModeSel').value }))
  bindPref('burnAfterOpen', () => ({ burnAfterOpen: $('burnAfterOpen').checked }))
  bindPref('prefAutoSyncDir', () => ({ syncDirEnabled: $('prefAutoSyncDir').checked }))

  // 编辑弹窗
  $('btnCloseEdit').onclick = $('btnCancelEdit').onclick = () => $('editModal').classList.add('hidden')
  $('btnSaveEdit').onclick = async () => {
    if (!editingId) return
    const next = ccTabStash.updateItem(state, editingId, {
      title: $('editTitle').value,
      catId: $('editCat').value,
      tags: $('editTags').value,
      note: $('editNote').value,
    })
    $('editModal').classList.add('hidden')
    await persist(next, '已保存修改')
  }

  // IO 弹窗
  const openIO = () => {
    $('ioModal').classList.remove('hidden')
    renderExportPreview()
    updateFsUi()
  }
  $('btnOpenIO').onclick = $('syncPill').onclick = openIO
  $('btnCloseIO').onclick = () => $('ioModal').classList.add('hidden')

  document.querySelectorAll('#fmtTabs button').forEach((btn) => {
    btn.onclick = () => {
      activeFmt = btn.dataset.fmt
      document.querySelectorAll('#fmtTabs button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)))
      renderExportPreview()
    }
  })

  $('btnCopyExport').onclick = async () => {
    const { content } = currentExportPayload()
    await navigator.clipboard.writeText(content)
    toast('已复制导出内容到剪贴板')
  }

  $('btnDlExport').onclick = () => {
    const { content, ext, mime } = currentExportPayload()
    const blob = new Blob([content], { type: `${mime};charset=utf-8` })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `clearclip-tabs-${new Date().toISOString().slice(0, 10)}.${ext}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast(`已下载 clearclip-tabs.${ext}`)
  }

  $('importText').oninput = () => {
    const parsed = ccTabStashIO.parseImport($('importText').value)
    const names = { json: 'JSON 备份', html: '浏览器书签 HTML', markdown: 'Markdown', onetab: 'OneTab 纯文本', urls: '纯网址列表', unknown: '未识别' }
    $('importDetect').textContent = parsed.items.length ? `自动识别：${names[parsed.format]}（${parsed.items.length} 条）` : '等待输入或选择文件'
  }

  $('btnImportFile').onclick = () => $('importFile').click()
  $('importFile').onchange = async (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    $('importText').value = await f.text()
    $('importText').dispatchEvent(new Event('input'))
  }

  $('btnDoImport').onclick = async () => {
    const parsed = ccTabStashIO.parseImport($('importText').value)
    if (!parsed.items.length) return toast('未识别到可导入的网页链接')
    let cur = state
    const catIdByName = new Map(cur.categories.map((c) => [c.name.toLowerCase(), c.id]))
    const prepared = []
    const defaultCat = activeView === 'category' && activeCatId ? activeCatId : ccTabStash.INBOX_ID
    for (const it of parsed.items) {
      let targetCat = defaultCat
      if (it.catName) {
        const key = it.catName.toLowerCase()
        if (catIdByName.has(key)) {
          targetCat = catIdByName.get(key)
        } else {
          const r = ccTabStash.addCategory(cur, { name: it.catName, icon: '📁' })
          cur = r.state
          if (r.category) {
            catIdByName.set(key, r.category.id)
            targetCat = r.category.id
          }
        }
      }
      prepared.push({ ...it, catId: targetCat })
    }
    const res = ccTabStash.addItems(cur, prepared, { catId: defaultCat })
    $('importText').value = ''
    $('importDetect').textContent = '导入完成'
    await persist(res.state, `成功导入 ${res.added} 条${res.merged ? `，合并去重 ${res.merged} 条` : ''}`)
  }

  // 本地目录同步按钮
  $('btnPickDir').onclick = async () => {
    try {
      await ccTabStashFS.pickDirectory()
      const r = await ccTabStashFS.syncToDirectory(state, true)
      await updateFsUi()
      toast(`已绑定目录「${r.dirName}」并写入 ${r.written} 个文件`)
    } catch (e) {
      if (e?.name !== 'AbortError') toast(e.message)
    }
  }

  $('btnSyncNow').onclick = async () => {
    try {
      const r = await ccTabStashFS.syncToDirectory(state, true)
      await updateFsUi()
      toast(`已同步 ${r.written} 个文本文件到「${r.dirName}」`)
    } catch (e) {
      toast(e.message)
    }
  }

  $('btnUnbindDir').onclick = async () => {
    await ccTabStashFS.clearHandle()
    await updateFsUi()
    toast('已解绑本地同步目录')
  }

  // 跨页面实时同步
  if (api.storage?.onChanged) {
    api.storage.onChanged.addListener((ch, area) => {
      if (area === 'local' && ccTabStash.STORAGE_KEY in ch) {
        state = ccTabStash.normalizeState(ch[ccTabStash.STORAGE_KEY].newValue)
        renderAll()
      }
    })
  }

  // 监听浏览器标签页变化，实时更新“已打开”状态
  if (api.tabs?.onCreated) api.tabs.onCreated.addListener(scheduleRefreshOpenTabs)
  if (api.tabs?.onRemoved) api.tabs.onRemoved.addListener(scheduleRefreshOpenTabs)
  if (api.tabs?.onUpdated) {
    api.tabs.onUpdated.addListener((_tabId, changeInfo) => {
      if (changeInfo.url || changeInfo.status === 'complete') scheduleRefreshOpenTabs()
    })
  }

  // 启动初始化（支持 #cat=xxx 深链）
  async function boot() {
    state = await ccTabStash.loadState()
    await refreshOpenTabs()
    const m = location.hash.match(/cat=([^&]+)/)
    if (m) {
      const cid = decodeURIComponent(m[1])
      if (state.categories.some((c) => c.id === cid)) {
        activeView = 'category'
        activeCatId = cid
      }
    }
    renderAll()
    updateFsUi()
  }

  boot()
})()
