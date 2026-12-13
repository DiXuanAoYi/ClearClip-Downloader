// 弹窗 / 设置页（popup.html）的拆分脚本：和 popup.js 共用同一个全局作用域（普通脚本，按 popup.html 里的顺序加载），
// 这里放：标签收纳（升级自稍后看）快捷面板，以及当前页面的动作 / 规则保存。
// ---------- 标签收纳（Tab Stash） ----------

async function sendTabStash(payload) {
  const r = await api.runtime.sendMessage({ type: 'cc-tabstash', ...payload }).catch((e) => ({ ok: false, error: e.message }))
  if (!r?.ok) throw new Error(r?.error || '操作没有完成')
  return r
}

async function renderLater() {
  const st = await ccTabStash.loadState()
  const total = st.items.length
  const unseen = st.items.filter((x) => !x.seen).length
  $('laterBadge').textContent = total
  $('laterBadge').classList.toggle('hidden', !total)
  $('laterEmpty').classList.toggle('hidden', total > 0)

  // 分类下拉框
  const sel = $('stashCatSel')
  const prevCat = sel.value || ccTabStash.INBOX_ID
  sel.innerHTML = ''
  for (const c of st.categories) {
    const opt = document.createElement('option')
    opt.value = c.id
    opt.textContent = `${c.icon || '📁'} ${c.name}`
    sel.append(opt)
  }
  sel.value = st.categories.some((c) => c.id === prevCat) ? prevCat : ccTabStash.INBOX_ID
  $('stashKeepOpen').checked = !st.prefs.closeAfterStash

  // 实时窗口预览（按钮文案 & 估算释放内存）
  try {
    const p = await sendTabStash({ op: 'preview' })
    $('stashWinBtn').textContent = p.windowCount > 0 ? `收起当前窗口全部标签（${p.windowCount} 页 · 约省 ${p.windowMem.label}）` : '收起当前窗口全部标签（无可收起页）'
    $('stashWinBtn').disabled = p.windowCount === 0
    $('stashRightBtn').textContent = `右侧 ${p.rightCount} 页`
    $('stashRightBtn').disabled = p.rightCount === 0
    $('stashSelBtn').textContent = `已选 ${p.highlightedCount} 页`
    $('stashSelBtn').disabled = p.highlightedCount === 0
    const skipParts = []
    if (p.skippedPinned) skipParts.push(`${p.skippedPinned} 固定`)
    if (p.skippedAudible) skipParts.push(`${p.skippedAudible} 播音`)
    $('stashSkipHint').textContent = skipParts.length ? `🔒 将跳过 ${skipParts.join('/')}` : '🔒 跳过固定/播音页'
  } catch {
    $('stashWinBtn').textContent = '收起当前窗口全部标签'
  }

  // 估算累计释放内存
  const mem = ccTabStash.estimateSavedMemory(total)
  $('stashMemFoot').textContent = total ? `已收纳 ${total} 页 · 估算省 ${mem.label} 内存` : '自动清理追踪参数并去重'

  // 最近分类快捷还原列表
  const catBox = $('stashCatList')
  catBox.innerHTML = ''
  const catStats = st.categories
    .map((c) => {
      const items = st.items.filter((it) => it.catId === c.id)
      const latest = items.reduce((m, x) => Math.max(m, x.updatedAt || x.createdAt || 0), 0)
      return { cat: c, items, latest }
    })
    .filter((x) => x.items.length > 0)
    .sort((a, b) => b.latest - a.latest)
    .slice(0, 5)

  for (const { cat, items, latest } of catStats) {
    const card = document.createElement('div')
    card.className = 'card'
    card.style.cssText = 'margin-top:6px;padding:8px 10px;flex-direction:row;align-items:center;justify-content:space-between;gap:8px'
    const info = document.createElement('div')
    info.style.cssText = 'min-width:0;flex:1;cursor:pointer'
    const nameEl = document.createElement('div')
    nameEl.style.cssText = 'font-weight:700;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
    nameEl.textContent = `${cat.icon || '📁'} ${cat.name}`
    const subEl = document.createElement('div')
    subEl.className = 'mute'
    subEl.style.fontSize = '11px'
    subEl.textContent = `${items.length} 个标签 · ${latest ? timeAgo(latest) : ''}`
    info.append(nameEl, subEl)
    info.onclick = async () => {
      const hash = `cat=${encodeURIComponent(cat.id)}`
      await sendTabStash({ op: 'open-page', hash }).catch(async () => {
        const tab = await currentTab()
        const opts = { url: api.runtime.getURL(`tabs.html#${hash}`) }
        if (tab && typeof tab.index === 'number') {
          opts.index = tab.index + 1
          if (tab.windowId != null) opts.windowId = tab.windowId
        }
        return api.tabs.create(opts)
      })
      window.close()
    }
    const openBtn = document.createElement('button')
    openBtn.className = 'sec small'
    openBtn.textContent = '批量打开'
    openBtn.onclick = async () => {
      try {
        const r = await sendTabStash({
          op: 'batch-open',
          itemIds: items.map((x) => x.id),
          groupTitle: cat.name,
        })
        msg(`已打开 ${r.opened} 个标签${r.throttled ? '（已分批节流加载）' : ''}`, 'ok')
        renderLater()
      } catch (e) {
        msg(e.message, 'err')
      }
    }
    card.append(info, openBtn)
    catBox.append(card)
  }

  // 最近单条记录（折叠区，保留一键下载/打开/删除能力）
  const box = $('laterList')
  box.innerHTML = ''
  $('laterRecentBox').classList.toggle('hidden', total === 0)
  for (const it of st.items.slice(0, 12)) {
    const row = document.createElement('div')
    row.className = 'it'
    if (it.seen) row.style.opacity = '.65'
    const text = document.createElement('span')
    const title = document.createElement('b')
    title.textContent = it.title || it.url
    title.style.fontWeight = it.seen ? '400' : '700'
    const sub = document.createElement('span')
    sub.className = 'sub'
    sub.textContent = `${it.host || it.url} · ${timeAgo(it.updatedAt || it.createdAt)}`
    text.title = it.url
    text.append(title, sub)
    const dl = document.createElement('button')
    dl.textContent = '下载'
    dl.onclick = async () => {
      try {
        const r = await sendUrl(it.url)
        await ccTabStash.saveState(ccTabStash.updateItem(await ccTabStash.loadState(), it.id, { seen: true }))
        msg(r.state === 'pending_pair' ? '第一次使用：请在电脑上点“允许”完成配对' : '已发送，清影会开始解析', 'ok')
        renderLater()
      } catch (e) {
        msg(e.message, 'err')
      }
    }
    const open = document.createElement('button')
    open.className = 'sec'
    open.textContent = '打开'
    open.onclick = async () => {
      await api.tabs.create({ url: it.url })
      await ccTabStash.saveState(ccTabStash.markOpened(await ccTabStash.loadState(), [it.id]))
      renderLater()
    }
    const del = document.createElement('button')
    del.className = 'sec'
    del.textContent = '删除'
    del.onclick = async () => {
      await ccTabStash.saveState(ccTabStash.deleteItems(await ccTabStash.loadState(), [it.id]))
      renderLater()
    }
    row.append(text, dl, open, del)
    box.append(row)
  }
  void unseen
}

async function refreshLaterBadge() {
  const st = await ccTabStash.loadState()
  const total = st.items.length
  $('laterBadge').textContent = total
  $('laterBadge').classList.toggle('hidden', !total)
}

async function doQuickStash(scope) {
  try {
    const catId = $('stashCatSel')?.value || ccTabStash.INBOX_ID
    const closeAfter = !$('stashKeepOpen')?.checked
    const r = await sendTabStash({ op: 'stash', scope, catId, closeAfter })
    if (r.empty) return msg('没有可收起的网页（已自动跳过系统页、固定页或播音页）', 'err')
    const parts = [`收纳 ${r.added + r.merged} 页`]
    if (r.merged) parts.push(`合并去重 ${r.merged}`)
    if (r.closed) parts.push(`关闭 ${r.closed} 页 · 约省 ${r.savedMem.label}`)
    msg(parts.join('，'), 'ok')
    renderLater()
  } catch (e) {
    msg(e.message, 'err')
  }
}

$('stashWinBtn').onclick = () => doQuickStash('window')
$('laterSave').onclick = () => doQuickStash('current')
$('stashRightBtn').onclick = () => doQuickStash('right')
$('stashSelBtn').onclick = () => doQuickStash('highlighted')

$('stashKeepOpen').onchange = async () => {
  const st = await ccTabStash.loadState()
  st.prefs.closeAfterStash = !$('stashKeepOpen').checked
  await ccTabStash.saveState(st)
}

$('openStashWorkbench').onclick = async (e) => {
  e.preventDefault()
  await sendTabStash({ op: 'open-page' }).catch(async () => {
    const tab = await currentTab()
    const opts = { url: api.runtime.getURL('tabs.html') }
    if (tab && typeof tab.index === 'number') {
      opts.index = tab.index + 1
      if (tab.windowId != null) opts.windowId = tab.windowId
    }
    return api.tabs.create(opts)
  })
  window.close()
}

$('stashExportQuick').onclick = async (e) => {
  e.preventDefault()
  try {
    const st = await ccTabStash.loadState()
    const md = ccTabStashIO.toMarkdown(st)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `clearclip-tabs-${new Date().toISOString().slice(0, 10)}.md`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    msg('已导出为 Markdown 文件', 'ok')
  } catch (err) {
    msg(err.message, 'err')
  }
}

// ---------- 页面保存 ----------

async function savePageAction(action) {
  const tab = await currentTab()
  if (!tab?.url?.startsWith('http')) return msg('当前页面不能使用这个功能', 'err')
  msg(action === 'shotFull' ? '正在滚动截图，请不要操作页面……' : '处理中……')
  const r = await api.runtime.sendMessage({ type: 'cc-page-save', action, tabId: tab.id }).catch((e) => ({ ok: false, error: e.message }))
  if (!r?.ok) return msg(r?.error || '没有完成', 'err')
  if (r.pairing) return msg('第一次使用：请在电脑上点“允许”完成配对', 'ok')
  const done = { shotVisible: '截图已保存到下载文件夹', shotArea: '', shotFull: '整页截图已保存到下载文件夹', pdf: '', md: '', clip: '已摘录到清影，在“生词与摘录 → 摘录”里查看' }[action]
  msg(r.note || done, 'ok')
  // 选区截图、Markdown 预览都需要用户回到页面 / 新标签页：关掉弹窗
  if (action === 'shotArea' || action === 'md' || action === 'pdf') window.close()
}

function wirePageSave() {
  for (const [id, action] of Object.entries({ shotVisible: 'shotVisible', shotArea: 'shotArea', shotFull: 'shotFull', savePdf: 'pdf', saveMd: 'md', clipText: 'clip' })) {
    $(id).onclick = () => savePageAction(action)
  }
}
wirePageSave()

async function saveRules() {
  const rules = normalizeSiteRules({
    off: { floatButton: lineList('ruleFloat'), video: lineList('ruleVideo'), hoverZoom: lineList('ruleZoom') },
    unlockOn: lineList('ruleUnlock'),
    unlockAll: $('unlockAll').checked,
    zoomRules: $('ruleZoomRules').value,
    extraParams: $('ruleParams').value,
  })
  const text = $('ruleEngines').value.trim()
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  const parsed = text ? parseEngines(text) : []
  const bad = text ? lines.length - lines.filter((l) => /\|/.test(l)).length : 0
  const same = text === enginesToText(DEFAULT_ENGINES)
  await api.storage.local.set({ siteRules: rules })
  if (!text || same) await api.storage.local.remove('engines')
  else await api.storage.local.set({ engines: enginesToText(parsed) })
  msg(bad ? `已保存。有 ${bad} 行引擎格式不对（要有“名称 | 地址”，地址里要有 {url}），已忽略。` : '已保存', bad ? 'err' : 'ok')
  loadSettings()
}
