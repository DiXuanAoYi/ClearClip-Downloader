// 页面媒体总览拼图工作台的纯排版与几何算法（不依赖 DOM / 浏览器 API，可单元测试）。
// 挂在 globalThis.ccCollage。
;(() => {
  if (globalThis.ccCollage) return

  const MAX_EDGE = 14000
  const MAX_PIXELS = 64_000_000

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

  /** 归一化图片裁切框（[0, 1] 相对原图坐标）。 */
  function normalizeCrop(crop) {
    if (!crop || typeof crop !== 'object') return { x: 0, y: 0, w: 1, h: 1 }
    const x = clamp(num(crop.x, 0), 0, 0.98)
    const y = clamp(num(crop.y, 0), 0, 0.98)
    const w = clamp(num(crop.w, 1), 0.02, 1 - x)
    const h = clamp(num(crop.h, 1), 0.02, 1 - y)
    return { x, y, w, h }
  }

  /** 判断裁切框是否真的裁掉了部分画面。 */
  function isCropped(crop) {
    const c = normalizeCrop(crop)
    return c.x > 0.001 || c.y > 0.001 || c.w < 0.999 || c.h < 0.999
  }

  /** 根据归一化裁切框换算原图像素源矩形。 */
  function croppedSourceRect(imgW, imgH, crop) {
    const iw = Math.max(1, num(imgW, 1))
    const ih = Math.max(1, num(imgH, 1))
    const c = normalizeCrop(crop)
    const sx = Math.round(c.x * iw)
    const sy = Math.round(c.y * ih)
    const sw = Math.max(1, Math.min(iw - sx, Math.round(c.w * iw)))
    const sh = Math.max(1, Math.min(ih - sy, Math.round(c.h * ih)))
    return { sx, sy, sw, sh }
  }

  /** 考虑裁切与 90° / 270° 旋转后的有效宽高。 */
  function effectiveSize(w, h, rot = 0, crop = null) {
    const r = ((Math.round(num(rot, 0) / 90) * 90) % 360 + 360) % 360
    const src = crop ? croppedSourceRect(w, h, crop) : { sw: Math.max(1, num(w, 100)), sh: Math.max(1, num(h, 100)) }
    const sw = Math.max(1, src.sw)
    const sh = Math.max(1, src.sh)
    return r === 90 || r === 270 ? { w: sh, h: sw } : { w: sw, h: sh }
  }

  /** 求数值数组的中位数。 */
  function median(arr) {
    const a = (arr || []).filter((n) => Number.isFinite(n)).sort((x, y) => x - y)
    if (!a.length) return 0
    const m = Math.floor(a.length / 2)
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
  }

  /** 根据图片数量和宽高比推荐最顺眼的默认排版方式。 */
  function recommendLayout(items) {
    const list = (items || []).filter((x) => x && x.w > 0 && x.h > 0 && x.visible !== false)
    if (list.length <= 1) return { mode: 'vertical', cols: 1 }
    const ratios = list.map((x) => x.w / x.h)
    const minR = Math.min(...ratios)
    const maxR = Math.max(...ratios)
    const avgR = ratios.reduce((s, r) => s + r, 0) / ratios.length
    if (list.length <= 3 && avgR < 0.85) return { mode: 'horizontal', cols: list.length }
    if ((list.length === 4 || list.length === 6 || list.length === 9) && maxR / Math.max(0.01, minR) <= 1.6) {
      return { mode: 'grid', cols: list.length === 4 ? 2 : 3 }
    }
    return { mode: 'vertical', cols: Math.min(3, list.length) }
  }

  /** 解析比例字符串（如 "4:3"）为宽/高比；"auto" 返回 0。 */
  function parseRatio(s) {
    if (!s || s === 'auto') return 0
    const m = String(s).match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/)
    if (!m) return 0
    const a = Number(m[1])
    const b = Number(m[2])
    return a > 0 && b > 0 ? a / b : 0
  }

  /**
   * 计算自动排版布局。
   * items: [{ id, w, h, rot }]
   * opts: { mode, padding, gap, widthBase, targetWidth, heightBase, targetHeight, cols, cellRatio, fit, rowHeight, lastRow, labelHeight }
   */
  function computeLayout(items, opts = {}) {
    const list = (items || []).filter((x) => x && x.w > 0 && x.h > 0 && x.visible !== false)
    const pad = clamp(Math.round(num(opts.padding, 16)), 0, 400)
    const gap = clamp(Math.round(num(opts.gap, 12)), 0, 400)
    const labelH = Math.max(0, Math.round(num(opts.labelHeight, 0)))
    const mode = opts.mode || 'vertical'

    if (!list.length) return { canvasW: pad * 2 || 400, canvasH: pad * 2 || 300, boxes: [] }

    const scale = clamp(num(opts.scale, 1), 0.25, 1)
    const noUpscale = Boolean(opts.noUpscale)
    const eff = list.map((it) => ({ it, ...effectiveSize(it.w, it.h, it.rot, it.crop) }))
    const applyScale = (res) => {
      if (scale >= 0.999) return res
      return {
        canvasW: Math.max(1, Math.round(res.canvasW * scale)),
        canvasH: Math.max(1, Math.round(res.canvasH * scale)),
        boxes: res.boxes.map((b) => ({
          ...b,
          x: Math.round(b.x * scale),
          y: Math.round(b.y * scale),
          w: Math.max(1, Math.round(b.w * scale)),
          h: Math.max(1, Math.round(b.h * scale)),
          labelY: b.labelY ? Math.round(b.labelY * scale) : 0,
        })),
      }
    }

    if (mode === 'vertical') {
      const base = opts.widthBase || (opts.sizeMode === 'auto' ? 'original' : 'custom')
      let colW = clamp(Math.round(num(opts.targetWidth, 1080)), 120, 8000)
      if (base === 'original' || base === 'max') colW = Math.max(...eff.map((x) => x.w))
      else if (base === 'min') colW = Math.min(...eff.map((x) => x.w))
      else if (base === 'median') colW = Math.max(120, Math.round(median(eff.map((x) => x.w))))
      let y = pad
      const boxes = eff.map(({ it, w, h }) => {
        const keepNat = base === 'original' || (noUpscale && w < colW)
        const bw = keepNat ? Math.min(w, colW) : colW
        const bh = Math.max(1, Math.round((h * bw) / w))
        const bx = pad + Math.round((colW - bw) / 2)
        const box = { id: it.id, x: bx, y, w: bw, h: bh, fit: 'contain', labelY: labelH ? y + bh : 0 }
        y += bh + labelH + gap
        return box
      })
      const canvasH = Math.max(pad * 2 + 1, y - gap + pad)
      return applyScale({ canvasW: colW + pad * 2, canvasH, boxes })
    }

    if (mode === 'horizontal') {
      const base = opts.heightBase || (opts.sizeMode === 'auto' ? 'original' : 'custom')
      let rowH = clamp(Math.round(num(opts.targetHeight, 1080)), 120, 8000)
      if (base === 'original' || base === 'max') rowH = Math.max(...eff.map((x) => x.h))
      else if (base === 'min') rowH = Math.min(...eff.map((x) => x.h))
      else if (base === 'median') rowH = Math.max(120, Math.round(median(eff.map((x) => x.h))))
      let x = pad
      const boxes = eff.map(({ it, w, h }) => {
        const keepNat = base === 'original' || (noUpscale && h < rowH)
        const bh = keepNat ? Math.min(h, rowH) : rowH
        const bw = Math.max(1, Math.round((w * bh) / h))
        const by = pad + Math.round((rowH - bh) / 2)
        const box = { id: it.id, x, y: by, w: bw, h: bh, fit: 'contain', labelY: labelH ? pad + rowH : 0 }
        x += bw + gap
        return box
      })
      const canvasW = Math.max(pad * 2 + 1, x - gap + pad)
      return applyScale({ canvasW, canvasH: rowH + labelH + pad * 2, boxes })
    }

    if (mode === 'grid') {
      const cols = clamp(Math.round(num(opts.cols, Math.min(3, list.length))), 1, 12)
      let cellW
      if (opts.sizeMode === 'auto') {
        cellW = clamp(Math.round(median(eff.map((x) => x.w))), 80, 4000)
      } else {
        const totalW = clamp(Math.round(num(opts.targetWidth, 1440)), 240, 8000)
        cellW = Math.max(20, Math.floor((totalW - pad * 2 - gap * (cols - 1)) / cols))
      }
      const fixedRatio = parseRatio(opts.cellRatio)
      const avgRatio = fixedRatio || eff.reduce((s, x) => s + x.w / x.h, 0) / eff.length
      const cellH = Math.max(20, Math.round(cellW / clamp(avgRatio, 0.25, 4)))
      const fit = opts.fit === 'contain' ? 'contain' : 'cover'
      const boxes = eff.map(({ it }, idx) => {
        const r = Math.floor(idx / cols)
        const c = idx % cols
        const x = pad + c * (cellW + gap)
        const y = pad + r * (cellH + labelH + gap)
        return { id: it.id, x, y, w: cellW, h: cellH, fit, labelY: labelH ? y + cellH : 0 }
      })
      const rows = Math.ceil(eff.length / cols)
      const canvasW = pad * 2 + cols * cellW + (cols - 1) * gap
      const canvasH = pad * 2 + rows * (cellH + labelH) + Math.max(0, rows - 1) * gap
      return applyScale({ canvasW, canvasH, boxes })
    }

    // justified：等高行排（Google Photos 风格，保原始宽高比，每行左右对齐）
    let targetRowH = clamp(Math.round(num(opts.rowHeight, 360)), 80, 2000)
    let totalW = clamp(Math.round(num(opts.targetWidth, 1440)), 240, 8000)
    if (opts.sizeMode === 'auto') {
      targetRowH = clamp(Math.round(median(eff.map((x) => x.h))), 120, 2400)
      const avgAsp = clamp(eff.reduce((s, x) => s + x.w / x.h, 0) / eff.length, 0.5, 2.5)
      const perRow = clamp(Math.round(Math.sqrt(eff.length)), 2, 4)
      totalW = clamp(Math.round(targetRowH * avgAsp * perRow + gap * (perRow - 1) + pad * 2), 480, 8000)
    }
    const innerW = Math.max(100, totalW - pad * 2)
    const justifyLast = opts.lastRow === 'justify'

    const rows = []
    let cur = []
    let curAspect = 0
    for (const item of eff) {
      const asp = item.w / item.h
      cur.push({ item, asp })
      curAspect += asp
      const neededW = curAspect * targetRowH + gap * (cur.length - 1)
      if (neededW >= innerW) {
        rows.push({ items: cur, aspect: curAspect, full: true })
        cur = []
        curAspect = 0
      }
    }
    if (cur.length) rows.push({ items: cur, aspect: curAspect, full: justifyLast })

    let y = pad
    const boxes = []
    for (const row of rows) {
      const availW = innerW - gap * (row.items.length - 1)
      const h = row.full ? Math.max(40, Math.round(availW / row.aspect)) : targetRowH
      let x = pad
      row.items.forEach(({ item, asp }, idx) => {
        const isLastFull = row.full && idx === row.items.length - 1
        const w = isLastFull ? Math.max(1, pad + innerW - x) : Math.max(1, Math.round(h * asp))
        boxes.push({ id: item.it.id, x, y, w, h, fit: 'contain', labelY: labelH ? y + h : 0 })
        x += w + gap
      })
      y += h + labelH + gap
    }
    const canvasH = Math.max(pad * 2 + 1, y - gap + pad)
    return applyScale({ canvasW: totalW, canvasH, boxes })
  }

  /** 检查画布尺寸是否超过浏览器安全上限，返回缩放系数。 */
  function checkLimits(canvasW, canvasH, maxEdge = MAX_EDGE, maxPixels = MAX_PIXELS) {
    const w = Math.max(1, Math.round(num(canvasW, 1)))
    const h = Math.max(1, Math.round(num(canvasH, 1)))
    const pixels = w * h
    const edgeScale = Math.min(1, maxEdge / Math.max(w, h))
    const pxScale = pixels > maxPixels ? Math.sqrt(maxPixels / pixels) : 1
    const scale = Math.min(edgeScale, pxScale)
    if (scale >= 1) return { ok: true, scale: 1, reason: '' }
    const reason = Math.max(w, h) > maxEdge
      ? `画布单边（${Math.max(w, h)}px）超过浏览器安全上限（${maxEdge}px）`
      : `画布总像素（${Math.round(pixels / 1e6)}MP）超过安全上限（${Math.round(maxPixels / 1e6)}MP）`
    return { ok: false, scale, reason }
  }

  /** 将超高画布按最大页高切分为多个不截断图片（尽可能）的竖向分页。 */
  function sliceVerticalPages(layout, maxPageH = 8000) {
    const totalH = Math.max(1, Math.round(num(layout?.canvasH, 1)))
    const limit = clamp(Math.round(num(maxPageH, 8000)), 500, MAX_EDGE)
    if (totalH <= limit) return [{ y: 0, h: totalH }]
    const boxes = [...(layout?.boxes || [])].sort((a, b) => a.y - b.y)
    const pages = []
    let start = 0
    while (start < totalH) {
      let end = Math.min(totalH, start + limit)
      if (end < totalH) {
        // 找到跨过切线的第一张图，如果它的顶部在当前页内且超过 20% 高度，则把切线提前到它之前
        const cut = boxes.find((b) => b.y < end && b.y + b.h > end && b.y > start + limit * 0.2)
        if (cut) end = Math.max(start + 1, Math.floor(cut.y))
      }
      pages.push({ y: start, h: Math.max(1, end - start) })
      start = end
    }
    return pages
  }

  /** 自由画布拖动时的磁吸对齐计算：吸附到画布中心/边缘及其他图片边缘。 */
  function snapBox(moving, others, canvasW, canvasH, threshold = 8, opts = {}) {
    const allowX = opts.allowX !== false
    const allowY = opts.allowY !== false
    let x = moving.x
    let y = moving.y
    const w = moving.w
    const h = moving.h
    const guides = []

    const xTargets = [0, canvasW / 2, canvasW]
    const yTargets = [0, canvasH / 2, canvasH]
    for (const o of others || []) {
      if (o.id === moving.id) continue
      xTargets.push(o.x, o.x + o.w / 2, o.x + o.w)
      yTargets.push(o.y, o.y + o.h / 2, o.y + o.h)
    }

    if (allowX) {
      let bestDx = threshold + 1
      let bestGx = null
      for (const tx of xTargets) {
        for (const anchor of [x, x + w / 2, x + w]) {
          const d = tx - anchor
          if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(bestDx)) {
            bestDx = d
            bestGx = tx
          }
        }
      }
      if (bestGx !== null) {
        x += bestDx
        guides.push({ axis: 'x', pos: bestGx })
      }
    }

    if (allowY) {
      let bestDy = threshold + 1
      let bestGy = null
      for (const ty of yTargets) {
        for (const anchor of [y, y + h / 2, y + h]) {
          const d = ty - anchor
          if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(bestDy)) {
            bestDy = d
            bestGy = ty
          }
        }
      }
      if (bestGy !== null) {
        y += bestDy
        guides.push({ axis: 'y', pos: bestGy })
      }
    }

    return { x: Math.round(x), y: Math.round(y), guides }
  }

  /**
   * 约束方向移动：支持自由 / 仅左右（horizontal）/ 仅上下（vertical）/ 自定义角度（angle，0° 为水平向右，90° 为垂直向下）。
   */
  function constrainMove(dx, dy, mode = 'free', angleDeg = 0) {
    const rawX = num(dx, 0)
    const rawY = num(dy, 0)
    if (mode === 'horizontal') return { dx: rawX, dy: 0, dist: rawX }
    if (mode === 'vertical') return { dx: 0, dy: rawY, dist: rawY }
    if (mode === 'angle') {
      const rad = (num(angleDeg, 0) * Math.PI) / 180
      const ux = Math.cos(rad)
      const uy = Math.sin(rad)
      const proj = rawX * ux + rawY * uy
      return { dx: proj * ux, dy: proj * uy, dist: proj }
    }
    return { dx: rawX, dy: rawY, dist: Math.hypot(rawX, rawY) }
  }

  /** 自由模式下按住 Shift 时吸附到最近的 45° 方向（0°/45°/90°/135° 等）。 */
  function snapAngle45(dx, dy) {
    const rawX = num(dx, 0)
    const rawY = num(dy, 0)
    if (Math.abs(rawX) < 0.001 && Math.abs(rawY) < 0.001) return { dx: 0, dy: 0, angleDeg: 0 }
    const deg = (Math.atan2(rawY, rawX) * 180) / Math.PI
    const snapped = Math.round(deg / 45) * 45
    const r = constrainMove(rawX, rawY, 'angle', snapped)
    return { dx: r.dx, dy: r.dy, angleDeg: snapped }
  }

  /** 计算可见图层集合的最小外接矩形。 */
  function contentBounds(boxes, labelHeight = 0) {
    const list = (boxes || []).filter((b) => b && b.w > 0 && b.h > 0)
    if (!list.length) return null
    const lh = Math.max(0, num(labelHeight, 0))
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const b of list) {
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.w)
      maxY = Math.max(maxY, b.y + b.h + (b.labelY ? lh : 0))
    }
    return {
      minX: Math.round(minX),
      minY: Math.round(minY),
      maxX: Math.round(maxX),
      maxY: Math.round(maxY),
      width: Math.max(1, Math.round(maxX - minX)),
      height: Math.max(1, Math.round(maxY - minY)),
    }
  }

  /**
   * 检查画布与内容边界的贴合程度：
   * - hasOverflow: 有图层超出画布边缘（保存会被裁切）
   * - extraBlank: 画布相比内容外接框有多余大片留白或整体偏移
   */
  function inspectCanvasFit(layout, padding = 0, labelHeight = 0, blankTolerance = 16) {
    const pad = clamp(Math.round(num(padding, 0)), 0, 400)
    const cw = Math.max(1, Math.round(num(layout?.canvasW, 1)))
    const ch = Math.max(1, Math.round(num(layout?.canvasH, 1)))
    const bounds = contentBounds(layout?.boxes, labelHeight)
    if (!bounds) {
      return {
        empty: true,
        bounds: null,
        hasOverflow: false,
        extraBlank: false,
        needsFit: false,
        overflow: { left: 0, top: 0, right: 0, bottom: 0 },
        idealW: cw,
        idealH: ch,
        shiftX: 0,
        shiftY: 0,
      }
    }
    const overflow = {
      left: Math.max(0, -bounds.minX),
      top: Math.max(0, -bounds.minY),
      right: Math.max(0, bounds.maxX - cw),
      bottom: Math.max(0, bounds.maxY - ch),
    }
    const hasOverflow = overflow.left > 0 || overflow.top > 0 || overflow.right > 0 || overflow.bottom > 0
    const idealW = Math.max(1, bounds.width + pad * 2)
    const idealH = Math.max(1, bounds.height + pad * 2)
    const shiftX = pad - bounds.minX
    const shiftY = pad - bounds.minY
    const tol = Math.max(0, num(blankTolerance, 16))
    const extraBlank =
      !hasOverflow &&
      (Math.abs(cw - idealW) > tol || Math.abs(ch - idealH) > tol || Math.abs(shiftX) > tol || Math.abs(shiftY) > tol)
    return {
      empty: false,
      bounds,
      hasOverflow,
      extraBlank,
      needsFit: hasOverflow || extraBlank,
      overflow,
      idealW,
      idealH,
      shiftX,
      shiftY,
    }
  }

  /** 生成适应内容后的布局副本（不修改原对象）。 */
  function fitLayoutToContent(layout, padding = 0, labelHeight = 0) {
    const info = inspectCanvasFit(layout, padding, labelHeight)
    if (info.empty) return layout
    return {
      canvasW: info.idealW,
      canvasH: info.idealH,
      boxes: (layout.boxes || []).map((b) => ({
        ...b,
        x: Math.round(b.x + info.shiftX),
        y: Math.round(b.y + info.shiftY),
        labelY: b.labelY ? Math.round(b.labelY + info.shiftY) : 0,
      })),
    }
  }

  /** 将裁切矩形约束在 [0, maxW] × [0, maxH] 内，可选锁定宽高比。 */
  function clampCropRect(rect, maxW, maxH, minSize = 20, aspect = 0) {
    const mw = Math.max(1, num(maxW, 1))
    const mh = Math.max(1, num(maxH, 1))
    const minS = Math.min(minSize, mw, mh)
    let w = clamp(num(rect?.w, mw), minS, mw)
    let h = clamp(num(rect?.h, mh), minS, mh)
    if (aspect > 0) {
      if (w / h > aspect) w = h * aspect
      else h = w / aspect
      if (w > mw) {
        w = mw
        h = w / aspect
      }
      if (h > mh) {
        h = mh
        w = h * aspect
      }
      w = Math.max(1, w)
      h = Math.max(1, h)
    }
    const x = clamp(num(rect?.x, 0), 0, Math.max(0, mw - w))
    const y = clamp(num(rect?.y, 0), 0, Math.max(0, mh - h))
    return { x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) }
  }

  /**
   * 画布裁切矩形约束：允许向外扩展（x、y 可为负，x+w/y+h 可大于原画布），仅受最小边和 MAX_EDGE 限制。
   */
  function clampCanvasCropRect(rect, minSize = 24, aspect = 0, maxEdge = MAX_EDGE) {
    const cap = Math.max(minSize, Math.round(num(maxEdge, MAX_EDGE)))
    const minS = Math.max(1, Math.min(minSize, cap))
    let x = num(rect?.x, 0)
    let y = num(rect?.y, 0)
    let w = clamp(num(rect?.w, minS), minS, cap)
    let h = clamp(num(rect?.h, minS), minS, cap)
    if (aspect > 0) {
      const cx = x + w / 2
      const cy = y + h / 2
      if (w / h > aspect) h = w / aspect
      else w = h * aspect
      if (w > cap) {
        w = cap
        h = w / aspect
      }
      if (h > cap) {
        h = cap
        w = h * aspect
      }
      w = Math.max(1, w)
      h = Math.max(1, h)
      x = cx - w / 2
      y = cy - h / 2
    }
    return { x: Math.round(x), y: Math.round(y), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) }
  }

  /**
   * 画布裁切模式下的预览工作区边界：在当前画布四周留出可向外拖拽的留白区，并自动包住当前裁切框。
   */
  function cropWorkspaceBounds(canvasW, canvasH, cropRect, padRatio = 0.3) {
    const cw = Math.max(1, num(canvasW, 1))
    const ch = Math.max(1, num(canvasH, 1))
    const basePad = Math.round(Math.max(180, Math.min(1200, Math.max(cw, ch) * padRatio)))
    const extraPad = Math.round(Math.max(100, basePad * 0.45))
    let minX = -basePad
    let minY = -basePad
    let maxX = cw + basePad
    let maxY = ch + basePad
    if (cropRect) {
      minX = Math.min(minX, Math.round(cropRect.x) - extraPad)
      minY = Math.min(minY, Math.round(cropRect.y) - extraPad)
      maxX = Math.max(maxX, Math.round(cropRect.x + cropRect.w) + extraPad)
      maxY = Math.max(maxY, Math.round(cropRect.y + cropRect.h) + extraPad)
    }
    return {
      minX,
      minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    }
  }

  /** 计算图片在目标框内的绘制矩形（支持 contain/cover、局部缩放 zoom、焦点偏移 panX/panY ∈ [-1, 1]）。 */
  function imageDrawRect(imgW, imgH, boxW, boxH, fit = 'cover', zoom = 1, panX = 0, panY = 0) {
    const iw = Math.max(1, num(imgW, 1))
    const ih = Math.max(1, num(imgH, 1))
    const bw = Math.max(1, num(boxW, 1))
    const bh = Math.max(1, num(boxH, 1))
    const z = clamp(num(zoom, 1), 1, 4)
    const baseScale = fit === 'contain' ? Math.min(bw / iw, bh / ih) : Math.max(bw / iw, bh / ih)
    const dw = iw * baseScale * z
    const dh = ih * baseScale * z
    const extraX = Math.max(0, (dw - bw) / 2)
    const extraY = Math.max(0, (dh - bh) / 2)
    const dx = (bw - dw) / 2 + clamp(num(panX, 0), -1, 1) * extraX
    const dy = (bh - dh) / 2 + clamp(num(panY, 0), -1, 1) * extraY
    return { dx, dy, dw, dh }
  }

  globalThis.ccCollage = {
    MAX_EDGE,
    MAX_PIXELS,
    median,
    recommendLayout,
    normalizeCrop,
    isCropped,
    croppedSourceRect,
    effectiveSize,
    parseRatio,
    computeLayout,
    checkLimits,
    sliceVerticalPages,
    snapBox,
    constrainMove,
    snapAngle45,
    contentBounds,
    inspectCanvasFit,
    fitLayoutToContent,
    clampCropRect,
    clampCanvasCropRect,
    cropWorkspaceBounds,
    imageDrawRect,
  }
})()
