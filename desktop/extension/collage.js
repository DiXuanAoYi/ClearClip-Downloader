// 页面媒体总览：图片自动 / 手动排版拼接工作台。
// 依赖：collage-logic.js (globalThis.ccCollage)、overview.js 提供的 globalThis.ccOvFetchBlob。
;(() => {
  const C = globalThis.ccCollage
  const $ = (id) => document.getElementById(id)

  const FREE_PRESETS = {
    '1:1': [1440, 1440],
    '3:4': [1200, 1600],
    '4:3': [1600, 1200],
    '16:9': [1920, 1080],
    '9:16': [1080, 1920],
    A4: [1240, 1754],
  }

  const SIZE_PRESETS = {
    wechat: 1080,
    xhs: 1242,
    hd: 1920,
  }

  const st = {
    open: false,
    standalone: false,
    page: '',
    title: '',
    items: [], // [{ id, url, name, origIdx, bmp, thumbUrl, w, h, rot, flipX, zoom, panX, panY, fx, fy, fw, fh }]
    selId: null,
    workMode: 'auto', // 'auto' | 'free'
    autoMode: 'vertical', // 'vertical' | 'horizontal' | 'grid' | 'justified'
    sizeMode: 'auto', // 'auto' | 'wechat' | 'xhs' | 'hd' | 'custom'
    scale: 1,
    noUpscale: true,
    widthBase: 'original',
    targetWidth: 1080,
    heightBase: 'original',
    targetHeight: 1080,
    cols: 3,
    cellRatio: 'auto',
    fit: 'cover',
    rowHeight: 360,
    lastRow: 'left',
    freeW: 1440,
    freeH: 1440,
    padding: 16,
    gap: 12,
    radius: 0,
    bg: '#ffffff', // '#ffffff' | '#0b1424' | 'transparent' | custom hex
    showLabel: false,
    format: 'image/png',
    quality: 0.92,
    overPolicy: 'scale', // 'scale' | 'paginate'
    pageMaxH: 8000,
    layout: { canvasW: 1080, canvasH: 1080, boxes: [] },
    guides: [],
    drag: null,
    history: [],
    future: [],
    viewScale: 1,
    loading: false,
  }

  function savePrefs() {
    try {
      ;(globalThis.browser ?? globalThis.chrome)?.storage?.local?.set({
        collagePrefs: {
          sizeMode: st.sizeMode,
          scale: st.scale,
          noUpscale: st.noUpscale,
          widthBase: st.widthBase,
          heightBase: st.heightBase,
          padding: st.padding,
          gap: st.gap,
          radius: st.radius,
          bg: st.bg,
          format: st.format,
          quality: st.quality,
        },
      })
    } catch { /* ignore */ }
  }

  async function loadPrefs() {
    try {
      const r = await (globalThis.browser ?? globalThis.chrome)?.storage?.local?.get('collagePrefs')
      const p = r?.collagePrefs
      if (!p || typeof p !== 'object') return
      if (['auto', 'wechat', 'xhs', 'hd', 'custom'].includes(p.sizeMode)) st.sizeMode = p.sizeMode
      if ([1, 0.75, 0.5].includes(Number(p.scale))) st.scale = Number(p.scale)
      if (typeof p.noUpscale === 'boolean') st.noUpscale = p.noUpscale
      if (['original', 'max', 'median', 'min', 'custom'].includes(p.widthBase)) st.widthBase = p.widthBase
      if (['original', 'max', 'median', 'min', 'custom'].includes(p.heightBase)) st.heightBase = p.heightBase
      if (Number.isFinite(Number(p.padding))) st.padding = Number(p.padding)
      if (Number.isFinite(Number(p.gap))) st.gap = Number(p.gap)
      if (Number.isFinite(Number(p.radius))) st.radius = Number(p.radius)
      if (typeof p.bg === 'string') st.bg = p.bg
      if (['image/png', 'image/jpeg', 'image/webp'].includes(p.format)) st.format = p.format
      if (Number.isFinite(Number(p.quality))) st.quality = Number(p.quality)
    } catch { /* ignore */ }
  }

  const cMsg = (t, cls = '') => {
    const el = $('cMsg')
    if (!el) return
    el.textContent = t
    el.className = cls
  }

  function snapshot() {
    return JSON.stringify({
      workMode: st.workMode,
      autoMode: st.autoMode,
      freeW: st.freeW,
      freeH: st.freeH,
      items: st.items.map(({ id, rot, flipX, zoom, panX, panY, fx, fy, fw, fh }) => ({ id, rot, flipX, zoom, panX, panY, fx, fy, fw, fh })),
    })
  }

  function pushHistory() {
    const snap = snapshot()
    if (st.history[st.history.length - 1] === snap) return
    st.history.push(snap)
    if (st.history.length > 50) st.history.shift()
    st.future = []
    updateUndoButtons()
  }

  function applySnapshot(snap) {
    const s = JSON.parse(snap)
    st.workMode = s.workMode
    st.autoMode = s.autoMode
    st.freeW = s.freeW
    st.freeH = s.freeH
    const byId = new Map(st.items.map((x) => [x.id, x]))
    const next = []
    for (const m of s.items) {
      const it = byId.get(m.id)
      if (!it) continue
      Object.assign(it, { rot: m.rot, flipX: m.flipX, zoom: m.zoom, panX: m.panX, panY: m.panY, fx: m.fx, fy: m.fy, fw: m.fw, fh: m.fh })
      next.push(it)
    }
    st.items = next
    if (!st.items.some((x) => x.id === st.selId)) st.selId = st.items[0]?.id || null
    syncControls()
    renderList()
    recomputeAndDraw()
  }

  function undo() {
    if (st.history.length <= 1) return
    st.future.push(st.history.pop())
    applySnapshot(st.history[st.history.length - 1])
    updateUndoButtons()
  }

  function redo() {
    if (!st.future.length) return
    const next = st.future.pop()
    st.history.push(next)
    applySnapshot(next)
    updateUndoButtons()
  }

  function updateUndoButtons() {
    $('cUndo').disabled = st.history.length <= 1
    $('cRedo').disabled = !st.future.length
  }

  function labelHeight() {
    return st.showLabel ? 30 : 0
  }

  function computeCurrentLayout() {
    if (st.workMode === 'free') {
      const lh = labelHeight()
      return {
        canvasW: Math.max(200, Math.round(st.freeW)),
        canvasH: Math.max(200, Math.round(st.freeH)),
        boxes: st.items.map((it) => ({
          id: it.id,
          x: Math.round(it.fx || 0),
          y: Math.round(it.fy || 0),
          w: Math.max(24, Math.round(it.fw || 200)),
          h: Math.max(24, Math.round(it.fh || 200)),
          fit: 'contain',
          labelY: lh ? Math.round((it.fy || 0) + (it.fh || 200)) : 0,
        })),
      }
    }
    const presetW = SIZE_PRESETS[st.sizeMode]
    const effSizeMode = st.sizeMode === 'auto' ? 'auto' : 'custom'
    const effWidthBase = st.sizeMode === 'auto' ? st.widthBase : 'custom'
    const effHeightBase = st.sizeMode === 'auto' ? st.heightBase : 'custom'
    const effTargetW = presetW || st.targetWidth
    return C.computeLayout(st.items, {
      mode: st.autoMode,
      sizeMode: effSizeMode,
      scale: st.scale,
      noUpscale: st.noUpscale,
      padding: st.padding,
      gap: st.gap,
      widthBase: effWidthBase,
      targetWidth: effTargetW,
      heightBase: effHeightBase,
      targetHeight: st.targetHeight,
      cols: st.cols,
      cellRatio: st.cellRatio,
      fit: st.fit,
      rowHeight: st.rowHeight,
      lastRow: st.lastRow,
      labelHeight: labelHeight(),
    })
  }

  function initFreeFromAuto() {
    const prevMode = st.workMode
    st.workMode = 'auto'
    const autoLayout = computeCurrentLayout()
    st.workMode = prevMode
    const lim = C.checkLimits(autoLayout.canvasW, autoLayout.canvasH, 4000, 16_000_000)
    const k = lim.scale
    st.freeW = Math.max(300, Math.round(autoLayout.canvasW * k))
    st.freeH = Math.max(300, Math.round(autoLayout.canvasH * k))
    const byId = new Map(autoLayout.boxes.map((b) => [b.id, b]))
    for (const it of st.items) {
      const b = byId.get(it.id)
      if (!b) continue
      it.fx = Math.round(b.x * k)
      it.fy = Math.round(b.y * k)
      it.fw = Math.max(40, Math.round(b.w * k))
      it.fh = Math.max(40, Math.round(b.h * k))
    }
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2)
    if (rad <= 0) return void ctx.rect(x, y, w, h)
    ctx.moveTo(x + rad, y)
    ctx.arcTo(x + w, y, x + w, y + h, rad)
    ctx.arcTo(x + w, y + h, x, y + h, rad)
    ctx.arcTo(x, y + h, x, y, rad)
    ctx.arcTo(x, y, x + w, y, rad)
    ctx.closePath()
  }

  /** 将当前布局绘制到目标 2D 上下文（支持预览缩放、分页偏移与导出）。 */
  function renderToContext(ctx, layout, { scale = 1, offsetY = 0, outW = layout.canvasW, outH = layout.canvasH, showOverlay = false } = {}) {
    ctx.save()
    ctx.clearRect(0, 0, outW, outH)
    if (st.bg !== 'transparent') {
      ctx.fillStyle = st.bg
      ctx.fillRect(0, 0, outW, outH)
    } else if (showOverlay) {
      // 透明底棋盘格预览
      const sz = 12
      ctx.fillStyle = '#d6dce6'
      ctx.fillRect(0, 0, outW, outH)
      ctx.fillStyle = '#f2f5fa'
      for (let y = 0; y < outH; y += sz) {
        for (let x = ((y / sz) % 2) * sz; x < outW; x += sz * 2) ctx.fillRect(x, y, sz, sz)
      }
    }

    ctx.scale(scale, scale)
    ctx.translate(0, -offsetY)

    const byId = new Map(st.items.map((x, idx) => [x.id, { it: x, idx }]))
    const r = st.radius
    for (const box of layout.boxes) {
      const entry = byId.get(box.id)
      if (!entry || !entry.it.bmp) continue
      const { it, idx } = entry
      const eff = C.effectiveSize(it.w, it.h, it.rot)
      const dr = C.imageDrawRect(eff.w, eff.h, box.w, box.h, box.fit, it.zoom, it.panX, it.panY)

      ctx.save()
      ctx.beginPath()
      roundedRectPath(ctx, box.x, box.y, box.w, box.h, r)
      ctx.clip()

      // 移动到图片绘制中心，再应用旋转与翻转
      const cx = box.x + dr.dx + dr.dw / 2
      const cy = box.y + dr.dy + dr.dh / 2
      ctx.translate(cx, cy)
      const rad = (((it.rot || 0) % 360) * Math.PI) / 180
      if (rad) ctx.rotate(rad)
      if (it.flipX) ctx.scale(-1, 1)
      const swap = ((Math.round((it.rot || 0) / 90) % 2) + 2) % 2 === 1
      const drawW = swap ? dr.dh : dr.dw
      const drawH = swap ? dr.dw : dr.dh
      ctx.drawImage(it.bmp, -drawW / 2, -drawH / 2, drawW, drawH)
      ctx.restore()

      if (st.showLabel && box.labelY) {
        const darkBg = st.bg === '#0b1424' || st.bg === '#000000'
        ctx.fillStyle = darkBg ? '#d8e3f5' : '#2c3a4f'
        ctx.font = '600 15px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
        ctx.textBaseline = 'middle'
        ctx.textAlign = 'left'
        const label = `${idx + 1}. ${it.name || ''}`.slice(0, 40)
        ctx.fillText(label, box.x + 4, box.labelY + 15, Math.max(20, box.w - 8))
      }

      if (showOverlay && it.id === st.selId) {
        ctx.save()
        ctx.strokeStyle = '#ffb547'
        ctx.lineWidth = Math.max(2, 2.5 / scale)
        ctx.strokeRect(box.x, box.y, box.w, box.h)
        if (st.workMode === 'free') {
          const hs = Math.max(10, 12 / scale)
          ctx.fillStyle = '#ffb547'
          ctx.fillRect(box.x + box.w - hs, box.y + box.h - hs, hs, hs)
        }
        ctx.restore()
      }
    }

    // 自由画布磁吸参考线
    if (showOverlay && st.guides.length) {
      ctx.save()
      ctx.strokeStyle = '#4be3d0'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
      ctx.setLineDash([6 / scale, 4 / scale])
      for (const g of st.guides) {
        ctx.beginPath()
        if (g.axis === 'x') {
          ctx.moveTo(g.pos, 0)
          ctx.lineTo(g.pos, layout.canvasH)
        } else {
          ctx.moveTo(0, g.pos)
          ctx.lineTo(layout.canvasW, g.pos)
        }
        ctx.stroke()
      }
      ctx.restore()
    }
    ctx.restore()
  }

  function recomputeAndDraw() {
    st.layout = computeCurrentLayout()
    const stage = $('cStage')
    const cv = $('cCanvas')
    if (!stage || !cv) return
    const availW = Math.max(260, stage.clientWidth - 36)
    const availH = Math.max(220, stage.clientHeight - 36)
    const fitScale = Math.min(1, availW / st.layout.canvasW, availH / st.layout.canvasH)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    st.viewScale = fitScale
    const cssW = Math.max(1, Math.round(st.layout.canvasW * fitScale))
    const cssH = Math.max(1, Math.round(st.layout.canvasH * fitScale))
    cv.style.width = `${cssW}px`
    cv.style.height = `${cssH}px`
    cv.width = Math.max(1, Math.round(cssW * dpr))
    cv.height = Math.max(1, Math.round(cssH * dpr))
    const ctx = cv.getContext('2d')
    renderToContext(ctx, st.layout, { scale: fitScale * dpr, outW: cv.width, outH: cv.height, showOverlay: true })
    updateExportInfo()
    updateSelBar()
  }

  function estimateBytes(w, h) {
    const px = w * h
    if (st.format === 'image/png') return px * 1.15
    if (st.format === 'image/webp') return px * 0.22 * st.quality
    return px * 0.32 * st.quality
  }

  function formatBytes(b) {
    if (b >= 1048576) return `约 ${(b / 1048576).toFixed(1)} MB`
    return `约 ${Math.max(1, Math.round(b / 1024))} KB`
  }

  function updateExportInfo() {
    const { canvasW, canvasH } = st.layout
    const lim = C.checkLimits(canvasW, canvasH)
    $('cDropEmpty')?.classList.toggle('hidden', st.items.length > 0 || st.loading)
    $('cCanvas').classList.toggle('hidden', st.items.length === 0)
    $('cDim').textContent = st.items.length
      ? `${canvasW} × ${canvasH} px · ${st.items.length} 张 · ${formatBytes(estimateBytes(canvasW, canvasH))}`
      : '尚未添加图片'
    const warn = $('cLimitWarn')
    warn.classList.toggle('hidden', lim.ok)
    if (!lim.ok) {
      const scaledW = Math.round(canvasW * lim.scale)
      const scaledH = Math.round(canvasH * lim.scale)
      const pages = C.sliceVerticalPages(st.layout, st.pageMaxH)
      $('cLimitText').textContent = `${lim.reason}。将按所选策略导出（缩放为 ${scaledW}×${scaledH}，或分成 ${pages.length} 张长图）。`
    }
    $('cExportSave').disabled = !st.items.length || st.loading
    $('cExportCopy').disabled = !st.items.length || st.loading
  }

  function updateSelBar() {
    const it = st.items.find((x) => x.id === st.selId)
    const bar = $('cSelBar')
    bar.classList.toggle('hidden', !it)
    if (!it) return
    $('cSelName').textContent = `${st.items.indexOf(it) + 1}. ${it.name}`
    $('cSelZoom').textContent = `${Math.round((it.zoom || 1) * 100)}%`
    $('cLayerUp').classList.toggle('hidden', st.workMode !== 'free')
    $('cLayerDown').classList.toggle('hidden', st.workMode !== 'free')
  }

  function renderList() {
    const ul = $('cList')
    ul.innerHTML = ''
    $('cCount').textContent = `图片顺序（${st.items.length}）`
    st.items.forEach((it, idx) => {
      const row = document.createElement('div')
      row.className = `c-item${it.id === st.selId ? ' on' : ''}`
      row.draggable = true
      row.dataset.id = it.id
      const img = document.createElement('img')
      img.src = it.thumbUrl || it.url
      const info = document.createElement('div')
      info.className = 'c-meta'
      const t = document.createElement('b')
      t.textContent = `${idx + 1}. ${it.name}`
      const d = document.createElement('small')
      d.textContent = `${it.w}×${it.h}${it.rot ? ` · ${it.rot}°` : ''}`
      info.append(t, d)
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'sec small'
      del.textContent = '✕'
      del.title = '从拼图中移除'
      del.onclick = (e) => {
        e.stopPropagation()
        removeItem(it.id)
      }
      row.append(img, info, del)
      row.onclick = () => {
        st.selId = it.id
        renderList()
        recomputeAndDraw()
      }
      row.ondragstart = (e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', it.id)
        row.classList.add('dragging')
      }
      row.ondragend = () => row.classList.remove('dragging')
      row.ondragover = (e) => (e.preventDefault(), row.classList.add('over'))
      row.ondragleave = () => row.classList.remove('over')
      row.ondrop = (e) => {
        e.preventDefault()
        row.classList.remove('over')
        const fromId = e.dataTransfer.getData('text/plain')
        if (!fromId || fromId === it.id) return
        const fi = st.items.findIndex((x) => x.id === fromId)
        const ti = st.items.findIndex((x) => x.id === it.id)
        if (fi < 0 || ti < 0) return
        const [moved] = st.items.splice(fi, 1)
        st.items.splice(ti, 0, moved)
        pushHistory()
        renderList()
        recomputeAndDraw()
      }
      ul.append(row)
    })
  }

  function removeItem(id) {
    const idx = st.items.findIndex((x) => x.id === id)
    if (idx < 0) return
    const [gone] = st.items.splice(idx, 1)
    try { gone.bmp?.close() } catch { /* ignore */ }
    if (gone.thumbUrl?.startsWith('blob:')) URL.revokeObjectURL(gone.thumbUrl)
    if (st.selId === id) st.selId = st.items[Math.min(idx, st.items.length - 1)]?.id || null
    pushHistory()
    renderList()
    recomputeAndDraw()
  }

  function syncControls() {
    document.querySelectorAll('#cWorkTabs button').forEach((b) => b.classList.toggle('on', b.dataset.work === st.workMode))
    $('cAutoOpts').classList.toggle('hidden', st.workMode !== 'auto')
    $('cFreeOpts').classList.toggle('hidden', st.workMode !== 'free')
    document.querySelectorAll('#cAutoModes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.autoMode))
    $('cOptVert').classList.toggle('hidden', st.autoMode !== 'vertical')
    $('cOptHoriz').classList.toggle('hidden', st.autoMode !== 'horizontal')
    $('cOptGrid').classList.toggle('hidden', st.autoMode !== 'grid')
    $('cOptJust').classList.toggle('hidden', st.autoMode !== 'justified')
    const isAutoSize = st.sizeMode === 'auto'
    const isPreset = Boolean(SIZE_PRESETS[st.sizeMode])
    $('cSizeMode').value = st.sizeMode
    $('cScale').value = String(st.scale)
    $('cNoUpscale').checked = st.noUpscale
    $('cWidthBase').value = isAutoSize ? st.widthBase : 'custom'
    $('cWidthBase').disabled = !isAutoSize
    $('cTargetW').value = isPreset ? SIZE_PRESETS[st.sizeMode] : st.targetWidth
    $('cTargetW').disabled = isPreset || (isAutoSize && st.widthBase !== 'custom')
    $('cHeightBase').value = isAutoSize ? st.heightBase : 'custom'
    $('cHeightBase').disabled = !isAutoSize
    $('cTargetH').value = st.targetHeight
    $('cTargetH').disabled = isAutoSize && st.heightBase !== 'custom'
    $('cCols').value = st.cols
    $('cGridW').value = isPreset ? SIZE_PRESETS[st.sizeMode] : st.targetWidth
    $('cGridWBox')?.classList.toggle('hidden', isAutoSize)
    $('cCellRatio').value = st.cellRatio
    $('cFit').value = st.fit
    $('cJustW').value = isPreset ? SIZE_PRESETS[st.sizeMode] : st.targetWidth
    $('cJustWBox')?.classList.toggle('hidden', isAutoSize)
    $('cRowHBox')?.classList.toggle('hidden', isAutoSize)
    $('cRowH').value = st.rowHeight
    $('cLastRow').value = st.lastRow
    $('cFreeW').value = st.freeW
    $('cFreeH').value = st.freeH
    $('cPad').value = st.padding
    $('cPadVal').textContent = `${st.padding}px`
    $('cGap').value = st.gap
    $('cGapVal').textContent = `${st.gap}px`
    $('cRad').value = st.radius
    $('cRadVal').textContent = `${st.radius}px`
    $('cShowLabel').checked = st.showLabel
    $('cFormat').value = st.format
    $('cQualBox').classList.toggle('hidden', st.format === 'image/png')
    $('cQual').value = Math.round(st.quality * 100)
    $('cQualVal').textContent = `${Math.round(st.quality * 100)}%`
    $('cOverPolicy').value = st.overPolicy
  }

  // ---------- 画布指针交互（自动模式交换槽位 / 自由画布拖动与缩放） ----------

  function canvasPoint(e) {
    const cv = $('cCanvas')
    const r = cv.getBoundingClientRect()
    return {
      x: (e.clientX - r.left) / (st.viewScale || 1),
      y: (e.clientY - r.top) / (st.viewScale || 1),
    }
  }

  function hitBox(pt) {
    for (let i = st.layout.boxes.length - 1; i >= 0; i--) {
      const b = st.layout.boxes[i]
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return b
    }
    return null
  }

  function onPointerDown(e) {
    if (e.button !== 0) return
    const pt = canvasPoint(e)
    const box = hitBox(pt)
    if (!box) {
      st.selId = null
      renderList()
      recomputeAndDraw()
      return
    }
    st.selId = box.id
    renderList()
    const hs = Math.max(14, 16 / (st.viewScale || 1))
    const onHandle = st.workMode === 'free' && pt.x >= box.x + box.w - hs && pt.y >= box.y + box.h - hs
    const it = st.items.find((x) => x.id === box.id)
    st.drag = {
      id: box.id,
      kind: st.workMode === 'free' ? (onHandle ? 'resize' : 'move') : 'swap',
      startPt: pt,
      origX: box.x,
      origY: box.y,
      origW: box.w,
      origH: box.h,
      origPanX: it?.panX || 0,
      origPanY: it?.panY || 0,
      moved: false,
    }
    $('cCanvas').setPointerCapture?.(e.pointerId)
    recomputeAndDraw()
  }

  function onPointerMove(e) {
    if (!st.drag) return
    const pt = canvasPoint(e)
    const dx = pt.x - st.drag.startPt.x
    const dy = pt.y - st.drag.startPt.y
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) st.drag.moved = true
    const it = st.items.find((x) => x.id === st.drag.id)
    if (!it) return

    if (st.drag.kind === 'move') {
      const others = st.layout.boxes.filter((b) => b.id !== it.id)
      const snapped = C.snapBox(
        { id: it.id, x: st.drag.origX + dx, y: st.drag.origY + dy, w: st.drag.origW, h: st.drag.origH },
        others,
        st.freeW,
        st.freeH,
        Math.max(8, 10 / (st.viewScale || 1)),
      )
      it.fx = snapped.x
      it.fy = snapped.y
      st.guides = snapped.guides
      recomputeAndDraw()
    } else if (st.drag.kind === 'resize') {
      const ratio = st.drag.origW / Math.max(1, st.drag.origH)
      const nw = Math.max(40, Math.round(st.drag.origW + dx))
      const nh = Math.max(40, Math.round(nw / ratio))
      it.fw = nw
      it.fh = nh
      recomputeAndDraw()
    }
  }

  function onPointerUp(e) {
    if (!st.drag) return
    const d = st.drag
    st.drag = null
    st.guides = []
    if (d.kind === 'swap' && d.moved) {
      const pt = canvasPoint(e)
      const target = hitBox(pt)
      if (target && target.id !== d.id) {
        const a = st.items.findIndex((x) => x.id === d.id)
        const b = st.items.findIndex((x) => x.id === target.id)
        if (a >= 0 && b >= 0) {
          ;[st.items[a], st.items[b]] = [st.items[b], st.items[a]]
          pushHistory()
          renderList()
        }
      }
    } else if ((d.kind === 'move' || d.kind === 'resize') && d.moved) {
      pushHistory()
    }
    recomputeAndDraw()
  }

  // ---------- 导出（本地保存 / 复制到剪贴板 / 大图分页） ----------

  async function renderBlob(layout, { scale = 1, offsetY = 0, outW, outH, mime = st.format, quality = st.quality }) {
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.round(outW))
    cv.height = Math.max(1, Math.round(outH))
    const ctx = cv.getContext('2d')
    renderToContext(ctx, layout, { scale, offsetY, outW: cv.width, outH: cv.height, showOverlay: false })
    return await new Promise((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error('导出编码失败'))), mime, quality))
  }

  function triggerDownload(blob, filename) {
    const u = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = u
    a.download = filename
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(u), 3000)
  }

  function exportExt() {
    if (st.format === 'image/jpeg') return 'jpg'
    if (st.format === 'image/webp') return 'webp'
    return 'png'
  }

  async function exportSave() {
    if (!st.items.length) return
    const layout = st.layout
    const lim = C.checkLimits(layout.canvasW, layout.canvasH)
    const baseName = (typeof ccNaming !== 'undefined' ? ccNaming.cleanName(st.title, 48) : '') || 'clearclip-collage'
    const ext = exportExt()
    try {
      cMsg('正在生成拼图…')
      if (!lim.ok && st.overPolicy === 'paginate') {
        const pages = C.sliceVerticalPages(layout, st.pageMaxH)
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i]
          const pLim = C.checkLimits(layout.canvasW, p.h)
          const k = pLim.scale
          const blob = await renderBlob(layout, { scale: k, offsetY: p.y, outW: layout.canvasW * k, outH: p.h * k })
          triggerDownload(blob, `${baseName}-拼图-${String(i + 1).padStart(2, '0')}.${ext}`)
        }
        cMsg(`已分段保存 ${pages.length} 张长图`, 'ok')
      } else {
        const k = lim.ok ? 1 : lim.scale
        const blob = await renderBlob(layout, { scale: k, outW: layout.canvasW * k, outH: layout.canvasH * k })
        triggerDownload(blob, `${baseName}-拼图-${st.items.length}张.${ext}`)
        cMsg(`已保存拼图（${Math.round(layout.canvasW * k)}×${Math.round(layout.canvasH * k)}）`, 'ok')
      }
    } catch (e) {
      cMsg(e?.message || '导出失败', 'err')
    }
  }

  async function exportCopy() {
    if (!st.items.length) return
    const layout = st.layout
    const lim = C.checkLimits(layout.canvasW, layout.canvasH)
    const k = lim.ok ? 1 : lim.scale
    try {
      cMsg('正在复制到剪贴板…')
      const blob = await renderBlob(layout, { scale: k, outW: layout.canvasW * k, outH: layout.canvasH * k, mime: 'image/png', quality: 1 })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      cMsg('已复制拼图到剪贴板', 'ok')
    } catch (e) {
      cMsg(`复制失败：${e?.message || '请改用“保存本地”'}`, 'err')
    }
  }

  // ---------- 打开 / 关闭 ----------

  function releaseItems() {
    for (const it of st.items) {
      try { it.bmp?.close() } catch { /* ignore */ }
      if (it.thumbUrl?.startsWith('blob:')) URL.revokeObjectURL(it.thumbUrl)
    }
    st.items = []
    st.selId = null
    st.history = []
    st.future = []
  }

  async function addLocalFiles(fileList) {
    const files = [...(fileList || [])].filter((f) => f && (/^image\//i.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name || '')))
    if (!files.length) return
    const wasEmpty = st.items.length === 0
    let added = 0
    const startIdx = st.items.length
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      try {
        const bmp = await createImageBitmap(f)
        const thumbUrl = URL.createObjectURL(f)
        st.items.push({
          id: `local_${startIdx + i}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          url: thumbUrl,
          name: f.name || `本地图片 ${startIdx + i + 1}`,
          origIdx: startIdx + i,
          bmp,
          thumbUrl,
          w: bmp.width,
          h: bmp.height,
          rot: 0,
          flipX: false,
          zoom: 1,
          panX: 0,
          panY: 0,
          fx: 0,
          fy: 0,
          fw: 200,
          fh: 200,
        })
        added++
      } catch { /* skip unreadable */ }
    }
    if (!added) return cMsg('选中的文件无法作为图片读取', 'err')
    if (!st.selId) st.selId = st.items[0]?.id || null
    if (wasEmpty && st.items.length >= 2) {
      const rec = C.recommendLayout(st.items)
      st.autoMode = rec.mode
      st.cols = rec.cols
    }
    if (st.workMode === 'free') initFreeFromAuto()
    pushHistory()
    syncControls()
    renderList()
    recomputeAndDraw()
    cMsg(`已添加 ${added} 张本地图片（共 ${st.items.length} 张）`, 'ok')
  }

  async function openCollage(list, { page = '', title = '', standalone = false } = {}) {
    releaseItems()
    await loadPrefs()
    st.open = true
    st.standalone = Boolean(standalone)
    st.page = page
    st.title = title
    st.workMode = 'auto'
    $('collage').classList.remove('hidden')
    document.body.classList.add('noscroll')
    syncControls()
    if (!list || !list.length) {
      st.loading = false
      pushHistory()
      renderList()
      recomputeAndDraw()
      cMsg('请添加本地图片、拖入文件或 Ctrl+V 粘贴开始拼图')
      return
    }
    st.loading = true
    cMsg(`正在加载 ${list.length} 张图片…`)

    let okCount = 0
    let failCount = 0
    const results = new Array(list.length)
    let cursor = 0
    const worker = async () => {
      while (cursor < list.length && st.open) {
        const idx = cursor++
        const src = list[idx]
        try {
          const blob = await globalThis.ccOvFetchBlob(src.url, page)
          const bmp = await createImageBitmap(blob)
          const thumbUrl = URL.createObjectURL(blob)
          const name = src.name || (typeof ccSniff !== 'undefined' ? ccSniff.fileNameFor(src.url, src.fmt || '') : `图片 ${idx + 1}`)
          results[idx] = {
            id: `img_${idx}_${Date.now()}`,
            url: src.url,
            name,
            origIdx: idx,
            bmp,
            thumbUrl,
            w: bmp.width,
            h: bmp.height,
            rot: 0,
            flipX: false,
            zoom: 1,
            panX: 0,
            panY: 0,
            fx: 0,
            fy: 0,
            fw: 200,
            fh: 200,
          }
          okCount++
        } catch {
          failCount++
        }
        cMsg(`正在加载图片：${okCount + failCount} / ${list.length}${failCount ? `（${failCount} 张失败）` : ''}`)
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
    if (!st.open) return
    st.loading = false
    st.items = results.filter(Boolean)
    st.selId = st.items[0]?.id || null
    if (!st.items.length) {
      cMsg('没有成功加载到可拼接的图片（可能是网站防盗链限制，可尝试添加本地图片或授权扩展访问该网站）', 'err')
    } else {
      const rec = C.recommendLayout(st.items)
      st.autoMode = rec.mode
      st.cols = rec.cols
      syncControls()
      cMsg(failCount ? `已加载 ${st.items.length} 张图片（${failCount} 张因跨域或失效跳过）` : `已加载 ${st.items.length} 张图片（按原始尺寸自适应画布），可拖拽调序或继续添加本地图片`, 'ok')
    }
    pushHistory()
    renderList()
    recomputeAndDraw()
  }

  function closeCollage() {
    st.open = false
    $('collage').classList.add('hidden')
    document.body.classList.remove('noscroll')
    releaseItems()
    if (st.standalone) window.close()
  }

  // ---------- 事件绑定 ----------

  function bindEvents() {
    $('cClose').onclick = closeCollage
    $('cUndo').onclick = undo
    $('cRedo').onclick = redo

    document.querySelectorAll('#cWorkTabs button').forEach((b) => {
      b.onclick = () => {
        const next = b.dataset.work
        if (next === st.workMode) return
        if (next === 'free') initFreeFromAuto()
        st.workMode = next
        pushHistory()
        syncControls()
        recomputeAndDraw()
      }
    })

    document.querySelectorAll('#cAutoModes button').forEach((b) => {
      b.onclick = () => {
        st.autoMode = b.dataset.mode
        pushHistory()
        syncControls()
        recomputeAndDraw()
      }
    })

    $('cSizeMode').onchange = () => {
      st.sizeMode = $('cSizeMode').value
      if (SIZE_PRESETS[st.sizeMode]) st.targetWidth = SIZE_PRESETS[st.sizeMode]
      savePrefs()
      syncControls()
      recomputeAndDraw()
    }
    $('cScale').onchange = () => ((st.scale = Number($('cScale').value) || 1), savePrefs(), recomputeAndDraw())
    $('cNoUpscale').onchange = () => ((st.noUpscale = $('cNoUpscale').checked), savePrefs(), recomputeAndDraw())
    $('cWidthBase').onchange = () => ((st.widthBase = $('cWidthBase').value), savePrefs(), syncControls(), recomputeAndDraw())
    $('cTargetW').oninput = () => ((st.targetWidth = Number($('cTargetW').value) || 1080), recomputeAndDraw())
    $('cHeightBase').onchange = () => ((st.heightBase = $('cHeightBase').value), savePrefs(), syncControls(), recomputeAndDraw())
    $('cTargetH').oninput = () => ((st.targetHeight = Number($('cTargetH').value) || 1080), recomputeAndDraw())
    $('cCols').oninput = () => ((st.cols = Number($('cCols').value) || 3), recomputeAndDraw())
    $('cGridW').oninput = () => ((st.targetWidth = Number($('cGridW').value) || 1440), recomputeAndDraw())
    $('cCellRatio').onchange = () => ((st.cellRatio = $('cCellRatio').value), recomputeAndDraw())
    $('cFit').onchange = () => ((st.fit = $('cFit').value), recomputeAndDraw())
    $('cJustW').oninput = () => ((st.targetWidth = Number($('cJustW').value) || 1440), recomputeAndDraw())
    $('cRowH').oninput = () => ((st.rowHeight = Number($('cRowH').value) || 360), recomputeAndDraw())
    $('cLastRow').onchange = () => ((st.lastRow = $('cLastRow').value), recomputeAndDraw())

    // 本地图片选择 / 拖拽 / 粘贴
    const pickLocal = () => $('cLocalFiles')?.click()
    $('cAddLocal').onclick = pickLocal
    $('cDropPick').onclick = pickLocal
    $('cLocalFiles').onchange = (e) => {
      const files = e.target.files
      if (files?.length) void addLocalFiles(files)
      e.target.value = ''
    }
    const overlay = $('collage')
    overlay.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault()
        overlay.classList.add('c-drop-active')
      }
    })
    overlay.addEventListener('dragleave', (e) => {
      if (e.target === overlay) overlay.classList.remove('c-drop-active')
    })
    overlay.addEventListener('drop', (e) => {
      overlay.classList.remove('c-drop-active')
      if (e.dataTransfer?.files?.length) {
        e.preventDefault()
        void addLocalFiles(e.dataTransfer.files)
      }
    })
    document.addEventListener('paste', (e) => {
      if (!st.open) return
      const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//i.test(f.type))
      if (files.length) {
        e.preventDefault()
        void addLocalFiles(files)
      }
    })

    document.querySelectorAll('#cFreePresets button').forEach((b) => {
      b.onclick = () => {
        const pair = FREE_PRESETS[b.dataset.preset]
        if (!pair) return
        st.freeW = pair[0]
        st.freeH = pair[1]
        pushHistory()
        syncControls()
        recomputeAndDraw()
      }
    })
    $('cFreeW').oninput = () => ((st.freeW = Math.max(200, Number($('cFreeW').value) || 1440)), recomputeAndDraw())
    $('cFreeH').oninput = () => ((st.freeH = Math.max(200, Number($('cFreeH').value) || 1440)), recomputeAndDraw())
    $('cFreeReset').onclick = () => (initFreeFromAuto(), pushHistory(), syncControls(), recomputeAndDraw())

    $('cPad').oninput = () => ((st.padding = Number($('cPad').value) || 0), ($('cPadVal').textContent = `${st.padding}px`), savePrefs(), recomputeAndDraw())
    $('cGap').oninput = () => ((st.gap = Number($('cGap').value) || 0), ($('cGapVal').textContent = `${st.gap}px`), savePrefs(), recomputeAndDraw())
    $('cRad').oninput = () => ((st.radius = Number($('cRad').value) || 0), ($('cRadVal').textContent = `${st.radius}px`), savePrefs(), recomputeAndDraw())
    document.querySelectorAll('#cBgSwatches button').forEach((b) => {
      b.onclick = () => ((st.bg = b.dataset.bg), savePrefs(), recomputeAndDraw())
    })
    $('cBgCustom').oninput = () => ((st.bg = $('cBgCustom').value), savePrefs(), recomputeAndDraw())
    $('cShowLabel').onchange = () => ((st.showLabel = $('cShowLabel').checked), recomputeAndDraw())

    $('cFormat').onchange = () => ((st.format = $('cFormat').value), savePrefs(), syncControls(), updateExportInfo())
    $('cQual').oninput = () => ((st.quality = (Number($('cQual').value) || 92) / 100), ($('cQualVal').textContent = `${Math.round(st.quality * 100)}%`), savePrefs(), updateExportInfo())
    $('cOverPolicy').onchange = () => ((st.overPolicy = $('cOverPolicy').value), updateExportInfo())
    $('cExportSave').onclick = exportSave
    $('cExportCopy').onclick = exportCopy

    // 排序快捷按钮
    $('cSortOrig').onclick = () => (st.items.sort((a, b) => a.origIdx - b.origIdx), pushHistory(), renderList(), recomputeAndDraw())
    $('cSortSize').onclick = () => (st.items.sort((a, b) => b.w * b.h - a.w * a.h), pushHistory(), renderList(), recomputeAndDraw())
    $('cSortName').onclick = () => (st.items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')), pushHistory(), renderList(), recomputeAndDraw())

    // 单图操作工具条
    const editSel = (fn) => {
      const it = st.items.find((x) => x.id === st.selId)
      if (!it) return
      fn(it)
      pushHistory()
      renderList()
      recomputeAndDraw()
    }
    $('cRotL').onclick = () => editSel((it) => (it.rot = ((it.rot || 0) + 270) % 360))
    $('cRotR').onclick = () => editSel((it) => (it.rot = ((it.rot || 0) + 90) % 360))
    $('cFlipX').onclick = () => editSel((it) => (it.flipX = !it.flipX))
    $('cZoomIn').onclick = () => editSel((it) => (it.zoom = Math.min(4, Math.round(((it.zoom || 1) + 0.15) * 100) / 100)))
    $('cZoomOut').onclick = () => editSel((it) => (it.zoom = Math.max(1, Math.round(((it.zoom || 1) - 0.15) * 100) / 100)))
    $('cLayerUp').onclick = () => editSel((it) => {
      const i = st.items.indexOf(it)
      if (i >= 0 && i < st.items.length - 1) [st.items[i], st.items[i + 1]] = [st.items[i + 1], st.items[i]]
    })
    $('cLayerDown').onclick = () => editSel((it) => {
      const i = st.items.indexOf(it)
      if (i > 0) [st.items[i], st.items[i - 1]] = [st.items[i - 1], st.items[i]]
    })
    $('cSelDel').onclick = () => st.selId && removeItem(st.selId)

    const cv = $('cCanvas')
    cv.addEventListener('pointerdown', onPointerDown)
    cv.addEventListener('pointermove', onPointerMove)
    cv.addEventListener('pointerup', onPointerUp)
    cv.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('resize', () => st.open && recomputeAndDraw())
    document.addEventListener('keydown', (e) => {
      if (!st.open) return
      if (e.key === 'Escape') (e.preventDefault(), closeCollage())
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) (e.preventDefault(), undo())
      else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) (e.preventDefault(), redo())
    })
  }

  bindEvents()
  globalThis.ccCollageUI = { open: openCollage, close: closeCollage }
})()
