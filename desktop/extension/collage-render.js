// 拼图工作台高级 Canvas 渲染引擎（背景渐变/纹理、滤镜调色、拍立得/对比分屏/台词拼接、页眉页脚、水印、标注与马赛克）。
// 依赖：collage-logic.js (globalThis.ccCollage)。挂在 globalThis.ccCollageRender。
;(() => {
  if (globalThis.ccCollageRender) return

  const C = globalThis.ccCollage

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

  /** 判断颜色是否为深色（用于自动反色文字）。 */
  function isDarkHex(hex) {
    if (!hex || typeof hex !== 'string') return false
    const m = hex.replace('#', '')
    const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m
    if (full.length !== 6) return false
    const r = parseInt(full.slice(0, 2), 16)
    const g = parseInt(full.slice(2, 4), 16)
    const b = parseInt(full.slice(4, 6), 16)
    return 0.299 * r + 0.587 * g + 0.114 * b < 135
  }

  function isDarkBackground(st) {
    if (st.bgType === 'gradient') return isDarkHex(st.bgGrad1) && isDarkHex(st.bgGrad2)
    if (st.bgType === 'transparent' || st.bg === 'transparent') return false
    return isDarkHex(st.bg)
  }

  /** 在指定矩形内绘制画布背景（纯色 / 渐变 / 图案纹理 / 透明棋盘格）。 */
  function fillCanvasBg(ctx, st, x, y, w, h, showOverlay, scale) {
    const bgType = st.bg === 'transparent' ? 'transparent' : st.bgType || 'solid'
    if (bgType === 'transparent') {
      if (!showOverlay) return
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
      return
    }

    if (bgType === 'gradient') {
      const ang = ((Number(st.bgGradAngle) || 135) * Math.PI) / 180
      const cx = x + w / 2
      const cy = y + h / 2
      const half = Math.hypot(w, h) / 2
      const x1 = cx - Math.cos(ang) * half
      const y1 = cy - Math.sin(ang) * half
      const x2 = cx + Math.cos(ang) * half
      const y2 = cy + Math.sin(ang) * half
      const grad = ctx.createLinearGradient(x1, y1, x2, y2)
      grad.addColorStop(0, st.bgGrad1 || '#141e30')
      grad.addColorStop(1, st.bgGrad2 || '#243b55')
      ctx.fillStyle = grad
      ctx.fillRect(x, y, w, h)
      return
    }

    // 纯色或纹理底色
    ctx.fillStyle = st.bg || '#ffffff'
    ctx.fillRect(x, y, w, h)

    if (bgType === 'pattern') {
      const dark = isDarkHex(st.bg)
      const patColor = dark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.09)'
      const step = 28
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      ctx.strokeStyle = patColor
      ctx.fillStyle = patColor
      const kind = st.bgPattern || 'dots'
      const x0 = Math.floor(x / step) * step
      const y0 = Math.floor(y / step) * step
      if (kind === 'dots') {
        for (let py = y0; py <= y + h; py += step) {
          for (let px = x0; px <= x + w; px += step) {
            ctx.beginPath()
            ctx.arc(px, py, 2, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      } else if (kind === 'grid') {
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let px = x0; px <= x + w; px += step) {
          ctx.moveTo(px, y)
          ctx.lineTo(px, y + h)
        }
        for (let py = y0; py <= y + h; py += step) {
          ctx.moveTo(x, py)
          ctx.lineTo(x + w, py)
        }
        ctx.stroke()
      } else {
        // diagonal 斜纹
        ctx.lineWidth = 1.2
        ctx.beginPath()
        for (let d = -h; d <= w + h; d += step) {
          ctx.moveTo(x + d, y)
          ctx.lineTo(x + d - h, y + h)
        }
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  /** 绘制通用裁切遮罩 + 三分线 + 8 个拖拽手柄。 */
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

  /** 绘制单张图片内容（支持滤镜、混合模式、任意角度旋转、水平/垂直翻转、台词局部裁切、边框与投影）。 */
  function drawSingleImage(ctx, st, box, it, idx, darkBg) {
    const baseSrc = C.croppedSourceRect(it.w, it.h, it.crop)
    let src = baseSrc
    if (box.subCrop) {
      // 台词拼接：从已裁切源图中再截取顶部或底部条带
      const subY = Math.round(baseSrc.sy + baseSrc.sh * box.subCrop.y)
      const subH = Math.max(1, Math.min(baseSrc.sy + baseSrc.sh - subY, Math.round(baseSrc.sh * box.subCrop.h)))
      src = { sx: baseSrc.sx, sy: subY, sw: baseSrc.sw, sh: subH }
    }

    const eff = box.subCrop
      ? { w: src.sw, h: src.sh }
      : C.effectiveSize(it.w, it.h, it.rot, it.crop)
    const dr = C.imageDrawRect(eff.w, eff.h, box.w, box.h, box.fit, it.zoom, it.panX, it.panY)

    ctx.save()
    if ((it.opacity ?? 1) < 0.999) ctx.globalAlpha = Math.max(0.05, Math.min(1, it.opacity ?? 1))

    // 拍立得相纸模式：先整体绕相纸中心微倾旋转并绘制白纸 + 阴影
    if (box.polaroid) {
      const fp = box.framePad || 14
      const fb = box.frameBottom || 48
      const cardX = box.x - fp
      const cardY = box.y - fp
      const cardW = box.w + fp * 2
      const cardH = box.h + fp + fb
      const ccx = cardX + cardW / 2
      const ccy = cardY + cardH / 2
      ctx.translate(ccx, ccy)
      if (box.tiltDeg) ctx.rotate((box.tiltDeg * Math.PI) / 180)
      ctx.translate(-ccx, -ccy)

      ctx.save()
      ctx.shadowColor = 'rgba(0, 0, 0, 0.24)'
      ctx.shadowBlur = Math.max(12, Math.round(cardW * 0.05))
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = Math.max(5, Math.round(cardW * 0.02))
      ctx.fillStyle = '#fcfbf7'
      ctx.beginPath()
      roundedRectPath(ctx, cardX, cardY, cardW, cardH, 4)
      ctx.fill()
      ctx.restore()
    } else if (st.imgShadow > 0) {
      // 普通图片柔和投影
      ctx.save()
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
      ctx.shadowBlur = st.imgShadow * 1.4
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = Math.round(st.imgShadow * 0.45)
      ctx.fillStyle = st.bg === 'transparent' ? 'rgba(0,0,0,0.02)' : (st.bg || '#ffffff')
      ctx.beginPath()
      roundedRectPath(ctx, box.x, box.y, box.w, box.h, st.radius || 0)
      ctx.fill()
      ctx.restore()
    }

    // 裁剪图片圆角区域
    ctx.save()
    if (it.blend && it.blend !== 'source-over') {
      try { ctx.globalCompositeOperation = it.blend } catch { /* ignore */ }
    }
    ctx.beginPath()
    roundedRectPath(ctx, box.x, box.y, box.w, box.h, box.polaroid ? Math.min(4, st.radius || 0) : (st.radius || 0))
    ctx.clip()

    const filterStr = C.buildFilterString(it.filter)
    if (filterStr !== 'none') ctx.filter = filterStr

    const cx = box.x + dr.dx + dr.dw / 2
    const cy = box.y + dr.dy + dr.dh / 2
    ctx.translate(cx, cy)
    const rotDeg = box.subCrop ? 0 : (it.rot || 0)
    const rad = ((rotDeg % 360) * Math.PI) / 180
    if (rad) ctx.rotate(rad)
    const sx = it.flipX ? -1 : 1
    const sy = it.flipY ? -1 : 1
    if (sx !== 1 || sy !== 1) ctx.scale(sx, sy)

    // 计算内图绘制尺寸：对 90°/270° 精确交换宽高，非直角按旋转比例适配
    const normRot = ((rotDeg % 360) + 360) % 360
    const nearRight = Math.abs(normRot - Math.round(normRot / 90) * 90) < 0.01
    let drawW = dr.dw
    let drawH = dr.dh
    if (nearRight) {
      const swap = ((Math.round(normRot / 90) % 2) + 2) % 2 === 1
      if (swap) {
        drawW = dr.dh
        drawH = dr.dw
      }
    } else if (eff.w > 0 && eff.h > 0) {
      const scaleW = dr.dw / eff.w
      drawW = src.sw * scaleW
      drawH = src.sh * scaleW
    }
    ctx.drawImage(it.bmp, src.sx, src.sy, src.sw, src.sh, -drawW / 2, -drawH / 2, drawW, drawH)
    ctx.restore()

    // 单图边框描边
    if (!box.polaroid && st.imgBorderW > 0) {
      ctx.save()
      ctx.strokeStyle = st.imgBorderColor || '#ffffff'
      ctx.lineWidth = st.imgBorderW
      ctx.beginPath()
      roundedRectPath(ctx, box.x + st.imgBorderW / 2, box.y + st.imgBorderW / 2, Math.max(1, box.w - st.imgBorderW), Math.max(1, box.h - st.imgBorderW), Math.max(0, (st.radius || 0) - st.imgBorderW / 2))
      ctx.stroke()
      ctx.restore()
    }

    // 拍立得底部手写风文字
    if (box.polaroid) {
      const fb = box.frameBottom || 48
      ctx.fillStyle = '#3c4654'
      const fs = Math.max(12, Math.min(20, Math.round(fb * 0.34)))
      ctx.font = `italic 600 ${fs}px Georgia, "Songti SC", "PingFang SC", serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const cap = (it.caption || it.name || `#${idx + 1}`).replace(/\.[^.]+$/, '').slice(0, 28)
      ctx.fillText(cap, box.x + box.w / 2, box.y + box.h + fb / 2, Math.max(30, box.w - 8))
    }

    ctx.restore()

    // 常规底部序号与名称
    if (st.showLabel && box.labelY && !box.polaroid) {
      ctx.fillStyle = darkBg ? '#d8e3f5' : '#2c3a4f'
      ctx.font = '600 15px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      const label = `${idx + 1}. ${it.name || ''}`.slice(0, 40)
      ctx.fillText(label, box.x + 4, box.labelY + 15, Math.max(20, box.w - 8))
    }
  }

  /** 对比分屏单槽位离屏预览缓存：拖动分割线时复用已缩放/调色的槽位图层，避免每帧重解码全分辨率大图。 */
  const _compareSlotCache = new Map()
  const MAX_COMPARE_SLOT_EDGE = 2048

  function getCompareSlotCanvas(st, box, entry, sx, sy, sw, sh, scale, darkBg, syncZoom, syncPanX, syncPanY) {
    if (typeof document === 'undefined' || !entry?.it?.bmp) return null
    const rawW = Math.max(1, Math.round(sw * (scale || 1)))
    const rawH = Math.max(1, Math.round(sh * (scale || 1)))
    const cap = Math.min(1, MAX_COMPARE_SLOT_EDGE / Math.max(rawW, rawH))
    const pxW = Math.max(1, Math.round(rawW * cap))
    const pxH = Math.max(1, Math.round(rawH * cap))
    const it = entry.it
    const c = it.crop ? `${it.crop.x},${it.crop.y},${it.crop.w},${it.crop.h}` : ''
    const f = it.filter ? `${it.filter.brightness},${it.filter.contrast},${it.filter.saturate},${it.filter.hue},${it.filter.blur},${it.filter.grayscale},${it.filter.sepia},${it.filter.invert}` : ''
    const effZoom = st.compareSyncOn && (syncZoom > 1 || syncPanX !== 0 || syncPanY !== 0) ? syncZoom : (it.zoom || 1)
    const effPanX = st.compareSyncOn && (syncZoom > 1 || syncPanX !== 0 || syncPanY !== 0) ? syncPanX : (it.panX || 0)
    const effPanY = st.compareSyncOn && (syncZoom > 1 || syncPanX !== 0 || syncPanY !== 0) ? syncPanY : (it.panY || 0)
    const key = [
      it.id, it.w, it.h, it.rot || 0, it.flipX ? 1 : 0, it.flipY ? 1 : 0,
      box.fit || it.fit || '', effZoom, effPanX, effPanY, it.opacity ?? 1, it.blend || '',
      c, f, st.radius || 0, st.imgShadow || 0, st.imgBorderW || 0, st.imgBorderColor || '',
      st.bg || '', darkBg ? 1 : 0,
      box.x, box.y, box.w, box.h, sx, sy, sw, sh, pxW, pxH,
    ].join(':')
    let cached = _compareSlotCache.get(it.id)
    if (cached && cached.key === key && cached.canvas) return cached.canvas
    const cv = cached?.canvas || document.createElement('canvas')
    if (cv.width !== pxW) cv.width = pxW
    if (cv.height !== pxH) cv.height = pxH
    const sctx = cv.getContext('2d')
    if (!sctx) return null
    sctx.save()
    sctx.clearRect(0, 0, pxW, pxH)
    sctx.scale(pxW / Math.max(1, sw), pxH / Math.max(1, sh))
    sctx.translate(-sx, -sy)
    if (st.compareSyncOn && (syncZoom > 1 || syncPanX !== 0 || syncPanY !== 0)) {
      drawSingleImage(sctx, st, box, { ...it, zoom: syncZoom, panX: syncPanX, panY: syncPanY }, entry.idx, darkBg)
    } else {
      drawSingleImage(sctx, st, box, it, entry.idx, darkBg)
    }
    sctx.restore()
    _compareSlotCache.set(it.id, { key, canvas: cv })
    return cv
  }

  /** 绘制多图对比分屏模式（支持 2~8 张或全部、多段拉帘 / 斜切 / 并排 / 同步网格、联动缩放与动态标签）。 */
  function drawCompareScene(ctx, st, layout, byId, darkBg, showOverlay, scale) {
    const cmp = layout.compare
    const boxes = layout.boxes
    if (!cmp || !boxes.length) return

    const syncZoom = st.compareSyncOn ? Math.max(1, Number(st.compareSyncZoom) || 1) : 1
    const syncPanX = st.compareSyncOn ? Number(st.compareSyncPanX) || 0 : 0
    const syncPanY = st.compareSyncOn ? Number(st.compareSyncPanY) || 0 : 0
    const labelPos = st.compareLabelPos || 'tl' // 'tl' | 'bl' | 'tc' | 'none'

    const labelOf = (idx) => {
      if (labelPos === 'none') return ''
      const arr = Array.isArray(st.compareLabels) ? st.compareLabels : []
      if (typeof arr[idx] === 'string' && arr[idx].trim()) return arr[idx].trim()
      if (boxes.length === 2) return idx === 0 ? st.compareLabelA || 'Before' : st.compareLabelB || 'After'
      return `图 ${idx + 1}`
    }

    const drawCmpItem = (box, entry) => {
      if (!entry || !entry.it.bmp) return
      if (st.compareSyncOn && (syncZoom > 1 || syncPanX !== 0 || syncPanY !== 0)) {
        const syncedIt = { ...entry.it, zoom: syncZoom, panX: syncPanX, panY: syncPanY }
        drawSingleImage(ctx, st, box, syncedIt, entry.idx, darkBg)
      } else {
        drawSingleImage(ctx, st, box, entry.it, entry.idx, darkBg)
      }
    }

    const drawBadge = (text, bx, by, align = 'left') => {
      if (!text) return
      ctx.save()
      const fs = Math.max(12, Math.min(22, Math.round(Math.min(cmp.w, cmp.h) * 0.028)))
      ctx.font = `700 ${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
      const padX = Math.round(fs * 0.68)
      const padY = Math.round(fs * 0.34)
      const tw = ctx.measureText(text).width
      const bw = tw + padX * 2
      const bh = fs + padY * 2
      const rx = align === 'right' ? bx - bw : align === 'center' ? bx - bw / 2 : bx
      ctx.fillStyle = 'rgba(10, 14, 24, 0.78)'
      ctx.beginPath()
      roundedRectPath(ctx, rx, by, bw, bh, bh / 2)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.2)'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = '#ffffff'
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.fillText(text, rx + padX, by + bh / 2 + 0.5)
      ctx.restore()
    }

    if (cmp.style === 'side-by-side' || cmp.style === 'grid-sync' || boxes.length === 1) {
      boxes.forEach((box, idx) => {
        const entry = byId.get(box.id)
        if (!entry || !entry.it.bmp) return
        drawCmpItem(box, entry)
        const lbl = labelOf(idx)
        if (labelPos === 'bl') drawBadge(lbl, box.x + 12, box.y + box.h - 40, 'left')
        else if (labelPos === 'tc') drawBadge(lbl, box.x + box.w / 2, box.y + 12, 'center')
        else drawBadge(lbl, box.x + 12, box.y + 12, 'left')
      })
      return
    }

    const sx = cmp.x
    const sy = cmp.y + (layout.headerH || 0)
    const sw = cmp.w
    const sh = cmp.h
    const splits = Array.isArray(cmp.splits) && cmp.splits.length === boxes.length - 1 ? cmp.splits : [cmp.split ?? 0.5]
    const bounds = [0, ...splits, 1]
    const diagTilt = sh * 0.22

    // 依次按裁剪带绘制第 0..N-1 张图（预览期走槽位离屏缓存，拖动分割线零全图重解码）
    const activeIds = new Set()
    boxes.forEach((box, idx) => {
      const entry = byId.get(box.id)
      if (!entry || !entry.it.bmp) return
      activeIds.add(entry.it.id)
      const b0 = bounds[idx]
      const b1 = bounds[idx + 1]
      ctx.save()
      ctx.beginPath()
      if (cmp.style === 'split-h') {
        const x0 = sx + sw * b0
        const x1 = sx + sw * b1
        ctx.rect(x0, sy, Math.max(0, x1 - x0), sh)
      } else if (cmp.style === 'split-v') {
        const y0 = sy + sh * b0
        const y1 = sy + sh * b1
        ctx.rect(sx, y0, sw, Math.max(0, y1 - y0))
      } else {
        // diagonal 多段斜切
        const leftTop = idx === 0 ? sx - diagTilt * 2 : sx + sw * b0 + diagTilt
        const leftBot = idx === 0 ? sx - diagTilt * 2 : sx + sw * b0 - diagTilt
        const rightTop = idx === boxes.length - 1 ? sx + sw + diagTilt * 2 : sx + sw * b1 + diagTilt
        const rightBot = idx === boxes.length - 1 ? sx + sw + diagTilt * 2 : sx + sw * b1 - diagTilt
        ctx.moveTo(leftTop, sy)
        ctx.lineTo(rightTop, sy)
        ctx.lineTo(rightBot, sy + sh)
        ctx.lineTo(leftBot, sy + sh)
        ctx.closePath()
      }
      ctx.clip()
      const slotCv = showOverlay && (!entry.it.blend || entry.it.blend === 'source-over')
        ? getCompareSlotCanvas(st, box, entry, sx, sy, sw, sh, scale, darkBg, syncZoom, syncPanX, syncPanY)
        : null
      if (slotCv) {
        ctx.drawImage(slotCv, sx, sy, sw, sh)
      } else {
        drawCmpItem(box, entry)
      }
      ctx.restore()
    })
    if (_compareSlotCache.size > activeIds.size + 4) {
      for (const k of _compareSlotCache.keys()) {
        if (!activeIds.has(k)) _compareSlotCache.delete(k)
      }
    }

    // 绘制全部 N-1 条分割线与拖拽圆点（采用双层描边替代昂贵的 shadowBlur，拖动帧率提升显著）
    const lineW = Math.max(2, Number(st.compareLineW) || 4)
    ctx.save()
    splits.forEach((sp) => {
      let hx = sx + sw * sp
      let hy = sy + sh / 2
      const buildLine = () => {
        ctx.beginPath()
        if (cmp.style === 'split-h') {
          ctx.moveTo(hx, sy)
          ctx.lineTo(hx, sy + sh)
        } else if (cmp.style === 'split-v') {
          hx = sx + sw / 2
          hy = sy + sh * sp
          ctx.moveTo(sx, hy)
          ctx.lineTo(sx + sw, hy)
        } else {
          const xTop = sx + sw * sp + diagTilt
          const xBot = sx + sw * sp - diagTilt
          hx = sx + sw * sp
          hy = sy + sh / 2
          ctx.moveTo(xTop, sy)
          ctx.lineTo(xBot, sy + sh)
        }
      }
      buildLine()
      ctx.strokeStyle = 'rgba(0,0,0,0.38)'
      ctx.lineWidth = lineW + Math.max(2, 2.5 / (scale || 1))
      ctx.stroke()
      buildLine()
      ctx.strokeStyle = st.compareLineColor || '#ffffff'
      ctx.lineWidth = lineW
      ctx.stroke()

      if (showOverlay) {
        const kr = Math.max(11, 13 / (scale || 1))
        ctx.fillStyle = st.compareLineColor || '#ffffff'
        ctx.beginPath()
        ctx.arc(hx, hy, kr, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = '#0b1424'
        ctx.lineWidth = Math.max(1.5, 2 / (scale || 1))
        ctx.stroke()
      }
    })
    ctx.restore()

    // 绘制每段独立角标
    boxes.forEach((_, idx) => {
      const lbl = labelOf(idx)
      if (!lbl) return
      const mid = (bounds[idx] + bounds[idx + 1]) / 2
      if (cmp.style === 'split-v') {
        const yPos = sy + sh * bounds[idx] + 12
        drawBadge(lbl, sx + 14, yPos, 'left')
      } else {
        const by = labelPos === 'bl' ? sy + sh - 44 : sy + 14
        const bx = sx + sw * mid
        drawBadge(lbl, bx, by, 'center')
      }
    })
  }

  /** 绘制页眉主标题/副标题与底部署名条。 */
  function drawHeaderFooter(ctx, st, layout, darkBg) {
    const cw = layout.canvasW
    const ch = layout.canvasH
    const textMain = darkBg ? '#f1f5f9' : '#0f172a'
    const textSub = darkBg ? '#94a3b8' : '#64748b'

    const timeStr = st.showTime
      ? (st.customTime || (C.formatCanvasTimestamp ? C.formatCanvasTimestamp(st.timeFormat || 'ymd_hm') : ''))
      : ''
    const timePos = st.timePos || 'header'
    const hLeft = String(st.headerLeft || '').trim()
    const hRight = String(st.headerRight || '').trim() || (timeStr && timePos === 'header' ? timeStr : '')
    const hasTopBar = Boolean(hLeft || hRight)
    const subLine = [String(st.headerSub || '').trim(), timeStr && timePos === 'sub' ? timeStr : ''].filter(Boolean).join('  ·  ')
    const hasTitleArea = Boolean(st.headerTitle || subLine)
    const padX = Math.max(24, Math.round(cw * 0.03))
    const divCol = darkBg ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.12)'

    if (layout.headerH > 0 && (hasTopBar || hasTitleArea)) {
      ctx.save()
      const barFs = Math.max(12, Math.min(20, Math.round(cw * 0.014)))
      let titleTop = 0
      if (hasTopBar) {
        const barH = Math.min(34, Math.round(layout.headerH * (hasTitleArea ? 0.34 : 1)))
        ctx.fillStyle = textSub
        ctx.font = `500 ${barFs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        ctx.textBaseline = 'middle'
        if (hLeft) {
          ctx.textAlign = 'left'
          ctx.fillText(hLeft, padX, barH / 2, cw * 0.48)
        }
        if (hRight) {
          ctx.textAlign = 'right'
          ctx.fillText(hRight, cw - padX, barH / 2, cw * 0.48)
        }
        titleTop = barH
      }
      if (hasTitleArea) {
        const remH = Math.max(24, layout.headerH - titleTop)
        const titleFs = Math.max(20, Math.min(44, Math.round(cw * 0.032)))
        const subFs = Math.max(13, Math.round(titleFs * 0.52))
        const align = st.headerAlign || 'center'
        const tx = align === 'left' ? padX : align === 'right' ? cw - padX : cw / 2
        ctx.textAlign = align
        ctx.textBaseline = 'middle'
        if (st.headerTitle) {
          ctx.fillStyle = textMain
          ctx.font = `700 ${titleFs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
          const ty = titleTop + (subLine ? remH * 0.4 : remH * 0.52)
          ctx.fillText(st.headerTitle, tx, ty, cw - padX * 2)
        }
        if (subLine) {
          ctx.fillStyle = textSub
          ctx.font = `500 ${subFs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
          ctx.fillText(subLine, tx, titleTop + (st.headerTitle ? remH * 0.76 : remH * 0.52), cw - padX * 2)
        }
      }
      if (st.hfDivider !== false) {
        ctx.strokeStyle = divCol
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(padX, layout.headerH - 1)
        ctx.lineTo(cw - padX, layout.headerH - 1)
        ctx.stroke()
      }
      ctx.restore()
    }

    const fLeft = String(st.footerText || '').trim()
    const fRight = String(st.footerRight || '').trim() || (timeStr && timePos === 'footer' ? timeStr : '')
    if (layout.footerH > 0 && (fLeft || fRight)) {
      ctx.save()
      const fs = Math.max(12, Math.min(22, Math.round(cw * 0.015)))
      const fy = ch - layout.footerH / 2
      if (st.hfDivider !== false) {
        ctx.strokeStyle = divCol
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(padX, ch - layout.footerH + 1)
        ctx.lineTo(cw - padX, ch - layout.footerH + 1)
        ctx.stroke()
      }
      ctx.fillStyle = textSub
      ctx.font = `500 ${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
      ctx.textBaseline = 'middle'
      if (fLeft && fRight) {
        ctx.textAlign = 'left'
        ctx.fillText(fLeft, padX, fy, cw * 0.55)
        ctx.textAlign = 'right'
        ctx.fillText(fRight, cw - padX, fy, cw * 0.4)
      } else if (fLeft) {
        ctx.textAlign = 'center'
        ctx.fillText(fLeft, cw / 2, fy, cw - padX * 2)
      } else {
        ctx.textAlign = 'right'
        ctx.fillText(fRight, cw - padX, fy, cw - padX * 2)
      }
      ctx.restore()
    }
  }

  /** 对画布指定逻辑矩形进行像素马赛克或高斯模糊打码（从当前已绘制画布直接采样）。 */
  function drawMosaicAnnotation(ctx, a, scale, viewOffsetX, viewOffsetY, offsetY) {
    const b = C.annotationBounds(a)
    if (b.w < 2 || b.h < 2) return
    const px = Math.max(0, Math.floor((b.x - viewOffsetX) * scale))
    const py = Math.max(0, Math.floor((b.y - offsetY - viewOffsetY) * scale))
    const pw = Math.min(ctx.canvas.width - px, Math.ceil(b.w * scale))
    const ph = Math.min(ctx.canvas.height - py, Math.ceil(b.h * scale))
    if (pw < 2 || ph < 2) return

    try {
      const tmp = document.createElement('canvas')
      tmp.width = pw
      tmp.height = ph
      const tctx = tmp.getContext('2d')
      tctx.drawImage(ctx.canvas, px, py, pw, ph, 0, 0, pw, ph)

      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      if (a.mosaicKind === 'solid') {
        ctx.fillStyle = a.color || '#0f172a'
        ctx.fillRect(px, py, pw, ph)
      } else if (a.mosaicKind === 'blur') {
        ctx.filter = `blur(${Math.max(4, Math.round((a.mosaicSize || 12) * scale))}px)`
        ctx.drawImage(tmp, px, py, pw, ph)
      } else {
        const cell = Math.max(3, Math.round((a.mosaicSize || 14) * scale))
        const smallW = Math.max(1, Math.round(pw / cell))
        const smallH = Math.max(1, Math.round(ph / cell))
        const small = document.createElement('canvas')
        small.width = smallW
        small.height = smallH
        const sctx = small.getContext('2d')
        sctx.imageSmoothingEnabled = false
        sctx.drawImage(tmp, 0, 0, smallW, smallH)
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(small, 0, 0, smallW, smallH, px, py, pw, ph)
      }
      ctx.restore()
    } catch {
      // 回退为半透明遮罩
      ctx.save()
      ctx.fillStyle = 'rgba(30, 41, 59, 0.85)'
      ctx.fillRect(b.x, b.y, b.w, b.h)
      ctx.restore()
    }
  }

  /** 绘制聚光灯标注层（统一压暗四周、高亮聚光区域）。 */
  function drawSpotlightLayer(ctx, st, cw, ch, showOverlay, scale) {
    const spots = (st.annotations || []).filter((a) => a && a.type === 'spotlight' && a.visible !== false)
    if (!spots.length) return
    const dim = Math.max(0.15, Math.min(0.88, Number(spots[0].dimOpacity) || 0.6))
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, cw, ch)
    for (const a of spots) {
      const b = C.annotationBounds(a)
      if (a.shape === 'ellipse') {
        ctx.moveTo(b.x + b.w, b.y + b.h / 2)
        ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
      } else {
        roundedRectPath(ctx, b.x, b.y, b.w, b.h, Number.isFinite(Number(a.radius)) ? Math.max(0, Number(a.radius)) : Math.min(12, b.w / 6, b.h / 6))
      }
    }
    ctx.fillStyle = `rgba(6, 10, 20, ${dim})`
    ctx.fill('evenodd')
    for (const a of spots) {
      const b = C.annotationBounds(a)
      ctx.save()
      ctx.strokeStyle = a.color || 'rgba(255,255,255,0.85)'
      ctx.lineWidth = Math.max(1.5, Number(a.strokeWidth) || 2)
      ctx.beginPath()
      if (a.shape === 'ellipse') {
        ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
      } else {
        roundedRectPath(ctx, b.x, b.y, b.w, b.h, Number.isFinite(Number(a.radius)) ? Math.max(0, Number(a.radius)) : Math.min(12, b.w / 6, b.h / 6))
      }
      ctx.stroke()
      if (showOverlay && a.id === st.selAnnoId) {
        ctx.strokeStyle = '#5b7cfa'
        ctx.lineWidth = Math.max(1.5, 2 / (scale || 1))
        ctx.setLineDash([5 / (scale || 1), 4 / (scale || 1)])
        ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8)
      }
      ctx.restore()
    }
    ctx.restore()
  }

  /** 绘制反选虚化聚焦层（框内保持清晰，框外自动高斯模糊或马赛克）。 */
  function drawObfuscateOutLayer(ctx, st, cw, ch, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay) {
    const items = (st.annotations || []).filter((a) => a && a.type === 'obfuscateOut' && a.visible !== false)
    if (!items.length) return
    const first = items[0]
    const kind = first.mosaicKind || 'blur'
    const strength = Math.max(4, Number(first.mosaicSize) || 14)
    try {
      const snap = document.createElement('canvas')
      snap.width = ctx.canvas.width
      snap.height = ctx.canvas.height
      const sctx = snap.getContext('2d')
      sctx.drawImage(ctx.canvas, 0, 0)

      const blurred = document.createElement('canvas')
      blurred.width = snap.width
      blurred.height = snap.height
      const bctx = blurred.getContext('2d')
      if (kind === 'pixel') {
        const cell = Math.max(4, Math.round(strength * (scale || 1)))
        const sw = Math.max(1, Math.round(snap.width / cell))
        const sh = Math.max(1, Math.round(snap.height / cell))
        const small = document.createElement('canvas')
        small.width = sw
        small.height = sh
        const smctx = small.getContext('2d')
        smctx.imageSmoothingEnabled = false
        smctx.drawImage(snap, 0, 0, sw, sh)
        bctx.imageSmoothingEnabled = false
        bctx.drawImage(small, 0, 0, sw, sh, 0, 0, snap.width, snap.height)
      } else {
        bctx.filter = `blur(${Math.max(4, Math.round(strength * (scale || 1)))}px)`
        bctx.drawImage(snap, 0, 0)
      }

      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, cw, ch)
      for (const a of items) {
        const b = C.annotationBounds(a)
        const rad = Number.isFinite(Number(a.radius)) ? Math.max(0, Number(a.radius)) : Math.min(12, b.w / 6, b.h / 6)
        if (a.shape === 'ellipse') {
          ctx.moveTo(b.x + b.w, b.y + b.h / 2)
          ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
        } else {
          roundedRectPath(ctx, b.x, b.y, b.w, b.h, rad)
        }
      }
      ctx.clip('evenodd')
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(blurred, 0, 0)
      ctx.restore()

      for (const a of items) {
        const b = C.annotationBounds(a)
        const rad = Number.isFinite(Number(a.radius)) ? Math.max(0, Number(a.radius)) : Math.min(12, b.w / 6, b.h / 6)
        ctx.save()
        ctx.strokeStyle = a.color || 'rgba(255,255,255,0.9)'
        ctx.lineWidth = Math.max(1.5, Number(a.strokeWidth) || 2)
        ctx.beginPath()
        if (a.shape === 'ellipse') {
          ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
        } else {
          roundedRectPath(ctx, b.x, b.y, b.w, b.h, rad)
        }
        ctx.stroke()
        if (showOverlay && a.id === st.selAnnoId) {
          ctx.strokeStyle = '#5b7cfa'
          ctx.lineWidth = Math.max(1.5, 2 / (scale || 1))
          ctx.setLineDash([5 / (scale || 1), 4 / (scale || 1)])
          ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8)
        }
        ctx.restore()
      }
    } catch {
      // 回退：降级为半透明遮罩
      drawSpotlightLayer(ctx, { ...st, annotations: items.map((x) => ({ ...x, type: 'spotlight', dimOpacity: 0.55 })) }, cw, ch, showOverlay, scale)
    }
  }

  /** 绘制智能涂抹消除（基于真实笔触掩码的四向边界 IDW 智能修复 / 环带纯色填平 / 柔和抹糊 + 边缘羽化）。 */
  function drawMagicEraserAnnotation(ctx, a, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay, st) {
    const b = C.annotationBounds(a)
    if (b.w < 2 || b.h < 2) return
    const sc = scale || 1
    const swBrush = Math.max(8, Number(a.strokeWidth) || 24)
    const feather = Math.max(0, Math.min(16, Number.isFinite(Number(a.magicFeather)) ? Number(a.magicFeather) : 3))
    const mode = a.magicMode || 'blend'
    const padPx = Math.max(6, Math.ceil((feather + 6) * sc))

    const px = Math.max(0, Math.floor((b.x + contentX - offsetX - viewOffsetX) * sc) - padPx)
    const py = Math.max(0, Math.floor((b.y + contentY - offsetY - viewOffsetY) * sc) - padPx)
    const px2 = Math.min(ctx.canvas.width, Math.ceil((b.x + b.w + contentX - offsetX - viewOffsetX) * sc) + padPx)
    const py2 = Math.min(ctx.canvas.height, Math.ceil((b.y + b.h + contentY - offsetY - viewOffsetY) * sc) + padPx)
    const pw = px2 - px
    const ph = py2 - py
    if (pw < 3 || ph < 3) return

    const traceBrushPath = (tctx, k) => {
      tctx.lineCap = 'round'
      tctx.lineJoin = 'round'
      tctx.lineWidth = Math.max(2, swBrush * sc * k)
      tctx.beginPath()
      if (Array.isArray(a.points) && a.points.length > 1) {
        for (let i = 0; i < a.points.length; i++) {
          const lx = ((a.points[i].x + contentX - offsetX - viewOffsetX) * sc - px) * k
          const ly = ((a.points[i].y + contentY - offsetY - viewOffsetY) * sc - py) * k
          if (i === 0) tctx.moveTo(lx, ly)
          else tctx.lineTo(lx, ly)
        }
        tctx.stroke()
      } else if (Array.isArray(a.points) && a.points.length === 1) {
        const lx = ((a.points[0].x + contentX - offsetX - viewOffsetX) * sc - px) * k
        const ly = ((a.points[0].y + contentY - offsetY - viewOffsetY) * sc - py) * k
        tctx.arc(lx, ly, Math.max(2, (swBrush * sc * k) / 2), 0, Math.PI * 2)
        tctx.fill()
      } else {
        tctx.rect(padPx * k, padPx * k, Math.max(2, (pw - padPx * 2) * k), Math.max(2, (ph - padPx * 2) * k))
        tctx.fill()
      }
    }

    try {
      const maxDim = Math.max(pw, ph)
      const k = maxDim > 260 ? 260 / maxDim : 1
      const ww = Math.max(3, Math.round(pw * k))
      const wh = Math.max(3, Math.round(ph * k))

      // 1. 截取当前画布对应区域
      const srcCv = document.createElement('canvas')
      srcCv.width = ww
      srcCv.height = wh
      const sctx = srcCv.getContext('2d')
      sctx.drawImage(ctx.canvas, px, py, pw, ph, 0, 0, ww, wh)

      // 2. 构建连续笔触掩码
      const maskCv = document.createElement('canvas')
      maskCv.width = ww
      maskCv.height = wh
      const mctx = maskCv.getContext('2d')
      mctx.fillStyle = '#ffffff'
      mctx.strokeStyle = '#ffffff'
      traceBrushPath(mctx, k)

      const patchCv = document.createElement('canvas')
      patchCv.width = ww
      patchCv.height = wh
      const pctx = patchCv.getContext('2d')

      if (mode === 'blur') {
        pctx.filter = `blur(${Math.max(4, Math.round(swBrush * 0.45 * sc * k))}px)`
        pctx.drawImage(srcCv, 0, 0)
        pctx.filter = 'none'
      } else {
        const srcImg = sctx.getImageData(0, 0, ww, wh)
        const sd = srcImg.data
        const md = mctx.getImageData(0, 0, ww, wh).data
        const masked = new Uint8Array(ww * wh)
        for (let i = 0; i < ww * wh; i++) {
          if (md[i * 4 + 3] > 24) masked[i] = 1
        }
        const outImg = pctx.createImageData(ww, wh)
        const od = outImg.data
        od.set(sd)

        if (mode === 'solid') {
          let sr = 0, sg = 0, sb = 0, cnt = 0
          for (let y = 0; y < wh; y++) {
            for (let x = 0; x < ww; x++) {
              const idx = y * ww + x
              if (masked[idx]) continue
              // 仅统计紧贴涂抹边缘 3px 环带内的真实背景像素
              let nearMask = false
              for (let dy = -3; dy <= 3 && !nearMask; dy++) {
                const ny = y + dy
                if (ny < 0 || ny >= wh) continue
                for (let dx = -3; dx <= 3; dx++) {
                  const nx = x + dx
                  if (nx >= 0 && nx < ww && masked[ny * ww + nx]) {
                    nearMask = true
                    break
                  }
                }
              }
              if (nearMask) {
                const p4 = idx * 4
                sr += sd[p4]; sg += sd[p4 + 1]; sb += sd[p4 + 2]; cnt++
              }
            }
          }
          if (cnt === 0) {
            for (let i = 0; i < ww * wh; i++) {
              if (!masked[i]) { sr += sd[i * 4]; sg += sd[i * 4 + 1]; sb += sd[i * 4 + 2]; cnt++ }
            }
          }
          const rr = Math.round(sr / Math.max(1, cnt))
          const gg = Math.round(sg / Math.max(1, cnt))
          const bb = Math.round(sb / Math.max(1, cnt))
          for (let i = 0; i < ww * wh; i++) {
            if (!masked[i]) continue
            const p4 = i * 4
            od[p4] = rr; od[p4 + 1] = gg; od[p4 + 2] = bb; od[p4 + 3] = 255
          }
        } else {
          // 智能融合：基于真实笔触掩码的四向扫描（左/右/上/下最近未遮挡背景像素）反距离加权插值
          const leftBound = new Int32Array(ww * wh).fill(-1)
          const rightBound = new Int32Array(ww * wh).fill(-1)
          const topBound = new Int32Array(ww * wh).fill(-1)
          const botBound = new Int32Array(ww * wh).fill(-1)

          for (let y = 0; y < wh; y++) {
            let last = -1
            const rowOff = y * ww
            for (let x = 0; x < ww; x++) {
              if (!masked[rowOff + x]) last = x
              else leftBound[rowOff + x] = last
            }
            last = -1
            for (let x = ww - 1; x >= 0; x--) {
              if (!masked[rowOff + x]) last = x
              else rightBound[rowOff + x] = last
            }
          }
          for (let x = 0; x < ww; x++) {
            let last = -1
            for (let y = 0; y < wh; y++) {
              const idx = y * ww + x
              if (!masked[idx]) last = y
              else topBound[idx] = last
            }
            last = -1
            for (let y = wh - 1; y >= 0; y--) {
              const idx = y * ww + x
              if (!masked[idx]) last = y
              else botBound[idx] = last
            }
          }

          for (let y = 0; y < wh; y++) {
            const rowOff = y * ww
            for (let x = 0; x < ww; x++) {
              const idx = rowOff + x
              if (!masked[idx]) continue
              let wSum = 0, rSum = 0, gSum = 0, bSum = 0
              const lx = leftBound[idx]
              if (lx >= 0) {
                const w = 1 / Math.pow(x - lx + 0.5, 1.35)
                const p4 = (rowOff + lx) * 4
                rSum += sd[p4] * w; gSum += sd[p4 + 1] * w; bSum += sd[p4 + 2] * w; wSum += w
              }
              const rx = rightBound[idx]
              if (rx >= 0) {
                const w = 1 / Math.pow(rx - x + 0.5, 1.35)
                const p4 = (rowOff + rx) * 4
                rSum += sd[p4] * w; gSum += sd[p4 + 1] * w; bSum += sd[p4 + 2] * w; wSum += w
              }
              const ty = topBound[idx]
              if (ty >= 0) {
                const w = 1 / Math.pow(y - ty + 0.5, 1.35)
                const p4 = (ty * ww + x) * 4
                rSum += sd[p4] * w; gSum += sd[p4 + 1] * w; bSum += sd[p4 + 2] * w; wSum += w
              }
              const by = botBound[idx]
              if (by >= 0) {
                const w = 1 / Math.pow(by - y + 0.5, 1.35)
                const p4 = (by * ww + x) * 4
                rSum += sd[p4] * w; gSum += sd[p4 + 1] * w; bSum += sd[p4 + 2] * w; wSum += w
              }
              if (wSum > 0) {
                const p4 = idx * 4
                od[p4] = Math.round(rSum / wSum)
                od[p4 + 1] = Math.round(gSum / wSum)
                od[p4 + 2] = Math.round(bSum / wSum)
                od[p4 + 3] = 255
              }
            }
          }
        }
        pctx.putImageData(outImg, 0, 0)
        // 对修复后的补丁做轻微柔化，消除扫描线接缝
        if (feather > 0) {
          const smoothCv = document.createElement('canvas')
          smoothCv.width = ww
          smoothCv.height = wh
          const smctx = smoothCv.getContext('2d')
          smctx.filter = `blur(${Math.max(0.8, Math.min(4, feather * 0.45 * k))}px)`
          smctx.drawImage(patchCv, 0, 0)
          pctx.clearRect(0, 0, ww, wh)
          pctx.drawImage(smoothCv, 0, 0)
        }
      }

      // 3. 羽化笔触掩码并裁切合成到主画布
      const fMaskCv = document.createElement('canvas')
      fMaskCv.width = ww
      fMaskCv.height = wh
      const fmctx = fMaskCv.getContext('2d')
      if (feather > 0) fmctx.filter = `blur(${Math.max(0.6, feather * sc * k * 0.65)}px)`
      fmctx.drawImage(maskCv, 0, 0)

      pctx.globalCompositeOperation = 'destination-in'
      pctx.drawImage(fMaskCv, 0, 0)

      ctx.save()
      if (Number.isFinite(Number(a.opacity)) && Number(a.opacity) < 1) {
        ctx.globalAlpha = Math.max(0.08, Math.min(1, Number(a.opacity)))
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(patchCv, 0, 0, ww, wh, px, py, pw, ph)
      ctx.restore()

      // 4. 正在涂抹时显示半透明笔触实时反馈（松开即隐藏）
      if (showOverlay && st?.drag?.kind === 'draw-anno' && st.drag.anno?.id === a.id && Array.isArray(a.points) && a.points.length) {
        ctx.save()
        ctx.strokeStyle = 'rgba(236, 72, 153, 0.55)'
        ctx.lineWidth = swBrush
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        a.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y)
          else ctx.lineTo(pt.x, pt.y)
        })
        if (a.points.length === 1) ctx.arc(a.points[0].x, a.points[0].y, 0.5, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }
    } catch {
      ctx.save()
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
      ctx.fillRect(b.x, b.y, b.w, b.h)
      ctx.restore()
    }
  }

  /** 绘制矩形放大对比框（源框 + 双切线引线 + 圆角矩形放大框）。 */
  function drawZoomBoxAnnotation(ctx, a, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay, isSelected) {
    const sx0 = Number(a.srcX) || 0
    const sy0 = Number(a.srcY) || 0
    const sw0 = Math.max(16, Number(a.srcW) || 80)
    const sh0 = Math.max(16, Number(a.srcH) || 60)
    const tx0 = Number(a.x) || 0
    const ty0 = Number(a.y) || 0
    const tw0 = Math.max(32, Number(a.w) || Math.round(sw0 * (Number(a.zoom) || 2.2)))
    const th0 = Math.max(32, Number(a.h) || Math.round(sh0 * (Number(a.zoom) || 2.2)))
    const col = a.color || '#ef4444'
    const strokeW = Math.max(1.5, Number(a.strokeWidth) || 3)
    const rad = Math.max(0, Number.isFinite(Number(a.radius)) ? Number(a.radius) : 10)
    const sc = scale || 1

    // 1. 采样源框像素
    const cpx = Math.max(0, Math.floor((sx0 + contentX - offsetX - viewOffsetX) * sc))
    const cpy = Math.max(0, Math.floor((sy0 + contentY - offsetY - viewOffsetY) * sc))
    const cpw = Math.max(2, Math.min(ctx.canvas.width - cpx, Math.ceil(sw0 * sc)))
    const cph = Math.max(2, Math.min(ctx.canvas.height - cpy, Math.ceil(sh0 * sc)))
    let sampleCv = null
    if (cpw > 2 && cph > 2) {
      try {
        sampleCv = document.createElement('canvas')
        sampleCv.width = cpw
        sampleCv.height = cph
        const sctx = sampleCv.getContext('2d')
        sctx.drawImage(ctx.canvas, cpx, cpy, cpw, cph, 0, 0, cpw, cph)
      } catch {
        sampleCv = null
      }
    }

    // 2. 绘制源框高亮与双引线
    ctx.save()
    ctx.strokeStyle = col
    ctx.lineWidth = Math.max(1.5, strokeW * 0.7)
    ctx.fillStyle = 'rgba(239, 68, 68, 0.08)'
    ctx.beginPath()
    roundedRectPath(ctx, sx0, sy0, sw0, sh0, Math.min(6, sw0 / 6, sh0 / 6))
    ctx.fill()
    ctx.stroke()

    // 计算两条最佳外切连接线（根据相对方位自动选上/下或左/右对应角）
    const scx = sx0 + sw0 / 2
    const scy = sy0 + sh0 / 2
    const tcx = tx0 + tw0 / 2
    const tcy = ty0 + th0 / 2
    let p1s, p1t, p2s, p2t
    if (Math.abs(tcx - scx) >= Math.abs(tcy - scy)) {
      if (tcx >= scx) {
        p1s = [sx0 + sw0, sy0]; p1t = [tx0, ty0]
        p2s = [sx0 + sw0, sy0 + sh0]; p2t = [tx0, ty0 + th0]
      } else {
        p1s = [sx0, sy0]; p1t = [tx0 + tw0, ty0]
        p2s = [sx0, sy0 + sh0]; p2t = [tx0 + tw0, ty0 + th0]
      }
    } else {
      if (tcy >= scy) {
        p1s = [sx0, sy0 + sh0]; p1t = [tx0, ty0]
        p2s = [sx0 + sw0, sy0 + sh0]; p2t = [tx0 + tw0, ty0]
      } else {
        p1s = [sx0, sy0]; p1t = [tx0, ty0 + th0]
        p2s = [sx0 + sw0, sy0]; p2t = [tx0 + tw0, ty0 + th0]
      }
    }
    const zLink = a.zoomLink || 'tangent'
    if (zLink !== 'none') {
      ctx.save()
      ctx.strokeStyle = col
      ctx.lineWidth = Math.max(1.5, strokeW * 0.55)
      ctx.globalAlpha = 0.82
      if (a.dash === 'solid') ctx.setLineDash([])
      else if (a.dash === 'dotted') ctx.setLineDash([2, 4])
      else ctx.setLineDash([6, 4])
      ctx.beginPath()
      if (zLink === 'center') {
        ctx.moveTo(scx, scy); ctx.lineTo(tcx, tcy)
      } else {
        ctx.moveTo(p1s[0], p1s[1]); ctx.lineTo(p1t[0], p1t[1])
        ctx.moveTo(p2s[0], p2s[1]); ctx.lineTo(p2t[0], p2t[1])
      }
      ctx.stroke()
      ctx.restore()
    }

    // 3. 绘制目标放大对比框（投影 + 放大内容 + 边框 + 倍率角标）
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.38)'
    ctx.shadowBlur = 18
    ctx.shadowOffsetY = 6
    ctx.fillStyle = '#0f172a'
    ctx.beginPath()
    roundedRectPath(ctx, tx0, ty0, tw0, th0, rad)
    ctx.fill()
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    roundedRectPath(ctx, tx0, ty0, tw0, th0, rad)
    ctx.clip()
    if (sampleCv) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(sampleCv, 0, 0, sampleCv.width, sampleCv.height, tx0, ty0, tw0, th0)
    }
    ctx.restore()

    ctx.strokeStyle = col
    ctx.lineWidth = strokeW
    ctx.beginPath()
    roundedRectPath(ctx, tx0, ty0, tw0, th0, rad)
    ctx.stroke()

    if (a.showBadge !== false) {
      const zVal = (tw0 / Math.max(1, sw0)).toFixed(1)
      const zLbl = `${zVal}×`
      ctx.font = '700 11px -apple-system, "PingFang SC", sans-serif'
      const zw = ctx.measureText(zLbl).width + 12
      ctx.fillStyle = col
      ctx.beginPath()
      roundedRectPath(ctx, tx0 + tw0 - zw - 6, ty0 + 6, zw, 18, 5)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(zLbl, tx0 + tw0 - zw / 2 - 6, ty0 + 15.5)
    }

    if (showOverlay && isSelected) {
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = Math.max(1.5, 2 / sc)
      ctx.setLineDash([5 / sc, 4 / sc])
      ctx.strokeRect(sx0 - 3, sy0 - 3, sw0 + 6, sh0 + 6)
    }
    ctx.restore()
  }

  /** 绘制局部放大镜标注（从当前画布像素离屏采样并高倍放大）。 */
  function drawLoupeAnnotation(ctx, a, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay, isSelected) {
    const r = Math.max(28, Number(a.r) || 72)
    const zoom = Math.max(1.4, Math.min(4.5, Number(a.zoom) || 2.2))
    const srcX = Number.isFinite(a.srcX) ? a.srcX : a.x - r * 1.1
    const srcY = Number.isFinite(a.srcY) ? a.srcY : a.y + r * 0.8
    const strokeCol = a.color || '#ffffff'
    const strokeW = Math.max(2, Number(a.strokeWidth) || 4)

    // 先从当前画布抓取待放大区域像素
    const srcCanvasX = (srcX + contentX - offsetX - viewOffsetX) * scale
    const srcCanvasY = (srcY + contentY - offsetY - viewOffsetY) * scale
    const sampleR = (r / zoom) * scale
    const sx = Math.max(0, Math.floor(srcCanvasX - sampleR))
    const sy = Math.max(0, Math.floor(srcCanvasY - sampleR))
    const sw = Math.max(2, Math.min(ctx.canvas.width - sx, Math.ceil(sampleR * 2)))
    const sh = Math.max(2, Math.min(ctx.canvas.height - sy, Math.ceil(sampleR * 2)))

    let sampleCv = null
    if (sw > 2 && sh > 2) {
      try {
        sampleCv = document.createElement('canvas')
        sampleCv.width = sw
        sampleCv.height = sh
        const sctx = sampleCv.getContext('2d')
        sctx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, sw, sh)
      } catch {
        sampleCv = null
      }
    }

    // 1. 绘制连线与采样焦点环
    const ang = Math.atan2(a.y - srcY, a.x - srcX)
    const edgeX = a.x - Math.cos(ang) * r
    const edgeY = a.y - Math.sin(ang) * r
    ctx.save()
    ctx.strokeStyle = strokeCol
    ctx.lineWidth = Math.max(2, strokeW * 0.6)
    ctx.shadowColor = 'rgba(0,0,0,0.35)'
    ctx.shadowBlur = 4
    ctx.beginPath()
    ctx.moveTo(srcX, srcY)
    ctx.lineTo(edgeX, edgeY)
    ctx.stroke()

    ctx.fillStyle = strokeCol
    ctx.beginPath()
    ctx.arc(srcX, srcY, Math.max(5, Math.min(10, r * 0.1)), 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#5b7cfa'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()

    // 2. 绘制放大镜主体（投影 + 放大内容 + 描边）
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)'
    ctx.shadowBlur = Math.round(r * 0.28)
    ctx.shadowOffsetY = Math.round(r * 0.1)
    ctx.beginPath()
    if (a.shape === 'rect') {
      roundedRectPath(ctx, a.x - r, a.y - r, r * 2, r * 2, Math.round(r * 0.28))
    } else {
      ctx.arc(a.x, a.y, r, 0, Math.PI * 2)
    }
    ctx.fillStyle = '#0f172a'
    ctx.fill()
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    if (a.shape === 'rect') {
      roundedRectPath(ctx, a.x - r, a.y - r, r * 2, r * 2, Math.round(r * 0.28))
    } else {
      ctx.arc(a.x, a.y, r, 0, Math.PI * 2)
    }
    ctx.clip()
    if (sampleCv) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(sampleCv, 0, 0, sw, sh, a.x - r, a.y - r, r * 2, r * 2)
    }
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    if (a.shape === 'rect') {
      roundedRectPath(ctx, a.x - r, a.y - r, r * 2, r * 2, Math.round(r * 0.28))
    } else {
      ctx.arc(a.x, a.y, r, 0, Math.PI * 2)
    }
    ctx.strokeStyle = strokeCol
    ctx.lineWidth = strokeW
    ctx.stroke()
    if (a.loupeCrosshair) {
      const cr = Math.min(18, r * 0.28)
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(a.x - cr, a.y); ctx.lineTo(a.x + cr, a.y)
      ctx.moveTo(a.x, a.y - cr); ctx.lineTo(a.x, a.y + cr)
      ctx.stroke()
    }
    if (a.showBadge) {
      const zLbl = `${zoom.toFixed(1)}×`
      ctx.font = '700 11px -apple-system, "PingFang SC", sans-serif'
      const zw = ctx.measureText(zLbl).width + 12
      ctx.fillStyle = strokeCol === '#ffffff' ? '#0f172a' : strokeCol
      ctx.beginPath()
      roundedRectPath(ctx, a.x - zw / 2, a.y + r - 22, zw, 18, 9)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(zLbl, a.x, a.y + r - 12.5)
    }
    ctx.restore()

    if (showOverlay && isSelected) {
      ctx.save()
      ctx.strokeStyle = '#5b7cfa'
      ctx.lineWidth = Math.max(1.5, 2 / (scale || 1))
      ctx.setLineDash([5 / (scale || 1), 4 / (scale || 1)])
      ctx.strokeRect(a.x - r - 4, a.y - r - 4, r * 2 + 8, r * 2 + 8)
      // 焦点手柄高亮提示可拖动
      ctx.setLineDash([])
      ctx.fillStyle = '#ec4899'
      ctx.strokeStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(srcX, srcY, Math.max(6, 7 / (scale || 1)), 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
  }

  /** 绘制 5 种风格的矢量贴纸与印章（主画布与贴纸实时预览共用，100% 所见即所得）。 */
  function drawVectorStamp(ctx, def, sz, colorOverride) {
    const col = colorOverride || def?.color || '#ef4444'
    const kind = def?.kind || 'symbol'
    const size = Math.max(24, Number(sz) || 64)
    ctx.save()
    if (kind === 'seal') {
      ctx.rotate(-0.18)
      const label = def?.text || 'STAMP'
      const rw = Math.max(size * 1.48, label.length * size * 0.34 + size * 0.5)
      const rh = size * 0.68
      ctx.strokeStyle = col
      ctx.lineWidth = Math.max(2.5, size * 0.06)
      ctx.fillStyle = `${col}1c`
      ctx.beginPath()
      roundedRectPath(ctx, -rw / 2, -rh / 2, rw, rh, 8)
      ctx.fill()
      ctx.stroke()
      ctx.lineWidth = Math.max(1, size * 0.025)
      ctx.beginPath()
      roundedRectPath(ctx, -rw / 2 + 4, -rh / 2 + 4, rw - 8, rh - 8, 5)
      ctx.stroke()
      ctx.fillStyle = col
      ctx.font = `800 ${Math.round(size * 0.34)}px -apple-system, "PingFang SC", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, 0, 1)
    } else if (kind === 'pill') {
      const label = def?.text || 'TAG'
      const fs = Math.round(size * 0.34)
      ctx.font = `800 ${fs}px -apple-system, "PingFang SC", sans-serif`
      const tw = ctx.measureText(label).width
      const pw = Math.max(size * 1.15, tw + size * 0.56)
      const ph = size * 0.58
      ctx.shadowColor = 'rgba(0,0,0,0.3)'
      ctx.shadowBlur = 8
      ctx.fillStyle = col
      ctx.beginPath()
      roundedRectPath(ctx, -pw / 2, -ph / 2, pw, ph, ph / 2)
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'
      ctx.lineWidth = Math.max(1.5, size * 0.035)
      ctx.stroke()
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, 0, 1)
    } else if (kind === 'ribbon') {
      const label = def?.text || 'BEST'
      const rw = size * 1.48
      const rh = size * 0.62
      const notch = size * 0.18
      ctx.shadowColor = 'rgba(0,0,0,0.32)'
      ctx.shadowBlur = 8
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.moveTo(-rw / 2, -rh / 2)
      ctx.lineTo(rw / 2, -rh / 2)
      ctx.lineTo(rw / 2 - notch, 0)
      ctx.lineTo(rw / 2, rh / 2)
      ctx.lineTo(-rw / 2, rh / 2)
      ctx.lineTo(-rw / 2 + notch, 0)
      ctx.closePath()
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.strokeStyle = 'rgba(255,255,255,0.78)'
      ctx.lineWidth = Math.max(1.5, size * 0.035)
      ctx.stroke()
      ctx.fillStyle = '#ffffff'
      ctx.font = `800 ${Math.round(size * 0.32)}px -apple-system, "PingFang SC", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, 0, 1)
    } else if (kind === 'circle') {
      const r = size * 0.44
      ctx.shadowColor = 'rgba(0,0,0,0.32)'
      ctx.shadowBlur = 8
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = Math.max(2, size * 0.05)
      ctx.stroke()
      ctx.fillStyle = '#ffffff'
      ctx.font = `800 ${Math.round(size * 0.46)}px -apple-system, "Segoe UI Symbol", "PingFang SC", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(def?.icon || '✔', 0, 1)
    } else {
      ctx.fillStyle = col
      ctx.shadowColor = 'rgba(0,0,0,0.35)'
      ctx.shadowBlur = 8
      ctx.font = `700 ${Math.round(size * 0.84)}px -apple-system, "Segoe UI Symbol", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(def?.icon || '★', 0, 1)
    }
    ctx.restore()
  }

  /** 绘制标注层（文字、箭头、直线、矩形、椭圆、涂鸦画笔、马赛克打码、序号徽章、放大镜）。 */
  let asyncRedrawHook = null
  function setAsyncRedrawHook(fn) {
    asyncRedrawHook = typeof fn === 'function' ? fn : null
  }
  const cutoutImgCache = new Map()
  function getCutoutImage(dataUrl) {
    if (!dataUrl) return null
    let img = cutoutImgCache.get(dataUrl)
    if (!img) {
      img = new Image()
      img.onload = () => {
        if (asyncRedrawHook) asyncRedrawHook()
      }
      img.src = dataUrl
      cutoutImgCache.set(dataUrl, img)
      if (cutoutImgCache.size > 48) {
        const firstKey = cutoutImgCache.keys().next().value
        cutoutImgCache.delete(firstKey)
      }
    }
    return img.complete && img.naturalWidth > 0 ? img : null
  }

  /** 高亮/荧光绘制辅助：支持鲜亮荧光(vivid)、霓虹提亮(neon)与叠印透字(multiply)，并可调亮度/纯度。 */
  function paintHighlighter(ctx, color, intensity, mode, opacity, drawFn, isStroke) {
    const col = color || '#fefe33'
    const k = Math.max(0.2, Math.min(1, (Number(intensity) || 80) / 100))
    const op = Math.max(0.15, Math.min(1, Number(opacity) || 1))
    const m = mode || 'vivid'
    ctx.save()
    if (m === 'multiply') {
      ctx.globalCompositeOperation = 'multiply'
      ctx.globalAlpha = Math.max(0.18, Math.min(0.88, (0.32 + 0.52 * k) * op))
      if (isStroke) ctx.strokeStyle = col
      else ctx.fillStyle = col
      drawFn()
    } else if (m === 'neon') {
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = Math.max(0.24, Math.min(0.82, (0.28 + 0.48 * k) * op))
      ctx.shadowColor = col
      ctx.shadowBlur = Math.round(6 + 14 * k)
      if (isStroke) ctx.strokeStyle = col
      else ctx.fillStyle = col
      drawFn()
      ctx.shadowBlur = 0
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = Math.max(0.12, Math.min(0.45, 0.34 * k * op))
      drawFn()
    } else {
      // vivid 默认：纯正高饱和鲜亮荧光 + 柔和提亮，浅色/深色背景都明亮清晰
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = Math.max(0.22, Math.min(0.76, (0.24 + 0.46 * k) * op))
      if (isStroke) ctx.strokeStyle = col
      else ctx.fillStyle = col
      drawFn()
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = Math.max(0.08, Math.min(0.32, 0.24 * k * op))
      drawFn()
    }
    ctx.restore()
  }

  function drawEndpointMarker(ctx, kind, x, y, angle, lw, color) {
    if (!kind || kind === 'none') return
    const sz = Math.max(10, lw * 3.1)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.setLineDash([])
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = Math.max(2, lw)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (kind === 'dot') {
      ctx.beginPath()
      ctx.arc(0, 0, Math.max(4, lw * 1.35), 0, Math.PI * 2)
      ctx.fill()
    } else if (kind === 'open') {
      ctx.beginPath()
      ctx.moveTo(-sz, -sz * 0.58)
      ctx.lineTo(0, 0)
      ctx.lineTo(-sz, sz * 0.58)
      ctx.stroke()
    } else if (kind === 'solid') {
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(-sz * 1.15, -sz * 0.58)
      ctx.lineTo(-sz * 1.15, sz * 0.58)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
  }

  function resolveEndpointDef(endpointId, fallbackStart = 'none', fallbackEnd = 'none') {
    if (endpointId && Array.isArray(C.LINE_ENDPOINTS)) {
      const found = C.LINE_ENDPOINTS.find((e) => e.id === endpointId)
      if (found) return found
    }
    return { start: fallbackStart, end: fallbackEnd }
  }

  function traceRoundedPolygon(ctx, pts, radius) {
    const n = pts.length
    if (n < 3) return
    const rad = Math.max(0, Number(radius) || 0)
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n]
      const curr = pts[i]
      const next = pts[(i + 1) % n]
      const v1x = prev.x - curr.x
      const v1y = prev.y - curr.y
      const v2x = next.x - curr.x
      const v2y = next.y - curr.y
      const l1 = Math.hypot(v1x, v1y) || 1
      const l2 = Math.hypot(v2x, v2y) || 1
      const r = Math.min(rad, l1 * 0.42, l2 * 0.42)
      const p1x = curr.x + (v1x / l1) * r
      const p1y = curr.y + (v1y / l1) * r
      const p2x = curr.x + (v2x / l2) * r
      const p2y = curr.y + (v2y / l2) * r
      if (i === 0) ctx.moveTo(p1x, p1y)
      else ctx.lineTo(p1x, p1y)
      if (r > 0.5) ctx.quadraticCurveTo(curr.x, curr.y, p2x, p2y)
      else ctx.lineTo(curr.x, curr.y)
    }
    ctx.closePath()
  }

  function tracePolylinePath(ctx, pts, smooth, smoothLevel = 55, closed = false) {
    if (!pts || pts.length < 2) return
    const usePts = smooth && pts.length >= 3 && C.smoothStrokePoints
      ? C.smoothStrokePoints(pts, smoothLevel)
      : pts
    ctx.beginPath()
    ctx.moveTo(usePts[0].x, usePts[0].y)
    if (smooth && usePts.length >= 3) {
      for (let i = 1; i < usePts.length - 1; i++) {
        const mx = (usePts[i].x + usePts[i + 1].x) / 2
        const my = (usePts[i].y + usePts[i + 1].y) / 2
        ctx.quadraticCurveTo(usePts[i].x, usePts[i].y, mx, my)
      }
      ctx.lineTo(usePts[usePts.length - 1].x, usePts[usePts.length - 1].y)
    } else {
      for (let i = 1; i < usePts.length; i++) ctx.lineTo(usePts[i].x, usePts[i].y)
    }
    if (closed && usePts.length >= 3) ctx.closePath()
  }

  function drawSpeechBubble(ctx, a, st) {
    const b = C.annotationBounds(a)
    const activeTails = (a.tails || []).filter((tl) => tl.active)
    const perimFn = C.bubblePerimeterPt
    ctx.save()
    ctx.shadowColor = 'rgba(15,23,42,0.22)'
    ctx.shadowBlur = 10
    ctx.shadowOffsetX = 2
    ctx.shadowOffsetY = 4
    ctx.beginPath()
    if (!activeTails.length && a.shape !== 'ellipse') {
      roundedRectPath(ctx, b.x, b.y, b.w, b.h, Math.max(0, Number(a.radius ?? 10)))
    } else if (!activeTails.length && a.shape === 'ellipse') {
      ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
    } else if (perimFn) {
      const steps = 140
      const used = new Set()
      const pathPts = []
      for (let i = 0; i < steps; i++) {
        const t = i / steps
        let hitTail = null
        for (const tl of activeTails) {
          let diff = t - tl.t
          if (diff > 0.5) diff -= 1
          if (diff < -0.5) diff += 1
          if (Math.abs(diff) <= (Number(tl.spread) || 0.045)) {
            hitTail = tl
            break
          }
        }
        if (hitTail) {
          if (!used.has(hitTail)) {
            used.add(hitTail)
            const sp = Number(hitTail.spread) || 0.045
            pathPts.push(perimFn(a, hitTail.t - sp), { x: hitTail.tx, y: hitTail.ty }, perimFn(a, hitTail.t + sp))
          }
        } else {
          pathPts.push(perimFn(a, t))
        }
      }
      pathPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)))
      ctx.closePath()
    }
    if (a.fill && a.fill !== 'none') {
      ctx.fillStyle = a.fill
      ctx.fill()
    }
    ctx.shadowColor = 'transparent'
    if (Number(a.strokeWidth) > 0) {
      ctx.stroke()
    }
    ctx.restore()

    if (a.text && st.inlineEditing?.id !== a.id) {
      const lines = String(a.text).replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
      const fs = Math.max(12, Number(a.fontSize) || 20)
      const lh = fs * Math.max(1.0, Math.min(2.4, Number(a.lineHeight) || 1.4))
      const totalH = lines.length * lh
      const startY = b.y + (b.h - totalH) / 2 + lh * 0.5
      ctx.save()
      ctx.fillStyle = a.textColor || '#1e293b'
      ctx.font = `${a.bold ? '700 ' : ''}${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      lines.forEach((ln, idx) => ctx.fillText(ln, b.x + b.w / 2, startY + idx * lh))
      ctx.restore()
    }
  }

  function drawAnnotations(ctx, st, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay) {
    const list = st.annotations || []
    for (const a of list) {
      if (!a || a.visible === false || a.type === 'spotlight' || a.type === 'obfuscateOut') continue
      if (a.type === 'mosaic') {
        drawMosaicAnnotation(ctx, a, scale, viewOffsetX - contentX + offsetX, viewOffsetY - contentY, offsetY)
        continue
      }
      if (a.type === 'magicEraser') {
        drawMagicEraserAnnotation(ctx, a, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay, st)
        continue
      }
      if (a.type === 'loupe') {
        drawLoupeAnnotation(ctx, a, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay, a.id === st.selAnnoId)
        continue
      }
      if (a.type === 'zoomBox') {
        drawZoomBoxAnnotation(ctx, a, scale, contentX, contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay, a.id === st.selAnnoId)
        continue
      }
      if (a.type === 'mosaicBrush' && Array.isArray(a.points) && a.points.length > 1) {
        const b = C.annotationBounds(a)
        ctx.save()
        ctx.beginPath()
        const sw = Math.max(10, Number(a.strokeWidth) || 22)
        for (const pt of a.points) {
          ctx.moveTo(pt.x + sw / 2, pt.y)
          ctx.arc(pt.x, pt.y, sw / 2, 0, Math.PI * 2)
        }
        ctx.clip()
        drawMosaicAnnotation(ctx, { ...a, x: b.x, y: b.y, w: b.w, h: b.h }, scale, viewOffsetX - contentX + offsetX, viewOffsetY - contentY, offsetY)
        ctx.restore()
        continue
      }

      ctx.save()
      if (Number.isFinite(Number(a.opacity)) && Number(a.opacity) < 1) {
        ctx.globalAlpha = Math.max(0.08, Math.min(1, Number(a.opacity)))
      }
      ctx.strokeStyle = a.color || '#ef4444'
      ctx.fillStyle = a.color || '#ef4444'
      ctx.lineWidth = Math.max(1, Number(a.strokeWidth) || 4)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (a.dash === 'dashed') ctx.setLineDash([ctx.lineWidth * 3.2, ctx.lineWidth * 2])
      else if (a.dash === 'dashdot') ctx.setLineDash([ctx.lineWidth * 4.2, ctx.lineWidth * 1.8, ctx.lineWidth * 1.1, ctx.lineWidth * 1.8])
      else if (a.dash === 'dashdotdot') ctx.setLineDash([ctx.lineWidth * 4.2, ctx.lineWidth * 1.4, ctx.lineWidth * 1.1, ctx.lineWidth * 1.4, ctx.lineWidth * 1.1, ctx.lineWidth * 1.4])
      else if (a.dash === 'dotted') ctx.setLineDash([ctx.lineWidth, ctx.lineWidth * 1.8])

      // 画布抠图的原位挖空必须在旋转/镜像变换之前绘制，避免挖空洞随移动块一起旋转
      if (a.type === 'cutout' && a.holeRect && a.holeFill !== 'clone') {
        const hr = a.holeRect
        const hf = a.holeFill || 'cut'
        ctx.save()
        ctx.setLineDash([])
        if (hf === 'transparent' || ((hf === 'cut' || hf === 'bg') && st.bgType === 'transparent')) {
          if (showOverlay) {
            const cs = 10
            for (let yy = hr.y; yy < hr.y + hr.h; yy += cs) {
              for (let xx = hr.x; xx < hr.x + hr.w; xx += cs) {
                ctx.fillStyle = ((Math.floor(xx / cs) + Math.floor(yy / cs)) % 2 === 0) ? '#e2e8f0' : '#ffffff'
                ctx.fillRect(xx, yy, Math.min(cs, hr.x + hr.w - xx), Math.min(cs, hr.y + hr.h - yy))
              }
            }
          } else {
            ctx.clearRect(hr.x, hr.y, hr.w, hr.h)
          }
        } else if (hf === 'cut' || hf === 'bg') {
          ctx.fillStyle = st.bg || '#ffffff'
          ctx.fillRect(hr.x, hr.y, hr.w, hr.h)
        } else {
          ctx.fillStyle = hf
          ctx.fillRect(hr.x, hr.y, hr.w, hr.h)
        }
        ctx.restore()
      }

      // 通用元素旋转与水平/垂直镜像变换
      const hasXform = (Number(a.rot) || 0) !== 0 || Boolean(a.flipX) || Boolean(a.flipY)
      if (hasXform && a.type !== 'loupe' && a.type !== 'zoomBox' && a.type !== 'mosaic' && a.type !== 'mosaicBrush' && a.type !== 'magicEraser') {
        const tb = C.annotationBounds(a)
        const tcx = tb.x + tb.w / 2
        const tcy = tb.y + tb.h / 2
        ctx.translate(tcx, tcy)
        if (Number(a.rot)) ctx.rotate((Number(a.rot) * Math.PI) / 180)
        if (a.flipX || a.flipY) ctx.scale(a.flipX ? -1 : 1, a.flipY ? -1 : 1)
        ctx.translate(-tcx, -tcy)
      }

      if (a.type === 'cutout') {
        const b = C.annotationBounds(a)
        const srcImg = (a._canvas && a._canvas.width > 0 && a._canvas.height > 0) ? a._canvas : getCutoutImage(a.dataUrl)
        if (srcImg) {
          ctx.save()
          ctx.shadowColor = 'rgba(15,23,42,0.28)'
          ctx.shadowBlur = 12
          ctx.shadowOffsetY = 4
          ctx.drawImage(srcImg, b.x, b.y, b.w, b.h)
          ctx.restore()
        }
      } else if (a.type === 'areaHighlighter') {
        const b = C.annotationBounds(a)
        paintHighlighter(
          ctx,
          a.color || '#fefe33',
          a.hiIntensity ?? 80,
          a.hiMode || 'vivid',
          a.opacity ?? 1,
          () => {
            if (a.shape === 'ellipse') {
              ctx.beginPath()
              ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
              ctx.fill()
            } else {
              ctx.beginPath()
              roundedRectPath(ctx, b.x, b.y, b.w, b.h, Math.max(0, Number(a.radius ?? 8)))
              ctx.fill()
            }
          },
          false,
        )
      } else if (a.type === 'bubble') {
        drawSpeechBubble(ctx, a, st)
      } else if (a.type === 'pen' && Array.isArray(a.nodes) && a.nodes.length >= 1) {
        const nodes = a.nodes
        if (nodes.length >= 2) {
          ctx.beginPath()
          ctx.moveTo(nodes[0].x, nodes[0].y)
          for (let i = 1; i < nodes.length; i++) {
            const p0 = nodes[i - 1]
            const p1 = nodes[i]
            ctx.bezierCurveTo(p0.outX ?? p0.x, p0.outY ?? p0.y, p1.inX ?? p1.x, p1.inY ?? p1.y, p1.x, p1.y)
          }
          if (a.closed) {
            const last = nodes[nodes.length - 1]
            const first = nodes[0]
            ctx.bezierCurveTo(last.outX ?? last.x, last.outY ?? last.y, first.inX ?? first.x, first.inY ?? first.y, first.x, first.y)
            ctx.closePath()
            if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
          }
          ctx.stroke()
          if (!a.closed) {
            const ep = resolveEndpointDef(a.endpoint, 'none', 'none')
            const n0 = nodes[0], n1 = nodes[1]
            const last = nodes[nodes.length - 1], prev = nodes[nodes.length - 2]
            const aStart = (n0.outX !== n0.x || n0.outY !== n0.y) ? Math.atan2(n0.y - n0.outY, n0.x - n0.outX) : Math.atan2(n0.y - n1.y, n0.x - n1.x)
            const aEnd = (last.inX !== last.x || last.inY !== last.y) ? Math.atan2(last.y - last.inY, last.x - last.inX) : Math.atan2(last.y - prev.y, last.x - prev.x)
            drawEndpointMarker(ctx, ep.start, n0.x, n0.y, aStart, ctx.lineWidth, a.color || '#ef4444')
            drawEndpointMarker(ctx, ep.end, last.x, last.y, aEnd, ctx.lineWidth, a.color || '#ef4444')
          }
        }
        if (showOverlay && (a.id === st.selAnnoId || st.penDraftId === a.id)) {
          const s = scale || 1
          const hr = Math.max(4.5, 5.5 / s)
          const hDotR = Math.max(3.8, 4.6 / s)
          const activeH = st.activePenHandle && st.activePenHandle.annoId === a.id ? st.activePenHandle : null
          const hoverH = st.hoverPenHandle && st.hoverPenHandle.annoId === a.id ? st.hoverPenHandle : null
          ctx.save()
          ctx.setLineDash([])
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i]
            const inX = n.inX ?? n.x
            const inY = n.inY ?? n.y
            const outX = n.outX ?? n.x
            const outY = n.outY ?? n.y
            const hasIn = Math.hypot(inX - n.x, inY - n.y) > 1.5
            const hasOut = Math.hypot(outX - n.x, outY - n.y) > 1.5
            const isNodeHot = (activeH?.kind === 'node' && activeH.idx === i) || (hoverH?.kind === 'node' && hoverH.idx === i)
            const isInHot = (activeH?.kind === 'in' && activeH.idx === i) || (hoverH?.kind === 'in' && hoverH.idx === i)
            const isOutHot = (activeH?.kind === 'out' && activeH.idx === i) || (hoverH?.kind === 'out' && hoverH.idx === i)

            if (hasIn || hasOut) {
              ctx.strokeStyle = (isInHot || isOutHot || isNodeHot) ? '#ec4899' : '#6366f1'
              ctx.lineWidth = Math.max(1.1, 1.4 / s)
              ctx.beginPath()
              if (hasIn) { ctx.moveTo(inX, inY); ctx.lineTo(n.x, n.y) }
              if (hasOut) { ctx.moveTo(n.x, n.y); ctx.lineTo(outX, outY) }
              ctx.stroke()
            }

            // 锚点方块（首节点在草稿可闭合时用青色提示）
            const nodeR = isNodeHot ? hr * 1.18 : hr
            ctx.fillStyle = isNodeHot ? '#ec4899' : (st.penDraftId === a.id && i === 0 && nodes.length >= 3 ? '#38bdf8' : '#ffffff')
            ctx.strokeStyle = isNodeHot ? '#ffffff' : '#6366f1'
            ctx.lineWidth = Math.max(1.4, 1.8 / s)
            ctx.fillRect(n.x - nodeR, n.y - nodeR, nodeR * 2, nodeR * 2)
            ctx.strokeRect(n.x - nodeR, n.y - nodeR, nodeR * 2, nodeR * 2)

            if (hasIn) {
              const r = isInHot ? hDotR * 1.25 : hDotR
              ctx.fillStyle = isInHot ? '#ec4899' : '#ffffff'
              ctx.strokeStyle = isInHot ? '#ffffff' : '#6366f1'
              ctx.lineWidth = Math.max(1.4, 1.7 / s)
              ctx.beginPath(); ctx.arc(inX, inY, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
            }
            if (hasOut) {
              const r = isOutHot ? hDotR * 1.25 : hDotR
              ctx.fillStyle = isOutHot ? '#ec4899' : '#ffffff'
              ctx.strokeStyle = isOutHot ? '#ffffff' : '#6366f1'
              ctx.lineWidth = Math.max(1.4, 1.7 / s)
              ctx.beginPath(); ctx.arc(outX, outY, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
            }
          }
          ctx.restore()
        }
      } else if (a.type === 'rect') {
        const b = C.annotationBounds(a)
        const rad = Math.max(0, Number(a.radius) || 0)
        ctx.beginPath()
        if (rad > 0) roundedRectPath(ctx, b.x, b.y, b.w, b.h, rad)
        else ctx.rect(b.x, b.y, b.w, b.h)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'ellipse') {
        const b = C.annotationBounds(a)
        ctx.beginPath()
        ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'roundRect') {
        const b = C.annotationBounds(a)
        const rad = Number.isFinite(Number(a.radius)) ? Math.max(0, Number(a.radius)) : Math.min(24, Math.min(b.w, b.h) * 0.24)
        ctx.beginPath()
        roundedRectPath(ctx, b.x, b.y, b.w, b.h, rad)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'triangle') {
        const b = C.annotationBounds(a)
        const pts = [
          { x: b.x + b.w / 2, y: b.y },
          { x: b.x + b.w, y: b.y + b.h },
          { x: b.x, y: b.y + b.h },
        ]
        traceRoundedPolygon(ctx, pts, Number(a.radius) || 0)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'diamond') {
        const b = C.annotationBounds(a)
        const pts = [
          { x: b.x + b.w / 2, y: b.y },
          { x: b.x + b.w, y: b.y + b.h / 2 },
          { x: b.x + b.w / 2, y: b.y + b.h },
          { x: b.x, y: b.y + b.h / 2 },
        ]
        traceRoundedPolygon(ctx, pts, Number(a.radius) || 0)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'parallelogram') {
        const b = C.annotationBounds(a)
        const skew = Math.min(b.w * 0.3, Math.max(8, b.w * 0.2))
        const pts = [
          { x: b.x + skew, y: b.y },
          { x: b.x + b.w, y: b.y },
          { x: b.x + b.w - skew, y: b.y + b.h },
          { x: b.x, y: b.y + b.h },
        ]
        traceRoundedPolygon(ctx, pts, Number(a.radius) || 0)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'polygon') {
        const b = C.annotationBounds(a)
        const sides = Math.max(3, Math.min(12, Math.round(Number(a.sides) || 6)))
        const cx = b.x + b.w / 2
        const cy = b.y + b.h / 2
        const rx = b.w / 2
        const ry = b.h / 2
        const pts = []
        for (let i = 0; i < sides; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI * 2) / sides
          pts.push({ x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry })
        }
        traceRoundedPolygon(ctx, pts, Number(a.radius) || 0)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'star') {
        const b = C.annotationBounds(a)
        const cx = b.x + b.w / 2
        const cy = b.y + b.h / 2
        const rx = b.w / 2
        const ry = b.h / 2
        const pts = []
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI) / 5
          const k = i % 2 === 0 ? 1 : 0.42
          pts.push({ x: cx + Math.cos(ang) * rx * k, y: cy + Math.sin(ang) * ry * k })
        }
        traceRoundedPolygon(ctx, pts, Number(a.radius) || 0)
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'cloud') {
        const b = C.annotationBounds(a)
        const cx = b.x + b.w / 2
        const cy = b.y + b.h / 2
        const bumps = 12
        ctx.beginPath()
        for (let i = 0; i < bumps; i++) {
          const a0 = (i / bumps) * Math.PI * 2
          const a1 = ((i + 1) / bumps) * Math.PI * 2
          const am = (a0 + a1) / 2
          const x0 = cx + Math.cos(a0) * (b.w * 0.44)
          const y0 = cy + Math.sin(a0) * (b.h * 0.44)
          const x1 = cx + Math.cos(a1) * (b.w * 0.44)
          const y1 = cy + Math.sin(a1) * (b.h * 0.44)
          const cpx = cx + Math.cos(am) * (b.w * 0.58)
          const cpy = cy + Math.sin(am) * (b.h * 0.58)
          if (i === 0) ctx.moveTo(x0, y0)
          ctx.quadraticCurveTo(cpx, cpy, x1, y1)
        }
        ctx.closePath()
        if (a.fill && a.fill !== 'none') { ctx.fillStyle = a.fill; ctx.fill() }
        if (ctx.lineWidth > 0) ctx.stroke()
      } else if (a.type === 'line' || a.type === 'arrow' || a.type === 'doubleArrow') {
        const defStart = a.type === 'doubleArrow' ? 'solid' : 'none'
        const defEnd = a.type === 'line' ? 'none' : 'solid'
        const ep = resolveEndpointDef(a.endpoint, defStart, defEnd)
        const ang = Math.atan2(a.y2 - a.y, a.x2 - a.x)
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(a.x2, a.y2)
        ctx.stroke()
        drawEndpointMarker(ctx, ep.start, a.x, a.y, ang + Math.PI, ctx.lineWidth, a.color || '#ef4444')
        drawEndpointMarker(ctx, ep.end, a.x2, a.y2, ang, ctx.lineWidth, a.color || '#ef4444')
        if (showOverlay && st.selAnnoId === a.id && !a.locked) {
          const hr = Math.max(5.5, 6.5 / (scale || 1))
          ctx.save()
          ctx.setLineDash([])
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = '#ec4899'
          ctx.lineWidth = Math.max(1.8, 2 / (scale || 1))
          for (const [hx, hy] of [[a.x, a.y], [a.x2, a.y2]]) {
            ctx.beginPath()
            ctx.arc(hx, hy, hr, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          ctx.restore()
        }
      } else if (a.type === 'brace') {
        const dx = a.x2 - a.x
        const dy = a.y2 - a.y
        const kind = a.braceKind || '{'
        const vertical = Math.abs(dy) >= Math.abs(dx)
        const dir = (kind === '{' || kind === '(' || kind === '[') ? -1 : 1
        const xMin = Math.min(a.x, a.x2)
        const yMin = Math.min(a.y, a.y2)
        const bw = Math.max(18, Math.abs(dx))
        const bh = Math.max(18, Math.abs(dy))
        ctx.beginPath()
        if (vertical) {
          const top = yMin, bot = yMin + bh, mid = (top + bot) / 2
          const baseX = dir < 0 ? xMin + bw : xMin
          const tipX = dir < 0 ? xMin : xMin + bw
          const midX = (baseX + tipX) / 2
          if (kind === '{' || kind === '}') {
            ctx.moveTo(baseX, top)
            ctx.bezierCurveTo(midX, top, midX, mid - bh * 0.08, tipX, mid)
            ctx.bezierCurveTo(midX, mid + bh * 0.08, midX, bot, baseX, bot)
          } else if (kind === '(' || kind === ')') {
            ctx.moveTo(baseX, top)
            ctx.quadraticCurveTo(tipX - (baseX - tipX) * 0.45, mid, baseX, bot)
          } else {
            ctx.moveTo(baseX, top)
            ctx.lineTo(tipX, top)
            ctx.lineTo(tipX, bot)
            ctx.lineTo(baseX, bot)
          }
        } else {
          const left = xMin, right = xMin + bw, mid = (left + right) / 2
          const baseY = dir < 0 ? yMin + bh : yMin
          const tipY = dir < 0 ? yMin : yMin + bh
          const midY = (baseY + tipY) / 2
          if (kind === '{' || kind === '}') {
            ctx.moveTo(left, baseY)
            ctx.bezierCurveTo(left, midY, mid - bw * 0.08, midY, mid, tipY)
            ctx.bezierCurveTo(mid + bw * 0.08, midY, right, midY, right, baseY)
          } else if (kind === '(' || kind === ')') {
            ctx.moveTo(left, baseY)
            ctx.quadraticCurveTo(mid, tipY - (baseY - tipY) * 0.45, right, baseY)
          } else {
            ctx.moveTo(left, baseY)
            ctx.lineTo(left, tipY)
            ctx.lineTo(right, tipY)
            ctx.lineTo(right, baseY)
          }
        }
        ctx.stroke()
        if (showOverlay && st.selAnnoId === a.id && !a.locked) {
          const hr = Math.max(5.5, 6.5 / (scale || 1))
          ctx.save()
          ctx.setLineDash([])
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = '#ec4899'
          ctx.lineWidth = Math.max(1.8, 2 / (scale || 1))
          for (const [hx, hy] of [[a.x, a.y], [a.x2, a.y2]]) {
            ctx.beginPath()
            ctx.arc(hx, hy, hr, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          ctx.restore()
        }
      } else if (a.type === 'curveArrow') {
        const cx = Number.isFinite(a.cx) ? a.cx : (a.x + a.x2) / 2
        const cy = Number.isFinite(a.cy) ? a.cy : (a.y + a.y2) / 2
        const ang = Math.atan2(a.y2 - cy, a.x2 - cx)
        const len = Math.hypot(a.x2 - a.x, a.y2 - a.y)
        const headLen = Math.min(len * 0.45, Math.max(14, ctx.lineWidth * 4.2))
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.quadraticCurveTo(cx, cy, a.x2 - Math.cos(ang) * headLen * 0.55, a.y2 - Math.sin(ang) * headLen * 0.55)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.beginPath()
        ctx.moveTo(a.x2, a.y2)
        ctx.lineTo(a.x2 - headLen * Math.cos(ang - Math.PI / 6), a.y2 - headLen * Math.sin(ang - Math.PI / 6))
        ctx.lineTo(a.x2 - headLen * Math.cos(ang + Math.PI / 6), a.y2 - headLen * Math.sin(ang + Math.PI / 6))
        ctx.closePath()
        ctx.fill()
        if (showOverlay && a.id === st.selAnnoId && !a.locked) {
          const s = scale || 1
          const hr = Math.max(5.5, 6.5 / s)
          ctx.save()
          ctx.strokeStyle = 'rgba(236, 72, 153, 0.48)'
          ctx.lineWidth = Math.max(1, 1.3 / s)
          ctx.setLineDash([4 / s, 3 / s])
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(cx, cy)
          ctx.lineTo(a.x2, a.y2)
          ctx.stroke()
          ctx.setLineDash([])
          // 起终点手柄
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = '#ec4899'
          ctx.lineWidth = Math.max(1.8, 2 / s)
          for (const [hx, hy] of [[a.x, a.y], [a.x2, a.y2]]) {
            ctx.beginPath()
            ctx.arc(hx, hy, hr, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          // 中点弯曲控制手柄
          ctx.fillStyle = '#ec4899'
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(1.5, 2 / s)
          ctx.beginPath()
          ctx.arc(cx, cy, Math.max(6, 7 / s), 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
          ctx.restore()
        }
      } else if (a.type === 'measure') {
        const dx = a.x2 - a.x
        const dy = a.y2 - a.y
        const len = Math.hypot(dx, dy)
        const ang = Math.atan2(dy, dx)
        const headLen = Math.min(len * 0.35, Math.max(12, ctx.lineWidth * 3.5))
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(a.x2, a.y2)
        ctx.stroke()
        ctx.setLineDash([])
        for (const [tx, ty, aDir] of [
          [a.x2, a.y2, ang],
          [a.x, a.y, ang + Math.PI],
        ]) {
          ctx.beginPath()
          ctx.moveTo(tx, ty)
          ctx.lineTo(tx - headLen * Math.cos(aDir - Math.PI / 6), ty - headLen * Math.sin(aDir - Math.PI / 6))
          ctx.lineTo(tx - headLen * Math.cos(aDir + Math.PI / 6), ty - headLen * Math.sin(aDir + Math.PI / 6))
          ctx.closePath()
          ctx.fill()
        }
        const label = C.formatMeasureLabel ? C.formatMeasureLabel(len, a.measureUnit || 'px', st.layout?.canvasW || 1000) : `${Math.round(len)} px`
        const fs = Number.isFinite(Number(a.fontSize)) ? Math.max(10, Number(a.fontSize)) : Math.max(12, Math.round(ctx.lineWidth * 2.4 + 8))
        ctx.font = `700 ${fs}px -apple-system, "PingFang SC", sans-serif`
        const tw = ctx.measureText(label).width
        const mx = (a.x + a.x2) / 2
        const my = (a.y + a.y2) / 2
        ctx.fillStyle = a.color || '#ef4444'
        ctx.beginPath()
        roundedRectPath(ctx, mx - tw / 2 - 7, my - fs / 2 - 4, tw + 14, fs + 8, 6)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, mx, my + 0.5)
        if (showOverlay && st.selAnnoId === a.id) {
          const hr = Math.max(5.5, 6.5 / (scale || 1))
          ctx.save()
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = '#ec4899'
          ctx.lineWidth = Math.max(1.8, 2 / (scale || 1))
          for (const [hx, hy] of [[a.x, a.y], [a.x2, a.y2]]) {
            ctx.beginPath()
            ctx.arc(hx, hy, hr, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          ctx.restore()
        }
      } else if (a.type === 'areaMeasure') {
        const b = C.annotationBounds(a)
        const col = a.color || '#ec4899'
        const rad = Number.isFinite(Number(a.radius)) ? Math.max(0, Math.min(Math.min(b.w, b.h) / 2, Number(a.radius))) : 0
        ctx.save()
        ctx.fillStyle = a.fill && a.fill !== 'none' ? a.fill : col
        ctx.globalAlpha = a.fill && a.fill !== 'none' ? 0.22 : 0.12
        ctx.beginPath()
        if (rad > 0) roundedRectPath(ctx, b.x, b.y, b.w, b.h, rad)
        else ctx.rect(b.x, b.y, b.w, b.h)
        ctx.fill()
        ctx.restore()
        ctx.strokeStyle = col
        ctx.lineWidth = Math.max(1.5, Math.min(6, Number(a.strokeWidth) || 2))
        if (!a.dash || a.dash === 'solid') ctx.setLineDash([6, 4])
        ctx.beginPath()
        if (rad > 0) roundedRectPath(ctx, b.x, b.y, b.w, b.h, rad)
        else ctx.rect(b.x, b.y, b.w, b.h)
        ctx.stroke()
        ctx.setLineDash([])
        // 四角小直角刻度
        const tk = Math.min(12, b.w * 0.25, b.h * 0.25)
        ctx.lineWidth = Math.max(2, (Number(a.strokeWidth) || 2) + 0.5)
        ctx.beginPath()
        ctx.moveTo(b.x, b.y + tk); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x + tk, b.y)
        ctx.moveTo(b.x + b.w - tk, b.y); ctx.lineTo(b.x + b.w, b.y); ctx.lineTo(b.x + b.w, b.y + tk)
        ctx.moveTo(b.x, b.y + b.h - tk); ctx.lineTo(b.x, b.y + b.h); ctx.lineTo(b.x + tk, b.y + b.h)
        ctx.moveTo(b.x + b.w - tk, b.y + b.h); ctx.lineTo(b.x + b.w, b.y + b.h); ctx.lineTo(b.x + b.w, b.y + b.h - tk)
        ctx.stroke()
        // 居中面积 + 宽高比胶囊（支持多种单位模式）
        const label = C.formatAreaLabel
          ? C.formatAreaLabel(b.w, b.h, a.areaUnit || 'px-ratio', st.layout?.canvasW || 0, st.layout?.canvasH || 0)
          : `${Math.round(b.w)} × ${Math.round(b.h)} px`
        const fs = Math.max(12, Number(a.fontSize) || 13)
        ctx.font = `700 ${fs}px -apple-system, "PingFang SC", sans-serif`
        const tw = ctx.measureText(label).width
        const bw = tw + 16
        const bh = fs + 10
        const mx = b.x + b.w / 2
        const my = b.y + b.h / 2
        ctx.fillStyle = col
        ctx.beginPath()
        roundedRectPath(ctx, mx - bw / 2, my - bh / 2, bw, bh, 6)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, mx, my + 0.5)
      } else if (a.type === 'keycap' && st.inlineEditing?.id !== a.id) {
        const tokens = C.parseKeycapTokens ? C.parseKeycapTokens(a.text || 'Ctrl+Shift+S') : ['Ctrl', 'Shift', 'S']
        const fs = Math.max(12, Number(a.fontSize) || 18)
        const style = a.keycapStyle || 'dark'
        const padX = Math.round(fs * 0.65)
        const capH = Math.round(fs * 1.95)
        const gap = Math.round(fs * 0.72)
        const rad = Number.isFinite(Number(a.radius)) ? Math.max(0, Math.min(Math.round(capH / 2), Number(a.radius))) : Math.max(6, Math.round(fs * 0.34))
        const depth = a.keycapFlat ? 0 : Math.max(3, Math.round(fs * 0.18))
        const weight = a.bold === false ? '' : '700 '
        ctx.font = `${weight}${fs}px -apple-system, "SF Pro Text", "PingFang SC", sans-serif`
        const widths = tokens.map((t) => Math.max(Math.round(capH * 0.95), Math.ceil(ctx.measureText(t).width + padX * 2)))
        const totalW = widths.reduce((s, w) => s + w, 0) + Math.max(0, tokens.length - 1) * gap
        a.w = totalW
        a.h = capH + depth
        let curX = a.x
        const y0 = a.y
        for (let i = 0; i < tokens.length; i++) {
          const kw = widths[i]
          const isLight = style === 'light'
          const isAccent = style === 'accent'
          const isGlass = style === 'glass'
          const baseCol = isLight ? '#cbd5e1' : isGlass ? 'rgba(15,23,42,0.28)' : isAccent ? '#1e293b' : '#090d16'
          const topCol = isLight ? '#f8fafc' : isGlass ? 'rgba(255,255,255,0.22)' : isAccent ? (a.color || '#5b7cfa') : '#1e293b'
          const borderCol = isLight ? '#94a3b8' : isGlass ? 'rgba(255,255,255,0.55)' : isAccent ? 'rgba(255,255,255,0.28)' : '#475569'
          const txtCol = isLight ? '#0f172a' : (a.textColor || '#f8fafc')
          // 3D 按键底座（扁平模式跳过）
          if (depth > 0) {
            ctx.save()
            ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
            ctx.shadowBlur = 8
            ctx.shadowOffsetY = 3
            ctx.fillStyle = baseCol
            ctx.beginPath()
            roundedRectPath(ctx, curX, y0 + depth, kw, capH, rad)
            ctx.fill()
            ctx.restore()
          }
          // 键帽顶面
          ctx.fillStyle = topCol
          ctx.strokeStyle = borderCol
          ctx.lineWidth = 1.5
          ctx.beginPath()
          roundedRectPath(ctx, curX, y0, kw, capH, rad)
          ctx.fill()
          ctx.stroke()
          // 顶部高光细线
          ctx.strokeStyle = isLight ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.16)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(curX + rad, y0 + 1.5)
          ctx.lineTo(curX + kw - rad, y0 + 1.5)
          ctx.stroke()
          // 键帽文字
          ctx.fillStyle = txtCol
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(tokens[i], curX + kw / 2, y0 + capH / 2 + 0.5)
          curX += kw
          if (i < tokens.length - 1) {
            ctx.fillStyle = isLight ? '#64748b' : '#94a3b8'
            ctx.font = `700 ${Math.round(fs * 0.85)}px -apple-system, sans-serif`
            ctx.fillText('+', curX + gap / 2, y0 + capH / 2 + 0.5)
            ctx.font = `700 ${fs}px -apple-system, "SF Pro Text", "PingFang SC", sans-serif`
            curX += gap
          }
        }
      } else if (a.type === 'tileWatermark') {
        const b = C.annotationBounds(a)
        const txt = String(a.text || '仅供内部评审').trim() || '仅供内部评审'
        const fs = Math.max(12, Number(a.fontSize) || 20)
        const ang = ((Number.isFinite(Number(a.angle)) ? Number(a.angle) : -28) * Math.PI) / 180
        const wmAlpha = Math.max(0.08, Math.min(0.95, Number(a.opacity) || 0.32))
        ctx.save()
        ctx.beginPath()
        ctx.rect(b.x, b.y, b.w, b.h)
        ctx.clip()
        ctx.translate(b.x + b.w / 2, b.y + b.h / 2)
        ctx.rotate(ang)
        ctx.globalAlpha = wmAlpha
        ctx.fillStyle = a.color || '#ef4444'
        const gapMult = Math.max(1.0, Math.min(5.0, Number(a.wmGap) || 2.4))
        ctx.font = `${a.bold === false ? '' : '700 '}${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const tw = Math.max(48, ctx.measureText(txt).width)
        const stepX = Math.round(tw + fs * gapMult)
        const stepY = Math.round(fs * (gapMult + 1.0))
        const diag = Math.hypot(b.w, b.h)
        for (let yy = -diag; yy <= diag; yy += stepY) {
          const rowShift = (Math.round(yy / stepY) % 2) * (stepX * 0.5)
          for (let xx = -diag; xx <= diag; xx += stepX) {
            ctx.fillText(txt, xx + rowShift, yy)
          }
        }
        ctx.restore()
        if (showOverlay && a.id === st.selAnnoId) {
          ctx.save()
          ctx.strokeStyle = '#5b7cfa'
          ctx.lineWidth = Math.max(1.2, 1.6 / (scale || 1))
          ctx.setLineDash([5 / (scale || 1), 4 / (scale || 1)])
          ctx.strokeRect(b.x, b.y, b.w, b.h)
          ctx.restore()
        }
      } else if (a.type === 'colorSwatch') {
        const rawHex = String(a.sampledHex || a.color || '#5b7cfa').toUpperCase()
        const parsedRgb = C.hexToRgb ? C.hexToRgb(rawHex) : { r: 91, g: 124, b: 250 }
        const swFmt = a.swatchFormat || 'hex-rgb'
        const swStyle = a.swatchStyle || 'card'
        const swTheme = a.swatchTheme || 'dark'
        const showLeader = a.showLeader !== false
        const vals = C.formatColorSwatchValues
          ? C.formatColorSwatchValues(parsedRgb.r, parsedRgb.g, parsedRgb.b, swFmt)
          : { hex: rawHex, rgb: String(a.sampledRgb || 'rgb(91, 124, 250)'), hsl: '', lines: [rawHex, String(a.sampledRgb || 'rgb(91, 124, 250)')] }
        const hex = vals.hex
        const lines = vals.lines && vals.lines.length ? vals.lines : [hex]
        const fs = Math.max(10, Number(a.fontSize) || 13)
        const subFs = Math.max(9, fs - 2)
        const cardBg = swTheme === 'light' ? '#f8fafc' : swTheme === 'custom' && a.bgColor && a.bgColor !== 'transparent' ? a.bgColor : '#121621'
        const primaryTxt = swTheme === 'light' ? '#0f172a' : swTheme === 'custom' && a.textColor ? a.textColor : '#f8fafc'
        const subTxt = swTheme === 'light' ? '#475569' : 'rgba(203,213,225,0.84)'
        const borderCol = swTheme === 'light' ? 'rgba(15,23,42,0.16)' : swTheme === 'custom' && a.color ? a.color : 'rgba(255,255,255,0.22)'
        const lineCol = swTheme === 'custom' && a.color ? a.color : (swTheme === 'light' ? '#0f172a' : '#f8fafc')
        const lineW = Math.max(1.2, Math.min(8, Number(a.strokeWidth) || 2))

        // 计算不同版式卡片尺寸
        let cardW = 160
        let cardH = 52
        const pad = 10
        const swSize = Math.round(fs * 2.35)
        ctx.font = `700 ${fs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
        const w0 = ctx.measureText(lines[0] || hex).width
        ctx.font = `500 ${subFs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
        const subWidths = lines.slice(1).map((l) => ctx.measureText(l).width)
        const maxTxtW = Math.max(w0, ...subWidths, 48)

        if (swStyle === 'pill') {
          const dotD = Math.round(fs * 1.45)
          const pillText = lines.join(' · ')
          ctx.font = `700 ${fs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
          cardW = Math.max(110, Math.round(pad + dotD + 8 + ctx.measureText(pillText).width + pad + 4))
          cardH = Math.max(32, Math.round(dotD + 14))
        } else if (swStyle === 'chip') {
          const blockH = Math.max(46, Math.round(fs * 3.8))
          const lineStep = subFs + 4
          const footerH = pad + fs + (lines.length - 1) * lineStep + pad
          cardW = Math.max(104, Math.round(maxTxtW + pad * 2))
          cardH = blockH + footerH
        } else {
          const lineStep = subFs + 4
          const textH = fs + Math.max(0, lines.length - 1) * lineStep
          const innerH = Math.max(swSize, textH)
          cardW = Math.max(132, Math.round(pad + swSize + 10 + maxTxtW + pad))
          cardH = Math.max(46, Math.round(innerH + pad * 2))
        }
        a.w = cardW
        a.h = cardH

        const tx = Number.isFinite(a.tailX) ? a.tailX : a.x - 28
        const ty = Number.isFinite(a.tailY) ? a.tailY : a.y + cardH / 2
        const cx = a.x + cardW / 2
        const cy = a.y + cardH / 2
        const rad = Number.isFinite(Number(a.radius))
          ? Math.max(0, Math.min(Math.round(cardH / 2), Number(a.radius)))
          : (swStyle === 'pill' ? Math.round(cardH / 2) : 10)

        ctx.save()
        // 采样点与连线（可开关控制）
        if (showLeader) {
          ctx.save()
          ctx.strokeStyle = swTheme === 'light' ? 'rgba(255,255,255,0.9)' : 'rgba(15,23,42,0.65)'
          ctx.lineWidth = lineW + 2
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(cx, cy); ctx.stroke()
          ctx.strokeStyle = lineCol
          ctx.lineWidth = lineW
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(cx, cy); ctx.stroke()
          const leaderAng = Math.atan2(ty - cy, tx - cx)
          const ep = resolveEndpointDef(a.endpoint, 'none', 'dot')
          if (ep.end && ep.end !== 'none') {
            if (ep.end === 'dot') {
              ctx.fillStyle = hex
              ctx.strokeStyle = '#ffffff'
              ctx.lineWidth = 2.4
              ctx.beginPath(); ctx.arc(tx, ty, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
              ctx.strokeStyle = '#0f172a'
              ctx.lineWidth = 1
              ctx.beginPath(); ctx.arc(tx, ty, 7.5, 0, Math.PI * 2); ctx.stroke()
            } else {
              drawEndpointMarker(ctx, ep.end, tx, ty, leaderAng, lineW, lineCol)
            }
          }
          ctx.restore()
        }

        // 卡片本体
        ctx.shadowColor = 'rgba(0,0,0,0.32)'
        ctx.shadowBlur = 12
        ctx.shadowOffsetY = 4
        ctx.fillStyle = cardBg
        ctx.setLineDash([])
        ctx.beginPath()
        roundedRectPath(ctx, a.x, a.y, cardW, cardH, rad)
        ctx.fill()
        ctx.shadowColor = 'transparent'
        ctx.strokeStyle = borderCol
        ctx.lineWidth = 1.2
        ctx.stroke()

        if (swStyle === 'pill') {
          const dotR = Math.round(fs * 0.72)
          const dotX = a.x + pad + dotR
          const dotY = a.y + cardH / 2
          ctx.fillStyle = hex
          ctx.beginPath(); ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2); ctx.fill()
          ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.stroke()
          ctx.fillStyle = primaryTxt
          ctx.font = `700 ${fs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.fillText(lines.join(' · '), dotX + dotR + 8, dotY + 0.5)
        } else if (swStyle === 'chip') {
          const blockH = Math.max(46, Math.round(fs * 3.8))
          ctx.save()
          ctx.beginPath()
          roundedRectPath(ctx, a.x, a.y, cardW, cardH, rad)
          ctx.clip()
          ctx.fillStyle = hex
          ctx.fillRect(a.x, a.y, cardW, blockH)
          ctx.restore()
          const lineStep = subFs + 4
          let curY = a.y + blockH + pad
          ctx.textAlign = 'left'
          ctx.textBaseline = 'top'
          lines.forEach((ln, idx) => {
            ctx.fillStyle = idx === 0 ? primaryTxt : subTxt
            ctx.font = idx === 0
              ? `700 ${fs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
              : `500 ${subFs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
            ctx.fillText(ln, a.x + pad, curY)
            curY += idx === 0 ? fs + 4 : lineStep
          })
        } else {
          // 经典卡片：左侧色块 + 右侧多行色值
          const swY = a.y + Math.round((cardH - swSize) / 2)
          ctx.fillStyle = hex
          ctx.beginPath()
          roundedRectPath(ctx, a.x + pad, swY, swSize, swSize, Math.min(8, Math.round(swSize * 0.22)))
          ctx.fill()
          ctx.strokeStyle = 'rgba(255,255,255,0.3)'
          ctx.lineWidth = 1
          ctx.stroke()
          const tx0 = a.x + pad + swSize + 10
          const lineStep = subFs + 4
          const totalTxtH = fs + Math.max(0, lines.length - 1) * lineStep
          let curY = a.y + Math.round((cardH - totalTxtH) / 2)
          ctx.textAlign = 'left'
          ctx.textBaseline = 'top'
          lines.forEach((ln, idx) => {
            ctx.fillStyle = idx === 0 ? primaryTxt : subTxt
            ctx.font = idx === 0
              ? `700 ${fs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
              : `500 ${subFs}px ui-monospace, "SFMono-Regular", Consolas, monospace`
            ctx.fillText(ln, tx0, curY)
            curY += idx === 0 ? fs + 4 : lineStep
          })
        }
        ctx.restore()

        if (showOverlay && showLeader && a.id === st.selAnnoId) {
          ctx.save()
          ctx.fillStyle = '#ec4899'
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(1.5, 2 / (scale || 1))
          ctx.beginPath()
          ctx.arc(tx, ty, Math.max(5.5, 6.5 / (scale || 1)), 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
          ctx.restore()
        }
      } else if (a.type === 'highlighter' && Array.isArray(a.points) && a.points.length) {
        ctx.lineWidth = Math.max(8, Number(a.strokeWidth) || 22)
        ctx.lineCap = a.cap === 'round' ? 'round' : 'butt'
        ctx.lineJoin = a.cap === 'round' ? 'round' : 'bevel'
        paintHighlighter(
          ctx,
          a.color || '#fefe33',
          a.hiIntensity ?? 80,
          a.hiMode || 'vivid',
          a.opacity ?? 1,
          () => {
            tracePolylinePath(ctx, a.points, Boolean(a.smooth), a.smoothLevel ?? 55, false)
            ctx.stroke()
          },
          true,
        )
      } else if (a.type === 'brush' && Array.isArray(a.points) && a.points.length) {
        tracePolylinePath(ctx, a.points, Boolean(a.smooth), a.smoothLevel ?? 55, Boolean(a.closed))
        if (a.closed && a.fill && a.fill !== 'none') {
          ctx.fillStyle = a.fill
          ctx.fill()
        }
        if (Number(a.strokeWidth ?? 1) > 0) ctx.stroke()
      } else if (a.type === 'polyline' && Array.isArray(a.points) && a.points.length) {
        tracePolylinePath(ctx, a.points, Boolean(a.smooth), a.smoothLevel ?? 55, Boolean(a.closed))
        if (a.closed && a.fill && a.fill !== 'none') {
          ctx.fillStyle = a.fill
          ctx.fill()
        }
        if (Number(a.strokeWidth ?? 1) > 0) ctx.stroke()
        if (!a.closed && a.points.length >= 2) {
          const ep = resolveEndpointDef(a.endpoint, 'none', 'none')
          const p0 = a.points[0], p1 = a.points[1]
          const last = a.points[a.points.length - 1], prev = a.points[a.points.length - 2]
          drawEndpointMarker(ctx, ep.start, p0.x, p0.y, Math.atan2(p0.y - p1.y, p0.x - p1.x), ctx.lineWidth, a.color || '#ef4444')
          drawEndpointMarker(ctx, ep.end, last.x, last.y, Math.atan2(last.y - prev.y, last.x - prev.x), ctx.lineWidth, a.color || '#ef4444')
        }
        if (showOverlay && st.polyDraftId === a.id && st.polyPreviewPt) {
          const last = a.points[a.points.length - 1]
          ctx.save()
          ctx.setLineDash([6 / (scale || 1), 4 / (scale || 1)])
          ctx.globalAlpha = 0.72
          ctx.beginPath()
          ctx.moveTo(last.x, last.y)
          ctx.lineTo(st.polyPreviewPt.x, st.polyPreviewPt.y)
          ctx.stroke()
          ctx.restore()
        }
        if (showOverlay && (a.id === st.selAnnoId || st.polyDraftId === a.id)) {
          const hr = Math.max(5, 6 / (scale || 1))
          ctx.save()
          ctx.setLineDash([])
          for (let i = 0; i < a.points.length; i++) {
            const pt = a.points[i]
            ctx.fillStyle = i === 0 ? '#38bdf8' : '#ffffff'
            ctx.strokeStyle = '#0f172a'
            ctx.lineWidth = Math.max(1.5, 1.8 / (scale || 1))
            ctx.beginPath()
            ctx.arc(pt.x, pt.y, hr, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          ctx.restore()
        }
      } else if (a.type === 'blueprint' && Array.isArray(a.points) && a.points.length >= 2) {
        const pts = a.points
        const col = a.color || '#38bdf8'
        ctx.strokeStyle = col
        ctx.fillStyle = col
        ctx.shadowColor = col
        ctx.shadowBlur = Math.max(4, ctx.lineWidth * 1.6)
        ctx.beginPath()
        let startAng = 0
        let endAng = 0
        if (a.route === 'bezier') {
          ctx.moveTo(pts[0].x, pts[0].y)
          for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i - 1]
            const p1 = pts[i]
            const dx = p1.x - p0.x
            const dy = p1.y - p0.y
            const cp1x = Math.abs(dx) >= Math.abs(dy) ? p0.x + dx * 0.5 : p0.x
            const cp1y = Math.abs(dx) >= Math.abs(dy) ? p0.y : p0.y + dy * 0.5
            const cp2x = Math.abs(dx) >= Math.abs(dy) ? p1.x - dx * 0.5 : p1.x
            const cp2y = Math.abs(dx) >= Math.abs(dy) ? p1.y : p1.y - dy * 0.5
            ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p1.x, p1.y)
            if (i === 1) startAng = Math.atan2(p0.y - cp1y, p0.x - cp1x)
            if (i === pts.length - 1) endAng = Math.atan2(p1.y - cp2y, p1.x - cp2x)
          }
        } else {
          const pathPts = C.getBlueprintPathPoints ? C.getBlueprintPathPoints(a) : pts
          ctx.moveTo(pathPts[0].x, pathPts[0].y)
          for (let i = 1; i < pathPts.length; i++) ctx.lineTo(pathPts[i].x, pathPts[i].y)
          const p0 = pathPts[0]
          const p1 = pathPts.find((p) => Math.hypot(p.x - p0.x, p.y - p0.y) > 0.5) || pathPts[1] || p0
          startAng = Math.atan2(p0.y - p1.y, p0.x - p1.x)
          const pLast = pathPts[pathPts.length - 1]
          let pPrev = pathPts[Math.max(0, pathPts.length - 2)]
          for (let i = pathPts.length - 2; i >= 0; i--) {
            if (Math.hypot(pLast.x - pathPts[i].x, pLast.y - pathPts[i].y) > 0.5) {
              pPrev = pathPts[i]
              break
            }
          }
          endAng = Math.atan2(pLast.y - pPrev.y, pLast.x - pPrev.x)
        }
        if (a.closed && pts.length >= 3) {
          ctx.closePath()
          if (a.fill && a.fill !== 'none') {
            ctx.fillStyle = a.fill
            ctx.fill()
          }
        }
        if (Number(a.strokeWidth ?? 1) > 0) ctx.stroke()
        ctx.setLineDash([])
        if (!a.closed) {
          // 蓝图连接线完整响应端点下拉框（支持 10 种起终点组合，默认无端点）
          const ep = resolveEndpointDef(a.endpoint, 'none', 'none')
          const endPt = pts[pts.length - 1]
          drawEndpointMarker(ctx, ep.start, pts[0].x, pts[0].y, startAng, ctx.lineWidth, col)
          drawEndpointMarker(ctx, ep.end, endPt.x, endPt.y, endAng, ctx.lineWidth, col)
        }
        ctx.shadowBlur = 0
        if (showOverlay && a.id === st.selAnnoId) {
          const hr = Math.max(5.5, 6.5 / (scale || 1))
          for (let i = 0; i < pts.length; i++) {
            const pt = pts[i]
            ctx.fillStyle = i === 0 || i === pts.length - 1 ? '#38bdf8' : '#ffb547'
            ctx.strokeStyle = '#0f172a'
            ctx.lineWidth = Math.max(1.5, 1.8 / (scale || 1))
            ctx.beginPath()
            if (i > 0 && i < pts.length - 1) {
              ctx.moveTo(pt.x, pt.y - hr * 1.15)
              ctx.lineTo(pt.x + hr * 1.15, pt.y)
              ctx.lineTo(pt.x, pt.y + hr * 1.15)
              ctx.lineTo(pt.x - hr * 1.15, pt.y)
              ctx.closePath()
            } else {
              ctx.arc(pt.x, pt.y, hr, 0, Math.PI * 2)
            }
            ctx.fill()
            ctx.stroke()
          }
        }
      } else if (a.type === 'stamp') {
        const sz = Math.max(28, Number(a.size) || 64)
        const def = (C.VECTOR_STAMPS || []).find((s) => s.id === a.stampId) || { kind: 'symbol', icon: '★', color: a.color }
        ctx.translate(a.x, a.y)
        drawVectorStamp(ctx, def, sz, a.color || def.color)
        ctx.translate(-a.x, -a.y)
      } else if (a.type === 'callout' && st.inlineEditing?.id !== a.id) {
        const fs = Math.max(10, Number(a.fontSize) || 12)
        const rawTxt = String(a.text || '说明标注').replace(/\r\n/g, '\n').replace(/\n+$/, '')
        const lines = rawTxt ? rawTxt.split('\n') : ['说明标注']
        ctx.font = `${a.bold === false ? '' : '700 '}${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        const padX = Math.max(6, Math.round(fs * 0.42))
        const padY = Math.max(4, Math.round(fs * 0.28))
        const lineH = Math.round(fs * Math.max(1.0, Math.min(2.4, Number(a.lineHeight) || 1.32)))
        const maxW = Math.max(16, ...lines.map((l) => ctx.measureText(l).width))
        const boxW = Math.round(maxW + padX * 2)
        const boxH = Math.round((lines.length - 1) * lineH + fs + padY * 2)
        a.w = boxW
        a.h = boxH
        const tx = Number.isFinite(a.tailX) ? a.tailX : a.x + boxW * 0.2
        const ty = Number.isFinite(a.tailY) ? a.tailY : a.y + boxH + 40
        const bx = a.x + boxW / 2
        const by = a.y + boxH / 2
        const bg = a.bgColor && a.bgColor !== 'transparent' ? a.bgColor : '#161922'
        const lineCol = a.color || '#5b7cfa'
        const lineW = Math.max(1.5, Number(a.strokeWidth ?? 2.5))
        // 直线引线（从卡片边界连向目标点，非尖角三角尾翼）
        ctx.save()
        ctx.strokeStyle = lineCol
        ctx.lineWidth = lineW
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(bx, by)
        ctx.lineTo(tx, ty)
        ctx.stroke()
        const leaderAng = Math.atan2(ty - by, tx - bx)
        const ep = resolveEndpointDef(a.endpoint, 'none', 'dot')
        drawEndpointMarker(ctx, ep.end, tx, ty, leaderAng, lineW, lineCol)
        ctx.restore()
        // 卡片本体绘制在引线之上，自然遮挡卡片内部的线段
        ctx.fillStyle = bg
        ctx.strokeStyle = lineCol
        ctx.lineWidth = Math.max(1, Number(a.strokeWidth ?? 2.5))
        ctx.setLineDash([])
        ctx.beginPath()
        roundedRectPath(ctx, a.x, a.y, boxW, boxH, Number.isFinite(Number(a.radius)) ? Math.max(0, Math.min(Math.round(boxH / 2), Number(a.radius))) : Math.min(12, Math.round(boxH * 0.35)))
        ctx.fill()
        if (Number(a.strokeWidth ?? 2.5) > 0) ctx.stroke()
        ctx.fillStyle = a.textColor || '#ffffff'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        lines.forEach((line, i) => ctx.fillText(line, a.x + padX, a.y + padY + i * lineH))
        if (showOverlay && a.id === st.selAnnoId) {
          ctx.fillStyle = '#ec4899'
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(1.5, 2 / (scale || 1))
          ctx.beginPath()
          ctx.arc(tx, ty, Math.max(6, 7 / (scale || 1)), 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
        }
      } else if (a.type === 'badge') {
        const r = Math.max(12, Number(a.size) || 42)
        const bStyle = a.badgeStyle || 'circle'
        const label = C.formatBadgeLabel ? C.formatBadgeLabel(a.num ?? 1, bStyle) : String(a.num ?? 1)
        ctx.shadowColor = 'rgba(0,0,0,0.32)'
        ctx.shadowBlur = 6
        ctx.shadowOffsetY = 2
        ctx.beginPath()
        if (bStyle === 'square') {
          roundedRectPath(ctx, a.x - r, a.y - r, r * 2, r * 2, Math.round(r * 0.32))
        } else {
          ctx.arc(a.x, a.y, r, 0, Math.PI * 2)
        }
        if (bStyle === 'ring') {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.82)'
          ctx.fill()
          ctx.shadowColor = 'transparent'
          ctx.strokeStyle = a.color || '#ef4444'
          ctx.lineWidth = Math.max(2.5, Math.round(r * 0.18))
          ctx.stroke()
        } else if (bStyle === 'circled') {
          ctx.fillStyle = a.color || '#ef4444'
          ctx.fill()
          ctx.shadowColor = 'transparent'
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(2, Math.round(r * 0.14))
          ctx.stroke()
        } else {
          ctx.fillStyle = a.color || '#ef4444'
          ctx.fill()
          ctx.shadowColor = 'transparent'
          ctx.strokeStyle = '#ffffff'
          ctx.lineWidth = Math.max(2, Math.round(r * 0.14))
          ctx.stroke()
        }
        ctx.fillStyle = a.textColor || '#ffffff'
        const baseFs = Number(a.fontSize) > 0 ? Number(a.fontSize) : Math.round(r * (label.length >= 3 ? 0.72 : label.length === 2 ? 0.86 : 1.02))
        ctx.font = `${a.bold === false ? '' : '700 '}${Math.max(10, Math.round(baseFs))}px -apple-system, "PingFang SC", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, a.x, a.y + 0.5)
      } else if (a.type === 'text' && st.inlineEditing?.id !== a.id) {
        const fs = Math.max(10, Number(a.fontSize) || 12)
        const rawTxt = String(a.text || '点击编辑文字').replace(/\r\n/g, '\n').replace(/\n+$/, '')
        const lines = rawTxt ? rawTxt.split('\n') : ['点击编辑文字']
        ctx.font = `${a.bold === false ? '' : '700 '}${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
        const hasBg = Boolean(a.bgColor && a.bgColor !== 'transparent')
        const padX = hasBg ? Math.max(6, Math.round(fs * 0.36)) : Math.max(3, Math.round(fs * 0.16))
        const padY = hasBg ? Math.max(4, Math.round(fs * 0.24)) : Math.max(2, Math.round(fs * 0.12))
        const lineH = Math.round(fs * Math.max(1.0, Math.min(2.4, Number(a.lineHeight) || 1.32)))
        const maxW = Math.max(14, ...lines.map((l) => ctx.measureText(l).width))
        const boxW = Math.round(maxW + padX * 2)
        const boxH = Math.round((lines.length - 1) * lineH + fs + padY * 2)
        a.w = boxW
        a.h = boxH
        if (hasBg) {
          ctx.fillStyle = a.bgColor
          ctx.beginPath()
          roundedRectPath(ctx, a.x, a.y, boxW, boxH, Math.min(14, Math.round(fs * 0.35)))
          ctx.fill()
          if (a.bubble) {
            const tailW = Math.max(10, Math.round(fs * 0.42))
            const tailH = Math.max(8, Math.round(fs * 0.36))
            const tx = a.x + Math.min(boxW - tailW - 10, Math.max(14, Math.round(boxW * 0.22)))
            ctx.beginPath()
            ctx.moveTo(tx, a.y + boxH - 1)
            ctx.lineTo(tx + tailW * 0.4, a.y + boxH + tailH)
            ctx.lineTo(tx + tailW, a.y + boxH - 1)
            ctx.closePath()
            ctx.fill()
          }
        }
        ctx.fillStyle = a.textColor || a.color || '#ffffff'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        lines.forEach((line, i) => {
          ctx.fillText(line, a.x + padX, a.y + padY + i * lineH)
        })
      }
      ctx.restore()

      // 选中标注的通用交互控制框（支持 8 方向缩放手柄 + 顶部自由旋转手柄）
      if (showOverlay && a.id === st.selAnnoId) {
        const b = C.annotationBounds(a)
        const s = scale || 1
        ctx.save()
        const cx = b.x + b.w / 2
        const cy = b.y + b.h / 2
        if (Number(a.rot)) {
          ctx.translate(cx, cy)
          ctx.rotate((Number(a.rot) * Math.PI) / 180)
          ctx.translate(-cx, -cy)
        }
        ctx.strokeStyle = a.locked ? '#94a3b8' : '#38bdf8'
        ctx.lineWidth = Math.max(1.5, 2 / s)
        ctx.setLineDash([5 / s, 4 / s])
        ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6)
        if (!a.locked) {
          ctx.setLineDash([])
          const hs = Math.max(7, 8.5 / s)
          const bx = b.x - 3
          const by = b.y - 3
          const bw = b.w + 6
          const bh = b.h + 6
          const hPts = [
            [bx, by],
            [bx + bw / 2, by],
            [bx + bw, by],
            [bx + bw, by + bh / 2],
            [bx + bw, by + bh],
            [bx + bw / 2, by + bh],
            [bx, by + bh],
            [bx, by + bh / 2],
          ]
          ctx.fillStyle = '#ffffff'
          ctx.strokeStyle = '#38bdf8'
          ctx.lineWidth = Math.max(1.2, 1.6 / s)
          for (const [px, py] of hPts) {
            if (a.type === 'bubble') {
              ctx.beginPath()
              ctx.arc(px, py, hs * 0.55, 0, Math.PI * 2)
              ctx.fill()
              ctx.stroke()
            } else {
              ctx.fillRect(px - hs / 2, py - hs / 2, hs, hs)
              ctx.strokeRect(px - hs / 2, py - hs / 2, hs, hs)
            }
          }
          if (a.type === 'bubble' && Array.isArray(a.tails) && C.bubblePerimeterPt) {
            const gr = Math.max(5, 6 / s)
            const drawGreen = (gx, gy) => {
              ctx.fillStyle = '#22c55e'
              ctx.strokeStyle = '#14532d'
              ctx.lineWidth = Math.max(1.2, 1.5 / s)
              ctx.beginPath()
              ctx.arc(gx, gy, gr, 0, Math.PI * 2)
              ctx.fill()
              ctx.stroke()
            }
            for (const tl of a.tails) {
              if (tl.active) {
                drawGreen(tl.tx, tl.ty)
                const sp = Number(tl.spread) || 0.045
                const pA = C.bubblePerimeterPt(a, tl.t - sp)
                const pB = C.bubblePerimeterPt(a, tl.t + sp)
                drawGreen(pA.x, pA.y)
                drawGreen(pB.x, pB.y)
              } else {
                const p = C.bubblePerimeterPt(a, tl.t)
                drawGreen(p.x, p.y)
              }
            }
          }
          // 顶部旋转手柄
          if (a.type !== 'loupe' && a.type !== 'mosaic' && a.type !== 'mosaicBrush') {
            const rotDist = Math.max(20, 24 / s)
            const rx = bx + bw / 2
            const ry = by - rotDist
            ctx.strokeStyle = '#38bdf8'
            ctx.beginPath()
            ctx.moveTo(rx, by)
            ctx.lineTo(rx, ry)
            ctx.stroke()
            ctx.fillStyle = '#5b7cfa'
            ctx.strokeStyle = '#ffffff'
            ctx.beginPath()
            ctx.arc(rx, ry, hs * 0.62, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
        }
        ctx.restore()
      }
    }
    if (showOverlay && st.cutoutRect && st.cutoutRect.w > 2 && st.cutoutRect.h > 2) {
      const cr = st.cutoutRect
      const s = scale || 1
      ctx.save()
      ctx.fillStyle = 'rgba(99,102,241,0.14)'
      ctx.fillRect(cr.x, cr.y, cr.w, cr.h)
      ctx.strokeStyle = '#6366f1'
      ctx.lineWidth = Math.max(1.5, 2 / s)
      ctx.setLineDash([6 / s, 4 / s])
      ctx.strokeRect(cr.x, cr.y, cr.w, cr.h)
      ctx.restore()
    }
  }

  /** 绘制全局水印层。 */
  function drawWatermark(ctx, st, layout) {
    if (!st.wmEnabled || !st.wmText) return
    const pts = C.computeWatermarkPositions(layout.canvasW, layout.canvasH, {
      mode: st.wmMode || 'tile',
      stepX: Math.max(120, (st.wmSize || 24) * 10),
      stepY: Math.max(90, (st.wmSize || 24) * 6.5),
      margin: Math.max(24, st.padding || 24),
    })
    ctx.save()
    ctx.globalAlpha = Math.max(0.05, Math.min(1, (Number(st.wmOpacity) || 28) / 100))
    ctx.fillStyle = st.wmColor || '#ffffff'
    const fs = Math.max(12, Number(st.wmSize) || 24)
    ctx.font = `700 ${fs}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
    const rad = ((Number(st.wmAngle) || -28) * Math.PI) / 180
    for (const p of pts) {
      ctx.save()
      ctx.translate(p.x, p.y)
      if (st.wmMode === 'tile') ctx.rotate(rad)
      ctx.textAlign = p.align
      ctx.textBaseline = p.baseline
      ctx.fillText(st.wmText, 0, 0)
      ctx.restore()
    }
    ctx.restore()
  }

  /** 绘制画布装饰外框（影院暗角 / 胶片齿孔 / 双线画框）。 */
  function drawCanvasFrame(ctx, st, layout) {
    const kind = st.frameStyle || 'none'
    if (kind === 'none') return
    const cw = layout.canvasW
    const ch = layout.canvasH
    ctx.save()
    if (kind === 'cinema') {
      const grad = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.hypot(cw, ch) * 0.56)
      grad.addColorStop(0, 'rgba(0,0,0,0)')
      grad.addColorStop(1, 'rgba(0,0,0,0.48)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, cw, ch)
    } else if (kind === 'border') {
      const dark = isDarkBackground(st)
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.45)' : 'rgba(15,23,42,0.35)'
      ctx.lineWidth = 3
      ctx.strokeRect(10, 10, cw - 20, ch - 20)
      ctx.lineWidth = 1
      ctx.strokeRect(18, 18, cw - 36, ch - 36)
    } else if (kind === 'film') {
      const stripW = Math.max(20, Math.min(36, Math.round(cw * 0.025)))
      ctx.fillStyle = '#111318'
      ctx.fillRect(0, 0, stripW, ch)
      ctx.fillRect(cw - stripW, 0, stripW, ch)
      ctx.fillStyle = '#e2e8f0'
      const holeW = Math.round(stripW * 0.48)
      const holeH = Math.round(holeW * 1.35)
      const step = Math.round(holeH * 1.85)
      for (let y = Math.round(step * 0.4); y < ch - holeH; y += step) {
        ctx.beginPath()
        roundedRectPath(ctx, Math.round((stripW - holeW) / 2), y, holeW, holeH, 3)
        roundedRectPath(ctx, cw - stripW + Math.round((stripW - holeW) / 2), y, holeW, holeH, 3)
        ctx.fill()
      }
    }
    ctx.restore()
  }

  /** 绘制选中图层的交互控制框（支持多选高亮、8 方向缩放手柄 + 顶部自由旋转手柄）。 */
  function drawSelectionHandles(ctx, st, box, it, scale) {
    const isMulti = st.selIds && st.selIds.length > 1
    ctx.save()
    ctx.strokeStyle = it.locked ? '#94a3b8' : isMulti ? '#38bdf8' : '#ffb547'
    ctx.lineWidth = Math.max(2, 2.2 / scale)
    if (it.locked) ctx.setLineDash([6 / scale, 4 / scale])
    ctx.strokeRect(box.x, box.y, box.w, box.h)

    if (st.workMode === 'free' && !it.locked && !isMulti && it.id === st.selId) {
      const hs = Math.max(8, 10 / scale)
      const pts = [
        [box.x, box.y],
        [box.x + box.w / 2, box.y],
        [box.x + box.w, box.y],
        [box.x + box.w, box.y + box.h / 2],
        [box.x + box.w, box.y + box.h],
        [box.x + box.w / 2, box.y + box.h],
        [box.x, box.y + box.h],
        [box.x, box.y + box.h / 2],
      ]
      ctx.fillStyle = '#ffb547'
      ctx.strokeStyle = '#0b1424'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
      for (const [px, py] of pts) {
        ctx.fillRect(px - hs / 2, py - hs / 2, hs, hs)
        ctx.strokeRect(px - hs / 2, py - hs / 2, hs, hs)
      }
      // 顶部旋转手柄
      const rotDist = Math.max(22, 26 / scale)
      const rx = box.x + box.w / 2
      const ry = box.y - rotDist
      ctx.strokeStyle = '#ffb547'
      ctx.lineWidth = Math.max(1.5, 2 / scale)
      ctx.beginPath()
      ctx.moveTo(rx, box.y)
      ctx.lineTo(rx, ry)
      ctx.stroke()
      ctx.fillStyle = '#38bdf8'
      ctx.strokeStyle = '#0b1424'
      ctx.beginPath()
      ctx.arc(rx, ry, hs * 0.65, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    ctx.restore()
  }


  /** 绘制套壳美化外框（macOS 窗口 / 浏览器 / 智能手机）。 */
  function drawMockupShell(ctx, st, m) {
    ctx.save()
    // 窗口投影
    if (m.shadow > 0) {
      ctx.shadowColor = `rgba(5, 8, 18, ${(0.18 + (m.shadow / 100) * 0.42).toFixed(2)})`
      ctx.shadowBlur = Math.round(14 + m.shadow * 0.85)
      ctx.shadowOffsetY = Math.round(6 + m.shadow * 0.28)
    }
    const isPhone = m.style === 'phone'
    const shellBg = isPhone ? '#11141c' : '#1e222e'
    ctx.fillStyle = shellBg
    ctx.beginPath()
    roundedRectPath(ctx, m.frameX, m.frameY, m.frameW, m.frameH, m.radius)
    ctx.fill()
    ctx.restore()

    // 顶部栏元素
    ctx.save()
    ctx.beginPath()
    roundedRectPath(ctx, m.frameX, m.frameY, m.frameW, m.frameH, m.radius)
    ctx.clip()

    if (m.style === 'macos' || m.style === 'browser') {
      ctx.fillStyle = '#202430'
      ctx.fillRect(m.frameX, m.frameY, m.frameW, m.headerH)
      // 底部分隔线
      ctx.fillStyle = 'rgba(255,255,255,0.07)'
      ctx.fillRect(m.frameX, m.frameY + m.headerH - 1, m.frameW, 1)
      // macOS 红黄绿三色交通灯
      const dotR = Math.max(5, Math.min(7, Math.round(m.headerH * 0.16)))
      const dotY = m.frameY + m.headerH / 2
      const dotStart = m.frameX + Math.max(16, Math.round(m.headerH * 0.5))
      const dotGap = dotR * 3.1
      const dots = ['#ff5f56', '#ffbd2e', '#27c93f']
      dots.forEach((col, i) => {
        ctx.fillStyle = col
        ctx.beginPath()
        ctx.arc(dotStart + i * dotGap, dotY, dotR, 0, Math.PI * 2)
        ctx.fill()
      })

      if (m.style === 'browser') {
        // 浏览器地址栏胶囊
        const barW = Math.min(m.frameW * 0.56, Math.max(180, m.frameW - 180))
        const barH = Math.round(m.headerH * 0.58)
        const barX = m.frameX + (m.frameW - barW) / 2
        const barY = m.frameY + (m.headerH - barH) / 2
        ctx.fillStyle = 'rgba(255,255,255,0.08)'
        ctx.beginPath()
        roundedRectPath(ctx, barX, barY, barW, barH, Math.round(barH / 2))
        ctx.fill()
        const urlText = String(st.mockupTitle || st.page || 'clearclip.studio').replace(/^https?:\/\//i, '').slice(0, 48)
        ctx.fillStyle = 'rgba(226,232,240,0.72)'
        ctx.font = `500 ${Math.max(11, Math.round(barH * 0.48))}px -apple-system, "PingFang SC", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(urlText, m.frameX + m.frameW / 2, dotY, barW - 24)
      } else if (st.mockupTitle) {
        ctx.fillStyle = 'rgba(226,232,240,0.75)'
        ctx.font = `600 ${Math.max(11, Math.round(m.headerH * 0.36))}px -apple-system, "PingFang SC", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(st.mockupTitle).slice(0, 48), m.frameX + m.frameW / 2, dotY, m.frameW - 160)
      }
    } else if (isPhone) {
      // 顶部灵动岛
      const pillW = Math.max(64, Math.min(120, Math.round(m.frameW * 0.24)))
      const pillH = Math.max(14, Math.round(m.headerH * 0.4))
      ctx.fillStyle = '#05070b'
      ctx.beginPath()
      roundedRectPath(ctx, m.frameX + (m.frameW - pillW) / 2, m.frameY + Math.round((m.headerH - pillH) / 2), pillW, pillH, pillH / 2)
      ctx.fill()
      // 底部 Home 指示条
      const homeW = Math.max(72, Math.round(m.frameW * 0.3))
      const homeH = 4
      ctx.fillStyle = 'rgba(255,255,255,0.28)'
      ctx.beginPath()
      roundedRectPath(ctx, m.frameX + (m.frameW - homeW) / 2, m.frameY + m.frameH - Math.round(m.footerH / 2) - 2, homeW, homeH, 2)
      ctx.fill()
    }
    ctx.restore()

    // 可选窗口 1px 高光边框
    if (m.border) {
      ctx.save()
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      roundedRectPath(ctx, m.frameX + 0.75, m.frameY + 0.75, m.frameW - 1.5, m.frameH - 1.5, m.radius)
      ctx.stroke()
      ctx.restore()
    }
  }

  /** 构建套壳内窗裁切路径（供底层与标注遮罩层复用）。 */
  function clipMockupInner(ctx, mockup) {
    ctx.beginPath()
    const innerRad = mockup.style === 'phone' ? Math.max(8, mockup.radius - mockup.sideBezel) : Math.max(0, mockup.radius - 1)
    if (mockup.style === 'phone') {
      roundedRectPath(ctx, mockup.contentX, mockup.contentY, mockup.contentW, mockup.contentH, innerRad)
    } else {
      const x0 = mockup.contentX
      const y0 = mockup.contentY
      const w0 = mockup.contentW
      const h0 = mockup.contentH
      ctx.moveTo(x0, y0)
      ctx.lineTo(x0 + w0, y0)
      ctx.lineTo(x0 + w0, y0 + h0 - innerRad)
      ctx.arcTo(x0 + w0, y0 + h0, x0 + w0 - innerRad, y0 + h0, innerRad)
      ctx.lineTo(x0 + innerRad, y0 + h0)
      ctx.arcTo(x0, y0 + h0, x0, y0 + h0 - innerRad, innerRad)
      ctx.closePath()
    }
    ctx.clip()
  }

  /** 仅渲染静态底层场景（背景、套壳、参考网格、图片/对比分屏、外框、页眉页脚），不含标注与交互覆盖层。 */
  function renderBaseToContext(
    ctx,
    st,
    layout,
    {
      scale = 1,
      offsetX = 0,
      offsetY = 0,
      outW = layout.canvasW,
      outH = layout.canvasH,
      viewOffsetX = 0,
      viewOffsetY = 0,
      showOverlay = false,
      skipGrid = false,
    } = {},
  ) {
    ctx.save()
    ctx.clearRect(0, 0, outW, outH)
    const hasApron = showOverlay && Boolean(st.canvasCrop)
    const mockup = !hasApron && st.mockupStyle && st.mockupStyle !== 'none'
      ? C.computeMockupMetrics(layout.canvasW, layout.canvasH, st)
      : { active: false, totalW: layout.canvasW, totalH: layout.canvasH, contentX: 0, contentY: 0, contentW: layout.canvasW, contentH: layout.canvasH, radius: 0 }
    const darkBg = mockup.active ? false : isDarkBackground(st)

    if (hasApron) {
      ctx.fillStyle = '#0b0d12'
      ctx.fillRect(0, 0, outW, outH)
    }

    ctx.scale(scale, scale)
    ctx.translate(-(offsetX + viewOffsetX), -(offsetY + viewOffsetY))

    if (mockup.active) {
      fillCanvasBg(ctx, st, 0, 0, mockup.totalW, mockup.totalH, showOverlay, scale)
      drawMockupShell(ctx, st, mockup)
      ctx.save()
      clipMockupInner(ctx, mockup)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(mockup.contentX, mockup.contentY, mockup.contentW, mockup.contentH)
      ctx.translate(mockup.contentX, mockup.contentY)
    } else if (hasApron) {
      fillCanvasBg(ctx, st, 0, 0, layout.canvasW, layout.canvasH, true, scale)
      const cr = st.canvasCrop.rect
      fillCanvasBg(ctx, st, cr.x, cr.y, cr.w, cr.h, true, scale)
    } else {
      fillCanvasBg(ctx, st, 0, 0, layout.canvasW, layout.canvasH, showOverlay, scale)
    }

    if (showOverlay && !skipGrid && st.showGrid && !st.canvasCrop) {
      ctx.save()
      ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.08)'
      ctx.lineWidth = Math.max(0.8, 1 / scale)
      const gStep = 60
      ctx.beginPath()
      for (let gx = gStep; gx < layout.canvasW; gx += gStep) {
        ctx.moveTo(gx, 0)
        ctx.lineTo(gx, layout.canvasH)
      }
      for (let gy = gStep; gy < layout.canvasH; gy += gStep) {
        ctx.moveTo(0, gy)
        ctx.lineTo(layout.canvasW, gy)
      }
      ctx.stroke()
      ctx.restore()
    }

    const byId = new Map(st.items.map((x, idx) => [x.id, { it: x, idx }]))
    if (st.workMode === 'compare' && layout.compare) {
      drawCompareScene(ctx, st, layout, byId, darkBg, showOverlay, scale)
    } else {
      for (const box of layout.boxes) {
        const entry = byId.get(box.id)
        if (!entry || !entry.it.bmp) continue
        drawSingleImage(ctx, st, box, entry.it, entry.idx, darkBg)
      }
    }

    drawCanvasFrame(ctx, st, layout)
    drawHeaderFooter(ctx, st, layout, darkBg)

    if (mockup.active) ctx.restore()
    ctx.restore()
  }

  /** 仅渲染动态前景层（聚光灯/外围打码、标注、水印、选中框、参考线、裁切遮罩），假定底层已绘制到 ctx。 */
  function renderOverlayToContext(
    ctx,
    st,
    layout,
    {
      scale = 1,
      offsetX = 0,
      offsetY = 0,
      viewOffsetX = 0,
      viewOffsetY = 0,
      viewW = layout.canvasW,
      viewH = layout.canvasH,
      showOverlay = false,
    } = {},
  ) {
    ctx.save()
    const hasApron = showOverlay && Boolean(st.canvasCrop)
    const mockup = !hasApron && st.mockupStyle && st.mockupStyle !== 'none'
      ? C.computeMockupMetrics(layout.canvasW, layout.canvasH, st)
      : { active: false, totalW: layout.canvasW, totalH: layout.canvasH, contentX: 0, contentY: 0, contentW: layout.canvasW, contentH: layout.canvasH, radius: 0 }

    ctx.scale(scale, scale)
    ctx.translate(-(offsetX + viewOffsetX), -(offsetY + viewOffsetY))

    const byId = new Map(st.items.map((x, idx) => [x.id, { it: x, idx }]))

    if (mockup.active) {
      const hasMaskAnno = (st.annotations || []).some((a) => a && a.visible !== false && (a.type === 'obfuscateOut' || a.type === 'spotlight'))
      if (hasMaskAnno) {
        ctx.save()
        clipMockupInner(ctx, mockup)
        ctx.translate(mockup.contentX, mockup.contentY)
        drawObfuscateOutLayer(ctx, st, layout.canvasW, layout.canvasH, scale, mockup.contentX, mockup.contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay)
        drawSpotlightLayer(ctx, st, layout.canvasW, layout.canvasH, showOverlay, scale)
        ctx.restore()
      }
      ctx.save()
      ctx.translate(mockup.contentX, mockup.contentY)
    } else {
      drawObfuscateOutLayer(ctx, st, layout.canvasW, layout.canvasH, scale, mockup.contentX, mockup.contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay)
      drawSpotlightLayer(ctx, st, layout.canvasW, layout.canvasH, showOverlay, scale)
    }

    // 3. 绘制标注、放大镜与马赛克打码层
    drawAnnotations(ctx, st, scale, mockup.contentX, mockup.contentY, viewOffsetX, viewOffsetY, offsetX, offsetY, showOverlay)

    // 4. 绘制全局水印层
    drawWatermark(ctx, st, layout)

    // 5. 交互覆盖层（选中框 / 多选框 / 磁吸线 / 移动参考线 / 裁切遮罩）
    if (showOverlay && !st.canvasCrop && st.tool === 'select') {
      const selSet = new Set(st.selIds && st.selIds.length ? st.selIds : st.selId ? [st.selId] : [])
      for (const box of layout.boxes) {
        if (!selSet.has(box.id)) continue
        const entry = byId.get(box.id)
        if (!entry) continue
        drawSelectionHandles(ctx, st, box, entry.it, scale)
      }
    }

    if (showOverlay && st.smartGuides !== false && st.guides.length) {
      ctx.save()
      ctx.strokeStyle = '#ec4899'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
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

    if (showOverlay && st.measureSnapPt) {
      ctx.save()
      const sp = st.measureSnapPt
      const r = Math.max(5, 6.5 / (scale || 1))
      const arm = Math.max(10, 12 / (scale || 1))
      ctx.strokeStyle = '#ec4899'
      ctx.fillStyle = '#ffffff'
      ctx.lineWidth = Math.max(1.5, 1.8 / (scale || 1))
      ctx.beginPath()
      ctx.moveTo(sp.x - arm, sp.y)
      ctx.lineTo(sp.x + arm, sp.y)
      ctx.moveTo(sp.x, sp.y - arm)
      ctx.lineTo(sp.x, sp.y + arm)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }

    if (showOverlay && st.smartGuides !== false && st.distances && st.distances.length) {
      ctx.save()
      const fs = Math.max(10, Math.round(11 / scale))
      ctx.font = `700 ${fs}px -apple-system, "PingFang SC", sans-serif`
      ctx.strokeStyle = '#ec4899'
      ctx.lineWidth = Math.max(1, 1.2 / scale)
      for (const d of st.distances) {
        ctx.beginPath()
        ctx.moveTo(d.x1, d.y1)
        ctx.lineTo(d.x2, d.y2)
        ctx.stroke()
        const label = `${d.gap}px`
        const tw = ctx.measureText(label).width
        const padX = 5 / scale
        const padY = 2.5 / scale
        const mx = (d.x1 + d.x2) / 2
        const my = (d.y1 + d.y2) / 2
        const bw = tw + padX * 2
        const bh = fs + padY * 2
        ctx.fillStyle = '#ec4899'
        ctx.beginPath()
        roundedRectPath(ctx, mx - bw / 2, my - bh / 2, bw, bh, 4 / scale)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, mx, my + 0.5 / scale)
      }
      ctx.restore()
    }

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

    if (showOverlay && st.tearRect) {
      const tr = st.tearRect
      const isH = tr.dir !== 'v'
      const x0 = isH ? 0 : Math.min(tr.x1, tr.x2)
      const y0 = isH ? Math.min(tr.y1, tr.y2) : 0
      const tw = isH ? layout.canvasW : Math.abs(tr.x2 - tr.x1)
      const th = isH ? Math.abs(tr.y2 - tr.y1) : layout.canvasH
      ctx.save()
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)'
      ctx.fillRect(x0, y0, tw, th)
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = Math.max(1.6, 2 / (scale || 1))
      ctx.setLineDash([7 / (scale || 1), 5 / (scale || 1)])
      ctx.beginPath()
      if (isH) {
        ctx.moveTo(0, y0); ctx.lineTo(layout.canvasW, y0)
        ctx.moveTo(0, y0 + th); ctx.lineTo(layout.canvasW, y0 + th)
      } else {
        ctx.moveTo(x0, 0); ctx.lineTo(x0, layout.canvasH)
        ctx.moveTo(x0 + tw, 0); ctx.lineTo(x0 + tw, layout.canvasH)
      }
      ctx.stroke()
      ctx.setLineDash([])
      const cutPx = Math.round(isH ? th : tw)
      const lbl = `✂ 截去 ${cutPx} px（松开自动合拢）`
      const fs = Math.max(12, Math.round(13 / (scale || 1)))
      ctx.font = `700 ${fs}px -apple-system, "PingFang SC", sans-serif`
      const lw = ctx.measureText(lbl).width + 18 / (scale || 1)
      const lh = fs + 10 / (scale || 1)
      const cx = x0 + tw / 2
      const cy = y0 + th / 2
      ctx.fillStyle = '#ef4444'
      ctx.beginPath()
      roundedRectPath(ctx, cx - lw / 2, cy - lh / 2, lw, lh, 6 / (scale || 1))
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(lbl, cx, cy + 0.5 / (scale || 1))
      ctx.restore()
    }

    if (showOverlay && st.smartDetectBox) {
      const sb = st.smartDetectBox
      ctx.save()
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)'
      ctx.fillRect(sb.x, sb.y, sb.w, sb.h)
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = Math.max(1.8, 2.2 / (scale || 1))
      ctx.strokeRect(sb.x, sb.y, sb.w, sb.h)
      const lbl = `${Math.round(sb.w)} × ${Math.round(sb.h)} · 点击生成标注`
      const fs = Math.max(11, Math.round(12 / (scale || 1)))
      ctx.font = `700 ${fs}px -apple-system, "PingFang SC", sans-serif`
      const lw = ctx.measureText(lbl).width + 14 / (scale || 1)
      const lh = fs + 8 / (scale || 1)
      const lx = Math.max(4, Math.min(layout.canvasW - lw - 4, sb.x))
      const ly = sb.y - lh - 4 > 0 ? sb.y - lh - 4 : sb.y + 4
      ctx.fillStyle = '#0284c7'
      ctx.beginPath()
      roundedRectPath(ctx, lx, ly, lw, lh, 5 / (scale || 1))
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(lbl, lx + 7 / (scale || 1), ly + lh / 2)
      ctx.restore()
    }

    if (showOverlay && st.marquee) {
      const mq = st.marquee
      const mx = Math.min(mq.x1, mq.x2)
      const my = Math.min(mq.y1, mq.y2)
      const mw = Math.abs(mq.x2 - mq.x1)
      const mh = Math.abs(mq.y2 - mq.y1)
      ctx.save()
      ctx.fillStyle = 'rgba(91, 124, 250, 0.14)'
      ctx.strokeStyle = '#5b7cfa'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
      ctx.fillRect(mx, my, mw, mh)
      ctx.strokeRect(mx, my, mw, mh)
      ctx.restore()
    }

    if (showOverlay && st.canvasCrop) {
      ctx.save()
      ctx.strokeStyle = 'rgba(75, 227, 208, 0.78)'
      ctx.lineWidth = Math.max(1, 1.5 / scale)
      ctx.setLineDash([7 / scale, 5 / scale])
      ctx.strokeRect(0, 0, layout.canvasW, layout.canvasH)
      ctx.restore()
      drawCropOverlay(ctx, st.canvasCrop.rect, { minX: viewOffsetX, minY: viewOffsetY, width: viewW, height: viewH }, scale)
    }

    if (mockup.active) ctx.restore()
    ctx.restore()
  }

  /** 主渲染入口：将当前拼图状态完整绘制到目标 2D 上下文（支持传入已缓存的 baseCanvas 免重绘底层）。 */
  function renderToContext(ctx, st, layout, opts = {}) {
    const outW = opts.outW ?? layout.canvasW
    const outH = opts.outH ?? layout.canvasH
    if (opts.baseCanvas && opts.baseCanvas.width === outW && opts.baseCanvas.height === outH) {
      ctx.clearRect(0, 0, outW, outH)
      ctx.drawImage(opts.baseCanvas, 0, 0)
    } else {
      renderBaseToContext(ctx, st, layout, opts)
    }
    renderOverlayToContext(ctx, st, layout, opts)
  }

  globalThis.ccCollageRender = {
    drawVectorStamp,
    roundedRectPath,
    isDarkHex,
    isDarkBackground,
    fillCanvasBg,
    drawCropOverlay,
    setAsyncRedrawHook,
    renderBaseToContext,
    renderOverlayToContext,
    renderToContext,
  }
})()
