// 全屏设置中心交互逻辑：导航切换、搜索过滤、功能总开关、统一站点规则管理、配置 JSON 备份/恢复、存储空间统计与清理。
;(() => {
  const $ = (id) => document.getElementById(id)
  const OPT = globalThis.ccOptions
  const SITE_RULE_LABELS = {
    floatButton: '视频下载按钮',
    video: '播放增强',
    hoverZoom: '图片悬停放大',
    unlock: '解除复制/右键限制',
  }

  let allStore = {}

  const setMsg = (t, cls = '') => {
    $('msg').textContent = t
    $('msg').className = cls
  }

  function renderFeatures() {
    const f = typeof normalizeFeatures === 'function' ? normalizeFeatures(allStore.features) : allStore.features || {}
    const list = typeof FEATURES !== 'undefined' && Array.isArray(FEATURES) ? FEATURES : []
    const box = $('featList')
    box.replaceChildren()
    for (const item of list) {
      const tile = document.createElement('label')
      tile.className = 'opt-tile'
      const top = document.createElement('div')
      top.className = 'row spread'
      const b = document.createElement('b')
      b.textContent = item.name
      const chk = document.createElement('input')
      chk.type = 'checkbox'
      chk.checked = !!f[item.id]
      chk.onchange = async () => {
        const cur = typeof normalizeFeatures === 'function' ? normalizeFeatures(allStore.features) : { ...(allStore.features || {}) }
        const next = { ...cur, [item.id]: chk.checked }
        await api.storage.local.set({ features: next })
        allStore.features = next
        setMsg(`已${chk.checked ? '开启' : '关闭'}「${item.name}」`, 'ok')
      }
      top.append(b, chk)
      tile.append(top)
      if (item.desc) {
        const d = document.createElement('span')
        d.className = 'mute'
        d.style.fontSize = '11.5px'
        d.textContent = item.desc
        tile.append(d)
      }
      box.append(tile)
    }
  }

  function renderSites() {
    const q = ($('optSearch').value || '').trim().toLowerCase()
    const rows = OPT.flattenSiteRules(allStore.siteRules, allStore.audioCfg).filter((r) => !q || r.host.includes(q))
    const tb = $('siteBody')
    tb.replaceChildren()
    $('siteEmpty').classList.toggle('hidden', rows.length > 0)
    for (const r of rows) {
      const tr = document.createElement('tr')
      const tdHost = document.createElement('td')
      tdHost.textContent = r.host
      const tdOff = document.createElement('td')
      for (const x of r.off) {
        const s = document.createElement('span')
        s.className = 'pill'
        s.textContent = SITE_RULE_LABELS[x] || x
        tdOff.append(s)
      }
      const tdOn = document.createElement('td')
      for (const x of r.on) {
        const s = document.createElement('span')
        s.className = 'pill'
        s.textContent = SITE_RULE_LABELS[x] || x
        tdOn.append(s)
      }
      const tdAu = document.createElement('td')
      tdAu.textContent = r.audioPreset || '—'
      const tdAct = document.createElement('td')
      const del = document.createElement('button')
      del.className = 'sec small'
      del.textContent = '清除本站规则'
      del.onclick = async () => {
        const sr = JSON.parse(JSON.stringify(allStore.siteRules || {}))
        for (const grp of ['off', 'on']) {
          if (!sr[grp]) continue
          for (const k of Object.keys(sr[grp])) sr[grp][k] = (sr[grp][k] || []).filter((h) => h.toLowerCase() !== r.host)
        }
        if (Array.isArray(sr.unlockOn)) sr.unlockOn = sr.unlockOn.filter((h) => String(h || '').toLowerCase() !== r.host)
        const ac = allStore.audioCfg ? JSON.parse(JSON.stringify(allStore.audioCfg)) : null
        if (ac?.sitePresets) delete ac.sitePresets[r.host]
        const patch = { siteRules: sr, ...(ac ? { audioCfg: ac } : {}) }
        await api.storage.local.set(patch)
        Object.assign(allStore, patch)
        renderSites()
        setMsg(`已清除 ${r.host} 的所有规则`, 'ok')
      }
      tdAct.append(del)
      tr.append(tdHost, tdOff, tdOn, tdAu, tdAct)
      tb.append(tr)
    }
  }

  function renderStorage() {
    const sum = OPT.summarizeStorage(allStore)
    $('storTotal').textContent = `当前扩展本地总占用：${OPT.fmtBytes(sum.total)}`
    const box = $('storList')
    box.replaceChildren()
    for (const b of sum.buckets) {
      const row = document.createElement('div')
      row.className = 'opt-row'
      const left = document.createElement('div')
      left.style.flex = '1'
      const head = document.createElement('div')
      head.className = 'row spread'
      const nm = document.createElement('b')
      nm.textContent = b.label
      const sz = document.createElement('span')
      sz.className = 'mute'
      sz.textContent = OPT.fmtBytes(b.bytes)
      head.append(nm, sz)
      const bar = document.createElement('div')
      bar.className = 'opt-bar'
      const fill = document.createElement('i')
      fill.style.width = `${sum.total ? Math.max(1, Math.round((b.bytes / sum.total) * 100)) : 0}%`
      bar.append(fill)
      left.append(head, bar)
      row.append(left)
      if (b.cache && b.keys.length) {
        const btn = document.createElement('button')
        btn.className = 'sec small'
        btn.textContent = '清理'
        btn.disabled = b.bytes === 0
        btn.onclick = async () => {
          await api.storage.local.remove(b.keys)
          for (const k of b.keys) delete allStore[k]
          renderStorage()
          setMsg(`已清理「${b.label}」`, 'ok')
        }
        row.append(btn)
      }
      box.append(row)
    }
  }

  async function loadAll() {
    allStore = await api.storage.local.get(null)
    $('optCapEdit').checked = allStore.capturePostAction === 'edit'
    renderFeatures()
    renderSites()
    renderStorage()
  }

  // Nav switching
  for (const btn of document.querySelectorAll('#optNav button')) {
    btn.onclick = () => {
      document.querySelectorAll('#optNav button').forEach((b) => b.classList.toggle('on', b === btn))
      const sec = document.querySelector(`[data-section="${btn.dataset.sec}"]`)
      sec?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  $('optSearch').oninput = () => {
    const q = $('optSearch').value.trim().toLowerCase()
    for (const sec of document.querySelectorAll('#optMain section')) {
      sec.classList.toggle('hidden', !!q && !sec.textContent.toLowerCase().includes(q))
    }
    renderSites()
  }

  $('optCapEdit').onchange = async () => {
    const v = $('optCapEdit').checked ? 'edit' : 'save'
    await api.storage.local.set({ capturePostAction: v })
    allStore.capturePostAction = v
    setMsg(v === 'edit' ? '截图后将自动进入标注/打码编辑台' : '截图后将直接保存为 PNG', 'ok')
  }

  $('openShortcuts').onclick = () => {
    const isFx = navigator.userAgent.includes('Firefox')
    const url = isFx ? 'about:addons' : 'chrome://extensions/shortcuts'
    api.tabs?.create?.({ url }).catch(() => setMsg(`请在浏览器地址栏打开：${url}`))
  }

  $('btnExportCfg').onclick = async () => {
    const fresh = await api.storage.local.get(null)
    const snap = OPT.exportConfigSnapshot(fresh)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json;charset=utf-8' }))
    a.download = `clearclip-extension-config-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    setMsg('配置已导出（已自动剔除敏感令牌与密钥）', 'ok')
  }

  $('btnImportCfg').onclick = () => $('fileImportCfg').click()
  $('fileImportCfg').onchange = async () => {
    const f = $('fileImportCfg').files?.[0]
    $('fileImportCfg').value = ''
    if (!f) return
    try {
      const parsed = JSON.parse(await f.text())
      const res = OPT.validateImportSnapshot(parsed)
      if (!res.ok) return setMsg(res.error, 'err')
      await api.storage.local.set(res.patch)
      await loadAll()
      setMsg(`成功导入 ${res.count} 项配置`, 'ok')
    } catch (e) {
      setMsg(`导入失败：${e?.message || 'JSON 解析错误'}`, 'err')
    }
  }

  $('btnClearCaches').onclick = async () => {
    const keys = OPT.STORAGE_BUCKETS.filter((b) => b.cache).flatMap((b) => b.keys)
    await api.storage.local.remove(keys)
    for (const k of keys) delete allStore[k]
    renderStorage()
    setMsg('已清理全部可再生缓存', 'ok')
  }


  function initGrantBanner() {
    const params = new URLSearchParams(location.search)
    const origin = (params.get('grantOrigin') || '').trim()
    const box = $('grantBanner')
    if (!origin || !box || !/^https?:\/\/[^/]+\/\*$/.test(origin)) return
    box.classList.remove('hidden')
    $('grantBannerDesc').textContent = `允许清影扩展直连 ${origin.slice(0, -2)}（用于拉取模型列表与流式摘要，授权后即可关闭本页返回视频面板重试）。`
    $('grantOriginBtn').onclick = async () => {
      try {
        const ok = await api.permissions.request({ origins: [origin] })
        if (ok) {
          setMsg(`已成功授权访问 ${origin.slice(0, -2)}，请返回视频摘要面板点击「拉取模型列表」`, 'ok')
          box.classList.add('hidden')
        } else {
          setMsg('未获得授权，可重新点击按钮或在弹窗里允许权限', 'err')
        }
      } catch (e) {
        setMsg(`授权失败：${e?.message || e}`, 'err')
      }
    }
    $('grantAllBtn').onclick = async () => {
      try {
        const ok = await api.permissions.request({ origins: ['http://*/*', 'https://*/*'] })
        if (ok) {
          setMsg('已授权访问所有网页，所有自定义 AI 接口与常驻功能均已就绪', 'ok')
          box.classList.add('hidden')
        }
      } catch (e) {
        setMsg(`授权失败：${e?.message || e}`, 'err')
      }
    }
  }

  initGrantBanner()
  void loadAll()
})()
