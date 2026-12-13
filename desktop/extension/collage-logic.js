// 页面媒体总览拼图工作台的纯排版与几何算法（不依赖 DOM / 浏览器 API，可单元测试）。
// 挂在 globalThis.ccCollage。
;(() => {
  if (globalThis.ccCollage) return

  const MAX_EDGE = 14000
  const MAX_PIXELS = 64_000_000

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback)

  const DEFAULT_FILTER = Object.freeze({
    preset: 'none',
    brightness: 100,
    contrast: 100,
    saturate: 100,
    sepia: 0,
    hue: 0,
    blur: 0,
  })

  const FILTER_PRESETS = Object.freeze({
    none: { label: '原图', brightness: 100, contrast: 100, saturate: 100, sepia: 0, hue: 0, blur: 0 },
    warm: { label: '胶片暖调', brightness: 104, contrast: 108, saturate: 112, sepia: 22, hue: -4, blur: 0 },
    bw: { label: '黑白经典', brightness: 102, contrast: 122, saturate: 0, sepia: 0, hue: 0, blur: 0 },
    vintage: { label: '复古褪色', brightness: 106, contrast: 90, saturate: 78, sepia: 36, hue: 0, blur: 0 },
    fresh: { label: '日系清新', brightness: 108, contrast: 96, saturate: 118, sepia: 6, hue: 6, blur: 0 },
    vivid: { label: '鲜明高反差', brightness: 102, contrast: 124, saturate: 135, sepia: 0, hue: 0, blur: 0 },
    cinema: { label: '冷调电影', brightness: 96, contrast: 118, saturate: 88, sepia: 8, hue: -14, blur: 0 },
    soft: { label: '柔光梦幻', brightness: 110, contrast: 92, saturate: 106, sepia: 10, hue: 0, blur: 0.6 },
  })

  const BG_GRADIENTS = Object.freeze([
    { id: 'iris', name: '极光紫蓝', c1: '#667eea', c2: '#c084fc', angle: 135 },
    { id: 'sunset', name: '落日珊瑚', c1: '#ff9a9e', c2: '#fad0c4', angle: 135 },
    { id: 'ocean', name: '深海极光', c1: '#0f2027', c2: '#2c5364', angle: 135 },
    { id: 'sky', name: '晴空蔚蓝', c1: '#38bdf8', c2: '#6366f1', angle: 135 },
    { id: 'lavender', name: '雾紫柔光', c1: '#a18cd1', c2: '#fbc2eb', angle: 135 },
    { id: 'mint', name: '青柠薄荷', c1: '#34d399', c2: '#60a5fa', angle: 135 },
    { id: 'obsidian', name: '暗夜曜石', c1: '#141e30', c2: '#243b55', angle: 160 },
    { id: 'cream', name: '暖白宣纸', c1: '#fdfcfb', c2: '#e2d1c3', angle: 180 },
  ])

  const MOCKUP_STYLES = Object.freeze(['none', 'macos', 'browser', 'phone'])

  const LINE_ENDPOINTS = Object.freeze([
    { id: 'none-none', label: '无端点', start: 'none', end: 'none' },
    { id: 'none-open', label: '开放箭头', start: 'none', end: 'open' },
    { id: 'dot-open', label: '圆点→开放箭头', start: 'dot', end: 'open' },
    { id: 'none-solid', label: '实心箭头', start: 'none', end: 'solid' },
    { id: 'dot-solid', label: '圆点→实心箭头', start: 'dot', end: 'solid' },
    { id: 'none-dot', label: '末端圆点', start: 'none', end: 'dot' },
    { id: 'dot-none', label: '起点圆点', start: 'dot', end: 'none' },
    { id: 'dot-dot', label: '双端圆点', start: 'dot', end: 'dot' },
    { id: 'open-open', label: '双向开放箭头', start: 'open', end: 'open' },
    { id: 'solid-solid', label: '双向实心箭头', start: 'solid', end: 'solid' },
  ])

  const LINE_DASHES = Object.freeze([
    { id: 'solid', label: '实线', arr: [] },
    { id: 'dashed', label: '虚线', arr: [12, 7] },
    { id: 'dashdot', label: '点划线', arr: [12, 5, 3, 5] },
    { id: 'dashdotdot', label: '双点划线', arr: [12, 4, 3, 4, 3, 4] },
    { id: 'dotted', label: '短点线', arr: [3, 5] },
  ])

  const BRACE_KINDS = Object.freeze(['{', '}', '(', ')', '[', ']'])

  const STAMP_CATEGORIES = Object.freeze([
    { id: 'all', label: '全部' },
    { id: 'seal', label: '印章' },
    { id: 'status', label: '状态' },
    { id: 'pointer', label: '指引' },
    { id: 'rating', label: '评分' },
    { id: 'ui', label: '标签' },
  ])

  const VECTOR_STAMPS = Object.freeze([
    // 审批印章 (seal)
    { id: 'seal-secret', cat: 'seal', label: '机密印章', text: '机密', kind: 'seal', color: '#ef4444' },
    { id: 'seal-draft', cat: 'seal', label: '草稿印章', text: 'DRAFT', kind: 'seal', color: '#6366f1' },
    { id: 'seal-ok', cat: 'seal', label: '已确认章', text: '已确认', kind: 'seal', color: '#10b981' },
    { id: 'seal-reject', cat: 'seal', label: '已驳回章', text: '已驳回', kind: 'seal', color: '#f43f5e' },
    { id: 'seal-review', cat: 'seal', label: '待审核章', text: '待审核', kind: 'seal', color: '#f59e0b' },
    { id: 'seal-top', cat: 'seal', label: '绝密印章', text: 'TOP SECRET', kind: 'seal', color: '#dc2626' },
    { id: 'seal-pass', cat: 'seal', label: '通过印章', text: 'APPROVED', kind: 'seal', color: '#059669' },
    { id: 'seal-hot', cat: 'seal', label: '推荐印章', text: '推荐', kind: 'seal', color: '#f97316' },
    // 状态徽标 (status)
    { id: 'check', cat: 'status', label: '对勾确认', icon: '✔', kind: 'circle', color: '#22c55e' },
    { id: 'cross', cat: 'status', label: '错误叉号', icon: '✘', kind: 'circle', color: '#ef4444' },
    { id: 'warn', cat: 'status', label: '重点警示', icon: '⚠', kind: 'symbol', color: '#f59e0b' },
    { id: 'question', cat: 'status', label: '疑问标记', icon: '?', kind: 'circle', color: '#3b82f6' },
    { id: 'ban', cat: 'status', label: '禁止通行', icon: '⊘', kind: 'circle', color: '#ef4444' },
    { id: 'lock', cat: 'status', label: '已锁定', icon: '🔒', kind: 'circle', color: '#64748b' },
    { id: 'info', cat: 'status', label: '信息提示', icon: 'i', kind: 'circle', color: '#0ea5e9' },
    { id: 'bolt', cat: 'status', label: '闪电加速', icon: '⚡', kind: 'symbol', color: '#eab308' },
    // 方向与强调 (pointer)
    { id: 'ptr-right', cat: 'pointer', label: '实心右指', icon: '➜', kind: 'symbol', color: '#38bdf8' },
    { id: 'ptr-down', cat: 'pointer', label: '实心下指', icon: '⬇', kind: 'symbol', color: '#38bdf8' },
    { id: 'target', cat: 'pointer', label: '聚焦靶心', icon: '◎', kind: 'circle', color: '#ec4899' },
    { id: 'spark', cat: 'pointer', label: '高光强调', icon: '✦', kind: 'symbol', color: '#a855f7' },
    { id: 'pin', cat: 'pointer', label: '坐标定位', icon: '⌖', kind: 'circle', color: '#ef4444' },
    { id: 'hand-right', cat: 'pointer', label: '手指指引', icon: '☞', kind: 'symbol', color: '#f97316' },
    // 评分与推荐 (rating)
    { id: 'star', cat: 'rating', label: '五星精选', icon: '★', kind: 'symbol', color: '#eab308' },
    { id: 'heart', cat: 'rating', label: '红心点赞', icon: '♥', kind: 'symbol', color: '#f43f5e' },
    { id: 'crown', cat: 'rating', label: '皇冠严选', icon: '♛', kind: 'symbol', color: '#f59e0b' },
    { id: 'ribbon-best', cat: 'rating', label: '最佳推荐', text: 'BEST', kind: 'ribbon', color: '#f59e0b' },
    { id: 'ribbon-no1', cat: 'rating', label: '冠军第一', text: 'NO.1', kind: 'ribbon', color: '#ef4444' },
    { id: 'pill-100', cat: 'rating', label: '满分百昏', text: '100%', kind: 'pill', color: '#10b981' },
    // 教学与 UI 标签 (ui)
    { id: 'pill-key', cat: 'ui', label: '核心重点', text: '核心重点', kind: 'pill', color: '#ef4444' },
    { id: 'pill-tip', cat: 'ui', label: '技巧提示', text: 'TIP', kind: 'pill', color: '#0ea5e9' },
    { id: 'pill-new', cat: 'ui', label: '全新上线', text: 'NEW', kind: 'pill', color: '#8b5cf6' },
    { id: 'pill-pro', cat: 'ui', label: '专业版标', text: 'PRO', kind: 'pill', color: '#f59e0b' },
    { id: 'pill-bug', cat: 'ui', label: '缺陷标记', text: 'BUG', kind: 'pill', color: '#dc2626' },
    { id: 'pill-todo', cat: 'ui', label: '待办标记', text: 'TODO', kind: 'pill', color: '#6366f1' },
  ])

  /** 规范化多图对比分屏的 N-1 条分割线位置数组（均分回退 + 最小间距约束）。 */
  function normalizeCompareSplits(count, splits, fallbackSplit = 0.5) {
    const n = clamp(Math.round(num(count, 2)), 2, 8)
    const need = n - 1
    if (Array.isArray(splits) && splits.length === need) {
      const cleaned = splits.map((v, i) => clamp(num(v, (i + 1) / n), 0.04, 0.96)).sort((a, b) => a - b)
      for (let i = 1; i < cleaned.length; i++) {
        if (cleaned[i] - cleaned[i - 1] < 0.04) cleaned[i] = Math.min(0.96, cleaned[i - 1] + 0.04)
      }
      return cleaned.map((v) => Math.round(v * 1000) / 1000)
    }
    if (need === 1) return [Math.round(clamp(num(fallbackSplit, 0.5), 0.05, 0.95) * 1000) / 1000]
    return Array.from({ length: need }, (_, i) => Math.round(((i + 1) / n) * 1000) / 1000)
  }

  const STYLE_PRESETS = Object.freeze([
    {
      id: 'cleanshot',
      name: 'CleanShot 极光紫',
      builtin: true,
      mockupStyle: 'macos',
      mockupPadding: 48,
      mockupRadius: 16,
      mockupShadow: 45,
      mockupBorder: true,
      bgType: 'gradient',
      bg: '#161922',
      bgGrad1: '#667eea',
      bgGrad2: '#c084fc',
      bgGradAngle: 135,
      padding: 20,
      gap: 12,
      radius: 12,
      frameStyle: 'none',
      imgShadow: 0,
    },
    {
      id: 'browser-dark',
      name: '暗夜浏览器',
      builtin: true,
      mockupStyle: 'browser',
      mockupPadding: 44,
      mockupRadius: 14,
      mockupShadow: 55,
      mockupBorder: true,
      bgType: 'gradient',
      bg: '#0f172a',
      bgGrad1: '#0f2027',
      bgGrad2: '#2c5364',
      bgGradAngle: 145,
      padding: 16,
      gap: 12,
      radius: 8,
      frameStyle: 'none',
      imgShadow: 0,
    },
    {
      id: 'editorial-white',
      name: '杂志极简白',
      builtin: true,
      mockupStyle: 'none',
      mockupPadding: 0,
      mockupRadius: 0,
      mockupShadow: 0,
      mockupBorder: false,
      bgType: 'solid',
      bg: '#ffffff',
      bgGrad1: '#fdfcfb',
      bgGrad2: '#e2d1c3',
      bgGradAngle: 180,
      padding: 28,
      gap: 14,
      radius: 8,
      frameStyle: 'none',
      imgShadow: 10,
    },
    {
      id: 'retro-film',
      name: '胶片复古风',
      builtin: true,
      mockupStyle: 'none',
      mockupPadding: 0,
      mockupRadius: 0,
      mockupShadow: 0,
      mockupBorder: false,
      bgType: 'solid',
      bg: '#0b0e14',
      bgGrad1: '#141e30',
      bgGrad2: '#243b55',
      bgGradAngle: 160,
      padding: 24,
      gap: 14,
      radius: 4,
      frameStyle: 'film',
      imgShadow: 0,
    },
  ])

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

  /** 考虑裁切与旋转角度后的有效宽高（90°/270° 精确交换，非直角按旋转外接矩形）。 */
  function effectiveSize(w, h, rot = 0, crop = null) {
    const src = crop ? croppedSourceRect(w, h, crop) : { sw: Math.max(1, num(w, 100)), sh: Math.max(1, num(h, 100)) }
    const sw = Math.max(1, src.sw)
    const sh = Math.max(1, src.sh)
    const normRot = ((num(rot, 0) % 360) + 360) % 360
    const nearRight = Math.abs(normRot - Math.round(normRot / 90) * 90) < 0.01
    if (nearRight) {
      const r = (Math.round(normRot / 90) * 90) % 360
      return r === 90 || r === 270 ? { w: sh, h: sw } : { w: sw, h: sh }
    }
    const rad = (normRot * Math.PI) / 180
    const c = Math.abs(Math.cos(rad))
    const s = Math.abs(Math.sin(rad))
    return {
      w: Math.max(1, Math.round(sw * c + sh * s)),
      h: Math.max(1, Math.round(sw * s + sh * c)),
    }
  }

  /** 归一化滤镜参数对象。 */
  function normalizeFilter(f) {
    if (!f || typeof f !== 'object') return { ...DEFAULT_FILTER }
    const preset = typeof f.preset === 'string' && FILTER_PRESETS[f.preset] ? f.preset : 'none'
    return {
      preset,
      brightness: clamp(Math.round(num(f.brightness, 100)), 20, 220),
      contrast: clamp(Math.round(num(f.contrast, 100)), 20, 220),
      saturate: clamp(Math.round(num(f.saturate, 100)), 0, 250),
      sepia: clamp(Math.round(num(f.sepia, 0)), 0, 100),
      hue: clamp(Math.round(num(f.hue, 0)), -180, 180),
      blur: clamp(Math.round(num(f.blur, 0) * 10) / 10, 0, 20),
    }
  }

  /** 判断滤镜是否为默认无修改状态。 */
  function isDefaultFilter(f) {
    const n = normalizeFilter(f)
    return n.brightness === 100 && n.contrast === 100 && n.saturate === 100 && n.sepia === 0 && n.hue === 0 && n.blur === 0
  }

  /** 将滤镜对象拼装为 Canvas ctx.filter 字符串。 */
  function buildFilterString(f) {
    const n = normalizeFilter(f)
    const parts = []
    if (n.brightness !== 100) parts.push(`brightness(${n.brightness}%)`)
    if (n.contrast !== 100) parts.push(`contrast(${n.contrast}%)`)
    if (n.saturate !== 100) parts.push(`saturate(${n.saturate}%)`)
    if (n.sepia > 0) parts.push(`sepia(${n.sepia}%)`)
    if (n.hue !== 0) parts.push(`hue-rotate(${n.hue}deg)`)
    if (n.blur > 0) parts.push(`blur(${n.blur}px)`)
    return parts.length ? parts.join(' ') : 'none'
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

  /** 规范化字幕拼接截取比例（0.08 ~ 0.65）。 */
  function clampSubtitleKeep(ratio) {
    return clamp(num(ratio, 0.22), 0.08, 0.65)
  }

  /**
   * 计算自动排版 / 对比模式布局。
   * items: [{ id, w, h, rot, crop, visible, subKeep }]
   * opts: {
   *   mode: 'vertical'|'horizontal'|'grid'|'justified'|'masonry'|'magazine'|'polaroid'|'subtitle'|'compare',
   *   padding, gap, widthBase, targetWidth, heightBase, targetHeight, cols, cellRatio, fit,
   *   rowHeight, lastRow, labelHeight, headerHeight, footerHeight,
   *   magazineTpl, polaroidTilt, subtitleKeep, subtitleEdge, compareStyle, compareSplit
   * }
   */
  function computeLayout(items, opts = {}) {
    const list = (items || []).filter((x) => x && x.w > 0 && x.h > 0 && x.visible !== false)
    const pad = clamp(Math.round(num(opts.padding, 16)), 0, 400)
    const gap = clamp(Math.round(num(opts.gap, 12)), 0, 400)
    const labelH = Math.max(0, Math.round(num(opts.labelHeight, 0)))
    const headerH = Math.max(0, Math.round(num(opts.headerHeight, 0)))
    const footerH = Math.max(0, Math.round(num(opts.footerHeight, 0)))
    const mode = opts.mode || 'vertical'

    if (!list.length) return { canvasW: pad * 2 || 400, canvasH: pad * 2 + headerH + footerH || 300, boxes: [], headerH, footerH }

    const scale = clamp(num(opts.scale, 1), 0.25, 1)
    const noUpscale = Boolean(opts.noUpscale)
    const eff = list.map((it) => ({ it, ...effectiveSize(it.w, it.h, it.rot, it.crop) }))

    const finish = (res) => {
      // 注入页眉页脚纵向偏移
      const shiftedBoxes = headerH
        ? res.boxes.map((b) => ({
            ...b,
            y: b.y + headerH,
            labelY: b.labelY ? b.labelY + headerH : 0,
          }))
        : res.boxes
      const baseRes = {
        ...res,
        canvasH: res.canvasH + headerH + footerH,
        boxes: shiftedBoxes,
        headerH,
        footerH,
      }
      if (scale >= 0.999) return baseRes
      return {
        ...baseRes,
        canvasW: Math.max(1, Math.round(baseRes.canvasW * scale)),
        canvasH: Math.max(1, Math.round(baseRes.canvasH * scale)),
        headerH: Math.round(headerH * scale),
        footerH: Math.round(footerH * scale),
        boxes: baseRes.boxes.map((b) => ({
          ...b,
          x: Math.round(b.x * scale),
          y: Math.round(b.y * scale),
          w: Math.max(1, Math.round(b.w * scale)),
          h: Math.max(1, Math.round(b.h * scale)),
          labelY: b.labelY ? Math.round(b.labelY * scale) : 0,
          framePad: b.framePad ? Math.max(2, Math.round(b.framePad * scale)) : undefined,
          frameBottom: b.frameBottom ? Math.max(8, Math.round(b.frameBottom * scale)) : undefined,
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
      return finish({ canvasW: colW + pad * 2, canvasH, boxes })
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
      return finish({ canvasW, canvasH: rowH + labelH + pad * 2, boxes })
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
      return finish({ canvasW, canvasH, boxes })
    }

    if (mode === 'masonry') {
      // 瀑布流：等宽多列，每次将新图放入当前最矮的列
      const cols = clamp(Math.round(num(opts.cols, Math.min(3, list.length))), 1, 8)
      let totalW = clamp(Math.round(num(opts.targetWidth, 1440)), 240, 8000)
      if (opts.sizeMode === 'auto') {
        const medW = clamp(Math.round(median(eff.map((x) => x.w))), 200, 1200)
        totalW = clamp(pad * 2 + cols * medW + (cols - 1) * gap, 480, 8000)
      }
      const colW = Math.max(40, Math.floor((totalW - pad * 2 - gap * (cols - 1)) / cols))
      const colY = new Array(cols).fill(pad)
      const boxes = []
      for (const { it, w, h } of eff) {
        let minCol = 0
        for (let c = 1; c < cols; c++) {
          if (colY[c] < colY[minCol]) minCol = c
        }
        const bh = Math.max(24, Math.round((h * colW) / w))
        const x = pad + minCol * (colW + gap)
        const y = colY[minCol]
        boxes.push({ id: it.id, x, y, w: colW, h: bh, fit: 'contain', labelY: labelH ? y + bh : 0 })
        colY[minCol] = y + bh + labelH + gap
      }
      const maxColY = Math.max(...colY)
      const canvasH = Math.max(pad * 2 + 1, maxColY - gap + pad)
      const actualW = pad * 2 + cols * colW + (cols - 1) * gap
      return finish({ canvasW: actualW, canvasH, boxes })
    }

    if (mode === 'magazine') {
      // 杂志拼版模板：hero-left（左主右副）/ hero-top（上主下副）/ triptych（三联画）/ feature-grid（黄金焦点）
      const tpl = opts.magazineTpl || 'hero-left'
      const totalW =
        opts.sizeMode === 'auto'
          ? clamp(Math.round(Math.max(1200, Math.min(2400, median(eff.map((x) => x.w)) * 1.8))), 600, 4000)
          : clamp(Math.round(num(opts.targetWidth, 1440)), 360, 8000)
      const innerW = Math.max(120, totalW - pad * 2)
      const fit = opts.fit === 'contain' ? 'contain' : 'cover'
      const boxes = []

      if (eff.length === 1) {
        const bh = Math.max(120, Math.round((eff[0].h * innerW) / eff[0].w))
        boxes.push({ id: eff[0].it.id, x: pad, y: pad, w: innerW, h: bh, fit, labelY: labelH ? pad + bh : 0 })
        return finish({ canvasW: totalW, canvasH: pad * 2 + bh + labelH, boxes })
      }

      if (tpl === 'hero-left') {
        const heroW = Math.round((innerW - gap) * 0.62)
        const sideW = Math.max(40, innerW - gap - heroW)
        const sideItems = eff.slice(1, 4)
        const extraItems = eff.slice(4)
        const heroH = Math.max(240, Math.round(innerW * 0.62))
        boxes.push({ id: eff[0].it.id, x: pad, y: pad, w: heroW, h: heroH, fit, labelY: labelH ? pad + heroH : 0 })
        const sc = sideItems.length
        const sideEachH = Math.max(40, Math.floor((heroH - gap * (sc - 1)) / sc))
        sideItems.forEach(({ it }, idx) => {
          const y = pad + idx * (sideEachH + gap)
          const h = idx === sc - 1 ? Math.max(40, pad + heroH - y) : sideEachH
          boxes.push({ id: it.id, x: pad + heroW + gap, y, w: sideW, h, fit, labelY: labelH ? y + h : 0 })
        })
        let curY = pad + heroH + labelH + gap
        if (extraItems.length) {
          const cols = Math.min(3, extraItems.length)
          const cw = Math.max(40, Math.floor((innerW - gap * (cols - 1)) / cols))
          const ch = Math.max(80, Math.round(cw * 0.75))
          extraItems.forEach(({ it }, idx) => {
            const r = Math.floor(idx / cols)
            const c = idx % cols
            const x = pad + c * (cw + gap)
            const y = curY + r * (ch + labelH + gap)
            boxes.push({ id: it.id, x, y, w: cw, h: ch, fit, labelY: labelH ? y + ch : 0 })
          })
          const rows = Math.ceil(extraItems.length / cols)
          curY += rows * (ch + labelH + gap)
        }
        return finish({ canvasW: totalW, canvasH: Math.max(pad * 2 + 1, curY - gap + pad), boxes })
      }

      if (tpl === 'triptych') {
        // 电影三联画 / 宽幅画册：顶部两张或三张对称，下方大图或均分
        const cols = Math.min(3, eff.length)
        const topW = Math.max(40, Math.floor((innerW - gap * (cols - 1)) / cols))
        const topH = Math.max(120, Math.round(topW * 1.25))
        eff.slice(0, cols).forEach(({ it }, i) => {
          const x = pad + i * (topW + gap)
          boxes.push({ id: it.id, x, y: pad, w: topW, h: topH, fit, labelY: labelH ? pad + topH : 0 })
        })
        let curY = pad + topH + labelH + gap
        const rest = eff.slice(cols)
        if (rest.length) {
          const rCols = Math.min(2, rest.length)
          const rw = Math.max(40, Math.floor((innerW - gap * (rCols - 1)) / rCols))
          const rh = Math.max(100, Math.round(rw * 0.65))
          rest.forEach(({ it }, idx) => {
            const r = Math.floor(idx / rCols)
            const c = idx % rCols
            const x = pad + c * (rw + gap)
            const y = curY + r * (rh + labelH + gap)
            boxes.push({ id: it.id, x, y, w: rw, h: rh, fit, labelY: labelH ? y + rh : 0 })
          })
          curY += Math.ceil(rest.length / rCols) * (rh + labelH + gap)
        }
        return finish({ canvasW: totalW, canvasH: Math.max(pad * 2 + 1, curY - gap + pad), boxes })
      }

      if (tpl === 'feature-grid') {
        // 黄金焦点网格：每 3 张一组，交替左大右二 / 左二右大
        let curY = pad
        for (let i = 0; i < eff.length; i += 3) {
          const chunk = eff.slice(i, i + 3)
          const groupIdx = Math.floor(i / 3)
          if (chunk.length === 1) {
            const h = Math.max(160, Math.round(innerW * 0.56))
            boxes.push({ id: chunk[0].it.id, x: pad, y: curY, w: innerW, h, fit, labelY: labelH ? curY + h : 0 })
            curY += h + labelH + gap
          } else if (chunk.length === 2) {
            const w1 = Math.round((innerW - gap) * (groupIdx % 2 === 0 ? 0.58 : 0.42))
            const w2 = Math.max(40, innerW - gap - w1)
            const h = Math.max(160, Math.round(innerW * 0.46))
            boxes.push({ id: chunk[0].it.id, x: pad, y: curY, w: w1, h, fit, labelY: labelH ? curY + h : 0 })
            boxes.push({ id: chunk[1].it.id, x: pad + w1 + gap, y: curY, w: w2, h, fit, labelY: labelH ? curY + h : 0 })
            curY += h + labelH + gap
          } else {
            const bigW = Math.round((innerW - gap) * 0.6)
            const smW = Math.max(40, innerW - gap - bigW)
            const bigH = Math.max(220, Math.round(innerW * 0.58))
            const smH = Math.max(40, Math.floor((bigH - gap) / 2))
            const smH2 = Math.max(40, bigH - gap - smH)
            if (groupIdx % 2 === 0) {
              boxes.push({ id: chunk[0].it.id, x: pad, y: curY, w: bigW, h: bigH, fit, labelY: labelH ? curY + bigH : 0 })
              boxes.push({ id: chunk[1].it.id, x: pad + bigW + gap, y: curY, w: smW, h: smH, fit, labelY: labelH ? curY + smH : 0 })
              boxes.push({ id: chunk[2].it.id, x: pad + bigW + gap, y: curY + smH + gap, w: smW, h: smH2, fit, labelY: labelH ? curY + bigH : 0 })
            } else {
              boxes.push({ id: chunk[0].it.id, x: pad, y: curY, w: smW, h: smH, fit, labelY: labelH ? curY + smH : 0 })
              boxes.push({ id: chunk[1].it.id, x: pad, y: curY + smH + gap, w: smW, h: smH2, fit, labelY: labelH ? curY + bigH : 0 })
              boxes.push({ id: chunk[2].it.id, x: pad + smW + gap, y: curY, w: bigW, h: bigH, fit, labelY: labelH ? curY + bigH : 0 })
            }
            curY += bigH + labelH + gap
          }
        }
        return finish({ canvasW: totalW, canvasH: Math.max(pad * 2 + 1, curY - gap + pad), boxes })
      }

      // 默认 hero-top：上方通栏大图 + 下方均匀网格
      const heroH = Math.max(200, Math.round(innerW * 0.56))
      boxes.push({ id: eff[0].it.id, x: pad, y: pad, w: innerW, h: heroH, fit, labelY: labelH ? pad + heroH : 0 })
      const rest = eff.slice(1)
      const cols = Math.min(3, rest.length)
      const cw = Math.max(40, Math.floor((innerW - gap * (cols - 1)) / cols))
      const ch = Math.max(80, Math.round(cw * 0.85))
      let curY = pad + heroH + labelH + gap
      rest.forEach(({ it }, idx) => {
        const r = Math.floor(idx / cols)
        const c = idx % cols
        const x = pad + c * (cw + gap)
        const y = curY + r * (ch + labelH + gap)
        boxes.push({ id: it.id, x, y, w: cw, h: ch, fit, labelY: labelH ? y + ch : 0 })
      })
      const rows = Math.ceil(rest.length / cols)
      curY += rows * (ch + labelH + gap)
      return finish({ canvasW: totalW, canvasH: Math.max(pad * 2 + 1, curY - gap + pad), boxes })
    }

    if (mode === 'polaroid') {
      // 拍立得相纸画廊：带经典白边 + 宽底边 + 轻微错落角度
      const cols = clamp(Math.round(num(opts.cols, Math.min(3, list.length))), 1, 6)
      const tiltMax = clamp(num(opts.polaroidTilt, 3), 0, 12)
      const totalW =
        opts.sizeMode === 'auto'
          ? clamp(pad * 2 + cols * 420 + (cols - 1) * Math.max(gap, 24), 560, 4000)
          : clamp(Math.round(num(opts.targetWidth, 1440)), 360, 8000)
      const cardGap = Math.max(gap, 20)
      const outerPad = Math.max(pad, 28)
      const cardW = Math.max(120, Math.floor((totalW - outerPad * 2 - cardGap * (cols - 1)) / cols))
      const framePad = Math.max(10, Math.round(cardW * 0.055))
      const frameBottom = Math.max(36, Math.round(cardW * 0.19))
      const photoW = Math.max(40, cardW - framePad * 2)
      const fixedRatio = parseRatio(opts.cellRatio) || 1
      const photoH = Math.max(40, Math.round(photoW / clamp(fixedRatio, 0.4, 2.5)))
      const cardH = framePad + photoH + frameBottom
      const fit = opts.fit === 'contain' ? 'contain' : 'cover'

      const boxes = eff.map(({ it }, idx) => {
        const r = Math.floor(idx / cols)
        const c = idx % cols
        const cx = outerPad + c * (cardW + cardGap)
        const cy = outerPad + r * (cardH + cardGap)
        // 确定性伪随机倾角，视觉自然且单元测试稳定
        const seed = ((idx * 37 + 13) % 11) / 5 - 1 // [-1, 1]
        const tiltDeg = Math.round(seed * tiltMax * 10) / 10
        return {
          id: it.id,
          x: cx + framePad,
          y: cy + framePad,
          w: photoW,
          h: photoH,
          fit,
          polaroid: true,
          framePad,
          frameBottom,
          tiltDeg,
          labelY: cy + framePad + photoH,
        }
      })
      const rows = Math.ceil(eff.length / cols)
      const canvasW = outerPad * 2 + cols * cardW + (cols - 1) * cardGap
      const canvasH = outerPad * 2 + rows * cardH + Math.max(0, rows - 1) * cardGap
      return finish({ canvasW, canvasH, boxes })
    }

    if (mode === 'subtitle') {
      // 电影台词 / 字幕拼接模式：第 1 张完整显示，后续每张仅截取底部（或顶部）字幕条无缝拼接
      const keepDefault = clampSubtitleKeep(opts.subtitleKeep)
      const edge = opts.subtitleEdge === 'top' ? 'top' : 'bottom'
      const base = opts.widthBase || (opts.sizeMode === 'auto' ? 'original' : 'custom')
      let colW = clamp(Math.round(num(opts.targetWidth, 1280)), 240, 8000)
      if (base === 'original' || base === 'max') colW = Math.max(...eff.map((x) => x.w))
      else if (base === 'min') colW = Math.min(...eff.map((x) => x.w))
      else if (base === 'median') colW = Math.max(240, Math.round(median(eff.map((x) => x.w))))

      let y = pad
      const boxes = eff.map(({ it, w, h }, idx) => {
        const bw = colW
        const fullH = Math.max(1, Math.round((h * bw) / w))
        if (idx === 0) {
          const box = { id: it.id, x: pad, y, w: bw, h: fullH, fit: 'contain', labelY: 0 }
          y += fullH + gap
          return box
        }
        const keep = clampSubtitleKeep(it.subKeep ?? keepDefault)
        const stripH = Math.max(16, Math.round(fullH * keep))
        const subCrop = edge === 'top' ? { y: 0, h: keep } : { y: 1 - keep, h: keep }
        const box = { id: it.id, x: pad, y, w: bw, h: stripH, fit: 'cover', subCrop, labelY: 0 }
        y += stripH + gap
        return box
      })
      const canvasH = Math.max(pad * 2 + 1, y - gap + pad)
      return finish({ canvasW: colW + pad * 2, canvasH, boxes })
    }

    if (mode === 'compare') {
      // 多图对比分屏模式（支持自定义 2~8 张或全部，支持多段拉帘 / 斜切 / 并排 / 同步网格）
      const style = opts.compareStyle || 'split-h' // 'split-h' | 'split-v' | 'diagonal' | 'side-by-side' | 'grid-sync'
      const reqCount = opts.compareCount === 'all' ? eff.length : clamp(Math.round(num(opts.compareCount, 2)), 2, 8)
      const count = Math.max(1, Math.min(eff.length, reqCount))
      const slice = eff.slice(0, count)
      const first = slice[0]
      const splits = count >= 2 ? normalizeCompareSplits(count, opts.compareSplits, opts.compareSplit) : [0.5]
      const primarySplit = splits[0] ?? 0.5
      const totalW =
        opts.sizeMode === 'auto'
          ? clamp(Math.max(...slice.map((x) => x.w)) + pad * 2, 400, 4000)
          : clamp(Math.round(num(opts.targetWidth, 1440)), 360, 8000)
      const innerW = Math.max(80, totalW - pad * 2)

      if (style === 'side-by-side' || style === 'grid-sync') {
        const cols = style === 'side-by-side' ? Math.max(1, count) : count <= 2 ? count : count <= 3 ? 3 : count <= 4 ? 2 : count <= 6 ? 3 : 4
        const rows = Math.ceil(count / cols)
        const cellW = Math.max(60, Math.floor((innerW - gap * (cols - 1)) / cols))
        const ratio = parseRatio(opts.cellRatio) || clamp(first.w / first.h, 0.35, 3)
        const cellH = Math.max(60, Math.round(cellW / ratio))
        const fit = opts.fit === 'contain' ? 'contain' : 'cover'
        const boxes = slice.map(({ it }, idx) => {
          const r = Math.floor(idx / cols)
          const c = idx % cols
          const x = pad + c * (cellW + gap)
          const y = pad + r * (cellH + gap)
          return {
            id: it.id,
            x,
            y,
            w: cellW,
            h: cellH,
            fit,
            compareIndex: idx,
            compareRole: idx === 0 ? 'before' : idx === 1 ? 'after' : `item-${idx + 1}`,
            labelY: labelH ? y + cellH : 0,
          }
        })
        const canvasW = pad * 2 + cols * cellW + Math.max(0, cols - 1) * gap
        const canvasH = pad * 2 + rows * cellH + Math.max(0, rows - 1) * gap + rows * labelH
        return finish({
          canvasW,
          canvasH,
          boxes,
          compare: { style, split: primarySplit, splits, count, cols, rows, x: pad, y: pad, w: innerW, h: canvasH - pad * 2 },
        })
      }

      const ratio = parseRatio(opts.cellRatio) || clamp(first.w / first.h, 0.35, 3)
      const innerH = Math.max(80, Math.round(innerW / ratio))
      const boxes = slice.map(({ it }, idx) => ({
        id: it.id,
        x: pad,
        y: pad,
        w: innerW,
        h: innerH,
        fit: 'cover',
        compareIndex: idx,
        compareRole: idx === 0 ? 'before' : idx === 1 ? 'after' : `item-${idx + 1}`,
        labelY: 0,
      }))
      return finish({
        canvasW: innerW + pad * 2,
        canvasH: innerH + pad * 2,
        boxes,
        compare: { style, split: primarySplit, splits, count, x: pad, y: pad, w: innerW, h: innerH },
      })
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
    return finish({ canvasW: totalW, canvasH, boxes })
  }

  /** 多选图层对齐：返回 [{ id, x, y }] 更新列表。 */
  function alignBoxes(boxes, ids, type) {
    const idSet = new Set(ids || [])
    const sel = (boxes || []).filter((b) => idSet.has(b.id))
    if (sel.length < 2) return []
    const minX = Math.min(...sel.map((b) => b.x))
    const maxX = Math.max(...sel.map((b) => b.x + b.w))
    const minY = Math.min(...sel.map((b) => b.y))
    const maxY = Math.max(...sel.map((b) => b.y + b.h))
    const midX = (minX + maxX) / 2
    const midY = (minY + maxY) / 2
    return sel.map((b) => {
      let x = b.x
      let y = b.y
      if (type === 'left') x = minX
      else if (type === 'right') x = maxX - b.w
      else if (type === 'centerX') x = midX - b.w / 2
      else if (type === 'top') y = minY
      else if (type === 'bottom') y = maxY - b.h
      else if (type === 'centerY') y = midY - b.h / 2
      return { id: b.id, x: Math.round(x), y: Math.round(y) }
    })
  }

  /** 多选图层等距分布（至少 3 个图层）：axis = 'horizontal' | 'vertical'。 */
  function distributeBoxes(boxes, ids, axis = 'horizontal') {
    const idSet = new Set(ids || [])
    const sel = (boxes || []).filter((b) => idSet.has(b.id))
    if (sel.length < 3) return []
    if (axis === 'vertical') {
      const sorted = [...sel].sort((a, b) => a.y - b.y)
      const first = sorted[0]
      const last = sorted[sorted.length - 1]
      const totalSpan = last.y + last.h - first.y
      const sumH = sorted.reduce((s, b) => s + b.h, 0)
      const gap = (totalSpan - sumH) / (sorted.length - 1)
      let curY = first.y
      return sorted.map((b, idx) => {
        const y = idx === 0 ? first.y : idx === sorted.length - 1 ? last.y : Math.round(curY)
        curY += b.h + gap
        return { id: b.id, x: Math.round(b.x), y }
      })
    }
    const sorted = [...sel].sort((a, b) => a.x - b.x)
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    const totalSpan = last.x + last.w - first.x
    const sumW = sorted.reduce((s, b) => s + b.w, 0)
    const gap = (totalSpan - sumW) / (sorted.length - 1)
    let curX = first.x
    return sorted.map((b, idx) => {
      const x = idx === 0 ? first.x : idx === sorted.length - 1 ? last.x : Math.round(curX)
      curX += b.w + gap
      return { id: b.id, x, y: Math.round(b.y) }
    })
  }

  /** 多选图层统一尺寸（按第一个选中项或均值）：dim = 'width' | 'height' | 'both'。 */
  function matchBoxSize(boxes, ids, dim = 'width') {
    const idSet = new Set(ids || [])
    const sel = (boxes || []).filter((b) => idSet.has(b.id))
    if (sel.length < 2) return []
    const ref = sel[0]
    return sel.map((b) => {
      const aspect = b.w / Math.max(1, b.h)
      let w = b.w
      let h = b.h
      if (dim === 'width') {
        w = ref.w
        h = Math.max(24, Math.round(w / aspect))
      } else if (dim === 'height') {
        h = ref.h
        w = Math.max(24, Math.round(h * aspect))
      } else {
        w = ref.w
        h = ref.h
      }
      return { id: b.id, w: Math.round(w), h: Math.round(h) }
    })
  }

  /** 计算水印绘制坐标列表（支持平铺 tile 或角落/居中）。 */
  function computeWatermarkPositions(canvasW, canvasH, opts = {}) {
    const cw = Math.max(1, num(canvasW, 100))
    const ch = Math.max(1, num(canvasH, 100))
    const mode = opts.mode || 'tile'
    const margin = clamp(Math.round(num(opts.margin, 32)), 8, 200)
    if (mode === 'tl') return [{ x: margin, y: margin, align: 'left', baseline: 'top' }]
    if (mode === 'tr') return [{ x: cw - margin, y: margin, align: 'right', baseline: 'top' }]
    if (mode === 'bl') return [{ x: margin, y: ch - margin, align: 'left', baseline: 'bottom' }]
    if (mode === 'br') return [{ x: cw - margin, y: ch - margin, align: 'right', baseline: 'bottom' }]
    if (mode === 'center') return [{ x: cw / 2, y: ch / 2, align: 'center', baseline: 'middle' }]
    // tile 平铺
    const stepX = clamp(Math.round(num(opts.stepX, 260)), 80, 1200)
    const stepY = clamp(Math.round(num(opts.stepY, 180)), 60, 1200)
    const pts = []
    let row = 0
    for (let y = -stepY; y <= ch + stepY; y += stepY) {
      const offsetX = (row % 2) * (stepX / 2)
      for (let x = -stepX + offsetX; x <= cw + stepX; x += stepX) {
        pts.push({ x: Math.round(x), y: Math.round(y), align: 'center', baseline: 'middle' })
      }
      row++
    }
    return pts
  }

  /** 标注对象外接框计算（用于命中检测、选中框绘制与拖拽）。 */
  function annotationBounds(a) {
    if (!a) return { x: 0, y: 0, w: 0, h: 0 }
    if ((a.type === 'brush' || a.type === 'highlighter' || a.type === 'mosaicBrush' || a.type === 'magicEraser' || a.type === 'polyline' || a.type === 'blueprint') && Array.isArray(a.points) && a.points.length) {
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const p of a.points) {
        minX = Math.min(minX, p.x)
        minY = Math.min(minY, p.y)
        maxX = Math.max(maxX, p.x)
        maxY = Math.max(maxY, p.y)
      }
      const pad = a.type === 'magicEraser' ? Math.max(8, Math.ceil(num(a.strokeWidth, 24) / 2) + 4) : Math.max(4, num(a.strokeWidth, 4))
      return { x: minX - pad, y: minY - pad, w: Math.max(8, maxX - minX + pad * 2), h: Math.max(8, maxY - minY + pad * 2) }
    }
    if (a.type === 'pen' && Array.isArray(a.nodes) && a.nodes.length) {
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const n of a.nodes) {
        minX = Math.min(minX, n.x, num(n.inX, n.x), num(n.outX, n.x))
        minY = Math.min(minY, n.y, num(n.inY, n.y), num(n.outY, n.y))
        maxX = Math.max(maxX, n.x, num(n.inX, n.x), num(n.outX, n.x))
        maxY = Math.max(maxY, n.y, num(n.inY, n.y), num(n.outY, n.y))
      }
      const pad = Math.max(6, num(a.strokeWidth, 4))
      return { x: minX - pad, y: minY - pad, w: Math.max(12, maxX - minX + pad * 2), h: Math.max(12, maxY - minY + pad * 2) }
    }
    if (a.type === 'curveArrow') {
      const xs = [num(a.x, 0), num(a.cx, (num(a.x, 0) + num(a.x2, 0)) / 2), num(a.x2, 0)]
      const ys = [num(a.y, 0), num(a.cy, (num(a.y, 0) + num(a.y2, 0)) / 2), num(a.y2, 0)]
      const pad = Math.max(10, num(a.strokeWidth, 4) * 2)
      const minX = Math.min(...xs) - pad
      const minY = Math.min(...ys) - pad
      return { x: minX, y: minY, w: Math.max(16, Math.max(...xs) + pad - minX), h: Math.max(16, Math.max(...ys) + pad - minY) }
    }
    if (a.type === 'stamp') {
      const sz = Math.max(24, num(a.size, 64))
      return { x: num(a.x, 0) - sz / 2, y: num(a.y, 0) - sz / 2, w: sz, h: sz }
    }
    if (a.type === 'line' || a.type === 'arrow' || a.type === 'doubleArrow' || a.type === 'measure' || a.type === 'brace') {
      const x1 = num(a.x, 0)
      const y1 = num(a.y, 0)
      const x2 = num(a.x2, x1)
      const y2 = num(a.y2, y1)
      const pad = Math.max(6, num(a.strokeWidth, 4) * 1.5)
      return {
        x: Math.min(x1, x2) - pad,
        y: Math.min(y1, y2) - pad,
        w: Math.max(12, Math.abs(x2 - x1) + pad * 2),
        h: Math.max(12, Math.abs(y2 - y1) + pad * 2),
      }
    }
    if (a.type === 'badge') {
      const r = Math.max(12, num(a.size, 42))
      return { x: num(a.x, 0) - r, y: num(a.y, 0) - r, w: r * 2, h: r * 2 }
    }
    if (a.type === 'loupe') {
      const r = Math.max(28, num(a.r, 72))
      return { x: num(a.x, 0) - r, y: num(a.y, 0) - r, w: r * 2, h: r * 2 }
    }
    if (a.type === 'text' || a.type === 'callout') {
      const mw = num(a.w, 0)
      const mh = num(a.h, 0)
      if (mw > 0 && mh > 0) {
        return { x: num(a.x, 0), y: num(a.y, 0), w: mw, h: mh }
      }
      const fs = Math.max(10, num(a.fontSize, 12))
      const raw = String(a.text || '文本').replace(/\r\n/g, '\n').replace(/\n+$/, '')
      const lines = raw ? raw.split('\n') : ['文本']
      const maxUnits = Math.max(1, ...lines.map((l) => [...l].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 1 : 0.56), 0)))
      const padX = Math.max(4, Math.round(fs * 0.24))
      const padY = Math.max(3, Math.round(fs * 0.18))
      const lineH = Math.round(fs * clamp(num(a.lineHeight, 1.32), 1.0, 2.4))
      const estW = Math.max(20, Math.round(maxUnits * fs + padX * 2))
      const estH = Math.max(16, Math.round((lines.length - 1) * lineH + fs + padY * 2))
      return { x: num(a.x, 0), y: num(a.y, 0), w: estW, h: estH }
    }
    if (a.type === 'keycap') {
      const mw = num(a.w, 0)
      const mh = num(a.h, 0)
      if (mw > 0 && mh > 0) return { x: num(a.x, 0), y: num(a.y, 0), w: mw, h: mh }
      const fs = Math.max(12, num(a.fontSize, 20))
      const keys = parseKeycapTokens(a.text || 'Ctrl+Shift+S')
      const padX = Math.round(fs * 0.55)
      const capH = Math.round(fs * 1.9 + 6)
      const plusW = Math.round(fs * 0.95)
      let totalW = 0
      keys.forEach((k, idx) => {
        const units = [...k].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 1 : 0.62), 0)
        const kw = Math.max(Math.round(fs * 1.65), Math.round(units * fs + padX * 2))
        totalW += kw + (idx > 0 ? plusW : 0)
      })
      return { x: num(a.x, 0), y: num(a.y, 0), w: Math.max(40, totalW), h: Math.max(28, capH) }
    }
    if (a.type === 'colorSwatch') {
      const w = Math.max(120, num(a.w, 168))
      const h = Math.max(46, num(a.h, 54))
      return { x: num(a.x, 0), y: num(a.y, 0), w, h }
    }
    // rect / ellipse / mosaic / diamond / parallelogram / polygon / magicEraser / obfuscateOut / zoomBox / tileWatermark / areaMeasure
    const x = Math.min(num(a.x, 0), num(a.x, 0) + num(a.w, 0))
    const y = Math.min(num(a.y, 0), num(a.y, 0) + num(a.h, 0))
    return { x, y, w: Math.max(8, Math.abs(num(a.w, 0))), h: Math.max(8, Math.abs(num(a.h, 0))) }
  }

  /** 点到线段的最短距离。 */
  function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1
    const dy = y2 - y1
    const len2 = dx * dx + dy * dy
    if (len2 <= 0.0001) return Math.hypot(px - x1, py - y1)
    const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1)
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
  }

  /** 检测画布坐标是否命中某个标注对象（从顶层到底层，自动跳过隐藏图层，可选跳过锁定图层）。 */
  function hitAnnotation(pt, annotations, tol = 8, opts = {}) {
    const list = annotations || []
    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i]
      if (!a || a.visible === false) continue
      if (opts && opts.skipLocked && a.locked) continue
      if (a.type === 'loupe') {
        const r = Math.max(28, num(a.r, 72))
        if (Math.hypot(pt.x - a.x, pt.y - a.y) <= r + tol / 2) return a
        if (Number.isFinite(a.srcX) && Number.isFinite(a.srcY) && Math.hypot(pt.x - a.srcX, pt.y - a.srcY) <= 18 + tol) return a
        continue
      }
      if (a.type === 'curveArrow') {
        const cx = Number.isFinite(a.cx) ? a.cx : (a.x + a.x2) / 2
        const cy = Number.isFinite(a.cy) ? a.cy : (a.y + a.y2) / 2
        const hitR = Math.max(tol, num(a.strokeWidth, 4) + 8)
        let prevX = a.x
        let prevY = a.y
        for (let step = 1; step <= 12; step++) {
          const t = step / 12
          const u = 1 - t
          const qx = u * u * a.x + 2 * u * t * cx + t * t * a.x2
          const qy = u * u * a.y + 2 * u * t * cy + t * t * a.y2
          if (pointToSegmentDist(pt.x, pt.y, prevX, prevY, qx, qy) <= hitR) return a
          prevX = qx
          prevY = qy
        }
        if (Math.hypot(pt.x - cx, pt.y - cy) <= 16 + tol) return a
        continue
      }
      if (a.type === 'pen' && Array.isArray(a.nodes) && a.nodes.length >= 2) {
        const hitR = Math.max(tol, num(a.strokeWidth, 4) + 8)
        for (const n of a.nodes) {
          if (Math.hypot(pt.x - n.x, pt.y - n.y) <= hitR + 4) return a
        }
        const totalSegs = a.closed ? a.nodes.length : a.nodes.length - 1
        for (let si = 0; si < totalSegs; si++) {
          const p0 = a.nodes[si]
          const p1 = a.nodes[(si + 1) % a.nodes.length]
          let px = p0.x
          let py = p0.y
          for (let step = 1; step <= 10; step++) {
            const t = step / 10
            const u = 1 - t
            const bx = u * u * u * p0.x + 3 * u * u * t * num(p0.outX, p0.x) + 3 * u * t * t * num(p1.inX, p1.x) + t * t * t * p1.x
            const by = u * u * u * p0.y + 3 * u * u * t * num(p0.outY, p0.y) + 3 * u * t * t * num(p1.inY, p1.y) + t * t * t * p1.y
            if (pointToSegmentDist(pt.x, pt.y, px, py, bx, by) <= hitR) return a
            px = bx
            py = by
          }
        }
        if (a.closed && a.fill && a.fill !== 'none') {
          const b = annotationBounds(a)
          if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return a
        }
        continue
      }
      if (a.type === 'bubble') {
        const b = annotationBounds(a)
        if (pt.x >= b.x - tol && pt.x <= b.x + b.w + tol && pt.y >= b.y - tol && pt.y <= b.y + b.h + tol) return a
        if (Array.isArray(a.tails)) {
          for (const tl of a.tails) {
            if (tl.active && Math.hypot(pt.x - num(tl.tx, 0), pt.y - num(tl.ty, 0)) <= 16 + tol) return a
          }
        }
        continue
      }
      if (a.type === 'callout' || a.type === 'colorSwatch') {
        const b = annotationBounds(a)
        if (pt.x >= b.x - tol && pt.x <= b.x + b.w + tol && pt.y >= b.y - tol && pt.y <= b.y + b.h + tol) return a
        if (Number.isFinite(a.tailX) && Number.isFinite(a.tailY) && Math.hypot(pt.x - a.tailX, pt.y - a.tailY) <= 16 + tol) return a
        continue
      }
      if (a.type === 'zoomBox') {
        const b = annotationBounds(a)
        if (pt.x >= b.x - tol && pt.x <= b.x + b.w + tol && pt.y >= b.y - tol && pt.y <= b.y + b.h + tol) return a
        if (hitZoomBoxSource(pt, a, tol)) return a
        continue
      }
      if (a.type === 'line' || a.type === 'arrow' || a.type === 'doubleArrow' || a.type === 'measure' || a.type === 'brace') {
        const d = pointToSegmentDist(pt.x, pt.y, a.x, a.y, a.x2, a.y2)
        if (d <= Math.max(tol, num(a.strokeWidth, 4) + 6)) return a
        continue
      }
      if (a.type === 'badge') {
        const r = Math.max(12, num(a.size, 42))
        if (Math.hypot(pt.x - a.x, pt.y - a.y) <= r + tol / 2) return a
        continue
      }
      if (a.type === 'blueprint' && Array.isArray(a.points) && a.points.length > 1) {
        const hitR = Math.max(tol, num(a.strokeWidth, 4) + 8)
        for (const p of a.points) {
          if (Math.hypot(pt.x - p.x, pt.y - p.y) <= hitR + 4) return a
        }
        const pathPts = getBlueprintPathPoints(a)
        for (let j = 1; j < pathPts.length; j++) {
          if (pointToSegmentDist(pt.x, pt.y, pathPts[j - 1].x, pathPts[j - 1].y, pathPts[j].x, pathPts[j].y) <= hitR) {
            return a
          }
        }
        if (a.closed && a.fill && a.fill !== 'none') {
          const b = annotationBounds(a)
          if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return a
        }
        continue
      }
      if ((a.type === 'brush' || a.type === 'highlighter' || a.type === 'mosaicBrush' || a.type === 'magicEraser' || a.type === 'polyline') && Array.isArray(a.points) && a.points.length > 0) {
        if (a.points.length === 1) {
          const hitR1 = Math.max(tol, num(a.strokeWidth, 12) / 2 + 6)
          if (Math.hypot(pt.x - a.points[0].x, pt.y - a.points[0].y) <= hitR1) return a
          continue
        }
        const hitR = Math.max(tol, num(a.strokeWidth, 4) + 6)
        for (let j = 1; j < a.points.length; j++) {
          if (pointToSegmentDist(pt.x, pt.y, a.points[j - 1].x, a.points[j - 1].y, a.points[j].x, a.points[j].y) <= hitR) {
            return a
          }
        }
        if (a.closed && a.fill && a.fill !== 'none') {
          const b = annotationBounds(a)
          if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return a
        }
        continue
      }
      const b = annotationBounds(a)
      let testPt = pt
      if (Number.isFinite(Number(a.rot)) && Number(a.rot) !== 0) {
        testPt = rotatePointAround(pt, b.x + b.w / 2, b.y + b.h / 2, -Number(a.rot))
      }
      if (testPt.x >= b.x - tol && testPt.x <= b.x + b.w + tol && testPt.y >= b.y - tol && testPt.y <= b.y + b.h + tol) {
        return a
      }
    }
    return null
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

    const distances = []
    const rx = Math.round(x)
    const ry = Math.round(y)
    const maxGap = 180
    // 找水平/垂直方向最近的间距提示（画布边缘或相邻图层）
    const addDist = (axis, x1, y1, x2, y2, gap) => {
      const g = Math.round(gap)
      if (g >= 4 && g <= maxGap) distances.push({ axis, x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2), gap: g })
    }
    if (rx > 0 && rx <= maxGap) addDist('x', 0, ry + h / 2, rx, ry + h / 2, rx)
    if (canvasW - (rx + w) > 0 && canvasW - (rx + w) <= maxGap) addDist('x', rx + w, ry + h / 2, canvasW, ry + h / 2, canvasW - (rx + w))
    if (ry > 0 && ry <= maxGap) addDist('y', rx + w / 2, 0, rx + w / 2, ry, ry)
    if (canvasH - (ry + h) > 0 && canvasH - (ry + h) <= maxGap) addDist('y', rx + w / 2, ry + h, rx + w / 2, canvasH, canvasH - (ry + h))
    for (const o of others || []) {
      if (o.id === moving.id) continue
      const yOverlap = Math.min(ry + h, o.y + o.h) - Math.max(ry, o.y)
      if (yOverlap > 8) {
        const midY = (Math.max(ry, o.y) + Math.min(ry + h, o.y + o.h)) / 2
        if (rx >= o.x + o.w) addDist('x', o.x + o.w, midY, rx, midY, rx - (o.x + o.w))
        else if (o.x >= rx + w) addDist('x', rx + w, midY, o.x, midY, o.x - (rx + w))
      }
      const xOverlap = Math.min(rx + w, o.x + o.w) - Math.max(rx, o.x)
      if (xOverlap > 8) {
        const midX = (Math.max(rx, o.x) + Math.min(rx + w, o.x + o.w)) / 2
        if (ry >= o.y + o.h) addDist('y', midX, o.y + o.h, midX, ry, ry - (o.y + o.h))
        else if (o.y >= ry + h) addDist('y', midX, ry + h, midX, o.y, o.y - (ry + h))
      }
    }

    return { x: rx, y: ry, guides, distances }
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


  /** 计算套壳美化（macOS 窗口 / 浏览器 / 智能手机）的外框与壁纸几何指标。 */
  function computeMockupMetrics(innerW, innerH, opts = {}) {
    const iw = Math.max(1, Math.round(num(innerW, 1)))
    const ih = Math.max(1, Math.round(num(innerH, 1)))
    const style = MOCKUP_STYLES.includes(opts.mockupStyle) ? opts.mockupStyle : 'none'
    if (style === 'none') {
      return {
        active: false,
        style: 'none',
        totalW: iw,
        totalH: ih,
        frameX: 0,
        frameY: 0,
        frameW: iw,
        frameH: ih,
        contentX: 0,
        contentY: 0,
        contentW: iw,
        contentH: ih,
        headerH: 0,
        footerH: 0,
        sideBezel: 0,
        radius: 0,
        padding: 0,
        shadow: 0,
        border: false,
      }
    }
    const padding = clamp(Math.round(num(opts.mockupPadding, 48)), 0, 240)
    const shadow = clamp(Math.round(num(opts.mockupShadow, 40)), 0, 100)
    const border = opts.mockupBorder !== false
    let headerH = 0
    let footerH = 0
    let sideBezel = 0
    let radius = clamp(Math.round(num(opts.mockupRadius, 16)), 0, 64)
    if (style === 'macos') {
      headerH = clamp(Math.round(Math.max(32, iw * 0.03)), 30, 52)
    } else if (style === 'browser') {
      headerH = clamp(Math.round(Math.max(42, iw * 0.04)), 38, 64)
    } else if (style === 'phone') {
      sideBezel = clamp(Math.round(Math.max(12, Math.min(iw, ih) * 0.028)), 12, 28)
      headerH = sideBezel + 24
      footerH = sideBezel + 18
      radius = clamp(Math.round(num(opts.mockupRadius, 36)), 18, 64)
    }
    const frameW = iw + sideBezel * 2
    const frameH = ih + headerH + footerH
    const totalW = frameW + padding * 2
    const totalH = frameH + padding * 2
    return {
      active: true,
      style,
      totalW,
      totalH,
      frameX: padding,
      frameY: padding,
      frameW,
      frameH,
      contentX: padding + sideBezel,
      contentY: padding + headerH,
      contentW: iw,
      contentH: ih,
      headerH,
      footerH,
      sideBezel,
      radius,
      padding,
      shadow,
      border,
    }
  }

  /** 检测画布坐标是否命中对比分屏的任意一条分割线（支持 split-h / split-v / diagonal 多分割线精确距离判定）。 */
  function hitCompareDivider(pt, cmp, headerH = 0, tol = 20) {
    if (!pt || !cmp || !['split-h', 'split-v', 'diagonal'].includes(cmp.style)) return -1
    const sx = cmp.x
    const sy = cmp.y + (headerH || 0)
    const sw = Math.max(1, cmp.w)
    const sh = Math.max(1, cmp.h)
    const splits = Array.isArray(cmp.splits) && cmp.splits.length ? cmp.splits : [cmp.split ?? 0.5]
    const diagTilt = sh * 0.22
    let hitIdx = -1
    let bestDist = Infinity
    for (let i = 0; i < splits.length; i++) {
      const sp = splits[i]
      let dist = Infinity
      if (cmp.style === 'split-h') {
        const lx = sx + sw * sp
        const dy = pt.y < sy ? sy - pt.y : pt.y > sy + sh ? pt.y - (sy + sh) : 0
        dist = Math.hypot(pt.x - lx, dy)
      } else if (cmp.style === 'split-v') {
        const ly = sy + sh * sp
        const dx = pt.x < sx ? sx - pt.x : pt.x > sx + sw ? pt.x - (sx + sw) : 0
        dist = Math.hypot(dx, pt.y - ly)
      } else {
        const ax = sx + sw * sp + diagTilt
        const ay = sy
        const bx = sx + sw * sp - diagTilt
        const by = sy + sh
        const vx = bx - ax
        const vy = by - ay
        const len2 = vx * vx + vy * vy || 1
        const t = Math.max(0, Math.min(1, ((pt.x - ax) * vx + (pt.y - ay) * vy) / len2))
        dist = Math.hypot(pt.x - (ax + t * vx), pt.y - (ay + t * vy))
      }
      if (dist <= tol && dist < bestDist) {
        bestDist = dist
        hitIdx = i
      }
    }
    return hitIdx
  }

  /** 根据画布坐标反算对比分屏分割线的比例值（与 diagonal 斜切渲染公式严格互逆）。 */
  function computeCompareSplitRatio(pt, cmp, headerH = 0) {
    if (!pt || !cmp) return 0.5
    const sx = cmp.x
    const sy = cmp.y + (headerH || 0)
    const sw = Math.max(1, cmp.w)
    const sh = Math.max(1, cmp.h)
    if (cmp.style === 'split-h') return (pt.x - sx) / sw
    if (cmp.style === 'split-v') return (pt.y - sy) / sh
    const diagTilt = sh * 0.22
    const ty = Math.max(0, Math.min(1, (pt.y - sy) / sh))
    return (pt.x - sx - diagTilt * (1 - 2 * ty)) / sw
  }

  /** 将画布点逆变换到标注的本地坐标系（处理旋转与水平/垂直镜像）。 */
  function toLocalAnnoPoint(pt, a) {
    if (!a) return pt
    const rot = Number(a.rot) || 0
    if (!rot && !a.flipX && !a.flipY) return pt
    const b = annotationBounds(a)
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    let lp = rot ? rotatePointAround(pt, cx, cy, -rot) : { x: pt.x, y: pt.y }
    if (a.flipX || a.flipY) {
      lp = {
        x: a.flipX ? 2 * cx - lp.x : lp.x,
        y: a.flipY ? 2 * cy - lp.y : lp.y,
      }
    }
    return lp
  }

  /** 检测画布坐标是否命中钢笔路径的贝塞尔控制杆（优先）或锚点。 */
  function hitPenHandle(pt, a, tol = 14) {
    if (!a || a.type !== 'pen' || a.visible === false || !Array.isArray(a.nodes) || !a.nodes.length) return null
    const lp = toLocalAnnoPoint(pt, a)
    // 1. 优先检测已展开的 out / in 贝塞尔控制杆，避免被锚点遮挡难以抓取
    for (let i = 0; i < a.nodes.length; i++) {
      const n = a.nodes[i]
      const outX = num(n.outX, n.x)
      const outY = num(n.outY, n.y)
      if (Math.hypot(outX - n.x, outY - n.y) > 1.5 && Math.hypot(lp.x - outX, lp.y - outY) <= tol) {
        return { kind: 'out', idx: i }
      }
      const inX = num(n.inX, n.x)
      const inY = num(n.inY, n.y)
      if (Math.hypot(inX - n.x, inY - n.y) > 1.5 && Math.hypot(lp.x - inX, lp.y - inY) <= tol) {
        return { kind: 'in', idx: i }
      }
    }
    // 2. 检测锚点本身
    for (let i = 0; i < a.nodes.length; i++) {
      const n = a.nodes[i]
      if (Math.hypot(lp.x - n.x, lp.y - n.y) <= tol) {
        return { kind: 'node', idx: i }
      }
    }
    return null
  }

  /** 检测画布坐标是否命中直线/箭头/双向箭头/括弧/标尺/曲线箭头的起终点手柄，返回 'start' | 'end' | null。 */
  function hitLineEndpoint(pt, a, tol = 14) {
    if (!a || a.visible === false) return null
    if (a.type !== 'line' && a.type !== 'arrow' && a.type !== 'doubleArrow' && a.type !== 'brace' && a.type !== 'measure' && a.type !== 'curveArrow') return null
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.x2) || !Number.isFinite(a.y2)) return null
    const lp = toLocalAnnoPoint(pt, a)
    const dStart = Math.hypot(lp.x - a.x, lp.y - a.y)
    const dEnd = Math.hypot(lp.x - a.x2, lp.y - a.y2)
    if (dStart <= tol && dEnd <= tol) return dStart <= dEnd ? 'start' : 'end'
    if (dStart <= tol) return 'start'
    if (dEnd <= tol) return 'end'
    return null
  }

  /** 检测画布坐标是否命中曲线箭头的中点控制手柄。 */
  function hitCurveControl(pt, a, tol = 16) {
    if (!a || a.type !== 'curveArrow' || a.visible === false) return false
    const lp = toLocalAnnoPoint(pt, a)
    const cx = Number.isFinite(a.cx) ? a.cx : (a.x + a.x2) / 2
    const cy = Number.isFinite(a.cy) ? a.cy : (a.y + a.y2) / 2
    return Math.hypot(lp.x - cx, lp.y - cy) <= tol
  }

  /** 检测画布坐标是否命中说明气泡或色卡标签的指向锚点。 */
  function hitCalloutTail(pt, a, tol = 16) {
    if (!a || (a.type !== 'callout' && a.type !== 'colorSwatch') || a.visible === false) return false
    if (a.type === 'colorSwatch' && a.showLeader === false) return false
    if (!Number.isFinite(a.tailX) || !Number.isFinite(a.tailY)) return false
    const lp = toLocalAnnoPoint(pt, a)
    return Math.hypot(lp.x - a.tailX, lp.y - a.tailY) <= tol
  }

  /** 检测画布坐标是否命中放大镜的采样焦点圆环。 */
  function hitLoupeSource(pt, a, tol = 16) {
    if (!a || a.type !== 'loupe' || a.visible === false) return false
    if (!Number.isFinite(a.srcX) || !Number.isFinite(a.srcY)) return false
    return Math.hypot(pt.x - a.srcX, pt.y - a.srcY) <= tol
  }

  /** 计算智能切图矩形列表（九宫格 3×3 / 小红书 3:4 / 公众号 / 自定义最大高度）。 */
  function computeSmartSlices(canvasW, canvasH, opts = {}) {
    const cw = Math.max(1, Math.round(num(canvasW, 1)))
    const ch = Math.max(1, Math.round(num(canvasH, 1)))
    const mode = opts.mode || 'xhs'
    if (mode === 'grid9') {
      const slices = []
      const colW = Math.floor(cw / 3)
      const rowH = Math.floor(ch / 3)
      let idx = 0
      for (let r = 0; r < 3; r++) {
        const y = r * rowH
        const h = r === 2 ? ch - y : rowH
        for (let c = 0; c < 3; c++) {
          const x = c * colW
          const w = c === 2 ? cw - x : colW
          slices.push({ x, y, w: Math.max(1, w), h: Math.max(1, h), row: r, col: c, index: idx++ })
        }
      }
      return slices
    }
    let stepH = ch
    if (mode === 'xhs') stepH = Math.max(200, Math.round((cw * 4) / 3))
    else if (mode === 'wechat') stepH = Math.max(200, Math.round(cw * 1.25))
    else stepH = clamp(Math.round(num(opts.maxH, 1600)), 200, MAX_EDGE)

    const slices = []
    let y = 0
    let idx = 0
    while (y < ch) {
      const h = Math.min(stepH, ch - y)
      slices.push({ x: 0, y, w: cw, h: Math.max(1, h), row: idx, col: 0, index: idx })
      y += h
      idx++
    }
    return slices
  }

  /** 从当前状态提取可保存的风格预设快照。 */
  function extractStylePreset(st, name = '自定义风格') {
    return {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: String(name || '自定义风格').trim().slice(0, 24) || '自定义风格',
      builtin: false,
      mockupStyle: MOCKUP_STYLES.includes(st.mockupStyle) ? st.mockupStyle : 'none',
      mockupPadding: clamp(Math.round(num(st.mockupPadding, 48)), 0, 240),
      mockupRadius: clamp(Math.round(num(st.mockupRadius, 16)), 0, 64),
      mockupShadow: clamp(Math.round(num(st.mockupShadow, 40)), 0, 100),
      mockupBorder: st.mockupBorder !== false,
      bgType: ['solid', 'gradient', 'pattern', 'transparent'].includes(st.bgType) ? st.bgType : 'solid',
      bg: typeof st.bg === 'string' ? st.bg : '#ffffff',
      bgGrad1: typeof st.bgGrad1 === 'string' ? st.bgGrad1 : '#667eea',
      bgGrad2: typeof st.bgGrad2 === 'string' ? st.bgGrad2 : '#c084fc',
      bgGradAngle: clamp(Math.round(num(st.bgGradAngle, 135)), 0, 360),
      bgPattern: ['dots', 'grid', 'diagonal'].includes(st.bgPattern) ? st.bgPattern : 'dots',
      padding: clamp(Math.round(num(st.padding, 16)), 0, 200),
      gap: clamp(Math.round(num(st.gap, 12)), 0, 200),
      radius: clamp(Math.round(num(st.radius, 0)), 0, 80),
      frameStyle: ['none', 'border', 'film', 'cinema'].includes(st.frameStyle) ? st.frameStyle : 'none',
      imgShadow: clamp(Math.round(num(st.imgShadow, 0)), 0, 48),
      wmEnabled: Boolean(st.wmEnabled),
      wmText: typeof st.wmText === 'string' ? st.wmText.slice(0, 40) : 'ClearClip',
      wmMode: st.wmMode || 'tile',
      wmOpacity: clamp(Math.round(num(st.wmOpacity, 28)), 5, 100),
    }
  }


  /** 绕中心点 (cx, cy) 旋转坐标 deg 度。 */
  function rotatePointAround(pt, cx, cy, deg) {
    const rad = (num(deg, 0) * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const dx = pt.x - cx
    const dy = pt.y - cy
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
  }


  /**
   * 全局智能点捕捉：适用于所有绘图工具落点、终点、控制点、测量尺、折线/蓝图/钢笔节点、气泡尖角等。
   * 捕捉目标覆盖：画布边界与中心、所有图片图层边界/中心/四角、所有其他可见标注边界/中心/四角/端点/节点/尾点、参考网格及锚点同轴线。
   */
  function snapCanvasPoint(pt, layout, annotations = [], opts = {}) {
    const tol = Math.max(4, num(opts.tol, 10))
    const cw = Math.max(1, num(layout?.canvasW, 1))
    const ch = Math.max(1, num(layout?.canvasH, 1))
    const excludeId = opts.excludeId || null
    const anchorPt = opts.anchorPt || null
    const allowX = opts.allowX !== false
    const allowY = opts.allowY !== false

    const xTargets = [0, cw / 2, cw]
    const yTargets = [0, ch / 2, ch]
    const ptTargets = [
      { x: 0, y: 0 },
      { x: cw, y: 0 },
      { x: 0, y: ch },
      { x: cw, y: ch },
      { x: cw / 2, y: ch / 2 },
    ]

    if (anchorPt && Number.isFinite(anchorPt.x) && Number.isFinite(anchorPt.y)) {
      xTargets.push(anchorPt.x)
      yTargets.push(anchorPt.y)
    }
    for (const b of layout?.boxes || []) {
      const bx = num(b.x, 0)
      const by = num(b.y, 0)
      const bw = num(b.w, 0)
      const bh = num(b.h, 0)
      xTargets.push(bx, bx + bw / 2, bx + bw)
      yTargets.push(by, by + bh / 2, by + bh)
      ptTargets.push(
        { x: bx, y: by },
        { x: bx + bw, y: by },
        { x: bx, y: by + bh },
        { x: bx + bw, y: by + bh },
        { x: bx + bw / 2, y: by + bh / 2 },
      )
    }
    const pathTypes = new Set(['pen', 'polyline', 'blueprint', 'brush', 'highlighter', 'mosaicBrush', 'magicEraser', 'line', 'arrow', 'doubleArrow', 'curveArrow', 'measure', 'brace'])
    for (const a of annotations || []) {
      if (!a || a.visible === false || a.id === excludeId) continue
      const ab = annotationBounds(a)
      if (!pathTypes.has(a.type)) {
        xTargets.push(ab.x, ab.x + ab.w / 2, ab.x + ab.w)
        yTargets.push(ab.y, ab.y + ab.h / 2, ab.y + ab.h)
        ptTargets.push(
          { x: ab.x, y: ab.y },
          { x: ab.x + ab.w, y: ab.y },
          { x: ab.x, y: ab.y + ab.h },
          { x: ab.x + ab.w, y: ab.y + ab.h },
          { x: ab.x + ab.w / 2, y: ab.y + ab.h / 2 },
        )
      }
      if (Number.isFinite(a.x) && Number.isFinite(a.y)) ptTargets.push({ x: a.x, y: a.y })
      if (Number.isFinite(a.x2) && Number.isFinite(a.y2)) ptTargets.push({ x: a.x2, y: a.y2 })
      if (Number.isFinite(a.tailX) && Number.isFinite(a.tailY)) ptTargets.push({ x: a.tailX, y: a.tailY })
      if (a.type === 'zoomBox' && Number.isFinite(a.srcX) && Number.isFinite(a.srcY)) {
        const sw = num(a.srcW, 0), sh = num(a.srcH, 0)
        xTargets.push(a.srcX, a.srcX + sw / 2, a.srcX + sw)
        yTargets.push(a.srcY, a.srcY + sh / 2, a.srcY + sh)
        ptTargets.push({ x: a.srcX, y: a.srcY }, { x: a.srcX + sw, y: a.srcY + sh })
      }
      if (Array.isArray(a.points)) {
        for (const p of a.points) {
          if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) ptTargets.push({ x: p.x, y: p.y })
        }
      }
      if (Array.isArray(a.nodes)) {
        for (const n of a.nodes) {
          if (Number.isFinite(n?.x) && Number.isFinite(n?.y)) ptTargets.push({ x: n.x, y: n.y })
        }
      }
      if (Array.isArray(a.tails)) {
        for (const t of a.tails) {
          if (t?.active && Number.isFinite(t.tx) && Number.isFinite(t.ty)) ptTargets.push({ x: t.tx, y: t.ty })
        }
      }
    }
    if (opts.showGrid) {
      const gStep = Math.max(8, num(opts.gridStep, 60))
      const gx = Math.round(pt.x / gStep) * gStep
      const gy = Math.round(pt.y / gStep) * gStep
      if (gx >= 0 && gx <= cw) xTargets.push(gx)
      if (gy >= 0 && gy <= ch) yTargets.push(gy)
      if (gx >= 0 && gx <= cw && gy >= 0 && gy <= ch) ptTargets.push({ x: gx, y: gy })
    }

    let rx = Math.round(pt.x)
    let ry = Math.round(pt.y)
    let snappedX = false
    let snappedY = false
    const guides = []

    // 1. 优先吸附到精确角点/端点/节点（欧氏距离在容差内）
    if (allowX && allowY) {
      let bestDist = tol + 0.001
      let bestPt = null
      for (const tp of ptTargets) {
        const d = Math.hypot(pt.x - tp.x, pt.y - tp.y)
        if (d < bestDist) {
          bestDist = d
          bestPt = tp
        }
      }
      if (bestPt) {
        rx = Math.round(bestPt.x)
        ry = Math.round(bestPt.y)
        snappedX = true
        snappedY = true
        guides.push({ axis: 'x', pos: rx }, { axis: 'y', pos: ry })
        return { x: rx, y: ry, snappedX, snappedY, guides }
      }
    }

    // 2. 分别吸附 X / Y 对齐线
    if (allowX) {
      let bestDx = tol + 0.001
      let bestX = null
      for (const tx of xTargets) {
        const d = Math.abs(pt.x - tx)
        if (d < bestDx) {
          bestDx = d
          bestX = tx
        }
      }
      if (bestX != null) {
        rx = Math.round(bestX)
        snappedX = true
        guides.push({ axis: 'x', pos: rx })
      }
    }
    if (allowY) {
      let bestDy = tol + 0.001
      let bestY = null
      for (const ty of yTargets) {
        const d = Math.abs(pt.y - ty)
        if (d < bestDy) {
          bestDy = d
          bestY = ty
        }
      }
      if (bestY != null) {
        ry = Math.round(bestY)
        snappedY = true
        guides.push({ axis: 'y', pos: ry })
      }
    }
    return { x: rx, y: ry, snappedX, snappedY, guides }
  }

  /** 向后兼容别名：间距测量尺与全局捕捉统一共用 snapCanvasPoint。 */
  function snapMeasurePoint(pt, layout, annotations = [], opts = {}) {
    return snapCanvasPoint(pt, layout, annotations, opts)
  }

  /** 全局标注框移动捕捉：对齐画布、所有图片图层以及其他可见标注的边/中线，并返回等距间距标尺。 */
  function snapAnnotationBox(candBox, layout, annotations = [], opts = {}) {
    const tol = Math.max(4, num(opts.tol, 9))
    const cw = Math.max(1, num(layout?.canvasW, 1))
    const ch = Math.max(1, num(layout?.canvasH, 1))
    const excludeId = opts.excludeId || candBox.id || null
    const others = []
    for (const b of layout?.boxes || []) {
      others.push({ id: b.id, x: num(b.x, 0), y: num(b.y, 0), w: num(b.w, 0), h: num(b.h, 0) })
    }
    for (const a of annotations || []) {
      if (!a || a.visible === false || a.id === excludeId) continue
      const ab = annotationBounds(a)
      if (ab.w > 0 || ab.h > 0) others.push({ id: a.id, x: ab.x, y: ab.y, w: ab.w, h: ab.h })
    }
    const res = snapBox(candBox, others, cw, ch, tol, {
      allowX: opts.allowX !== false,
      allowY: opts.allowY !== false,
    })
    if (opts.showGrid) {
      const gStep = Math.max(8, num(opts.gridStep, 60))
      if (opts.allowX !== false && !res.guides.some((g) => g.axis === 'x')) {
        const gx = Math.round(candBox.x / gStep) * gStep
        if (Math.abs(candBox.x - gx) <= tol) {
          res.x = gx
          res.guides.push({ axis: 'x', pos: gx })
        }
      }
      if (opts.allowY !== false && !res.guides.some((g) => g.axis === 'y')) {
        const gy = Math.round(candBox.y / gStep) * gStep
        if (Math.abs(candBox.y - gy) <= tol) {
          res.y = gy
          res.guides.push({ axis: 'y', pos: gy })
        }
      }
    }
    return res
  }

  /** 全局缩放边捕捉：拖拽 8 方向手柄时，将被拖动的边吸附到画布/图层/其他标注/网格对齐线。 */
  function snapResizeEdge(rect, handle, layout, annotations = [], opts = {}) {
    let left = rect.x
    let top = rect.y
    let right = rect.x + rect.w
    let bottom = rect.y + rect.h
    const guides = []
    const minSize = Math.max(8, num(opts.minSize, 16))
    if (handle.includes('w')) {
      const sp = snapCanvasPoint({ x: left, y: top }, layout, annotations, { ...opts, allowX: true, allowY: false })
      if (sp.snappedX && right - sp.x >= minSize) {
        left = sp.x
        guides.push(...sp.guides)
      }
    }
    if (handle.includes('e')) {
      const sp = snapCanvasPoint({ x: right, y: top }, layout, annotations, { ...opts, allowX: true, allowY: false })
      if (sp.snappedX && sp.x - left >= minSize) {
        right = sp.x
        guides.push(...sp.guides)
      }
    }
    if (handle.includes('n')) {
      const sp = snapCanvasPoint({ x: left, y: top }, layout, annotations, { ...opts, allowX: false, allowY: true })
      if (sp.snappedY && bottom - sp.y >= minSize) {
        top = sp.y
        guides.push(...sp.guides)
      }
    }
    if (handle.includes('s')) {
      const sp = snapCanvasPoint({ x: left, y: bottom }, layout, annotations, { ...opts, allowX: false, allowY: true })
      if (sp.snappedY && sp.y - top >= minSize) {
        bottom = sp.y
        guides.push(...sp.guides)
      }
    }
    return { x: left, y: top, w: Math.max(minSize, right - left), h: Math.max(minSize, bottom - top), guides }
  }

  /** Shift 直线/折线角度吸附（0° / 45° / 90° 等 45° 步进）。 */
  function snapLineShift(x1, y1, x2, y2) {
    const r = snapAngle45(x2 - x1, y2 - y1)
    return { x: Math.round(x1 + r.dx), y: Math.round(y1 + r.dy), angleDeg: r.angleDeg }
  }

  /** 生成蓝图连接线的实际渲染折点序列（ortho 正交折线 / bezier 原始锚点）。 */
  function getBlueprintPathPoints(a) {
    const pts = Array.isArray(a?.points) ? a.points : []
    if (pts.length < 2) return pts.map((p) => ({ x: num(p.x, 0), y: num(p.y, 0) }))
    if (a.route === 'bezier') return pts.map((p) => ({ x: num(p.x, 0), y: num(p.y, 0) }))
    const out = [{ x: num(pts[0].x, 0), y: num(pts[0].y, 0) }]
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1]
      const cur = pts[i]
      const dx = cur.x - prev.x
      const dy = cur.y - prev.y
      if (Math.abs(dx) > 4 && Math.abs(dy) > 4) {
        if (Math.abs(dx) >= Math.abs(dy)) {
          const mx = (prev.x + cur.x) / 2
          out.push({ x: mx, y: prev.y }, { x: mx, y: cur.y })
        } else {
          const my = (prev.y + cur.y) / 2
          out.push({ x: prev.x, y: my }, { x: cur.x, y: my })
        }
      }
      out.push({ x: num(cur.x, 0), y: num(cur.y, 0) })
    }
    return out
  }

  /** 检测坐标是否命中折线或蓝图连接线的控制顶点，返回顶点索引或 -1。 */
  function hitPolylineVertex(pt, a, tol = 12) {
    if (!a || !Array.isArray(a.points)) return -1
    const lp = toLocalAnnoPoint(pt, a)
    for (let i = 0; i < a.points.length; i++) {
      if (Math.hypot(lp.x - a.points[i].x, lp.y - a.points[i].y) <= tol) return i
    }
    return -1
  }

  /** 双击折线或蓝图连接线时，查找最近的线段并计算插入新锚点的索引与投影坐标。 */
  function findNearestSegmentInsert(pt, a, tol = 16) {
    if (!a || !Array.isArray(a.points) || a.points.length < 2) return null
    const pts = a.points
    let best = null
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i]
      const p1 = pts[i + 1]
      let subSegs
      if (a.type === 'blueprint' && a.route !== 'bezier') {
        const sub = getBlueprintPathPoints({ points: [p0, p1], route: 'ortho' })
        subSegs = []
        for (let k = 1; k < sub.length; k++) subSegs.push([sub[k - 1], sub[k]])
      } else {
        subSegs = [[p0, p1]]
      }
      for (const [s0, s1] of subSegs) {
        const dx = s1.x - s0.x
        const dy = s1.y - s0.y
        const len2 = dx * dx + dy * dy
        const t = len2 <= 0.0001 ? 0 : clamp(((pt.x - s0.x) * dx + (pt.y - s0.y) * dy) / len2, 0, 1)
        const px = s0.x + t * dx
        const py = s0.y + t * dy
        const dist = Math.hypot(pt.x - px, pt.y - py)
        if (dist <= tol && (!best || dist < best.dist)) {
          best = { index: i + 1, x: Math.round(px), y: Math.round(py), dist }
        }
      }
    }
    return best
  }

  /**
   * 视口平移边界钳制：
   * 保证放大平移时，画布最左/最右边缘严格受限于左侧边栏右边缘与右侧边栏左边缘（即 stage 视口左右边界 +/- margin），
   * 画布永不拖丢到可视区之外。
   */
  function clampViewportPan(panX, panY, boardW, boardH, viewW, viewH, margin = 24) {
    const bw = Math.max(1, num(boardW, 1))
    const bh = Math.max(1, num(boardH, 1))
    const vw = Math.max(1, num(viewW, 1))
    const vh = Math.max(1, num(viewH, 1))
    const m = Math.max(0, num(margin, 24))
    const maxX = bw > vw - m * 2 ? (bw - vw) / 2 + m : Math.max(0, (vw - bw) / 2 - m)
    const maxY = bh > vh - m * 2 ? (bh - vh) / 2 + m : Math.max(0, (vh - bh) / 2 - m)
    return {
      panX: Math.round(clamp(num(panX, 0), -maxX, maxX)),
      panY: Math.round(clamp(num(panY, 0), -maxY, maxY)),
    }
  }

  /**
   * 计算滚轮缩放后的新平移量：
   * - 按住 Ctrl 时传 cursorOffsetX/Y（相对舞台中心的鼠标偏移），以鼠标位置为缩放中心；
   * - 不按 Ctrl 时传 0, 0，以画布几何中心为缩放中心；
   * 并自动通过 clampViewportPan 钳制在左右侧边栏相对边界内。
   */
  function zoomViewportAt(panX, panY, oldScale, newScale, cursorOffsetX, cursorOffsetY, baseW, baseH, viewW, viewH, margin = 24) {
    const os = Math.max(0.05, num(oldScale, 1))
    const ns = Math.max(0.05, num(newScale, 1))
    const cx = num(cursorOffsetX, 0)
    const cy = num(cursorOffsetY, 0)
    const nextX = cx - ((cx - num(panX, 0)) / os) * ns
    const nextY = cy - ((cy - num(panY, 0)) / os) * ns
    return clampViewportPan(nextX, nextY, num(baseW, 1) * ns, num(baseH, 1) * ns, viewW, viewH, margin)
  }

  /** 气泡轮廓参数化点（t ∈ [0, 1) 顺时针：顶→右→底→左），同时支持矩形与椭圆气泡。 */
  function bubblePerimeterPt(b, t) {
    const x = Math.min(num(b.x, 0), num(b.x, 0) + num(b.w, 0))
    const y = Math.min(num(b.y, 0), num(b.y, 0) + num(b.h, 0))
    const w = Math.max(12, Math.abs(num(b.w, 0)))
    const h = Math.max(12, Math.abs(num(b.h, 0)))
    const tt = ((num(t, 0) % 1) + 1) % 1
    const cx = x + w / 2
    const cy = y + h / 2
    if (b.shape === 'ellipse') {
      const ang = -Math.PI / 2 + tt * Math.PI * 2
      return { x: cx + Math.cos(ang) * (w / 2), y: cy + Math.sin(ang) * (h / 2) }
    }
    const perim = 2 * (w + h)
    let d = tt * perim
    if (d <= w) return { x: x + d, y }
    d -= w
    if (d <= h) return { x: x + w, y: y + d }
    d -= h
    if (d <= w) return { x: x + w - d, y: y + h }
    d -= w
    return { x, y: y + h - d }
  }

  function nearestBubbleT(b, pxOrPt, py) {
    const px = typeof pxOrPt === 'object' && pxOrPt ? num(pxOrPt.x, 0) : num(pxOrPt, 0)
    const yv = typeof pxOrPt === 'object' && pxOrPt ? num(pxOrPt.y, 0) : num(py, 0)
    let bestT = 0
    let bestD = Infinity
    const steps = 160
    for (let i = 0; i < steps; i++) {
      const t = i / steps
      const p = bubblePerimeterPt(b, t)
      const d = Math.hypot(p.x - px, p.y - yv)
      if (d < bestD) {
        bestD = d
        bestT = t
      }
    }
    return bestT
  }

  function isInsideBubble(b, pxOrPt, py) {
    const px = typeof pxOrPt === 'object' && pxOrPt ? num(pxOrPt.x, 0) : num(pxOrPt, 0)
    const yv = typeof pxOrPt === 'object' && pxOrPt ? num(pxOrPt.y, 0) : num(py, 0)
    const x = Math.min(num(b.x, 0), num(b.x, 0) + num(b.w, 0))
    const y = Math.min(num(b.y, 0), num(b.y, 0) + num(b.h, 0))
    const w = Math.max(12, Math.abs(num(b.w, 0)))
    const h = Math.max(12, Math.abs(num(b.h, 0)))
    if (b.shape === 'ellipse') {
      const nx = (px - (x + w / 2)) / (w / 2 || 1)
      const ny = (yv - (y + h / 2)) / (h / 2 || 1)
      return nx * nx + ny * ny <= 0.92
    }
    return px >= x + 6 && px <= x + w - 6 && yv >= y + 6 && yv <= y + h - 6
  }

  /** 检测鼠标是否命中气泡上的绿色控制点（尖角顶点 / 左根部 / 右根部 / 未拉出锚点）。 */
  function hitBubbleGreenHandle(pt, b, tol = 12) {
    if (!b || b.type !== 'bubble' || !Array.isArray(b.tails)) return null
    for (let i = 0; i < b.tails.length; i++) {
      const tl = b.tails[i]
      const isAct = tl.active !== undefined ? Boolean(tl.active) : Number.isFinite(tl.tx) || Number.isFinite(tl.tipX)
      if (isAct) {
        const tx = num(tl.tx ?? tl.tipX, 0)
        const ty = num(tl.ty ?? tl.tipY, 0)
        if (Math.hypot(pt.x - tx, pt.y - ty) <= tol) {
          return { tailIdx: i, role: 'tip', kind: 'tip' }
        }
        const sp = clamp(num(tl.spread, 0.045), 0.015, 0.16)
        const pA = bubblePerimeterPt(b, tl.t - sp)
        const pB = bubblePerimeterPt(b, tl.t + sp)
        if (Math.hypot(pt.x - pA.x, pt.y - pA.y) <= tol) return { tailIdx: i, role: 'rootA', kind: 'rootA' }
        if (Math.hypot(pt.x - pB.x, pt.y - pB.y) <= tol) return { tailIdx: i, role: 'rootB', kind: 'rootB' }
      } else {
        const p = bubblePerimeterPt(b, tl.t)
        if (Math.hypot(pt.x - p.x, pt.y - p.y) <= tol) return { tailIdx: i, role: 'anchor', kind: 'anchor' }
      }
    }
    return null
  }

  /** 独立调节气泡尖角左/右绿色根部点：改变两根部点之间的距离（spread）并同步中心位置 t。 */
  function adjustBubbleTailRoot(b, tail, role, pxOrPt, py) {
    if (!b || !tail) return tail
    const curT = ((num(tail.t, 0.5) % 1) + 1) % 1
    const curSpread = clamp(num(tail.spread, 0.045), 0.015, 0.16)
    const tA = curT - curSpread
    const tB = curT + curSpread
    const newEdgeT = nearestBubbleT(b, pxOrPt, py)
    const wrapDelta = (target, ref) => {
      let d = target - ref
      while (d > 0.5) d -= 1
      while (d < -0.5) d += 1
      return ref + d
    }
    if (role === 'rootA') {
      const newA = wrapDelta(newEdgeT, curT)
      const span = clamp((tB - newA) / 2, 0.015, 0.16)
      tail.spread = Math.round(span * 1000) / 1000
      tail.t = (((tB - span) % 1) + 1) % 1
    } else if (role === 'rootB') {
      const newB = wrapDelta(newEdgeT, curT)
      const span = clamp((newB - tA) / 2, 0.015, 0.16)
      tail.spread = Math.round(span * 1000) / 1000
      tail.t = (((tA + span) % 1) + 1) % 1
    }
    return tail
  }

  /** 格式化画布自动时间戳（供标题/页眉/页脚使用）。 */
  function formatCanvasTimestamp(fmt = 'ymd_hm', customOrDate = '', maybeDate = null) {
    if (typeof customOrDate === 'string' && customOrDate.trim()) return customOrDate.trim()
    const isDateLike = (v) => Boolean(v && typeof v.getTime === 'function' && !Number.isNaN(v.getTime()))
    const rawDate = isDateLike(customOrDate) ? customOrDate : isDateLike(maybeDate) ? maybeDate : new Date()
    const d = !Number.isNaN(rawDate.getTime()) ? rawDate : new Date()
    const pad2 = (n) => String(n).padStart(2, '0')
    const Y = d.getFullYear()
    const M = pad2(d.getMonth() + 1)
    const D = pad2(d.getDate())
    const h = pad2(d.getHours())
    const m = pad2(d.getMinutes())
    const s = pad2(d.getSeconds())
    if (fmt === 'ymd' || fmt === 'YYYY-MM-DD') return `${Y}-${M}-${D}`
    if (fmt === 'slash' || fmt === 'YYYY/MM/DD HH:mm') return `${Y}/${M}/${D} ${h}:${m}`
    if (fmt === 'zh' || fmt === 'CN') return `${Y}年${M}月${D}日 ${h}:${m}`
    if (fmt === 'hms') return `${h}:${m}:${s}`
    return `${Y}-${M}-${D} ${h}:${m}`
  }


  /** 将整数格式化为罗马数字（1..3999），越界回退阿拉伯数字。 */
  function toRomanNumeral(n) {
    const v = Math.round(num(n, 1))
    if (v <= 0 || v > 3999) return String(v)
    const tbl = [
      [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
      [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
      [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
    ]
    let rem = v
    let out = ''
    for (const [val, sym] of tbl) {
      while (rem >= val) {
        out += sym
        rem -= val
      }
    }
    return out
  }

  /** 将整数格式化为中文数字（0..99）。 */
  function toChineseNumeral(n) {
    const v = Math.round(num(n, 0))
    const d = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
    if (v < 0 || v > 99) return String(v)
    if (v < 10) return d[v]
    const tens = Math.floor(v / 10)
    const ones = v % 10
    return `${tens === 1 ? '' : d[tens]}十${ones ? d[ones] : ''}`
  }

  /** 序号徽章文字格式化（支持数字、大小写字母、大小写罗马数字、中文数字、带圈数字）。 */
  function formatBadgeLabel(n, style = 'circle') {
    const v = Math.round(num(n, 1))
    if (style === 'alpha' || style === 'alphaLower') {
      if (v <= 0) return String(v)
      let x = v
      let s = ''
      while (x > 0) {
        x -= 1
        s = String.fromCharCode(65 + (x % 26)) + s
        x = Math.floor(x / 26)
      }
      return style === 'alphaLower' ? s.toLowerCase() : s
    }
    if (style === 'roman') return toRomanNumeral(v)
    if (style === 'romanLower') return toRomanNumeral(v).toLowerCase()
    if (style === 'cn') return toChineseNumeral(v)
    if (style === 'circled') {
      if (v === 0) return '⓪'
      if (v >= 1 && v <= 20) return String.fromCharCode(0x2460 + v - 1)
      return String(v)
    }
    return String(v)
  }

  /** Ramer-Douglas-Peucker 轨迹抽稀，去除手绘高频抖动。 */
  function rdpSimplify(pts, epsilon) {
    if (!Array.isArray(pts) || pts.length <= 2 || epsilon <= 0) return pts || []
    let maxD = 0
    let idx = 0
    const a = pts[0]
    const b = pts[pts.length - 1]
    for (let i = 1; i < pts.length - 1; i++) {
      const d = pointToSegmentDist(pts[i].x, pts[i].y, a.x, a.y, b.x, b.y)
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > epsilon) {
      const left = rdpSimplify(pts.slice(0, idx + 1), epsilon)
      const right = rdpSimplify(pts.slice(idx), epsilon)
      return left.slice(0, -1).concat(right)
    }
    return [a, b]
  }

  /**
   * 自由画笔/折线轨迹平滑：结合 RDP 抽稀 + 多轮高斯趋势滤波 + Chaikin 切角，
   * 既消除边缘毛刺，又平滑整体走势（首尾端点精确锁定）。
   */
  function smoothStrokePoints(pts, strength = 55) {
    if (!Array.isArray(pts) || pts.length < 3) return pts || []
    const k = clamp(num(strength, 55), 0, 100) / 100
    if (k <= 0.01) return pts
    // 1. 先做多轮大窗口高斯趋势平滑（锁定首尾点），彻底消除整体波浪抖动
    let cur = pts.map((p) => ({ x: p.x, y: p.y }))
    const gaussPasses = Math.max(1, Math.round(2 + k * 10))
    for (let pass = 0; pass < gaussPasses; pass++) {
      const next = [cur[0]]
      for (let i = 1; i < cur.length - 1; i++) {
        const p0 = cur[i - 1]
        const p1 = cur[i]
        const p2 = cur[i + 1]
        const w = 0.22 + 0.14 * k
        next.push({
          x: p1.x * (1 - 2 * w) + (p0.x + p2.x) * w,
          y: p1.y * (1 - 2 * w) + (p0.y + p2.y) * w,
        })
      }
      next.push(cur[cur.length - 1])
      cur = next
    }
    // 2. RDP 抽稀去除冗余共线点，保留顺滑走势骨架
    if (cur.length > 8) {
      cur = rdpSimplify(cur, 0.5 + k * 4.5)
    }
    if (cur.length < 3) return cur
    // 3. Chaikin 切角细分，输出丝滑曲线控制点
    const chaikinPasses = k >= 0.4 ? 2 : 1
    for (let pass = 0; pass < chaikinPasses; pass++) {
      if (cur.length > 260) break
      const next = [cur[0]]
      for (let i = 0; i < cur.length - 1; i++) {
        const p0 = cur[i]
        const p1 = cur[i + 1]
        next.push({ x: p0.x * 0.75 + p1.x * 0.25, y: p0.y * 0.75 + p1.y * 0.25 })
        next.push({ x: p0.x * 0.25 + p1.x * 0.75, y: p0.y * 0.25 + p1.y * 0.75 })
      }
      next.push(cur[cur.length - 1])
      cur = next
    }
    return cur
  }


  /** 解析快捷键胶囊文本，按 + / 空格 拆分为独立按键数组。 */
  function parseKeycapTokens(text) {
    const raw = String(text || 'Ctrl+Shift+S').trim()
    if (!raw) return ['Ctrl', 'Shift', 'S']
    const parts = raw
      .split(/\s*\+\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
    return parts.length ? parts.slice(0, 8) : [raw]
  }

  /** 将像素宽高格式化为最简整数宽高比（如 16:9、4:3、1:1）。 */
  function formatAspectRatio(w, h) {
    const aw = Math.max(1, Math.round(Math.abs(num(w, 1))))
    const ah = Math.max(1, Math.round(Math.abs(num(h, 1))))
    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b))
    const g = gcd(aw, ah)
    const rw = Math.round(aw / g)
    const rh = Math.round(ah / g)
    if (rw <= 32 && rh <= 32) return `${rw}:${rh}`
    const r = aw / ah
    const common = [
      [1, 1], [4, 3], [3, 4], [16, 9], [9, 16], [16, 10], [10, 16],
      [3, 2], [2, 3], [21, 9], [5, 4], [4, 5],
    ]
    for (const [cw, ch] of common) {
      if (Math.abs(r - cw / ch) <= 0.03) return `≈${cw}:${ch}`
    }
    return `${r.toFixed(2)}:1`
  }

  /** 检测坐标是否命中矩形放大对比框的源取样区域。 */
  function hitZoomBoxSource(pt, a, tol = 10) {
    if (!a || a.type !== 'zoomBox') return false
    const sx = Math.min(num(a.srcX, 0), num(a.srcX, 0) + num(a.srcW, 0))
    const sy = Math.min(num(a.srcY, 0), num(a.srcY, 0) + num(a.srcH, 0))
    const sw = Math.max(12, Math.abs(num(a.srcW, 60)))
    const sh = Math.max(12, Math.abs(num(a.srcH, 40)))
    return pt.x >= sx - tol && pt.x <= sx + sw + tol && pt.y >= sy - tol && pt.y <= sy + sh + tol
  }

  /** 基于 RGBA 像素数据从光标点向外扫描边缘，自动识别 UI 按钮/卡片/文字块矩形包围盒。 */
  function detectElementBoxFromRGBA(rgba, w, h, px, py, opts = {}) {
    const width = Math.max(1, Math.floor(num(w, 0)))
    const height = Math.max(1, Math.floor(num(h, 0)))
    if (!rgba || rgba.length < width * height * 4) return null
    const sx = clamp(Math.round(num(px, 0)), 1, Math.max(1, width - 2))
    const sy = clamp(Math.round(num(py, 0)), 1, Math.max(1, height - 2))
    const colorTol = Math.max(10, num(opts.colorTol, 30))
    const maxSpanX = Math.max(24, Math.round(width * 0.85))
    const maxSpanY = Math.max(20, Math.round(height * 0.85))

    const idx = (x, y) => (y * width + x) * 4
    const p0 = idx(sx, sy)
    const r0 = rgba[p0]
    const g0 = rgba[p0 + 1]
    const b0 = rgba[p0 + 2]

    const diffFromSeed = (x, y) => {
      const k = idx(x, y)
      return Math.abs(rgba[k] - r0) + Math.abs(rgba[k + 1] - g0) + Math.abs(rgba[k + 2] - b0)
    }
    const gradAt = (x, y) => {
      const k1 = idx(Math.min(width - 1, x + 1), y)
      const k2 = idx(Math.max(0, x - 1), y)
      const k3 = idx(x, Math.min(height - 1, y + 1))
      const k4 = idx(x, Math.max(0, y - 1))
      const gx = Math.abs(rgba[k1] - rgba[k2]) + Math.abs(rgba[k1 + 1] - rgba[k2 + 1]) + Math.abs(rgba[k1 + 2] - rgba[k2 + 2])
      const gy = Math.abs(rgba[k3] - rgba[k4]) + Math.abs(rgba[k3 + 1] - rgba[k4 + 1]) + Math.abs(rgba[k3 + 2] - rgba[k4 + 2])
      return Math.max(gx, gy)
    }

    const scanDir = (dx, dy, maxStep) => {
      let x = sx
      let y = sy
      let lastIn = { x, y }
      for (let step = 1; step <= maxStep; step++) {
        x = sx + dx * step
        y = sy + dy * step
        if (x <= 0 || x >= width - 1 || y <= 0 || y >= height - 1) return { x, y }
        if (diffFromSeed(x, y) > colorTol * 2.1 || (step > 4 && gradAt(x, y) > colorTol * 2.6)) {
          return lastIn
        }
        lastIn = { x, y }
      }
      return lastIn
    }

    const left = scanDir(-1, 0, maxSpanX).x
    const right = scanDir(1, 0, maxSpanX).x
    const top = scanDir(0, -1, maxSpanY).y
    const bottom = scanDir(0, 1, maxSpanY).y

    let bx = left
    let by = top
    let bw = Math.max(16, right - left + 1)
    let bh = Math.max(16, bottom - top + 1)

    // 如果点在细小文字内部，向四周小幅扩展一次，贴合完整控件/卡片边界
    if (bw < 28 && bh < 28) {
      bx = Math.max(0, sx - 24)
      by = Math.max(0, sy - 16)
      bw = Math.min(width - bx, 48)
      bh = Math.min(height - by, 32)
    }
    return { x: Math.round(bx), y: Math.round(by), w: Math.round(bw), h: Math.round(bh) }
  }


  /** 解析 #RRGGBB 为 { r, g, b }。 */
  function hexToRgb(hex) {
    const clean = String(hex || '').trim().replace(/^#/, '')
    if (/^[0-9a-f]{6}$/i.test(clean)) {
      return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16),
      }
    }
    if (/^[0-9a-f]{3}$/i.test(clean)) {
      return {
        r: parseInt(clean[0] + clean[0], 16),
        g: parseInt(clean[1] + clean[1], 16),
        b: parseInt(clean[2] + clean[2], 16),
      }
    }
    return { r: 91, g: 124, b: 250 }
  }

  /** 将 RGB 转换为 HEX / RGB / HSL 及按色卡格式编排的展示行与复制文本。 */
  function formatColorSwatchValues(r, g, b, format = 'hex-rgb') {
    const rr = clamp(Math.round(num(r, 91)), 0, 255)
    const gg = clamp(Math.round(num(g, 124)), 0, 255)
    const bb = clamp(Math.round(num(b, 250)), 0, 255)
    const hex = `#${[rr, gg, bb].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
    const rgb = `rgb(${rr}, ${gg}, ${bb})`
    const rn = rr / 255
    const gn = gg / 255
    const bn = bb / 255
    const max = Math.max(rn, gn, bn)
    const min = Math.min(rn, gn, bn)
    const l = (max + min) / 2
    let h = 0
    let s = 0
    if (max !== min) {
      const d = max - min
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
      else if (max === gn) h = ((bn - rn) / d + 2) / 6
      else h = ((rn - gn) / d + 4) / 6
    }
    const hsl = `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
    let lines
    if (format === 'hex') lines = [hex]
    else if (format === 'rgb') lines = [rgb]
    else if (format === 'hsl') lines = [hex, hsl]
    else if (format === 'all') lines = [hex, rgb, hsl]
    else lines = [hex, rgb]
    return { hex, rgb, hsl, lines, copyText: lines.join(' / ') }
  }

  /** 格式化间距测量尺标签（支持 px / pt / rem / 画布占比%）。 */
  function formatMeasureLabel(lenPx, unit = 'px', canvasRef = 1000) {
    const px = Math.max(0, num(lenPx, 0))
    if (unit === 'pt') return `${(px * 0.75).toFixed(1).replace(/\.0$/, '')} pt`
    if (unit === 'rem') return `${(px / 16).toFixed(2).replace(/\.?0+$/, '')} rem`
    if (unit === 'pct') {
      const ref = Math.max(1, num(canvasRef, 1000))
      return `${((px / ref) * 100).toFixed(1)}%`
    }
    return `${Math.round(px)} px`
  }

  /** 格式化面积尺寸标尺标签（支持尺寸+比例 / 仅像素 / 含面积 / 画布占比）。 */
  function formatAreaLabel(w, h, unit = 'px-ratio', canvasW = 0, canvasH = 0) {
    const rw = Math.max(0, Math.round(num(w, 0)))
    const rh = Math.max(0, Math.round(num(h, 0)))
    if (unit === 'px') return `${rw} × ${rh} px`
    if (unit === 'area') {
      const area = rw * rh
      const areaStr = area >= 10000 ? `${(area / 1000).toFixed(1)}k px²` : `${area} px²`
      return `${rw}×${rh} · ${areaStr}`
    }
    if (unit === 'pct') {
      const total = Math.max(1, num(canvasW, 0) * num(canvasH, 0))
      const pct = total > 1 ? ((rw * rh) / total) * 100 : 0
      return `${rw}×${rh} · ${pct.toFixed(1)}%`
    }
    const ratio = formatAspectRatio(rw, rh)
    return `${rw} × ${rh} px${ratio ? ` (${ratio})` : ''}`
  }

  globalThis.ccCollage = {
    MAX_EDGE,
    MAX_PIXELS,
    DEFAULT_FILTER,
    FILTER_PRESETS,
    BG_GRADIENTS,
    MOCKUP_STYLES,
    LINE_ENDPOINTS,
    LINE_DASHES,
    BRACE_KINDS,
    STAMP_CATEGORIES,
    VECTOR_STAMPS,
    formatBadgeLabel,
    smoothStrokePoints,
    bubblePerimeterPt,
    nearestBubbleT,
    isInsideBubble,
    hitBubbleGreenHandle,
    adjustBubbleTailRoot,
    formatCanvasTimestamp,
    normalizeCompareSplits,
    toLocalAnnoPoint,
    hitPenHandle,
    hitLineEndpoint,
    hitCurveControl,
    hitCalloutTail,
    STYLE_PRESETS,
    computeMockupMetrics,
    hitLoupeSource,
    computeSmartSlices,
    extractStylePreset,
    median,
    recommendLayout,
    normalizeCrop,
    isCropped,
    croppedSourceRect,
    effectiveSize,
    normalizeFilter,
    isDefaultFilter,
    buildFilterString,
    parseRatio,
    clampSubtitleKeep,
    computeLayout,
    alignBoxes,
    distributeBoxes,
    matchBoxSize,
    computeWatermarkPositions,
    annotationBounds,
    hitAnnotation,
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
    rotatePointAround,
    snapLineShift,
    snapCanvasPoint,
    snapMeasurePoint,
    snapAnnotationBox,
    snapResizeEdge,
    parseKeycapTokens,
    formatAspectRatio,
    hexToRgb,
    formatColorSwatchValues,
    formatMeasureLabel,
    formatAreaLabel,
    hitZoomBoxSource,
    detectElementBoxFromRGBA,
    getBlueprintPathPoints,
    hitPolylineVertex,
    findNearestSegmentInsert,
    clampViewportPan,
    zoomViewportAt,
    hitCompareDivider,
    computeCompareSplitRatio,
  }
})()
