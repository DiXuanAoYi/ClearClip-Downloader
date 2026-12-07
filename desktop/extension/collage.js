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
    items: [], // [{ id, url, name, origIdx, bmp, thumbUrl, w, h, rot, flipX, zoom, panX, panY, fx, fy, fw, fh, visible, locked, opacity, crop }]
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
    moveMode: 'free', // 'free' | 'vertical' | 'horizontal' | 'angle'
    moveAngle: 45,
    checkFitOnSave: true,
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
    moveGuide: null,
    drag: null,
    canvasCrop: null,
    imgCrop: null,
    fitModalResolve: null,
    history: [],
    future: [],
    viewScale: 1,
    viewOffsetX: 0,
    viewOffsetY: 0,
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
          checkFitOnSave: st.checkFitOnSave,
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
      if (typeof p.checkFitOnSave === 'boolean') st.checkFitOnSave = p.checkFitOnSave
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
      items: st.items.map(({ id, rot, flipX, zoom, panX, panY, fx, fy, fw, fh, visible, locked, opacity, crop }) => ({
        id,
        rot,
        flipX,
        zoom,
        panX,
        panY,
        fx,
        fy,
        fw,
        fh,
        visible: visible !== false,
        locked: Boolean(locked),
        opacity: opacity ?? 1,
        crop: C.normalizeCrop(crop),
      })),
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
      Object.assign(it, {
        rot: m.rot,
        flipX: m.flipX,
        zoom: m.zoom,
        panX: m.panX,
        panY: m.panY,
        fx: m.fx,
        fy: m.fy,
        fw: m.fw,
        fh: m.fh,
        visible: m.visible !== false,
        locked: Boolean(m.locked),
        opacity: m.opacity ?? 1,
        crop: C.normalizeCrop(m.crop),
      })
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
        boxes: st.items
          .filter((it) => it.visible !== false)
          .map((it) => ({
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

  function fillCanvasBg(ctx, x, y, w, h, showOverlay, scale) {
    if (st.bg !== 'transparent') {
      ctx.fillStyle = st.bg
      ctx.fillRect(x, y, w, h)
    } else if (showOverlay) {
      const sz = Math.max(8, 12 / (scale || 1))
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      ctx.fillStyle = '#d6dce6'
      ctx.fillRect(x, y, w, h)
      ctx.fillStyle = '#f2f5fa'
      const x0 = Math.floor(x / sz) * sz
      const y0 = Math.floor(y / sz) * sz
      for (let py = y0; py < y + h; py += sz) {
        const row = Math.round(py / sz)
        for (let px = x0 + (((row % 2) + 2) % 2) * sz; px < x + w; px += sz * 2) {
          ctx.fillRect(px, py, sz, sz)
        }
      }
      ctx.restore()
    }
  }

  /** 将当前布局绘制到目标 2D 上下文（支持预览缩放、分页偏移、画布外扩工作区与导出）。 */
  function renderToContext(
    ctx,
    layout,
    { scale = 1, offsetY = 0, outW = layout.canvasW, outH = layout.canvasH, viewOffsetX = 0, viewOffsetY = 0, viewW = layout.canvasW, viewH = layout.canvasH, showOverlay = false } = {},
  ) {
    ctx.save()
    ctx.clearRect(0, 0, outW, outH)
    const hasApron = showOverlay && Boolean(st.canvasCrop)
    if (hasApron) {
      ctx.fillStyle = '#111827'
      ctx.fillRect(0, 0, outW, outH)
    } else if (st.bg !== 'transparent') {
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
    ctx.translate(-viewOffsetX, -(offsetY + viewOffsetY))

    if (hasApron) {
      // 画布裁切模式：原画布与向外扩展的新画布区域都实时预览背景色/透明底
      fillCanvasBg(ctx, 0, 0, layout.canvasW, layout.canvasH, true, scale)
      const cr = st.canvasCrop.rect
      fillCanvasBg(ctx, cr.x, cr.y, cr.w, cr.h, true, scale)
    }

    const byId = new Map(st.items.map((x, idx) => [x.id, { it: x, idx }]))
    const r = st.radius
    for (const box of layout.boxes) {
      const entry = byId.get(box.id)
      if (!entry || !entry.it.bmp) continue
      const { it, idx } = entry
      const src = C.croppedSourceRect(it.w, it.h, it.crop)
      const eff = C.effectiveSize(it.w, it.h, it.rot, it.crop)
      const dr = C.imageDrawRect(eff.w, eff.h, box.w, box.h, box.fit, it.zoom, it.panX, it.panY)

      ctx.save()
      if ((it.opacity ?? 1) < 0.999) ctx.globalAlpha = Math.max(0.05, Math.min(1, it.opacity ?? 1))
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
      ctx.drawImage(it.bmp, src.sx, src.sy, src.sw, src.sh, -drawW / 2, -drawH / 2, drawW, drawH)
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

      if (showOverlay && !st.canvasCrop && it.id === st.selId) {
        ctx.save()
        ctx.strokeStyle = it.locked ? '#94a3b8' : '#ffb547'
        ctx.lineWidth = Math.max(2, 2.5 / scale)
        if (it.locked) ctx.setLineDash([6 / scale, 4 / scale])
        ctx.strokeRect(box.x, box.y, box.w, box.h)
        if (st.workMode === 'free' && !it.locked) {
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

    // 约束方向移动轨迹参考线与像素提示
    if (showOverlay && st.moveGuide) {
      const mg = st.moveGuide
      const rad = (mg.angleDeg * Math.PI) / 180
      const span = Math.hypot(layout.canvasW, layout.canvasH) + 200
      ctx.save()
      ctx.strokeStyle = '#ffb547'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
      ctx.setLineDash([8 / scale, 5 / scale])
      ctx.beginPath()
      ctx.moveTo(mg.x - Math.cos(rad) * span, mg.y - Math.sin(rad) * span)
      ctx.lineTo(mg.x + Math.cos(rad) * span, mg.y + Math.sin(rad) * span)
      ctx.stroke()
      if (mg.text) {
        const fs = Math.max(11, Math.round(12 / scale))
        ctx.font = `600 ${fs}px -apple-system, "Microsoft YaHei", sans-serif`
        const padX = 8 / scale
        const padY = 4 / scale
        const tw = ctx.measureText(mg.text).width
        const bx = Math.max(4, Math.min(layout.canvasW - tw - padX * 2 - 4, mg.cx - tw / 2 - padX))
        const by = Math.max(4, mg.cy - fs - padY * 3)
        ctx.fillStyle = 'rgba(11, 20, 36, 0.88)'
        ctx.fillRect(bx, by, tw + padX * 2, fs + padY * 2)
        ctx.fillStyle = '#ffb547'
        ctx.textBaseline = 'top'
        ctx.textAlign = 'left'
        ctx.fillText(mg.text, bx + padX, by + padY)
      }
      ctx.restore()
    }

    // 画布裁切覆盖层（含原画布虚线边界提示，便于观察向内裁切与向外扩充）
    if (showOverlay && st.canvasCrop) {
      ctx.save()
      ctx.strokeStyle = 'rgba(75, 227, 208, 0.78)'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
      ctx.setLineDash([7 / scale, 5 / scale])
      ctx.strokeRect(0, 0, layout.canvasW, layout.canvasH)
      ctx.restore()
      drawCropOverlay(ctx, st.canvasCrop.rect, { minX: viewOffsetX, minY: viewOffsetY, width: viewW, height: viewH }, scale)
    }
    ctx.restore()
  }

  /** 绘制通用裁切遮罩 + 三分线 + 8 个拖拽手柄。bounds 支持 (maxW, maxH, scale) 或 ({minX, minY, width, height}, scale)。 */
  function drawCropOverlay(ctx, rect, boundsOrMaxW, maxHOrScale, maybeScale) {
    const isObj = typeof boundsOrMaxW === 'object' && boundsOrMaxW !== null
    const minX = isObj ? boundsOrMaxW.minX : 0
    const minY = isObj ? boundsOrMaxW.minY : 0
    const maxX = isObj ? minX + boundsOrMaxW.width : boundsOrMaxW
    const maxY = isObj ? minY + boundsOrMaxW.height : maxHOrScale
    const scale = isObj ? maxHOrScale : maybeScale
    const { x, y, w, h } = rect
    ctx.save()
    ctx.fillStyle = 'rgba(7, 12, 22, 0.58)'
    const topH = Math.max(0, y - minY)
    const botY = y + h
    const botH = Math.max(0, maxY - botY)
    const leftW = Math.max(0, x - minX)
    const rightX = x + w
    const rightW = Math.max(0, maxX - rightX)
    if (topH > 0) ctx.fillRect(minX, minY, maxX - minX, topH)
    if (botH > 0) ctx.fillRect(minX, botY, maxX - minX, botH)
    if (leftW > 0) ctx.fillRect(minX, y, leftW, h)
    if (rightW > 0) ctx.fillRect(rightX, y, rightW, h)

    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = Math.max(1.5, 2 / scale)
    ctx.strokeRect(x, y, w, h)

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
    ctx.lineWidth = Math.max(0.8, 1 / scale)
    ctx.beginPath()
    ctx.moveTo(x + w / 3, y)
    ctx.lineTo(x + w / 3, y + h)
    ctx.moveTo(x + (w * 2) / 3, y)
    ctx.lineTo(x + (w * 2) / 3, y + h)
    ctx.moveTo(x, y + h / 3)
    ctx.lineTo(x + w, y + h / 3)
    ctx.moveTo(x, y + (h * 2) / 3)
    ctx.lineTo(x + w, y + (h * 2) / 3)
    ctx.stroke()

    const hs = Math.max(8, 10 / scale)
    const pts = [
      [x, y],
      [x + w / 2, y],
      [x + w, y],
      [x + w, y + h / 2],
      [x + w, y + h],
      [x + w / 2, y + h],
      [x, y + h],
      [x, y + h / 2],
    ]
    ctx.fillStyle = '#ffb547'
    ctx.strokeStyle = '#0b1424'
    ctx.lineWidth = Math.max(1, 1.5 / scale)
    for (const [px, py] of pts) {
      ctx.fillRect(px - hs / 2, py - hs / 2, hs, hs)
      ctx.strokeRect(px - hs / 2, py - hs / 2, hs, hs)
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
    let viewOffsetX = 0
    let viewOffsetY = 0
    let viewW = st.layout.canvasW
    let viewH = st.layout.canvasH
    if (st.canvasCrop) {
      if (!st.canvasCrop.ws) {
        st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
      }
      viewOffsetX = st.canvasCrop.ws.minX
      viewOffsetY = st.canvasCrop.ws.minY
      viewW = st.canvasCrop.ws.width
      viewH = st.canvasCrop.ws.height
    }
    const fitScale = Math.min(1, availW / viewW, availH / viewH)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    st.viewScale = fitScale
    st.viewOffsetX = viewOffsetX
    st.viewOffsetY = viewOffsetY
    const cssW = Math.max(1, Math.round(viewW * fitScale))
    const cssH = Math.max(1, Math.round(viewH * fitScale))
    cv.style.width = `${cssW}px`
    cv.style.height = `${cssH}px`
    cv.width = Math.max(1, Math.round(cssW * dpr))
    cv.height = Math.max(1, Math.round(cssH * dpr))
    const ctx = cv.getContext('2d')
    renderToContext(ctx, st.layout, {
      scale: fitScale * dpr,
      outW: cv.width,
      outH: cv.height,
      viewOffsetX,
      viewOffsetY,
      viewW,
      viewH,
      showOverlay: true,
    })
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
    $('cCropCanvasBtn').disabled = !st.items.length || st.loading
    updateFitStatus()
  }

  function describeFitInfo(info, cw, ch) {
    if (info.empty) return { ok: true, text: '暂无可见图层' }
    if (info.hasOverflow) {
      const parts = []
      if (info.overflow.top) parts.push(`上 ${info.overflow.top}px`)
      if (info.overflow.bottom) parts.push(`下 ${info.overflow.bottom}px`)
      if (info.overflow.left) parts.push(`左 ${info.overflow.left}px`)
      if (info.overflow.right) parts.push(`右 ${info.overflow.right}px`)
      return {
        ok: false,
        text: `内容超出画布边界（${parts.join('、')}），适应后为 ${info.idealW}×${info.idealH} px`,
      }
    }
    if (info.extraBlank) {
      return {
        ok: false,
        text: `画布存在多余留白（当前 ${cw}×${ch}，适应内容为 ${info.idealW}×${info.idealH} px）`,
      }
    }
    return { ok: true, text: `画布已贴合内容（${cw}×${ch} px）` }
  }

  function updateFitStatus() {
    const el = $('cFitStatus')
    if (!el || st.workMode !== 'free') return
    const info = C.inspectCanvasFit(st.layout, st.padding, labelHeight())
    const d = describeFitInfo(info, st.layout.canvasW, st.layout.canvasH)
    el.textContent = d.text
    el.classList.toggle('warn', !d.ok)
  }

  function applyFitToContent({ silent = false } = {}) {
    if (st.workMode !== 'free') return false
    const info = C.inspectCanvasFit(st.layout, st.padding, labelHeight())
    if (info.empty) return false
    for (const it of st.items) {
      it.fx = Math.round((it.fx || 0) + info.shiftX)
      it.fy = Math.round((it.fy || 0) + info.shiftY)
    }
    st.freeW = Math.max(1, info.idealW)
    st.freeH = Math.max(1, info.idealH)
    pushHistory()
    syncControls()
    recomputeAndDraw()
    if (!silent) cMsg(`画布已适应内容（${st.freeW}×${st.freeH}）`, 'ok')
    return true
  }

  function updateSelBar() {
    const it = st.items.find((x) => x.id === st.selId)
    const bar = $('cSelBar')
    bar.classList.toggle('hidden', !it || Boolean(st.canvasCrop))
    if (!it || st.canvasCrop) return
    const idx = st.items.indexOf(it)
    const isFree = st.workMode === 'free'
    $('cSelName').textContent = isFree
      ? `L${idx + 1}. ${it.name}${it.locked ? ' [已锁]' : ''}${it.visible === false ? ' [隐藏]' : ''}`
      : `${idx + 1}. ${it.name}`
    $('cSelZoom').textContent = `${Math.round((it.zoom || 1) * 100)}%`
    $('cCropImg').classList.toggle('on', C.isCropped(it.crop))
    $('cSelOpBox').classList.toggle('hidden', !isFree)
    const opPct = Math.round((it.opacity ?? 1) * 100)
    $('cSelOpacity').value = String(opPct)
    $('cSelOpacityVal').textContent = `${opPct}%`
    $('cLayerTop').classList.toggle('hidden', !isFree)
    $('cLayerUp').classList.toggle('hidden', !isFree)
    $('cLayerDown').classList.toggle('hidden', !isFree)
    $('cLayerBottom').classList.toggle('hidden', !isFree)
    $('cLayerTop').disabled = idx >= st.items.length - 1
    $('cLayerUp').disabled = idx >= st.items.length - 1
    $('cLayerDown').disabled = idx <= 0
    $('cLayerBottom').disabled = idx <= 0
  }

  function renderList() {
    const ul = $('cList')
    ul.innerHTML = ''
    const isFree = st.workMode === 'free'
    $('cCount').textContent = isFree ? `图层（${st.items.length}）· 顶层在上` : `图片顺序（${st.items.length}）`
    // 自由模式按图层叠放顺序从顶到底展示（st.items 末尾为最顶层）
    const ordered = isFree
      ? st.items.map((it, idx) => ({ it, idx })).reverse()
      : st.items.map((it, idx) => ({ it, idx }))
    ordered.forEach(({ it, idx }) => {
      const row = document.createElement('div')
      row.className = `c-item${it.id === st.selId ? ' on' : ''}${it.visible === false ? ' is-hidden' : ''}${it.locked ? ' is-locked' : ''}`
      row.draggable = true
      row.dataset.id = it.id
      if (isFree) {
        const tag = document.createElement('span')
        tag.className = 'c-ltag'
        tag.textContent = idx === st.items.length - 1 ? '顶' : idx === 0 ? '底' : `L${idx + 1}`
        row.append(tag)
      }
      const img = document.createElement('img')
      img.src = it.thumbUrl || it.url
      const info = document.createElement('div')
      info.className = 'c-meta'
      const t = document.createElement('b')
      t.textContent = isFree ? it.name : `${idx + 1}. ${it.name}`
      const d = document.createElement('small')
      const eff = C.effectiveSize(it.w, it.h, it.rot, it.crop)
      d.textContent = `${eff.w}×${eff.h}${C.isCropped(it.crop) ? ' · 已裁切' : ''}${it.rot ? ` · ${it.rot}°` : ''}`
      info.append(t, d)
      const acts = document.createElement('div')
      acts.className = 'c-acts'
      if (isFree) {
        const vis = document.createElement('button')
        vis.type = 'button'
        vis.className = `sec small${it.visible === false ? ' on' : ''}`
        vis.textContent = it.visible === false ? '◌' : '👁'
        vis.title = it.visible === false ? '显示图层' : '隐藏图层'
        vis.onclick = (e) => {
          e.stopPropagation()
          it.visible = it.visible === false
          pushHistory()
          renderList()
          recomputeAndDraw()
        }
        const lck = document.createElement('button')
        lck.type = 'button'
        lck.className = `sec small${it.locked ? ' on' : ''}`
        lck.textContent = it.locked ? '🔒' : '🔓'
        lck.title = it.locked ? '解锁图层' : '锁定图层（防止平移上层图时误碰）'
        lck.onclick = (e) => {
          e.stopPropagation()
          it.locked = !it.locked
          pushHistory()
          renderList()
          recomputeAndDraw()
        }
        acts.append(vis, lck)
      }
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'sec small'
      del.textContent = '✕'
      del.title = '从拼图中移除'
      del.onclick = (e) => {
        e.stopPropagation()
        removeItem(it.id)
      }
      acts.append(del)
      row.append(img, info, acts)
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
    document.querySelectorAll('#cMoveModes button').forEach((b) => b.classList.toggle('on', b.dataset.move === st.moveMode))
    $('cAngleBox')?.classList.toggle('hidden', st.moveMode !== 'angle')
    if ($('cMoveAngle')) $('cMoveAngle').value = String(st.moveAngle)
    document.querySelectorAll('#cAnglePresets button').forEach((b) => b.classList.toggle('on', Number(b.dataset.ang) === Number(st.moveAngle)))
    $('cCheckFitOnSave').checked = st.checkFitOnSave
    $('cCanvasCropBar')?.classList.toggle('hidden', !st.canvasCrop)
    $('cCropCanvasBtn')?.classList.toggle('on', Boolean(st.canvasCrop))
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
      x: (e.clientX - r.left) / (st.viewScale || 1) + (st.viewOffsetX || 0),
      y: (e.clientY - r.top) / (st.viewScale || 1) + (st.viewOffsetY || 0),
    }
  }

  /** 命中裁切框手柄或内部区域：返回 'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w'|'move'|'new'。 */
  function hitCropHandle(pt, rect, tol) {
    const { x, y, w, h } = rect
    const handles = [
      ['nw', x, y],
      ['n', x + w / 2, y],
      ['ne', x + w, y],
      ['e', x + w, y + h / 2],
      ['se', x + w, y + h],
      ['s', x + w / 2, y + h],
      ['sw', x, y + h],
      ['w', x, y + h / 2],
    ]
    for (const [name, hx, hy] of handles) {
      if (Math.abs(pt.x - hx) <= tol && Math.abs(pt.y - hy) <= tol) return name
    }
    if (pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h) return 'move'
    return 'new'
  }

  /** 根据手柄拖拽计算新的裁切矩形；allowOutside=true 时支持向画布外扩充。 */
  function dragCropRect(drag, pt, maxW, maxH, minSize, aspect, { allowOutside = false } = {}) {
    const { mode, orig, startPt } = drag
    const dx = pt.x - startPt.x
    const dy = pt.y - startPt.y
    const clampFn = (rect, asp) =>
      allowOutside ? C.clampCanvasCropRect(rect, minSize, asp) : C.clampCropRect(rect, maxW, maxH, minSize, asp)
    if (mode === 'move') {
      return clampFn({ x: orig.x + dx, y: orig.y + dy, w: orig.w, h: orig.h }, 0)
    }
    if (mode === 'new') {
      const x1 = allowOutside ? startPt.x : Math.max(0, Math.min(maxW, startPt.x))
      const y1 = allowOutside ? startPt.y : Math.max(0, Math.min(maxH, startPt.y))
      const x2 = allowOutside ? pt.x : Math.max(0, Math.min(maxW, pt.x))
      const y2 = allowOutside ? pt.y : Math.max(0, Math.min(maxH, pt.y))
      let w = Math.max(minSize, Math.abs(x2 - x1))
      let h = Math.max(minSize, Math.abs(y2 - y1))
      if (aspect > 0) {
        if (w / h > aspect) w = h * aspect
        else h = w / aspect
      }
      const x = x2 >= x1 ? x1 : x1 - w
      const y = y2 >= y1 ? y1 : y1 - h
      return clampFn({ x, y, w, h }, aspect)
    }
    let left = orig.x
    let top = orig.y
    let right = orig.x + orig.w
    let bottom = orig.y + orig.h
    if (mode.includes('w')) left = Math.min(right - minSize, allowOutside ? orig.x + dx : Math.max(0, orig.x + dx))
    if (mode.includes('e')) right = Math.max(left + minSize, allowOutside ? orig.x + orig.w + dx : Math.min(maxW, orig.x + orig.w + dx))
    if (mode.includes('n')) top = Math.min(bottom - minSize, allowOutside ? orig.y + dy : Math.max(0, orig.y + dy))
    if (mode.includes('s')) bottom = Math.max(top + minSize, allowOutside ? orig.y + orig.h + dy : Math.min(maxH, orig.y + orig.h + dy))
    let w = Math.max(minSize, right - left)
    let h = Math.max(minSize, bottom - top)
    if (aspect > 0) {
      if (mode === 'n' || mode === 's') w = h * aspect
      else if (mode === 'e' || mode === 'w') h = w / aspect
      else if (w / h > aspect) h = w / aspect
      else w = h * aspect
      if (mode.includes('w')) left = right - w
      if (mode.includes('n')) top = bottom - h
    }
    return clampFn({ x: left, y: top, w, h }, aspect)
  }

  function updateCanvasCropInfo() {
    if (!st.canvasCrop) return
    const r = st.canvasCrop.rect
    const cw = st.layout.canvasW
    const ch = st.layout.canvasH
    const expanded = r.x < 0 || r.y < 0 || r.x + r.w > cw || r.y + r.h > ch
    $('cCanvasCropInfo').textContent = `${r.w} × ${r.h} px（起点 ${r.x}, ${r.y}${expanded ? ' · 向外扩展' : ''}）`
    document.querySelectorAll('#cCanvasCropRatios button').forEach((b) => b.classList.toggle('on', b.dataset.ratio === st.canvasCrop.ratio))
  }

  function startCanvasCrop() {
    if (!st.items.length) return
    if (st.workMode !== 'free') {
      initFreeFromAuto()
      st.workMode = 'free'
      st.layout = computeCurrentLayout()
    }
    const cw = st.layout.canvasW
    const ch = st.layout.canvasH
    const rect = { x: 0, y: 0, w: cw, h: ch }
    st.canvasCrop = {
      rect,
      ws: C.cropWorkspaceBounds(cw, ch, rect),
      ratio: 'free',
      aspect: 0,
      drag: null,
    }
    syncControls()
    updateCanvasCropInfo()
    renderList()
    recomputeAndDraw()
    cMsg('拖动裁切框的边角可向内裁切或向外扩展画布，按 Enter 应用、Esc 取消')
  }

  function cancelCanvasCrop() {
    if (!st.canvasCrop) return
    st.canvasCrop = null
    syncControls()
    recomputeAndDraw()
  }

  function applyCanvasCrop() {
    if (!st.canvasCrop) return
    const r = st.canvasCrop.rect
    for (const it of st.items) {
      it.fx = Math.round((it.fx || 0) - r.x)
      it.fy = Math.round((it.fy || 0) - r.y)
    }
    st.freeW = Math.max(20, r.w)
    st.freeH = Math.max(20, r.h)
    st.canvasCrop = null
    pushHistory()
    syncControls()
    renderList()
    recomputeAndDraw()
    cMsg(`已裁切画布为 ${st.freeW}×${st.freeH} px`, 'ok')
  }

  function hitBox(pt) {
    const byId = new Map(st.items.map((x) => [x.id, x]))
    for (let i = st.layout.boxes.length - 1; i >= 0; i--) {
      const b = st.layout.boxes[i]
      const it = byId.get(b.id)
      if (!it || it.visible === false || it.locked) continue
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return b
    }
    return null
  }

  function onPointerDown(e) {
    if (e.button !== 0) return
    const pt = canvasPoint(e)
    if (st.canvasCrop) {
      const tol = Math.max(10, 12 / (st.viewScale || 1))
      const mode = hitCropHandle(pt, st.canvasCrop.rect, tol)
      st.canvasCrop.drag = { mode, orig: { ...st.canvasCrop.rect }, startPt: pt }
      $('cCanvas').setPointerCapture?.(e.pointerId)
      return
    }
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
    const pt = canvasPoint(e)
    if (st.canvasCrop?.drag) {
      st.canvasCrop.rect = dragCropRect(st.canvasCrop.drag, pt, st.layout.canvasW, st.layout.canvasH, 24, st.canvasCrop.aspect, {
        allowOutside: true,
      })
      updateCanvasCropInfo()
      recomputeAndDraw()
      return
    }
    if (!st.drag) return
    const dx = pt.x - st.drag.startPt.x
    const dy = pt.y - st.drag.startPt.y
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) st.drag.moved = true
    const it = st.items.find((x) => x.id === st.drag.id)
    if (!it) return

    if (st.drag.kind === 'move') {
      let effMode = e.altKey ? 'free' : st.moveMode
      let effAngle = st.moveAngle
      let cdx = dx
      let cdy = dy
      if (effMode === 'free' && e.shiftKey) {
        const s45 = C.snapAngle45(dx, dy)
        cdx = s45.dx
        cdy = s45.dy
        effMode = 'angle'
        effAngle = s45.angleDeg
      } else if (effMode !== 'free') {
        const c = C.constrainMove(dx, dy, effMode, effAngle)
        cdx = c.dx
        cdy = c.dy
        if (effMode === 'horizontal') effAngle = 0
        else if (effMode === 'vertical') effAngle = 90
      }

      const others = st.layout.boxes.filter((b) => b.id !== it.id)
      const cand = { id: it.id, x: st.drag.origX + cdx, y: st.drag.origY + cdy, w: st.drag.origW, h: st.drag.origH }
      if (effMode === 'angle') {
        it.fx = Math.round(cand.x)
        it.fy = Math.round(cand.y)
        st.guides = []
      } else {
        const snapped = C.snapBox(cand, others, st.freeW, st.freeH, Math.max(8, 10 / (st.viewScale || 1)), {
          allowX: effMode === 'free' || effMode === 'horizontal',
          allowY: effMode === 'free' || effMode === 'vertical',
        })
        it.fx = snapped.x
        it.fy = snapped.y
        st.guides = snapped.guides
      }

      const movedX = it.fx - st.drag.origX
      const movedY = it.fy - st.drag.origY
      if (effMode !== 'free') {
        const label =
          effMode === 'horizontal'
            ? `水平 ${movedX >= 0 ? '+' : ''}${movedX}px`
            : effMode === 'vertical'
              ? `垂直 ${movedY >= 0 ? '+' : ''}${movedY}px`
              : `${effAngle}° · ${Math.round(Math.hypot(movedX, movedY))}px`
        st.moveGuide = {
          x: st.drag.origX + st.drag.origW / 2,
          y: st.drag.origY + st.drag.origH / 2,
          cx: it.fx + st.drag.origW / 2,
          cy: it.fy,
          angleDeg: effAngle,
          text: label,
        }
      } else {
        st.moveGuide = null
      }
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
    if (st.canvasCrop?.drag) {
      st.canvasCrop.drag = null
      st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
      recomputeAndDraw()
      return
    }
    if (!st.drag) return
    const d = st.drag
    st.drag = null
    st.guides = []
    st.moveGuide = null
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

  // ---------- 单图非破坏性裁切弹窗 ----------

  function imgCropPoint(e) {
    const cv = $('cImgCropCanvas')
    const r = cv.getBoundingClientRect()
    const s = st.imgCrop?.viewScale || 1
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s }
  }

  function renderImgCrop() {
    if (!st.imgCrop) return
    const it = st.items.find((x) => x.id === st.imgCrop.id)
    if (!it?.bmp) return
    const stage = $('cImgCropStage')
    const cv = $('cImgCropCanvas')
    const availW = Math.max(240, stage.clientWidth - 20)
    const availH = Math.max(200, stage.clientHeight - 20)
    const s = Math.min(1, availW / it.w, availH / it.h)
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    st.imgCrop.viewScale = s
    const cssW = Math.max(1, Math.round(it.w * s))
    const cssH = Math.max(1, Math.round(it.h * s))
    cv.style.width = `${cssW}px`
    cv.style.height = `${cssH}px`
    cv.width = Math.max(1, Math.round(cssW * dpr))
    cv.height = Math.max(1, Math.round(cssH * dpr))
    const ctx = cv.getContext('2d')
    ctx.save()
    ctx.scale(s * dpr, s * dpr)
    ctx.drawImage(it.bmp, 0, 0, it.w, it.h)
    drawCropOverlay(ctx, st.imgCrop.rect, it.w, it.h, s * dpr)
    ctx.restore()
    const r = st.imgCrop.rect
    $('cImgCropInfo').textContent = `${r.w} × ${r.h} px（原图 ${it.w}×${it.h}）`
    document.querySelectorAll('#cImgCropRatios button').forEach((b) => b.classList.toggle('on', b.dataset.ratio === st.imgCrop.ratio))
  }

  function openImgCrop() {
    const it = st.items.find((x) => x.id === st.selId)
    if (!it?.bmp) return
    const src = C.croppedSourceRect(it.w, it.h, it.crop)
    st.imgCrop = {
      id: it.id,
      rect: { x: src.sx, y: src.sy, w: src.sw, h: src.sh },
      ratio: 'free',
      aspect: 0,
      viewScale: 1,
      drag: null,
    }
    $('cImgCropModal').classList.remove('hidden')
    requestAnimationFrame(renderImgCrop)
  }

  function closeImgCrop() {
    st.imgCrop = null
    $('cImgCropModal').classList.add('hidden')
  }

  function applyImgCrop() {
    if (!st.imgCrop) return
    const it = st.items.find((x) => x.id === st.imgCrop.id)
    if (!it) return closeImgCrop()
    const r = st.imgCrop.rect
    const oldEff = C.effectiveSize(it.w, it.h, it.rot, it.crop)
    it.crop = C.normalizeCrop({ x: r.x / it.w, y: r.y / it.h, w: r.w / it.w, h: r.h / it.h })
    const newEff = C.effectiveSize(it.w, it.h, it.rot, it.crop)
    if (st.workMode === 'free' && oldEff.w > 0 && oldEff.h > 0) {
      it.fw = Math.max(24, Math.round((it.fw || oldEff.w) * (newEff.w / oldEff.w)))
      it.fh = Math.max(24, Math.round((it.fh || oldEff.h) * (newEff.h / oldEff.h)))
    }
    closeImgCrop()
    pushHistory()
    renderList()
    recomputeAndDraw()
    cMsg(`已裁切图片为 ${r.w}×${r.h} px`, 'ok')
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

  function askFitModal(title, desc, actionLabel) {
    return new Promise((resolve) => {
      st.fitModalResolve = resolve
      $('cFitModalTitle').textContent = title
      $('cFitModalDesc').textContent = desc
      $('cFitModalApply').textContent = `适应内容并${actionLabel}`
      $('cFitModalKeep').textContent = `按原画布${actionLabel}`
      $('cFitModal').classList.remove('hidden')
    })
  }

  function finishFitModal(choice) {
    $('cFitModal').classList.add('hidden')
    const r = st.fitModalResolve
    st.fitModalResolve = null
    if (r) r(choice)
  }

  async function ensureFitBeforeExport(actionLabel) {
    if (st.workMode !== 'free' || !st.checkFitOnSave) return true
    const info = C.inspectCanvasFit(st.layout, st.padding, labelHeight())
    if (!info.needsFit) return true
    const d = describeFitInfo(info, st.layout.canvasW, st.layout.canvasH)
    const title = info.hasOverflow ? '检测到图层超出画布' : '检测到画布有多余留白'
    const desc = `${d.text}。\n\n是否先让画布自动适应内容（保留 ${st.padding}px 外边距）再${actionLabel}？`
    const choice = await askFitModal(title, desc, actionLabel)
    if (choice === 'cancel') return false
    if (choice === 'fit') applyFitToContent({ silent: true })
    return true
  }

  async function exportSave() {
    if (!st.items.length) return
    if (st.canvasCrop) applyCanvasCrop()
    if (!(await ensureFitBeforeExport('保存'))) return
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
    if (st.canvasCrop) applyCanvasCrop()
    if (!(await ensureFitBeforeExport('复制'))) return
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
          visible: true,
          locked: false,
          opacity: 1,
          crop: { x: 0, y: 0, w: 1, h: 1 },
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
            visible: true,
            locked: false,
            opacity: 1,
            crop: { x: 0, y: 0, w: 1, h: 1 },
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
    st.canvasCrop = null
    closeImgCrop()
    if (st.fitModalResolve) finishFitModal('cancel')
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
        st.canvasCrop = null
        if (next === 'free') initFreeFromAuto()
        st.workMode = next
        pushHistory()
        syncControls()
        renderList()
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
    $('cFitContent').onclick = () => applyFitToContent()
    $('cFreeCropCanvas').onclick = () => (st.canvasCrop ? cancelCanvasCrop() : startCanvasCrop())
    $('cCropCanvasBtn').onclick = () => (st.canvasCrop ? cancelCanvasCrop() : startCanvasCrop())
    $('cFreeReset').onclick = () => (initFreeFromAuto(), pushHistory(), syncControls(), renderList(), recomputeAndDraw())

    // 移动方向约束（自由 / 上下 / 左右 / 自定义角度）
    document.querySelectorAll('#cMoveModes button').forEach((b) => {
      b.onclick = () => {
        st.moveMode = b.dataset.move || 'free'
        syncControls()
      }
    })
    $('cMoveAngle').oninput = () => {
      const v = Number($('cMoveAngle').value)
      if (Number.isFinite(v)) {
        st.moveAngle = Math.max(-180, Math.min(180, v))
        document.querySelectorAll('#cAnglePresets button').forEach((b) => b.classList.toggle('on', Number(b.dataset.ang) === st.moveAngle))
      }
    }
    document.querySelectorAll('#cAnglePresets button').forEach((b) => {
      b.onclick = () => {
        st.moveAngle = Number(b.dataset.ang) || 0
        syncControls()
      }
    })

    // 画布裁切条按钮
    $('cCanvasCropCancel').onclick = cancelCanvasCrop
    $('cCanvasCropApply').onclick = applyCanvasCrop
    $('cCanvasCropExpand').onclick = () => {
      if (!st.canvasCrop) return
      const r = st.canvasCrop.rect
      const step = 100
      st.canvasCrop.rect = C.clampCanvasCropRect(
        { x: r.x - step, y: r.y - step, w: r.w + step * 2, h: r.h + step * 2 },
        24,
        st.canvasCrop.aspect,
      )
      st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
      updateCanvasCropInfo()
      recomputeAndDraw()
    }
    $('cCanvasCropFit').onclick = () => {
      if (!st.canvasCrop) return
      const b = C.contentBounds(st.layout.boxes, labelHeight())
      if (!b) return
      const pad = st.padding
      st.canvasCrop.rect = C.clampCanvasCropRect(
        { x: b.minX - pad, y: b.minY - pad, w: b.width + pad * 2, h: b.height + pad * 2 },
        24,
        st.canvasCrop.aspect,
      )
      st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
      updateCanvasCropInfo()
      recomputeAndDraw()
    }
    document.querySelectorAll('#cCanvasCropRatios button').forEach((b) => {
      b.onclick = () => {
        if (!st.canvasCrop) return
        const ratio = b.dataset.ratio || 'free'
        const aspect = ratio === 'free' ? 0 : C.parseRatio(ratio)
        st.canvasCrop.ratio = ratio
        st.canvasCrop.aspect = aspect
        if (aspect > 0) {
          st.canvasCrop.rect = C.clampCanvasCropRect(st.canvasCrop.rect, 24, aspect)
          st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
        }
        updateCanvasCropInfo()
        recomputeAndDraw()
      }
    })

    // 保存适应内容检查
    $('cCheckFitOnSave').onchange = () => ((st.checkFitOnSave = $('cCheckFitOnSave').checked), savePrefs())
    $('cFitModalCancel').onclick = () => finishFitModal('cancel')
    $('cFitModalKeep').onclick = () => finishFitModal('keep')
    $('cFitModalApply').onclick = () => finishFitModal('fit')

    // 单图裁切弹窗事件
    $('cCropImg').onclick = openImgCrop
    $('cImgCropCancel').onclick = closeImgCrop
    $('cImgCropApply').onclick = applyImgCrop
    $('cImgCropReset').onclick = () => {
      if (!st.imgCrop) return
      const it = st.items.find((x) => x.id === st.imgCrop.id)
      if (!it) return
      st.imgCrop.rect = { x: 0, y: 0, w: it.w, h: it.h }
      st.imgCrop.ratio = 'free'
      st.imgCrop.aspect = 0
      renderImgCrop()
    }
    document.querySelectorAll('#cImgCropRatios button').forEach((b) => {
      b.onclick = () => {
        if (!st.imgCrop) return
        const it = st.items.find((x) => x.id === st.imgCrop.id)
        if (!it) return
        const ratio = b.dataset.ratio || 'free'
        const aspect = ratio === 'free' ? 0 : ratio === 'orig' ? it.w / Math.max(1, it.h) : C.parseRatio(ratio)
        st.imgCrop.ratio = ratio
        st.imgCrop.aspect = aspect
        if (aspect > 0) {
          st.imgCrop.rect = C.clampCropRect(st.imgCrop.rect, it.w, it.h, 20, aspect)
        }
        renderImgCrop()
      }
    })
    const icv = $('cImgCropCanvas')
    icv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !st.imgCrop) return
      const pt = imgCropPoint(e)
      const tol = Math.max(10, 12 / (st.imgCrop.viewScale || 1))
      const mode = hitCropHandle(pt, st.imgCrop.rect, tol)
      st.imgCrop.drag = { mode, orig: { ...st.imgCrop.rect }, startPt: pt }
      icv.setPointerCapture?.(e.pointerId)
    })
    icv.addEventListener('pointermove', (e) => {
      if (!st.imgCrop?.drag) return
      const it = st.items.find((x) => x.id === st.imgCrop.id)
      if (!it) return
      const pt = imgCropPoint(e)
      st.imgCrop.rect = dragCropRect(st.imgCrop.drag, pt, it.w, it.h, 20, st.imgCrop.aspect)
      renderImgCrop()
    })
    const endImgCropDrag = () => {
      if (st.imgCrop) st.imgCrop.drag = null
    }
    icv.addEventListener('pointerup', endImgCropDrag)
    icv.addEventListener('pointercancel', endImgCropDrag)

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
    $('cSelOpacity').oninput = () => {
      const it = st.items.find((x) => x.id === st.selId)
      if (!it) return
      const pct = Math.max(10, Math.min(100, Number($('cSelOpacity').value) || 100))
      it.opacity = pct / 100
      $('cSelOpacityVal').textContent = `${pct}%`
      recomputeAndDraw()
    }
    $('cSelOpacity').onchange = () => pushHistory()
    const moveLayer = (dir) =>
      editSel((it) => {
        const i = st.items.indexOf(it)
        if (i < 0) return
        if (dir === 'top' && i < st.items.length - 1) {
          st.items.splice(i, 1)
          st.items.push(it)
        } else if (dir === 'bottom' && i > 0) {
          st.items.splice(i, 1)
          st.items.unshift(it)
        } else if (dir === 'up' && i < st.items.length - 1) {
          ;[st.items[i], st.items[i + 1]] = [st.items[i + 1], st.items[i]]
        } else if (dir === 'down' && i > 0) {
          ;[st.items[i], st.items[i - 1]] = [st.items[i - 1], st.items[i]]
        }
      })
    $('cLayerTop').onclick = () => moveLayer('top')
    $('cLayerUp').onclick = () => moveLayer('up')
    $('cLayerDown').onclick = () => moveLayer('down')
    $('cLayerBottom').onclick = () => moveLayer('bottom')
    $('cSelDel').onclick = () => st.selId && removeItem(st.selId)

    const cv = $('cCanvas')
    cv.addEventListener('pointerdown', onPointerDown)
    cv.addEventListener('pointermove', onPointerMove)
    cv.addEventListener('pointerup', onPointerUp)
    cv.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('resize', () => {
      if (!st.open) return
      recomputeAndDraw()
      if (st.imgCrop) renderImgCrop()
    })
    document.addEventListener('keydown', (e) => {
      if (!st.open) return
      const tag = e.target?.tagName
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if (e.key === 'Escape') {
        e.preventDefault()
        if (st.fitModalResolve) finishFitModal('cancel')
        else if (st.imgCrop) closeImgCrop()
        else if (st.canvasCrop) cancelCanvasCrop()
        else closeCollage()
        return
      }
      if (e.key === 'Enter' && !inInput) {
        if (st.imgCrop) return void (e.preventDefault(), applyImgCrop())
        if (st.canvasCrop) return void (e.preventDefault(), applyCanvasCrop())
      }
      if (inInput) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) return void (e.preventDefault(), undo())
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) return void (e.preventDefault(), redo())
      if (st.workMode === 'free' && !st.canvasCrop && !st.imgCrop && st.selId) {
        if (e.key === '[') return void (e.preventDefault(), moveLayer(e.shiftKey ? 'bottom' : 'down'))
        if (e.key === ']') return void (e.preventDefault(), moveLayer(e.shiftKey ? 'top' : 'up'))
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          const it = st.items.find((x) => x.id === st.selId)
          if (!it || it.locked || it.visible === false) return
          e.preventDefault()
          const step = e.shiftKey ? 10 : 1
          let dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
          let dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
          if (st.moveMode === 'horizontal') dy = 0
          else if (st.moveMode === 'vertical') dx = 0
          else if (st.moveMode === 'angle') {
            const sign = dx !== 0 ? Math.sign(dx) : Math.sign(dy)
            const rad = (st.moveAngle * Math.PI) / 180
            dx = Math.round(Math.cos(rad) * step * sign)
            dy = Math.round(Math.sin(rad) * step * sign)
          }
          if (dx === 0 && dy === 0) return
          it.fx = Math.round((it.fx || 0) + dx)
          it.fy = Math.round((it.fy || 0) + dy)
          pushHistory()
          recomputeAndDraw()
        }
      }
    })
  }

  bindEvents()
  globalThis.ccCollageUI = { open: openCollage, close: closeCollage }
})()
