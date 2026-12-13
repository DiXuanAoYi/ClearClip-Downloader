// 页面媒体总览 2.0（Media Hub 2.0）：专业媒体资产管理、多维筛选、框选批处理、格式转换打包与一键直达工作台。
const $ = (id) => document.getElementById(id)
const msg = (t, cls = '') => {
  if (!$('msg')) return
  $('msg').textContent = t
  $('msg').className = cls
}

const OV = globalThis.ccOverviewLogic
const S = globalThis.ccSniff
const KIND_LABEL = { all: '全部', image: '图片', video: '视频', audio: '音频', icon: '图标/SVG' }
let data = { page: '', title: '', items: [], sniffed: [] }
let kind = 'all'
let viewMode = 'grid' // 'grid' | 'masonry' | 'list'
let ratioFilter = 'all'
let searchQuery = ''
const selectedFmts = new Set()
const picked = new Set()
let lastClickedUrl = null

// ---------- 命名：保持原名 / 自定义模板 / AI 总结命名；单项可手动改 ----------
let nameMode = 'orig'
let tplText = '{序号}-{标题}'
const manual = new Map()
const aiNames = new Map()
const TPL_CHIPS = ['序号', '标题', '说明', '原名', '站点', '日期', '类型']

function namesFor(list) {
  let base = list.map(() => '')
  if (nameMode === 'tpl') base = ccNaming.planNames(tplText, list, { url: data.page, title: data.title })
  else if (nameMode === 'ai') base = list.map((x) => aiNames.get(x.url) || '')
  return list.map((x, i) => ccNaming.cleanName(manual.get(x.url)) || base[i])
}

function refreshNames() {
  const list = chosen()
  const names = namesFor(list)
  for (const [i, it] of list.entries()) {
    if (it._nmEl && document.activeElement !== it._nmEl) it._nmEl.value = names[i]
    if (it._nmEl) it._nmEl.classList.toggle('ai', nameMode === 'ai' && aiNames.has(it.url) && !manual.has(it.url))
  }
  if ($('nameHint')) {
    $('nameHint').textContent = !list.length
      ? ''
      : nameMode === 'orig' && !manual.size
        ? '发送或打包时保持原来的文件名'
        : `例：${names.find(Boolean) || '（尚无名字）'}${list.length > 1 ? ` 等 ${list.length} 项` : ''}`
  }
}

function saveNaming() {
  try {
    api.storage.local.set({ ovNaming: { mode: nameMode, tpl: tplText } })
  } catch { /* ignore */ }
}

function paintNameBar() {
  if ($('nameMode')) $('nameMode').value = nameMode
  $('tplBox')?.classList.toggle('hidden', nameMode !== 'tpl')
  $('aiName')?.classList.toggle('hidden', nameMode !== 'ai')
  $('ocrBox')?.classList.toggle('hidden', nameMode !== 'ai')
  if ($('tpl')) $('tpl').value = tplText
  refreshNames()
}

function visible() {
  const min = Number($('minSize')?.value) || 0
  const sort = $('sortMode')?.value || 'default'
  const dedup = $('dedupOn') ? $('dedupOn').checked : false
  if (OV?.filterAndSortItems) {
    return OV.filterAndSortItems(data.items, {
      kind,
      query: searchQuery,
      minSize: min,
      formats: selectedFmts,
      ratio: ratioFilter,
      sort,
      dedup,
      extOfUrl: S?.extOfUrl,
    })
  }
  return data.items
}

function countForKind(k) {
  if (k === 'all') return data.items.length
  if (k === 'icon' && OV?.extOfItem) {
    return data.items.filter((it) => {
      const ext = OV.extOfItem(it, S?.extOfUrl)
      const big = Math.max(it.w || 0, it.h || 0)
      return ext === 'svg' || ext === 'ico' || (it.kind === 'image' && big > 0 && big <= 128)
    }).length
  }
  return data.items.filter((x) => x.kind === k).length
}

function renderKinds() {
  const box = $('kinds')
  if (!box) return
  box.innerHTML = ''
  for (const k of Object.keys(KIND_LABEL)) {
    const n = countForKind(k)
    if (k !== 'all' && !n) continue
    const b = document.createElement('button')
    b.type = 'button'
    b.className = k === kind ? 'on' : ''
    b.innerHTML = `<span>${KIND_LABEL[k]}</span><span class="mute">${n}</span>`
    b.onclick = () => {
      kind = k
      render()
    }
    box.append(b)
  }
}

const ovSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

function paintFormat(el, it) {
  if (!el) return
  const real = it.fmt || ''
  const url = S.extOfUrl(it.url)
  const mismatch = real && url && url !== real && (S.MIME[url] || S.MIME[real])
  el.textContent = real ? (S.FORMAT_LABEL[real] || real.toUpperCase()) + (mismatch ? ` ≠ .${url}` : '') : it.probing ? '…' : ''
  el.classList.toggle('warn', !!mismatch)
  el.title = mismatch ? `地址后缀是 .${url}，实际内容是 ${S.FORMAT_LABEL[real] || real}。保存时按真实格式命名。` : ''
  el.hidden = !el.textContent
}

function buildCell(it, list) {
  const cell = document.createElement('div')
  cell.className = `cell${picked.has(it.url) ? ' on' : ''}`
  cell.dataset.url = it.url

  const pic = document.createElement('div')
  pic.className = 'pic'
  const thumb = it.kind === 'image' ? it.thumb || it.url : it.thumb
  if (it.kind === 'audio') {
    const au = document.createElement('audio')
    au.className = 'ov-audio-bar'
    au.controls = true
    au.preload = 'none'
    au.src = it.url
    au.onclick = (e) => e.stopPropagation()
    pic.append(au)
  } else if (thumb) {
    const img = document.createElement('img')
    img.referrerPolicy = 'no-referrer'
    img.loading = 'lazy'
    img.src = thumb
    img.onerror = () => {
      pic.innerHTML = '<span class="ph">无法预览</span>'
    }
    pic.append(img)
  } else {
    pic.innerHTML = `<span class="ph">${it.kind === 'video' ? '▶' : '♪'}</span>`
  }

  // 悬停快捷操作栏
  const hoverActs = document.createElement('div')
  hoverActs.className = 'ov-hover-acts'
  const mkBtn = (label, title, fn) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.title = title
    b.onclick = (e) => {
      e.stopPropagation()
      fn()
    }
    return b
  }
  if (it.kind === 'image' || it.kind === 'video') {
    hoverActs.append(mkBtn('预览', '查看大图 / 播放视频', () => openViewer(it)))
  }
  if (it.kind === 'image') {
    hoverActs.append(
      mkBtn('精修', '在拼图工作台中打开精修/标注', () => {
        globalThis.ccCollageUI?.open([{ ...it, name: manual.get(it.url) || it.name || '' }], { page: data.page, title: data.title })
      }),
    )
    hoverActs.append(
      mkBtn('复制', '复制图片到剪贴板', () => copySingleImage(it)),
    )
  }
  hoverActs.append(
    mkBtn('保存', '直接下载保存到本地', async () => {
      const r = await chrome_send({ type: 'cc-save', url: it.url, referrer: data.page })
      msg(r.ok ? '已触发下载保存' : r.error || '保存失败', r.ok ? 'ok' : 'err')
    }),
  )
  pic.append(hoverActs)

  if (it._variants > 1) {
    const vb = document.createElement('span')
    vb.className = 'ov-var-badge'
    vb.textContent = `+${it._variants - 1} 变体`
    vb.title = `已自动合并 ${it._variants} 个尺寸变体，当前展示最高清版本`
    pic.append(vb)
  }

  const tick = document.createElement('div')
  tick.className = 'tick'
  tick.textContent = '✓'

  const fmt = document.createElement('div')
  fmt.className = 'fmt'
  paintFormat(fmt, it)
  it._fmtEl = fmt

  const meta = document.createElement('div')
  meta.className = 'meta'
  const dim = document.createElement('span')
  const bytesVal = it.bytes || it.size || 0
  dim.textContent = [it.w && it.h ? `${it.w}×${it.h}` : '', bytesVal ? ovSize(bytesVal) : KIND_LABEL[it.kind] || it.kind].filter(Boolean).join(' · ')
  it._dimEl = dim
  const open = document.createElement('a')
  open.href = it.url
  open.target = '_blank'
  open.rel = 'noreferrer'
  open.textContent = '原址'
  open.onclick = (e) => e.stopPropagation()
  meta.append(dim, open)
  cell.title = it.url

  const nm = document.createElement('input')
  nm.className = 'nm'
  nm.type = 'text'
  nm.maxLength = 120
  nm.placeholder = '发送/打包时的名字（留空保持原名）'
  nm.value = manual.get(it.url) || ''
  nm.onclick = (e) => e.stopPropagation()
  nm.ondblclick = (e) => e.stopPropagation()
  nm.oninput = () => {
    if (nm.value.trim()) manual.set(it.url, nm.value)
    else manual.delete(it.url)
    refreshNames()
  }
  it._nmEl = nm

  cell.append(pic, tick, fmt, meta, nm)
  cell.ondblclick = (e) => {
    e.preventDefault()
    if (it.kind === 'image' || it.kind === 'video') openViewer(it)
  }
  cell.onclick = (e) => {
    if (e.shiftKey && lastClickedUrl) {
      const a = list.findIndex((x) => x.url === lastClickedUrl)
      const b = list.findIndex((x) => x.url === it.url)
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a]
        for (let k = lo; k <= hi; k++) picked.add(list[k].url)
        renderSelectionState()
        return
      }
    }
    picked.has(it.url) ? picked.delete(it.url) : picked.add(it.url)
    lastClickedUrl = it.url
    cell.classList.toggle('on', picked.has(it.url))
    updateBar()
  }
  return cell
}

function renderSelectionState() {
  document.querySelectorAll('#grid .cell').forEach((el) => {
    el.classList.toggle('on', picked.has(el.dataset.url))
  })
  updateBar()
}

function render() {
  renderKinds()
  const list = visible()
  const grid = $('grid')
  if (!grid) return
  grid.classList.toggle('view-masonry', viewMode === 'masonry')
  grid.classList.toggle('view-list', viewMode === 'list')
  grid.innerHTML = ''
  $('empty')?.classList.toggle('hidden', list.length > 0)
  if ($('ovStats')) {
    $('ovStats').textContent = `显示 ${list.length} / 共 ${data.items.length} 项媒体${picked.size ? ` · 已选 ${picked.size} 项` : ''}`
  }

  const groupByDom = Boolean($('groupDomainOn')?.checked) && viewMode !== 'masonry' && OV?.groupItemsByDomain
  if (groupByDom) {
    const groups = OV.groupItemsByDomain(list)
    for (const g of groups) {
      const hd = document.createElement('div')
      hd.className = 'ov-dom-group'
      hd.textContent = `${g.domain}（${g.items.length}）`
      grid.append(hd)
      for (const it of g.items) grid.append(buildCell(it, list))
    }
  } else {
    for (const it of list) grid.append(buildCell(it, list))
  }
  updateBar()
  probeAll(list)
}

function chosen() {
  return data.items.filter((x) => picked.has(x.url))
}

function updateBar() {
  const n = picked.size
  const imgCount = chosen().filter((x) => x.kind === 'image').length
  if ($('ovDock')) $('ovDock').classList.toggle('hidden', n === 0)
  if ($('ovDockCount')) $('ovDockCount').textContent = `已选 ${n} 项${imgCount && imgCount !== n ? `（${imgCount} 图）` : ''}`
  if ($('ovStats')) {
    const visCount = document.querySelectorAll('#grid .cell').length
    $('ovStats').textContent = `显示 ${visCount} / 共 ${data.items.length} 项媒体${n ? ` · 已选 ${n} 项` : ''}`
  }
  if ($('sendSel')) {
    $('sendSel').textContent = n ? `发送所选（${n}）` : '发送所选'
    $('sendSel').disabled = !n
  }
  if ($('copyUrls')) $('copyUrls').disabled = !n
  if ($('zipSel')) {
    $('zipSel').textContent = imgCount ? `打包 ZIP（${imgCount}）` : '打包 ZIP'
    $('zipSel').disabled = !imgCount
  }
  if ($('stitchSel')) {
    $('stitchSel').textContent = imgCount >= 2 ? `拼接图片（${imgCount}）` : imgCount === 1 ? '编辑标注（1）' : '编辑 / 拼接'
    $('stitchSel').disabled = imgCount < 1
  }
  if ($('compareSel')) {
    $('compareSel').textContent = imgCount >= 2 ? `对比分屏（${imgCount}）` : '对比分屏'
    $('compareSel').disabled = imgCount < 2
  }
  if ($('searchOne')) $('searchOne').disabled = !(n === 1 && chosen()[0]?.kind === 'image')
  if ($('aiName')) $('aiName').disabled = !n
  refreshNames()
}

const streams = () => (typeof arrangeSniffed === 'function' ? arrangeSniffed(data.sniffed) : data.sniffed).filter((x) => x.kind !== 'image').slice(0, 20)

function streamTagOf(u) {
  const s = String(u || '').toLowerCase()
  if (s.includes('.m3u8')) return 'HLS'
  if (s.includes('.mpd')) return 'DASH'
  if (s.includes('.mp4')) return 'MP4'
  if (s.includes('.webm')) return 'WebM'
  if (s.includes('.flv')) return 'FLV'
  return 'STREAM'
}

function renderStreams() {
  const list = streams()
  $('streams')?.classList.toggle('hidden', !list.length)
  if (!$('streamList')) return
  $('streamList').innerHTML = ''
  for (const s of list) {
    const row = document.createElement('div')
    row.className = 'it'
    const tag = document.createElement('span')
    tag.className = 'ov-stream-tag'
    tag.textContent = streamTagOf(s.url)
    const name = document.createElement('span')
    name.textContent = s.label || (typeof sniffLabel === 'function' ? sniffLabel(s) : s.url)
    name.title = s.url
    const cp = document.createElement('button')
    cp.type = 'button'
    cp.className = 'sec'
    cp.textContent = '复制'
    cp.onclick = async () => {
      try {
        await navigator.clipboard.writeText(s.url)
        msg('已复制视频流地址', 'ok')
      } catch {
        msg('复制失败', 'err')
      }
    }
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.textContent = '发送'
    btn.onclick = () => sendItems([{ kind: 'video', url: s.url }])
    row.append(tag, name, cp, btn)
    $('streamList').append(row)
  }
}

let probeToken = 0
async function probeAll(list) {
  const token = ++probeToken
  const todo = list.filter((it) => it.kind !== 'audio' && !it.fmt && !it.probed)
  let i = 0
  const worker = async () => {
    while (i < todo.length && token === probeToken) {
      const it = todo[i++]
      it.probing = true
      paintFormat(it._fmtEl, it)
      const r = await chrome_send({ type: 'cc-probe-media', url: it.url, referrer: data.page })
      it.probing = false
      it.probed = true
      if (r.ext) it.fmt = r.ext
      if (r.mime) it.mime = r.mime
      if (r.size) {
        it.size = r.size
        it.bytes = r.size
      }
      paintFormat(it._fmtEl, it)
      if (it._dimEl && r.size) it._dimEl.textContent = [it.w && it.h ? `${it.w}×${it.h}` : '', ovSize(r.size)].filter(Boolean).join(' · ')
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
}

// ---------- 增强原图查看器（底片缩略图条 + 滚轮缩放 + 直达精修） ----------
let vIdx = 0
let vList = []
let vScale = 'fit'
let vZoom = 1

function openViewer(it) {
  vList = visible().filter((x) => x.kind === 'image' || x.kind === 'video')
  vIdx = Math.max(0, vList.indexOf(it))
  $('viewer').classList.remove('hidden')
  document.body.classList.add('noscroll')
  renderViewerStrip()
  showViewer()
}

function closeViewer() {
  $('viewer').classList.add('hidden')
  document.body.classList.remove('noscroll')
  $('vStage').innerHTML = ''
}

function renderViewerStrip() {
  const strip = $('vStrip')
  if (!strip) return
  strip.innerHTML = ''
  vList.forEach((it, idx) => {
    const img = document.createElement('img')
    img.referrerPolicy = 'no-referrer'
    img.src = it.thumb || it.url
    img.className = idx === vIdx ? 'on' : ''
    img.title = it.name || it.url
    img.onclick = () => {
      vIdx = idx
      showViewer()
    }
    strip.append(img)
  })
}

function showViewer() {
  const it = vList[vIdx]
  if (!it) return closeViewer()
  vScale = 'fit'
  vZoom = 1
  const stage = $('vStage')
  stage.innerHTML = ''
  stage.classList.remove('full')
  let el
  if (it.kind === 'video') {
    el = document.createElement('video')
    el.controls = true
    el.src = it.url
  } else {
    el = document.createElement('img')
    el.referrerPolicy = 'no-referrer'
    el.src = it.url
    el.onload = () => {
      it.w = it.w || el.naturalWidth
      it.h = it.h || el.naturalHeight
      infoLine(it)
    }
    el.onerror = () => (stage.textContent = '原图加载失败（可能需要登录，或地址已失效）')
  }
  stage.append(el)
  $('vName').textContent = ccSniff.fileNameFor(it.url, it.fmt || S.extOfUrl(it.url))
  $('vPos').textContent = `${vIdx + 1} / ${vList.length}`
  infoLine(it)
  paintFormat($('vFmt'), it)
  if ($('vEditCollage')) $('vEditCollage').disabled = it.kind !== 'image'
  document.querySelectorAll('#vStrip img').forEach((im, idx) => {
    im.classList.toggle('on', idx === vIdx)
    if (idx === vIdx) im.scrollIntoView?.({ inline: 'center', behavior: 'smooth' })
  })
  if (!it.fmt && it.kind === 'image' && !it.probed) {
    chrome_send({ type: 'cc-probe-media', url: it.url, referrer: data.page }).then((r) => {
      it.probed = true
      if (r.ext) it.fmt = r.ext
      if (r.size) {
        it.size = r.size
        it.bytes = r.size
      }
      if (vList[vIdx] === it) {
        infoLine(it)
        paintFormat($('vFmt'), it)
        $('vName').textContent = ccSniff.fileNameFor(it.url, it.fmt || S.extOfUrl(it.url))
      }
    })
  }
}

function infoLine(it) {
  const bytesVal = it.bytes || it.size || 0
  $('vInfo').textContent = [it.fmt ? S.FORMAT_LABEL[it.fmt] || it.fmt : '', it.w && it.h ? `${it.w}×${it.h}` : '', bytesVal ? ovSize(bytesVal) : ''].filter(Boolean).join(' · ')
}

function stepViewer(d) {
  if (!vList.length) return
  vIdx = (vIdx + d + vList.length) % vList.length
  showViewer()
}

function toggleScale() {
  vScale = vScale === 'fit' ? 'full' : 'fit'
  vZoom = 1
  const img = $('vStage')?.querySelector('img')
  if (img) img.style.transform = ''
  $('vStage').classList.toggle('full', vScale === 'full')
}

async function saveViewer() {
  const it = vList[vIdx]
  if (!it) return
  const r = await chrome_send({ type: 'cc-save', url: it.url, referrer: data.page })
  $('vMsg').textContent = r.ok ? '已保存' : r.error || '保存失败'
}

/** 通过后台代取图片（绕过跨域限制），返回 Blob；data:/blob: 地址直接本地读取。 */
async function fetchImageBlob(url, referrer = '') {
  if (/^(data|blob):/i.test(String(url || ''))) return await (await fetch(url)).blob()
  const r = await chrome_send({ type: 'cc-fetch-image', url, referrer })
  if (r.ok && r.dataUrl) return await (await fetch(r.dataUrl)).blob()
  const direct = await fetch(url)
  if (!direct.ok) throw new Error(r.error || `HTTP ${direct.status}`)
  return await direct.blob()
}
globalThis.ccOvFetchBlob = fetchImageBlob
globalThis.ccOvGetAllImages = () => data.items.filter((x) => x.kind === 'image')

async function copyImageBlobToClipboard(blob) {
  const png =
    blob.type === 'image/png'
      ? blob
      : await new Promise((ok, fail) => {
          const objUrl = URL.createObjectURL(blob)
          const img = new Image()
          img.onload = () => {
            try {
              const c = document.createElement('canvas')
              c.width = img.naturalWidth
              c.height = img.naturalHeight
              c.getContext('2d').drawImage(img, 0, 0)
              c.toBlob((b) => (b ? ok(b) : fail(new Error('编码失败'))), 'image/png')
            } catch (e) {
              fail(e)
            } finally {
              URL.revokeObjectURL(objUrl)
            }
          }
          img.onerror = () => {
            URL.revokeObjectURL(objUrl)
            fail(new Error('图片解码失败'))
          }
          img.src = objUrl
        })
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

async function copySingleImage(it) {
  try {
    msg('正在复制图片到剪贴板…')
    const blob = await fetchImageBlob(it.url, data.page)
    await copyImageBlobToClipboard(blob)
    msg('已复制图片到剪贴板', 'ok')
  } catch (e) {
    msg(`无法复制图片（${e?.message || '跨域限制'}）`, 'err')
  }
}

async function copyViewerImage() {
  const it = vList[vIdx]
  if (!it) return
  try {
    $('vMsg').textContent = '正在准备图片…'
    const blob = await fetchImageBlob(it.url, data.page)
    await copyImageBlobToClipboard(blob)
    $('vMsg').textContent = '已复制图片'
  } catch (e) {
    $('vMsg').textContent = `无法复制图片（${e?.message || '跨域或权限限制'}），可以用“复制地址”`
  }
}

document.addEventListener('keydown', (e) => {
  if ($('viewer').classList.contains('hidden')) return
  if (e.key === 'Escape') closeViewer()
  else if (e.key === 'ArrowLeft') stepViewer(-1)
  else if (e.key === 'ArrowRight') stepViewer(1)
  else if (e.key === ' ') (e.preventDefault(), toggleScale())
  else if (e.key.toLowerCase() === 's') saveViewer()
  else return
  e.preventDefault()
})

// ---------- 鼠标拖拽框选（Marquee） ----------
let mqDrag = null
$('ovMain')?.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  if (e.target.closest('.cell, button, input, select, a, #streams, #ovStatusBar')) return
  mqDrag = { x0: e.clientX, y0: e.clientY, active: false }
  $('ovMarquee')?.classList.add('hidden')
})
window.addEventListener('pointermove', (e) => {
  if (!mqDrag) return
  const dx = e.clientX - mqDrag.x0
  const dy = e.clientY - mqDrag.y0
  if (!mqDrag.active && Math.hypot(dx, dy) < 8) return
  mqDrag.active = true
  const left = Math.min(mqDrag.x0, e.clientX)
  const top = Math.min(mqDrag.y0, e.clientY)
  const w = Math.abs(dx)
  const h = Math.abs(dy)
  const box = $('ovMarquee')
  if (box) {
    box.classList.remove('hidden')
    box.style.left = `${left}px`
    box.style.top = `${top}px`
    box.style.width = `${w}px`
    box.style.height = `${h}px`
  }
  const r2 = { left, top, right: left + w, bottom: top + h }
  document.querySelectorAll('#grid .cell').forEach((cell) => {
    const r = cell.getBoundingClientRect()
    const hit = r.left < r2.right && r.right > r2.left && r.top < r2.bottom && r.bottom > r2.top
    if (hit) picked.add(cell.dataset.url)
    else if (!e.shiftKey) picked.delete(cell.dataset.url)
  })
  renderSelectionState()
})
window.addEventListener('pointerup', () => {
  if (!mqDrag) return
  mqDrag = null
  $('ovMarquee')?.classList.add('hidden')
})

async function sendItems(items) {
  msg('发送中…')
  const r = await chrome_send({ type: 'cc-send-items', items, page: data.page, title: data.title })
  if (!r.ok) return msg(r.error || '发送失败', 'err')
  msg(r.pairing ? '第一次使用：请在电脑上点“允许”完成配对' : `已发送 ${r.sent} 项${r.failed ? `，${r.failed} 项失败：${r.error}` : ''}`, r.failed && !r.sent ? 'err' : 'ok')
}

async function chrome_send(m) {
  try {
    return (await api.runtime.sendMessage(m)) || { ok: false, error: '没有响应' }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

async function load() {
  const key = new URLSearchParams(location.search).get('k')
  const r = key ? await (api.storage.session || api.storage.local).get(key) : {}
  data = { page: '', title: '', items: [], sniffed: [], ...(r[key] || {}) }
  $('pageInfo').textContent = data.title || data.page
  document.title = `页面媒体总览 - ${data.title || data.page}`
  renderStreams()
  render()
}

// ---------- 筛选与视图事件绑定 ----------
$('ovSearch')?.addEventListener('input', () => {
  searchQuery = $('ovSearch').value
  render()
})
document.querySelectorAll('#ovViewModes button').forEach((b) => {
  b.onclick = () => {
    viewMode = b.dataset.view || 'grid'
    document.querySelectorAll('#ovViewModes button').forEach((x) => x.classList.toggle('on', x === b))
    render()
  }
})
$('ovCardSize')?.addEventListener('input', () => {
  document.body.style.setProperty('--mh-card-w', `${$('ovCardSize').value}px`)
})
document.querySelectorAll('#ovFmtPills button').forEach((b) => {
  b.onclick = () => {
    const f = b.dataset.fmt
    if (!f) return
    if (selectedFmts.has(f)) selectedFmts.delete(f)
    else selectedFmts.add(f)
    b.classList.toggle('on', selectedFmts.has(f))
    render()
  }
})
document.querySelectorAll('#ovRatioPills button').forEach((b) => {
  b.onclick = () => {
    ratioFilter = b.dataset.ratio || 'all'
    document.querySelectorAll('#ovRatioPills button').forEach((x) => x.classList.toggle('on', x === b))
    render()
  }
})
$('minSize').onchange = render
if ($('sortMode')) $('sortMode').onchange = render
if ($('dedupOn')) $('dedupOn').onchange = render
if ($('groupDomainOn')) $('groupDomainOn').onchange = render
if ($('ovResetFilters')) {
  $('ovResetFilters').onclick = () => {
    kind = 'all'
    ratioFilter = 'all'
    searchQuery = ''
    selectedFmts.clear()
    if ($('ovSearch')) $('ovSearch').value = ''
    if ($('minSize')) $('minSize').value = '0'
    if ($('sortMode')) $('sortMode').value = 'default'
    if ($('groupDomainOn')) $('groupDomainOn').checked = false
    document.querySelectorAll('#ovFmtPills button').forEach((x) => x.classList.remove('on'))
    document.querySelectorAll('#ovRatioPills button').forEach((x) => x.classList.toggle('on', x.dataset.ratio === 'all'))
    render()
  }
}

$('selAll').onclick = () => {
  for (const it of visible()) picked.add(it.url)
  renderSelectionState()
}
if ($('selInvert')) {
  $('selInvert').onclick = () => {
    for (const it of visible()) {
      if (picked.has(it.url)) picked.delete(it.url)
      else picked.add(it.url)
    }
    renderSelectionState()
  }
}
$('selNone').onclick = () => {
  picked.clear()
  renderSelectionState()
}
if ($('toggleNameBar')) {
  $('toggleNameBar').onclick = () => {
    const bar = $('nameBar')
    if (!bar) return
    const open = bar.classList.toggle('hidden')
    $('toggleNameBar').textContent = open ? '命名规则 ▾' : '命名规则 ▴'
  }
}

$('sendSel').onclick = () => {
  const list = chosen()
  const names = namesFor(list)
  sendItems(list.map((x, i) => ({ kind: x.kind, url: x.url, ...(names[i] ? { name: names[i] } : {}) })))
}
$('nameMode').onchange = () => {
  nameMode = $('nameMode').value
  saveNaming()
  paintNameBar()
}
$('tpl').oninput = () => {
  tplText = $('tpl').value
  saveNaming()
  refreshNames()
}
for (const k of TPL_CHIPS) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'sec'
  b.textContent = `{${k}}`
  b.onclick = () => {
    const el = $('tpl')
    const s = el.selectionStart ?? el.value.length
    el.value = el.value.slice(0, s) + `{${k}}` + el.value.slice(el.selectionEnd ?? s)
    el.focus()
    el.oninput()
  }
  $('tplChips').append(b)
}

$('aiName').onclick = async () => {
  const list = chosen()
  if (!list.length) return
  $('aiName').disabled = true
  msg($('ocrOn').checked && list.some((x) => x.kind === 'image') ? 'AI 正在读图并起名…（读图文字最多取前 12 张）' : 'AI 正在起名…')
  const origOf = (u) => {
    try {
      return decodeURIComponent(new URL(u).pathname.split('/').filter(Boolean).pop() || '')
    } catch {
      return ''
    }
  }
  const r = await chrome_send({
    type: 'cc-ai-name',
    title: data.title,
    page: data.page,
    excerpt: data.excerpt || '',
    ocr: $('ocrOn').checked,
    items: list.map((x) => ({ kind: x.kind, url: x.url, alt: x.alt && !['背景图', '页面声明', '视频封面'].includes(x.alt) ? x.alt : '', cap: x.cap || '', near: x.near || '', orig: origOf(x.url) })),
  })
  $('aiName').disabled = false
  if (!r.ok) return msg(r.error || 'AI 命名失败', 'err')
  const names = ccNaming.uniqueNames((r.names || []).map((n) => ccNaming.cleanName(n, 60)))
  names.forEach((n, i) => n && aiNames.set(list[i].url, n))
  const read = (r.ocr || []).filter(Boolean).length
  msg(`已给 ${names.filter(Boolean).length} 项起好名字${read ? `（读出了 ${read} 张图里的文字）` : ''}，可以在每一项下面直接改`, 'ok')
  refreshNames()
}

$('copyUrls').onclick = async () => {
  const mode = $('copyLinkMode')?.value || 'url'
  const list = chosen()
  const names = namesFor(list)
  const enriched = list.map((x, i) => ({ ...x, name: names[i] || x.name || x.alt || '' }))
  const text = OV?.formatLinksExport ? OV.formatLinksExport(enriched, mode) : list.map((x) => x.url).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    msg(`已按 ${mode.toUpperCase()} 格式复制 ${list.length} 项链接`, 'ok')
  } catch {
    msg('复制失败', 'err')
  }
}

async function convertImageBlob(blob, fmt, maxEdge = 0) {
  const needFmt = fmt && fmt !== 'orig'
  const needResize = maxEdge > 0
  if (!needFmt && !needResize) return { blob, ext: '' }
  const outFmt = needFmt ? fmt : (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
  const mime = outFmt === 'jpg' ? 'image/jpeg' : outFmt === 'webp' ? 'image/webp' : 'image/png'
  const out = await new Promise((ok, fail) => {
    const objUrl = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      try {
        let w = img.naturalWidth
        let h = img.naturalHeight
        if (needResize && Math.max(w, h) > maxEdge) {
          const k = maxEdge / Math.max(w, h)
          w = Math.max(1, Math.round(w * k))
          h = Math.max(1, Math.round(h * k))
        }
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')
        if (outFmt === 'jpg') {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, c.width, c.height)
        }
        ctx.drawImage(img, 0, 0, w, h)
        c.toBlob((b) => (b ? ok(b) : fail(new Error('格式转换失败'))), mime, 0.92)
      } catch (e) {
        fail(e)
      } finally {
        URL.revokeObjectURL(objUrl)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(objUrl)
      fail(new Error('图片解码失败'))
    }
    img.src = objUrl
  })
  return { blob: out, ext: needFmt ? fmt : '' }
}

if ($('zipSel')) {
  $('zipSel').onclick = async () => {
    const list = chosen().filter((x) => x.kind === 'image')
    if (!list.length) return msg('请先勾选要打包的图片', 'err')
    const targetFmt = $('zipFmt')?.value || 'orig'
    const maxEdge = Number($('zipMaxEdge')?.value) || 0
    const names = namesFor(list)
    $('zipSel').disabled = true
    const entries = []
    let failed = 0
    for (let i = 0; i < list.length; i++) {
      const it = list[i]
      msg(`正在获取并打包（${i + 1} / ${list.length}）…`)
      try {
        const raw = await fetchImageBlob(it.url, data.page)
        const { blob, ext: convExt } = await convertImageBlob(raw, targetFmt, maxEdge)
        const ext = convExt || it.fmt || ccSniff.extOfUrl(it.url) || (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
        const base = names[i] ? names[i].replace(/\.[a-z0-9]{2,5}$/i, '') : ccSniff.fileNameFor(it.url, ext).replace(/\.[a-z0-9]{2,5}$/i, '')
        entries.push({ name: `${base || `image_${i + 1}`}.${ext}`, data: new Uint8Array(await blob.arrayBuffer()) })
      } catch {
        failed++
      }
    }
    $('zipSel').disabled = false
    if (!entries.length) return msg('没有成功获取到任何图片（可能受站点登录或防盗链限制）', 'err')
    const zipBytes = ccZip.buildZip(entries)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([zipBytes], { type: 'application/zip' }))
    const baseTitle = (data.title || 'images').replace(/[\/:*?"<>|]/g, '_').slice(0, 48)
    a.download = `${baseTitle}-${entries.length}p.zip`
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    msg(`已打包下载 ${entries.length} 张图片${failed ? `（${failed} 张获取失败已跳过）` : ''}`, failed ? '' : 'ok')
  }
}

$('stitchSel').onclick = () => {
  const list = chosen().filter((x) => x.kind === 'image')
  if (!list.length) return msg('请至少勾选 1 张图片', 'err')
  const names = namesFor(list)
  const items = list.map((x, i) => ({ ...x, name: names[i] || '' }))
  globalThis.ccCollageUI?.open(items, { page: data.page, title: data.title })
}

if ($('compareSel')) {
  $('compareSel').onclick = () => {
    const list = chosen().filter((x) => x.kind === 'image')
    if (list.length < 2) return msg('请至少勾选 2 张图片进行对比分屏', 'err')
    const names = namesFor(list)
    const items = list.map((x, i) => ({ ...x, name: names[i] || '' }))
    globalThis.ccCollageUI?.open(items, { page: data.page, title: data.title, workMode: 'compare' })
  }
}

$('searchOne').onclick = async () => {
  const it = chosen()[0]
  const engines = await getEngines()
  const r = await chrome_send({ type: 'cc-search', url: it.url, engine: 'all' })
  if (!r.ok) msg(r.error, 'err')
  else msg(`已用 ${engines.length} 个搜索引擎各打开一个标签`, 'ok')
}

$('rescan').onclick = async () => {
  const key = new URLSearchParams(location.search).get('k')
  const tabId = data.tabId
  if (tabId == null) return msg('原网页已经关闭，无法重新扫描', 'err')
  const r = await chrome_send({ type: 'cc-run', action: 'overview', tabId })
  if (r.ok) {
    ;(api.storage.session || api.storage.local).remove(key)
    window.close()
  } else msg(r.error || '重新扫描失败', 'err')
}

$('streamAll').onclick = () => sendItems(streams().map((x) => ({ kind: 'video', url: x.url })))

async function onPage(action) {
  const tabId = data.tabId
  if (tabId == null) return msg('原网页已经关闭', 'err')
  const r = await chrome_send({ type: 'cc-run', action, tabId })
  if (!r.ok) return msg(r.error || '没有完成', 'err')
  return r
}

$('pickOnPage').onclick = async () => {
  if (!(await onPage('picker'))) return
  try {
    await api.tabs.update(data.tabId, { active: true })
  } catch { /* ignore */ }
  msg('已在原网页里打开点选：点图片、视频、链接来勾选，勾完点那里的“发送”', 'ok')
}

$('pageLinks').onclick = async () => {
  const r = await onPage('batch-links')
  if (r) msg(`已把 ${r.count} 条链接发到清影，请在电脑上选择要下载的`, 'ok')
}

;(async () => {
  try {
    const { ovNaming } = await api.storage.local.get('ovNaming')
    if (ovNaming && ['orig', 'tpl', 'ai'].includes(ovNaming.mode)) nameMode = ovNaming.mode
    if (ovNaming && typeof ovNaming.tpl === 'string' && ovNaming.tpl.trim()) tplText = ovNaming.tpl
  } catch { /* ignore */ }
  paintNameBar()
})()

const qsParams = new URLSearchParams(location.search)
const isDirectCollage = qsParams.get('collage') === '1'
const directShotKey = qsParams.get('shot') || ''
if (isDirectCollage) {
  document.title = '清影 · 拼图工作台'
  $('collage')?.classList.remove('hidden')
  document.body.classList.add('noscroll')
} else if (directShotKey) {
  document.title = '清影 · 截图编辑'
  $('collage')?.classList.remove('hidden')
  document.body.classList.add('noscroll')
} else {
  load()
}

$('vClose').onclick = closeViewer
$('vPrev').onclick = () => stepViewer(-1)
$('vNext').onclick = () => stepViewer(1)
$('vScale').onclick = toggleScale
$('vSave').onclick = saveViewer
$('vCopyImg').onclick = copyViewerImage
$('vCopyUrl').onclick = () => navigator.clipboard.writeText(vList[vIdx]?.url || '').then(() => ($('vMsg').textContent = '已复制地址'))
if ($('vEditCollage')) {
  $('vEditCollage').onclick = () => {
    const it = vList[vIdx]
    if (!it || it.kind !== 'image') return
    closeViewer()
    globalThis.ccCollageUI?.open([{ ...it, name: manual.get(it.url) || it.name || '' }], { page: data.page, title: data.title })
  }
}
$('vStage')?.addEventListener(
  'wheel',
  (e) => {
    const img = $('vStage')?.querySelector('img')
    if (!img) return
    e.preventDefault()
    vZoom = Math.max(0.5, Math.min(5, vZoom + (e.deltaY < 0 ? 0.15 : -0.15)))
    img.style.transform = vZoom === 1 ? '' : `scale(${vZoom.toFixed(2)})`
  },
  { passive: false },
)
$('viewer').addEventListener('click', (e) => e.target === $('vBody') && closeViewer())
