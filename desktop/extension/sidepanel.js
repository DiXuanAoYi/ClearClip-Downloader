// 浏览器原生侧边栏工作台：快捷工具、稍后看、本页高亮、快捷翻译，常驻不随页面失焦关闭。
;(() => {
  const $ = (id) => document.getElementById(id)
  const T = globalThis.ccTrans
  const SEL = globalThis.ccSel

  const setMsg = (t, cls = '') => {
    $('spMsg').textContent = t
    $('spMsg').className = cls || 'mute'
  }

  async function activeTab() {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
    return tab || null
  }

  async function runOnTab(msg) {
    const tab = await activeTab()
    if (!tab?.id) return setMsg('找不到当前网页', 'err')
    const r = await api.runtime.sendMessage({ ...msg, tabId: tab.id }).catch((e) => ({ ok: false, error: e?.message }))
    if (r?.ok) setMsg('已执行', 'ok')
    else setMsg(r?.error || '操作失败', 'err')
  }

  async function renderGrabs() {
    const { recentGrabs = [] } = await api.storage.local.get('recentGrabs')
    const box = $('grabList')
    box.replaceChildren()
    if (!recentGrabs.length) return (box.textContent = '暂无最近发送记录')
    for (const g of recentGrabs.slice(0, 10)) {
      const row = document.createElement('div')
      row.className = 'sp-item'
      const badge = document.createElement('span')
      badge.textContent = g.ok ? '✓' : '!'
      badge.style.color = g.ok ? '#16a34a' : '#dc2626'
      const txt = document.createElement('div')
      txt.style.flex = '1'
      txt.textContent = g.name || g.url
      row.append(badge, txt)
      box.append(row)
    }
  }

  async function renderLater() {
    const list = laterFilter(await getLater(), { q: $('spLaterQ').value })
    const box = $('spLaterList')
    box.replaceChildren()
    if (!list.length) return (box.textContent = '暂无已收纳标签')
    for (const x of list.slice(0, 40)) {
      const row = document.createElement('div')
      row.className = 'sp-item'
      const a = document.createElement('a')
      a.href = x.url
      a.target = '_blank'
      a.rel = 'noreferrer'
      a.textContent = x.title || x.url
      a.style.flex = '1'
      const del = document.createElement('button')
      del.className = 'sec small'
      del.textContent = '删'
      del.onclick = async () => {
        await saveLater(laterRemove(await getLater(), x.url))
        renderLater()
      }
      row.append(a, del)
      box.append(row)
    }
  }

  async function renderPageHighlights() {
    const tab = await activeTab()
    const { hlData = {} } = await api.storage.local.get('hlData')
    const url = tab?.url || ''
    const list = hlData[url] || []
    $('spHlHead').textContent = `当前网页高亮（${list.length}）`
    const box = $('spHlList')
    box.replaceChildren()
    if (!list.length) return (box.textContent = '当前页面还没有高亮摘录')
    for (const it of list) {
      const row = document.createElement('div')
      row.className = 'sp-item'
      const dot = document.createElement('span')
      dot.style.cssText = `width:8px;height:8px;border-radius:50%;margin-top:5px;flex:none;background:${SEL.colorOf(it.color).bg}`
      const t = document.createElement('div')
      t.style.flex = '1'
      t.textContent = it.text
      row.append(dot, t)
      box.append(row)
    }
  }

  async function doQuickTrans() {
    const text = $('spTrSrc').value.trim()
    if (!text) return
    $('spTrGo').disabled = true
    $('spTrOut').textContent = '翻译中…'
    const r = await api.runtime.sendMessage({ type: 'cc-trbox', text, target: $('spTrTarget').value }).catch(() => null)
    $('spTrGo').disabled = false
    $('spTrOut').replaceChildren()
    if (!r?.results?.length) return ($('spTrOut').textContent = '翻译失败或没有开启的引擎')
    for (const x of r.results) {
      const c = document.createElement('div')
      c.className = 'sp-card'
      const h = document.createElement('div')
      h.className = 'row spread'
      const b = document.createElement('b')
      b.textContent = x.name
      const cp = document.createElement('button')
      cp.className = 'sec small'
      cp.textContent = '复制'
      cp.onclick = () => navigator.clipboard.writeText(x.text || '').then(() => (cp.textContent = '已复制'))
      h.append(b, cp)
      const body = document.createElement('div')
      body.style.marginTop = '4px'
      body.textContent = x.error || x.text || ''
      c.append(h, body)
      $('spTrOut').append(c)
    }
  }


  async function renderVsumSessions() {
    const tab = await activeTab()
    const { vsumSessions = {} } = await api.storage.local.get('vsumSessions')
    const all = Object.values(vsumSessions || {}).filter((x) => x && x.data).sort((a, b) => (b.ts || 0) - (a.ts || 0))
    const curBox = $('spVsumCur')
    const listBox = $('spVsumList')
    curBox.replaceChildren()
    listBox.replaceChildren()
    const curHit = tab?.url ? all.find((x) => x.url === tab.url) : null
    if (curHit?.data?.res?.summary) {
      const sm = curHit.data.res.summary
      const card = document.createElement('div')
      card.className = 'sp-card'
      const h = document.createElement('b')
      h.textContent = curHit.data.title || tab.title || '当前视频摘要'
      const p = document.createElement('div')
      p.style.cssText = 'margin-top:6px;white-space:pre-wrap;line-height:1.6'
      p.textContent = sm.summary || ''
      card.append(h, p)
      if (Array.isArray(sm.points) && sm.points.length) {
        const ul = document.createElement('ul')
        ul.style.cssText = 'margin:6px 0 0;padding-left:16px;font-size:12px;line-height:1.55'
        for (const pt of sm.points.slice(0, 8)) {
          const li = document.createElement('li')
          li.textContent = String(pt)
          ul.append(li)
        }
        card.append(ul)
      }
      curBox.append(card)
    } else {
      curBox.textContent = '当前网页还没有保存的摘要，点击上方按钮即可在页内流式生成。'
      curBox.className = 'mute'
    }
    if (!all.length) return (listBox.textContent = '暂无历史摘要记录')
    for (const x of all.slice(0, 15)) {
      const row = document.createElement('div')
      row.className = 'sp-item'
      const a = document.createElement('a')
      a.href = x.url || '#'
      a.target = '_blank'
      a.rel = 'noreferrer'
      a.style.flex = '1'
      a.textContent = x.data.title || x.url || '未命名摘要'
      const cp = document.createElement('button')
      cp.className = 'sec small'
      cp.textContent = '复制'
      cp.onclick = () => {
        const txt = x.data?.res?.summary?.summary || ''
        if (txt) navigator.clipboard.writeText(txt).then(() => (cp.textContent = '已复制'))
      }
      row.append(a, cp)
      listBox.append(row)
    }
  }

  // Tab switch
  for (const b of document.querySelectorAll('#spTabs button')) {
    b.onclick = () => {
      document.querySelectorAll('#spTabs button').forEach((x) => x.classList.toggle('on', x === b))
      for (const k of ['tools', 'vsum', 'later', 'hl', 'tr']) $(`pane-${k}`).classList.toggle('hidden', k !== b.dataset.tab)
      if (b.dataset.tab === 'vsum') void renderVsumSessions()
      if (b.dataset.tab === 'later') void renderLater()
      if (b.dataset.tab === 'hl') void renderPageHighlights()
      if (b.dataset.tab === 'tools') void renderGrabs()
    }
  }

  $('actOverview').onclick = () => runOnTab({ type: 'cc-run', action: 'overview' })
  $('actShotTrans').onclick = () => runOnTab({ type: 'cc-run', action: 'shot' })
  $('actShotEdit').onclick = () => runOnTab({ type: 'cc-page-save', action: 'shotAreaEdit' })
  $('actSubLayer').onclick = () => runOnTab({ type: 'cc-run', action: 'sublayer' })
  $('actVsum').onclick = () => runOnTab({ type: 'cc-run', action: 'vsum' })
  $('spOpenVsum').onclick = () => runOnTab({ type: 'cc-run', action: 'vsum' })
  $('spRefreshVsum').onclick = () => void renderVsumSessions()
  $('actWebTrans').onclick = () => runOnTab({ type: 'cc-run', action: 'webtrans', mode: 'toggle' })
  $('actCollage').onclick = async () => {
    const tab = await activeTab()
    const opts = { url: api.runtime.getURL('overview.html?collage=1') }
    if (tab && typeof tab.index === 'number') {
      opts.index = tab.index + 1
      if (tab.windowId != null) opts.windowId = tab.windowId
    }
    await api.tabs.create(opts)
  }
  for (const a of document.querySelectorAll('a[href="tabs.html"]')) {
    a.addEventListener('click', async (e) => {
      e.preventDefault()
      const r = await api.runtime.sendMessage({ type: 'cc-tabstash', op: 'open-page' }).catch(() => null)
      if (!r?.ok) {
        const tab = await activeTab()
        const opts = { url: api.runtime.getURL('tabs.html') }
        if (tab && typeof tab.index === 'number') {
          opts.index = tab.index + 1
          if (tab.windowId != null) opts.windowId = tab.windowId
        }
        await api.tabs.create(opts)
      }
    })
  }
  $('actSaveMd').onclick = () => runOnTab({ type: 'cc-page-save', action: 'md' })
  $('refreshGrabs').onclick = renderGrabs

  $('spAddLater').onclick = async () => {
    const tab = await activeTab()
    if (!tab?.url) return
    const r = await addLater({ url: tab.url, title: tab.title, icon: tab.favIconUrl })
    setMsg(r.invalid ? '当前页面不能加入标签收纳' : r.added ? '已加入标签收纳' : '已在列表里，已置顶', r.invalid ? 'err' : 'ok')
    void renderLater()
  }
  if ($('spStashWin')) {
    $('spStashWin').onclick = async () => {
      const r = await api.runtime.sendMessage({ type: 'cc-tabstash', op: 'stash', scope: 'window' }).catch((e) => ({ ok: false, error: e?.message }))
      if (!r?.ok) return setMsg(r?.error || '收起失败', 'err')
      setMsg(r.empty ? '当前窗口没有可收起的网页' : `已收纳 ${r.added + r.merged} 页${r.closed ? `，关闭 ${r.closed} 页` : ''}`, r.empty ? 'err' : 'ok')
      void renderLater()
    }
  }
  api.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && (ch.tabStash || ch.later)) void renderLater()
  })
  $('spLaterQ').oninput = renderLater
  $('spTrGo').onclick = doQuickTrans
  $('spTrSrc').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.preventDefault(), void doQuickTrans())
  })

  ;(async () => {
    const tab = await activeTab()
    if (tab) $('curTabTitle').textContent = tab.title || tab.url || '当前标签页'
    for (const l of T.LANGS) $('spTrTarget').append(new Option(l.name, l.code))
    const { transCfg } = await api.storage.local.get('transCfg')
    $('spTrTarget').value = T.normalizeCfg(transCfg).target
    await renderGrabs()
  })()
})()
