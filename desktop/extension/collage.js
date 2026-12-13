// 页面媒体总览：图片自动 / 对比分屏 / 手动自由排版拼接与标注工作台。
// 依赖：collage-logic.js (globalThis.ccCollage)、collage-render.js (globalThis.ccCollageRender)、overview.js 提供的 globalThis.ccOvFetchBlob。
;(() => {
  const C = globalThis.ccCollage
  const R = globalThis.ccCollageRender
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

  const makeDefaultItem = (base) => ({
    rot: 0,
    flipX: false,
    flipY: false,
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
    blend: 'source-over',
    filter: { ...C.DEFAULT_FILTER },
    crop: { x: 0, y: 0, w: 1, h: 1 },
    caption: '',
    ...base,
  })

  const st = {
    open: false,
    standalone: false,
    page: '',
    title: '',
    items: [],
    selId: null,
    selIds: [], // 多选 ID 列表（自由画布对齐/分布）
    workMode: 'auto', // 'auto' | 'compare' | 'free'
    autoMode: 'vertical', // 'vertical' | 'horizontal' | 'grid' | 'justified' | 'masonry' | 'magazine' | 'polaroid' | 'subtitle'
    rightTab: 'layout', // 'layout' | 'color' | 'decor' | 'export'
    // 工具与标注
    tool: 'select', // 'select' | 'text' | 'arrow' | 'line' | 'rect' | 'ellipse' | 'brush' | 'mosaic' | 'badge'
    annoColor: '#ef4444',
    annoBg: '#0f172a',
    annoSize: 12,
    mosaicKind: 'pixel', // 'pixel' | 'blur'
    annotations: [],
    _selAnnoId: null,
    get selAnnoId() {
      return this._selAnnoId
    },
    set selAnnoId(v) {
      this._selAnnoId = v || null
      if (this._selAnnoId) {
        this.selId = null
        this.selIds = []
      }
    },
    badgeNext: 1,
    textModal: null, // { id, x, y, isNew }
    // 自动排版参数
    sizeMode: 'auto',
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
    magazineTpl: 'hero-left',
    polaroidTilt: 3,
    subtitleKeep: 0.22,
    subtitleEdge: 'bottom',
    // 对比分屏 2.0 参数（支持 2~8 张自定义）
    compareCount: 2, // 2..8 或 'all'
    compareStyle: 'split-h', // 'split-h' | 'split-v' | 'diagonal' | 'side-by-side' | 'grid-sync'
    compareSplit: 0.5,
    compareSplits: [0.5],
    compareLabelA: 'Before',
    compareLabelB: 'After',
    compareLabels: ['Before', 'After'],
    compareLabelPos: 'tl', // 'tl' | 'bl' | 'tc' | 'none'
    compareSyncOn: false,
    compareSyncZoom: 1,
    compareSyncPanX: 0,
    compareSyncPanY: 0,
    compareLineColor: '#ffffff',
    compareLineW: 4,
    // Studio 2.1 左侧四合一抽屉与深度工具属性
    leftTab: 'layers', // 'layers' | 'assets' | 'stamps' | 'history'
    layerFilter: 'all', // 'all' | 'img' | 'anno'
    annoFillOn: false,
    annoFill: '#5b7cfa',
    annoDash: 'solid', // 'solid' | 'dashed' | 'dashdot' | 'dashdotdot' | 'dotted'
    annoEndpoint: 'none-solid',
    toolEndpoints: {
      line: 'none-none',
      polyline: 'none-none',
      blueprint: 'none-none',
      pen: 'none-none',
      arrow: 'none-solid',
      curveArrow: 'none-solid',
      doubleArrow: 'solid-solid',
      callout: 'none-dot',
      colorSwatch: 'none-dot',
    },
    braceKind: '{',
    annoRadius: 12,
    annoSmooth: true,
    polySmooth: false, // 折线与蓝图连接线默认关闭平滑
    annoSmoothLevel: 55, // 轨迹平滑强度（10-100）
    annoClosed: false, // 未封闭线条是否闭合（默认关）
    annoTextColor: '#ffffff', // 文字/编号独立颜色
    annoBold: true,
    badgeStep: 1, // 1 自增 | -1 自减
    badgeSize: 42, // 序号徽章默认半径 42
    badgeFontSize: 42, // 序号徽章默认字号 42
    measureSnapPt: null, // 间距测量尺实时捕捉点
    annoStroke: 12, // 边缘线/线条粗细（默认12）
    annoFontSize: 12, // 文字/气泡/注释卡字号（默认12）
    hiCap: 'butt', // 'butt' | 'round'
    areaHiShape: 'rect', // 'rect' | 'ellipse'
    hiIntensity: 80, // 荧光亮度与纯度（25-100）
    hiMode: 'vivid', // 'vivid' | 'neon' | 'multiply'
    bubbleShape: 'rect', // 'rect' | 'ellipse'
    lineHeight: 1.4,
    cutoutMode: 'cut', // 'cut'（剪切默认） | 'transparent' | 'clone'
    propBarCollapsed: false,
    cutoutRect: null,
    bpRoute: 'ortho', // 'ortho' | 'bezier'
    polyDraftId: null,
    polyPreviewPt: null,
    penDraftId: null,
    activePenHandle: null,
    hoverPenHandle: null,
    inlineEditing: null,
    groupActiveTool: { nav: 'select', lines: 'arrow', shapes: 'rect', text: 'text', draw: 'brush', fx: 'mosaic', inspect: 'measure' },
    // v1.33.0 新增 10 项高频工具状态
    tearDir: 'h', // 'h' 横向截断 | 'v' 纵向截断
    tearEdge: 'zigzag', // 'zigzag' | 'wave' | 'straight'
    tearRect: null,
    polySides: 6,
    keycapStyle: 'dark', // 'dark' | 'light' | 'accent'
    magicMode: 'blend', // 'blend' | 'solid'
    tileWmText: '仅供内部评审',
    tileWmAngle: -28,
    smartOutMode: 'rect', // 'rect' | 'areaHighlighter' | 'mosaic'
    smartDetectBox: null,
    // v1.33.2 属性栏增强与引线联动开关
    calloutLinkTail: false, // 引线注释卡/色卡端点与主体默认不联动
    swatchFormat: 'hex-rgb', // 'hex-rgb' | 'hex' | 'rgb' | 'hsl' | 'all'
    swatchStyle: 'card', // 'card' | 'pill' | 'chip'
    swatchTheme: 'dark', // 'dark' | 'light' | 'custom'
    swatchLeader: true,
    magicFeather: 3, // 智能涂抹消除边缘羽化 0~16px
    measureUnit: 'px', // 'px' | 'pt' | 'rem' | 'pct'
    areaUnit: 'px-ratio', // 'px-ratio' | 'px' | 'area' | 'pct'
    zoomLink: 'tangent', // 'tangent' | 'center' | 'none'
    zoomBadge: true,
    loupeCrosshair: false,
    loupeShape: 'ellipse',
    spotShape: 'rect',
    obfShape: 'rect',
    keycapFlat: false,
    tileWmGap: 2.4,
    smartTol: 26,
    smartPad: 4,
    tearAmp: 10,
    _lastSmartDetectAt: 0,
    annoOpacity: 100,
    badgeStyle: 'circle', // 'circle' | 'ring' | 'square' | 'alpha'
    marquee: null,
    historyLabels: [],
    futureLabels: [],
    spacePanning: false,
    // 自由画布参数
    freeW: 1440,
    freeH: 1440,
    moveMode: 'free',
    moveAngle: 45,
    checkFitOnSave: true,
    // 外观与装饰
    padding: 16,
    gap: 12,
    radius: 0,
    imgBorderW: 0,
    imgBorderColor: '#ffffff',
    imgShadow: 0,
    frameStyle: 'none',
    bgType: 'solid', // 'solid' | 'gradient' | 'pattern' | 'transparent'
    bg: '#ffffff',
    bgGrad1: '#141e30',
    bgGrad2: '#243b55',
    bgGradAngle: 135,
    bgPattern: 'dots',
    headerLeft: '',
    headerRight: '',
    headerTitle: '',
    headerSub: '',
    headerAlign: 'center',
    hfDivider: true,
    showTime: false,
    timeFormat: 'YYYY-MM-DD HH:mm',
    timePos: 'header',
    customTime: '',
    footerText: '',
    footerRight: '',
    showLabel: false,
    wmEnabled: false,
    wmText: 'ClearClip',
    wmMode: 'tile',
    wmColor: '#ffffff',
    wmSize: 28,
    wmOpacity: 28,
    wmAngle: -28,
    // 导出
    format: 'image/png',
    quality: 0.92,
    overPolicy: 'scale',
    pageMaxH: 8000,
    // Studio 2.0 套壳美化、智能辅助线、高级标注与切图
    mockupStyle: 'none', // 'none' | 'macos' | 'browser' | 'phone'
    mockupPadding: 48,
    mockupRadius: 16,
    mockupShadow: 40,
    mockupBorder: true,
    mockupTitle: '',
    smartGuides: true,
    annoBubble: false,
    loupeZoom: 2.2,
    spotDim: 0.6,
    sliceMode: 'xhs', // 'xhs' | 'grid9' | 'wechat' | 'customH'
    sliceMaxH: 1600,
    userStylePresets: [],
    pendingDraft: null,
    draftTimer: null,
    // 运行时视图与交互
    layout: { canvasW: 1080, canvasH: 1080, boxes: [], headerH: 0, footerH: 0 },
    guides: [],
    distances: [],
    moveGuide: null,
    drag: null,
    canvasCrop: null,
    imgCrop: null,
    fitModalResolve: null,
    history: [],
    future: [],
    showGrid: false,
    viewZoom: null, // null 表示自动适应窗口
    viewPanX: 0,
    viewPanY: 0,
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
          bgType: st.bgType,
          bg: st.bg,
          bgGrad1: st.bgGrad1,
          bgGrad2: st.bgGrad2,
          bgGradAngle: st.bgGradAngle,
          bgPattern: st.bgPattern,
          frameStyle: st.frameStyle,
          imgBorderW: st.imgBorderW,
          imgBorderColor: st.imgBorderColor,
          imgShadow: st.imgShadow,
          mockupStyle: st.mockupStyle,
          mockupPadding: st.mockupPadding,
          mockupRadius: st.mockupRadius,
          mockupShadow: st.mockupShadow,
          mockupBorder: st.mockupBorder,
          smartGuides: st.smartGuides,
          format: st.format,
          quality: st.quality,
          checkFitOnSave: st.checkFitOnSave,
        },
      })
    } catch { /* ignore */ }
  }

  async function loadPrefs() {
    try {
      const r = await (globalThis.browser ?? globalThis.chrome)?.storage?.local?.get(['collagePrefs', 'collageStylePresets'])
      if (Array.isArray(r?.collageStylePresets)) st.userStylePresets = r.collageStylePresets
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
      if (['solid', 'gradient', 'pattern', 'transparent'].includes(p.bgType)) st.bgType = p.bgType
      if (typeof p.bg === 'string') st.bg = p.bg
      if (typeof p.bgGrad1 === 'string') st.bgGrad1 = p.bgGrad1
      if (typeof p.bgGrad2 === 'string') st.bgGrad2 = p.bgGrad2
      if (Number.isFinite(Number(p.bgGradAngle))) st.bgGradAngle = Number(p.bgGradAngle)
      if (['dots', 'grid', 'diagonal'].includes(p.bgPattern)) st.bgPattern = p.bgPattern
      if (['none', 'border', 'film', 'cinema'].includes(p.frameStyle)) st.frameStyle = p.frameStyle
      if (Number.isFinite(Number(p.imgBorderW))) st.imgBorderW = Number(p.imgBorderW)
      if (typeof p.imgBorderColor === 'string') st.imgBorderColor = p.imgBorderColor
      if (Number.isFinite(Number(p.imgShadow))) st.imgShadow = Number(p.imgShadow)
      if (['image/png', 'image/jpeg', 'image/webp'].includes(p.format)) st.format = p.format
      if (Number.isFinite(Number(p.quality))) st.quality = Number(p.quality)
      if (typeof p.checkFitOnSave === 'boolean') st.checkFitOnSave = p.checkFitOnSave
      if (C.MOCKUP_STYLES.includes(p.mockupStyle)) st.mockupStyle = p.mockupStyle
      if (Number.isFinite(Number(p.mockupPadding))) st.mockupPadding = Number(p.mockupPadding)
      if (Number.isFinite(Number(p.mockupRadius))) st.mockupRadius = Number(p.mockupRadius)
      if (Number.isFinite(Number(p.mockupShadow))) st.mockupShadow = Number(p.mockupShadow)
      if (typeof p.mockupBorder === 'boolean') st.mockupBorder = p.mockupBorder
      if (typeof p.smartGuides === 'boolean') st.smartGuides = p.smartGuides
    } catch { /* ignore */ }
  }

  function activeMockup(layout = st.layout) {
    if (st.canvasCrop || !st.mockupStyle || st.mockupStyle === 'none') {
      return C.computeMockupMetrics(layout.canvasW, layout.canvasH, { mockupStyle: 'none' })
    }
    return C.computeMockupMetrics(layout.canvasW, layout.canvasH, st)
  }

  function scheduleDraftSave() {
    if (!st.open || !st.items.length) return
    clearTimeout(st.draftTimer)
    st.draftTimer = setTimeout(() => {
      try {
        const draft = {
          ts: Date.now(),
          workMode: st.workMode,
          autoMode: st.autoMode,
          mockupStyle: st.mockupStyle,
          mockupPadding: st.mockupPadding,
          mockupRadius: st.mockupRadius,
          mockupShadow: st.mockupShadow,
          mockupBorder: st.mockupBorder,
          mockupTitle: st.mockupTitle,
          bgType: st.bgType,
          bg: st.bg,
          bgGrad1: st.bgGrad1,
          bgGrad2: st.bgGrad2,
          bgGradAngle: st.bgGradAngle,
          padding: st.padding,
          gap: st.gap,
          radius: st.radius,
          headerTitle: st.headerTitle,
          headerSub: st.headerSub,
          footerText: st.footerText,
          annotations: st.annotations,
          badgeNext: st.badgeNext,
        }
        ;(globalThis.browser ?? globalThis.chrome)?.storage?.local?.set({ collageDraftV2: draft })
      } catch { /* ignore */ }
    }, 800)
  }

  async function checkPendingDraft() {
    try {
      const r = await (globalThis.browser ?? globalThis.chrome)?.storage?.local?.get('collageDraftV2')
      const d = r?.collageDraftV2
      if (!d || typeof d !== 'object' || Date.now() - Number(d.ts || 0) > 7 * 86400_000) return
      const hasAnnos = Array.isArray(d.annotations) && d.annotations.length > 0
      const hasCustom = hasAnnos || d.mockupStyle !== 'none' || d.headerTitle || d.footerText
      if (!hasCustom) return
      st.pendingDraft = d
      const dt = new Date(d.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      const el = $('cDraftText')
      if (el) el.textContent = `检测到 ${dt} 的自动保存草稿（${hasAnnos ? `${d.annotations.length} 条标注 · ` : ''}含排版与外观设置）`
      $('cDraftBanner')?.classList.remove('hidden')
    } catch { /* ignore */ }
  }

  function clearSavedDraft() {
    st.pendingDraft = null
    $('cDraftBanner')?.classList.add('hidden')
    try {
      ;(globalThis.browser ?? globalThis.chrome)?.storage?.local?.remove('collageDraftV2')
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
      compareCount: st.compareCount,
      compareStyle: st.compareStyle,
      compareSplit: st.compareSplit,
      compareSplits: st.compareSplits,
      compareLabels: st.compareLabels,
      compareLabelPos: st.compareLabelPos,
      compareSyncOn: st.compareSyncOn,
      compareSyncZoom: st.compareSyncZoom,
      annotations: st.annotations,
      badgeNext: st.badgeNext,
      items: st.items.map(({ id, rot, flipX, flipY, zoom, panX, panY, fx, fy, fw, fh, visible, locked, opacity, blend, filter, crop }) => ({
        id,
        rot,
        flipX,
        flipY: Boolean(flipY),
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
        blend: blend || 'source-over',
        filter: C.normalizeFilter(filter),
        crop: C.normalizeCrop(crop),
      })),
    })
  }

  function pushHistory(label = '更新画布') {
    const snap = snapshot()
    if (st.history[st.history.length - 1] === snap) return
    st.history.push(snap)
    st.historyLabels.push(label)
    if (st.history.length > 60) {
      st.history.shift()
      st.historyLabels.shift()
    }
    st.future = []
    st.futureLabels = []
    updateUndoButtons()
    renderHistoryList()
    scheduleDraftSave()
  }

  function applySnapshot(snap) {
    const s = JSON.parse(snap)
    st.workMode = s.workMode
    st.autoMode = s.autoMode
    st.freeW = s.freeW
    st.freeH = s.freeH
    st.compareCount = s.compareCount ?? 2
    st.compareStyle = s.compareStyle || 'split-h'
    st.compareSplit = s.compareSplit ?? 0.5
    st.compareSplits = Array.isArray(s.compareSplits) ? s.compareSplits : [st.compareSplit]
    st.compareLabels = Array.isArray(s.compareLabels) ? s.compareLabels : [st.compareLabelA, st.compareLabelB]
    st.compareLabelPos = s.compareLabelPos || 'tl'
    st.compareSyncOn = Boolean(s.compareSyncOn)
    st.compareSyncZoom = Number(s.compareSyncZoom) || 1
    st.annotations = Array.isArray(s.annotations) ? s.annotations : []
    st.badgeNext = Number(s.badgeNext) || 1
    if (!st.annotations.some((a) => a.id === st.selAnnoId)) st.selAnnoId = null
    const byId = new Map(st.items.map((x) => [x.id, x]))
    const next = []
    for (const m of s.items) {
      const it = byId.get(m.id)
      if (!it) continue
      Object.assign(it, {
        rot: m.rot,
        flipX: m.flipX,
        flipY: Boolean(m.flipY),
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
        blend: m.blend || 'source-over',
        filter: C.normalizeFilter(m.filter),
        crop: C.normalizeCrop(m.crop),
      })
      next.push(it)
    }
    st.items = next
    if (!st.items.some((x) => x.id === st.selId)) st.selId = st.items[0]?.id || null
    st.selIds = st.selIds.filter((id) => st.items.some((x) => x.id === id))
    if (!st.selIds.length && st.selId) st.selIds = [st.selId]
    syncControls()
    renderList()
    recomputeAndDraw()
  }

  function undo() {
    if (st.history.length <= 1) return
    st.future.push(st.history.pop())
    st.futureLabels.push(st.historyLabels.pop() || '操作')
    applySnapshot(st.history[st.history.length - 1])
    updateUndoButtons()
    renderHistoryList()
  }

  function redo() {
    if (!st.future.length) return
    const next = st.future.pop()
    st.history.push(next)
    st.historyLabels.push(st.futureLabels.pop() || '操作')
    applySnapshot(next)
    updateUndoButtons()
    renderHistoryList()
  }

  function jumpHistory(targetIdx) {
    if (targetIdx < 0 || targetIdx >= st.history.length) return
    while (st.history.length - 1 > targetIdx) {
      st.future.push(st.history.pop())
      st.futureLabels.push(st.historyLabels.pop() || '操作')
    }
    applySnapshot(st.history[st.history.length - 1])
    updateUndoButtons()
    renderHistoryList()
  }

  function updateUndoButtons() {
    $('cUndo').disabled = st.history.length <= 1
    $('cRedo').disabled = !st.future.length
  }

  function labelHeight() {
    return st.showLabel ? 30 : 0
  }

  function headerHeight() {
    const hasTopMeta = Boolean(st.headerLeft || st.headerRight || (st.showTime && st.timePos === 'header'))
    const hasTitle = Boolean(st.headerTitle)
    const hasSub = Boolean(st.headerSub || (st.showTime && st.timePos === 'sub'))
    if (!hasTopMeta && !hasTitle && !hasSub) return 0
    let h = 16
    if (hasTopMeta) h += 28
    if (hasTitle) h += 42
    if (hasSub) h += 28
    return Math.max(48, h)
  }

  function footerHeight() {
    const hasFoot = Boolean(st.footerText || st.footerRight || (st.showTime && st.timePos === 'footer'))
    return hasFoot ? 48 : 0
  }

  function computeCurrentLayout() {
    const hh = headerHeight()
    const fh = footerHeight()
    if (st.workMode === 'free') {
      const lh = labelHeight()
      return {
        canvasW: Math.max(200, Math.round(st.freeW)),
        canvasH: Math.max(200, Math.round(st.freeH)),
        headerH: hh,
        footerH: fh,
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
      mode: st.workMode === 'compare' ? 'compare' : st.autoMode,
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
      magazineTpl: st.magazineTpl,
      polaroidTilt: st.polaroidTilt,
      subtitleKeep: st.subtitleKeep,
      subtitleEdge: st.subtitleEdge,
      compareCount: st.compareCount,
      compareStyle: st.compareStyle,
      compareSplit: st.compareSplit,
      compareSplits: st.compareSplits,
      labelHeight: labelHeight(),
      headerHeight: hh,
      footerHeight: fh,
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

  // ---------- 预览底层缓存、CPU 采样缓存与 rAF 合帧绘制 ----------

  const MAX_PREVIEW_BACKING_EDGE = 2400
  const MAX_PREVIEW_BACKING_PIXELS = 2400 * 2400
  const MAX_SAMPLE_EDGE = 1400

  let _baseCache = { canvas: null, key: '', w: 0, h: 0 }
  let _sampleCache = { canvas: null, ctx: null, key: '', imgData: null, w: 0, h: 0, scale: 1, mkContentX: 0, mkContentY: 0 }
  let _drawRaf = 0
  let _drawNeedsLayout = false

  function computeSceneContentKey(mk) {
    const L = st.layout
    if (!L) return ''
    const cropPart = st.canvasCrop ? `crop:${st.canvasCrop.rect.x},${st.canvasCrop.rect.y},${st.canvasCrop.rect.w},${st.canvasCrop.rect.h}` : ''
    const itemParts = st.items.map((it) => {
      const c = it.crop ? `${it.crop.x},${it.crop.y},${it.crop.w},${it.crop.h}` : ''
      const f = it.filter ? `${it.filter.brightness},${it.filter.contrast},${it.filter.saturate},${it.filter.hue},${it.filter.blur},${it.filter.grayscale},${it.filter.sepia},${it.filter.invert}` : ''
      return `${it.id}:${it.visible !== false ? 1 : 0}:${it.bmp ? 1 : 0}:${it.w}x${it.h}:${it.rot || 0}:${it.flipX ? 1 : 0}${it.flipY ? 1 : 0}:${it.fit || ''}:${it.zoom || 1}:${it.panX || 0},${it.panY || 0}:${it.opacity ?? 1}:${it.blend || ''}:${it.label || ''}:${c}:${f}`
    }).join('|')
    const boxParts = (L.boxes || []).map((b) => `${b.id}@${b.x},${b.y},${b.w},${b.h},${b.fit || ''}`).join('|')
    const cmpPart = st.workMode === 'compare'
      ? `cmp:${st.compareStyle || ''}:${st.compareDir || ''}:${st.compareCount || ''}:${(st.compareSplits || [st.compareSplit]).join(',')}:${st.compareLabelStyle || ''}:${st.compareLabelPos || ''}:${st.compareLabelA || ''}:${st.compareLabelB || ''}:${st.compareLineColor || ''}:${st.compareLineW || ''}:${st.compareSyncOn ? 1 : 0}:${st.compareSyncZoom || 1}:${st.compareSyncPanX || 0},${st.compareSyncPanY || 0}:${(st.compareLabels || []).join(',')}`
      : ''
    return [
      L.canvasW, L.canvasH,
      st.workMode, st.bgType, st.bg, st.bgGrad, st.bgPattern, st.bgPatternColor, st.bgPatternGap,
      st.frameStyle, st.frameColor, st.frameWidth, st.radius, st.shadow, st.borderWidth, st.borderColor, st.imgBorderW || 0, st.imgBorderColor || '', st.imgShadow || 0, st.showLabel ? 1 : 0,
      st.mockupStyle, st.mockupPadding, st.mockupRadius, st.mockupShadow, st.mockupBorder !== false ? 1 : 0, st.mockupTitle || '',
      mk.totalW, mk.totalH, mk.contentX, mk.contentY,
      st.headerText || '', st.headerRight || '', st.headerSub || '', st.headerAlign || '', st.headerSize || '', st.headerColor || '', st.headerBg || '',
      st.footerText || '', st.footerRight || '', st.timeEnabled ? 1 : 0, st.timeFmt || '', st.timePos || '', st.customTime || '',
      cropPart, cmpPart, boxParts, itemParts,
    ].join('#')
  }

  /** 获取底层静态画布的 CPU ImageData（惰性渲染到 willReadFrequently 离屏画布，避免 GPU→CPU 读回卡顿，也不受标注/色卡引线干扰）。 */
  function getSampleData() {
    if (!st.layout || !st.items.length) return null
    const mk = activeMockup(st.layout)
    const sceneKey = computeSceneContentKey(mk)
    if (_sampleCache.imgData && _sampleCache.key === sceneKey) return _sampleCache
    const totalW = Math.max(1, mk.totalW)
    const totalH = Math.max(1, mk.totalH)
    const sampleScale = Math.min(1, MAX_SAMPLE_EDGE / Math.max(totalW, totalH))
    const sw = Math.max(1, Math.round(totalW * sampleScale))
    const sh = Math.max(1, Math.round(totalH * sampleScale))
    if (!_sampleCache.canvas) {
      _sampleCache.canvas = document.createElement('canvas')
      _sampleCache.ctx = _sampleCache.canvas.getContext('2d', { willReadFrequently: true })
    }
    if (_sampleCache.canvas.width !== sw) _sampleCache.canvas.width = sw
    if (_sampleCache.canvas.height !== sh) _sampleCache.canvas.height = sh
    try {
      const renderBase = R.renderBaseToContext || R.renderToContext
      renderBase(_sampleCache.ctx, st, st.layout, {
        scale: sampleScale,
        outW: sw,
        outH: sh,
        viewOffsetX: 0,
        viewOffsetY: 0,
        viewW: totalW,
        viewH: totalH,
        showOverlay: false,
        skipGrid: true,
      })
      _sampleCache.imgData = _sampleCache.ctx.getImageData(0, 0, sw, sh)
      _sampleCache.key = sceneKey
      _sampleCache.w = sw
      _sampleCache.h = sh
      _sampleCache.scale = sampleScale
      _sampleCache.mkContentX = mk.contentX || 0
      _sampleCache.mkContentY = mk.contentY || 0
      return _sampleCache
    } catch {
      return null
    }
  }

  /** 从 CPU 采样缓存读取画布内容坐标 (pt.x, pt.y) 处的 RGB 颜色。 */
  function sampleCanvasPixel(pt) {
    const cache = getSampleData()
    if (!cache || !cache.imgData) return null
    const sx = Math.max(0, Math.min(cache.w - 1, Math.round((pt.x + cache.mkContentX) * cache.scale)))
    const sy = Math.max(0, Math.min(cache.h - 1, Math.round((pt.y + cache.mkContentY) * cache.scale)))
    const off = (sy * cache.w + sx) * 4
    const d = cache.imgData.data
    return { r: d[off], g: d[off + 1], b: d[off + 2], a: d[off + 3] }
  }

  function drawFrameFast() {
    if (!st.layout) st.layout = computeCurrentLayout()
    const stage = $('cStage')
    const cv = $('cCanvas')
    if (!stage || !cv) return null
    const availW = Math.max(260, stage.clientWidth - 36)
    const availH = Math.max(220, stage.clientHeight - 36)
    const mk = activeMockup(st.layout)
    let viewOffsetX = 0
    let viewOffsetY = 0
    let viewW = mk.totalW
    let viewH = mk.totalH
    if (st.canvasCrop) {
      if (!st.canvasCrop.ws) {
        st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
      }
      viewOffsetX = st.canvasCrop.ws.minX
      viewOffsetY = st.canvasCrop.ws.minY
      viewW = st.canvasCrop.ws.width
      viewH = st.canvasCrop.ws.height
    }
    const autoFit = Math.min(1, availW / viewW, availH / viewH)
    const fitScale = st.canvasCrop || st.viewZoom === null ? autoFit : Math.max(0.15, Math.min(4, st.viewZoom))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    st.viewScale = fitScale
    st.viewOffsetX = viewOffsetX
    st.viewOffsetY = viewOffsetY
    const cssW = Math.max(1, Math.round(viewW * fitScale))
    const cssH = Math.max(1, Math.round(viewH * fitScale))
    if (st.canvasCrop || st.viewZoom === null) {
      st.viewPanX = 0
      st.viewPanY = 0
    } else if (C.clampViewportPan) {
      const clamped = C.clampViewportPan(st.viewPanX, st.viewPanY, cssW, cssH, stage.clientWidth, stage.clientHeight, 24)
      st.viewPanX = clamped.panX
      st.viewPanY = clamped.panY
    }
    const cssWStr = `${cssW}px`
    const cssHStr = `${cssH}px`
    if (cv.style.width !== cssWStr) cv.style.width = cssWStr
    if (cv.style.height !== cssHStr) cv.style.height = cssHStr
    const tfm = st.viewPanX || st.viewPanY ? `translate(${st.viewPanX}px, ${st.viewPanY}px)` : ''
    if (cv.style.transform !== tfm) cv.style.transform = tfm

    // 限制后备缓冲区像素上限（防止 200%~400% 缩放时分配超大 GPU 纹理）且仅在尺寸变化时重分配
    const rawW = Math.max(1, Math.round(cssW * dpr))
    const rawH = Math.max(1, Math.round(cssH * dpr))
    const edgeCap = Math.min(1, MAX_PREVIEW_BACKING_EDGE / Math.max(rawW, rawH))
    const pxCap = Math.min(1, Math.sqrt(MAX_PREVIEW_BACKING_PIXELS / Math.max(1, rawW * rawH)))
    const backingCap = Math.min(edgeCap, pxCap)
    const targetW = Math.max(1, Math.round(rawW * backingCap))
    const targetH = Math.max(1, Math.round(rawH * backingCap))
    const renderScale = fitScale * dpr * backingCap
    if (cv.width !== targetW) cv.width = targetW
    if (cv.height !== targetH) cv.height = targetH

    if (st.items.length > 0) {
      const ctx = cv.getContext('2d')
      try {
        const baseKey = `${targetW}x${targetH}@${renderScale.toFixed(4)}@${viewOffsetX},${viewOffsetY}@g${st.showGrid ? 1 : 0}@${computeSceneContentKey(mk)}`
        if (R.renderBaseToContext && R.renderOverlayToContext) {
          if (!_baseCache.canvas) _baseCache.canvas = document.createElement('canvas')
          if (_baseCache.key !== baseKey || _baseCache.w !== targetW || _baseCache.h !== targetH) {
            if (_baseCache.canvas.width !== targetW) _baseCache.canvas.width = targetW
            if (_baseCache.canvas.height !== targetH) _baseCache.canvas.height = targetH
            const bctx = _baseCache.canvas.getContext('2d')
            R.renderBaseToContext(bctx, st, st.layout, {
              scale: renderScale,
              outW: targetW,
              outH: targetH,
              viewOffsetX,
              viewOffsetY,
              viewW,
              viewH,
              showOverlay: true,
            })
            _baseCache.key = baseKey
            _baseCache.w = targetW
            _baseCache.h = targetH
          }
          ctx.clearRect(0, 0, targetW, targetH)
          ctx.drawImage(_baseCache.canvas, 0, 0)
          R.renderOverlayToContext(ctx, st, st.layout, {
            scale: renderScale,
            outW: targetW,
            outH: targetH,
            viewOffsetX,
            viewOffsetY,
            viewW,
            viewH,
            showOverlay: true,
          })
        } else {
          R.renderToContext(ctx, st, st.layout, {
            scale: renderScale,
            outW: targetW,
            outH: targetH,
            viewOffsetX,
            viewOffsetY,
            viewW,
            viewH,
            showOverlay: true,
          })
        }
      } catch (err) {
        console.error('[ClearClip Collage] render error:', err)
      }
    } else {
      cv.getContext('2d')?.clearRect(0, 0, cv.width, cv.height)
    }
    return { fitScale, mk }
  }

  /** rAF 合帧快速重绘：复用底层缓存仅重绘标注与交互覆盖层，跳过布局重算与侧边栏 DOM 同步。 */
  function scheduleDraw() {
    if (_drawRaf) return
    _drawRaf = requestAnimationFrame(() => {
      _drawRaf = 0
      const needLayout = _drawNeedsLayout
      _drawNeedsLayout = false
      if (needLayout) st.layout = computeCurrentLayout()
      drawFrameFast()
    })
  }

  /** rAF 合帧重算布局并重绘（用于拖拽图片图层/对比分割线/裁切框期间，跳过侧边栏 DOM 重建）。 */
  function scheduleLayoutDraw() {
    _drawNeedsLayout = true
    scheduleDraw()
  }

  function recomputeAndDraw() {
    if (_drawRaf) {
      cancelAnimationFrame(_drawRaf)
      _drawRaf = 0
      _drawNeedsLayout = false
    }
    st.layout = computeCurrentLayout()
    const res = drawFrameFast()
    if (!res) return
    const { fitScale, mk } = res
    if (st.items.length > 0) {
      $('cViewPct').textContent = `${Math.round(fitScale * 100)}%`
    } else {
      $('cViewPct').textContent = '适应'
    }
    const topDim = $('cTopDim')
    if (topDim) topDim.textContent = st.items.length ? `${mk.totalW} × ${mk.totalH}` : '0 × 0'
    updateExportInfo()
    updateSelBar()
    updateToolPropsUI()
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
    const mk = activeMockup(st.layout)
    const canvasW = mk.totalW
    const canvasH = mk.totalH
    const lim = C.checkLimits(canvasW, canvasH)
    $('cDropEmpty')?.classList.toggle('hidden', st.items.length > 0 || st.loading)
    $('cCanvas').classList.toggle('hidden', st.items.length === 0)
    const annoPart = st.annotations.length ? ` · ${st.annotations.length} 标注` : ''
    const mkPart = mk.active ? ` · ${mk.style.toUpperCase()}套壳` : ''
    $('cDim').textContent = st.items.length
      ? `${canvasW} × ${canvasH} px · ${st.items.length} 张${annoPart}${mkPart} · ${formatBytes(estimateBytes(canvasW, canvasH))}`
      : '尚未添加图片'
    const warn = $('cLimitWarn')
    warn.classList.toggle('hidden', lim.ok)
    if (!lim.ok) {
      const scaledW = Math.round(canvasW * lim.scale)
      const scaledH = Math.round(canvasH * lim.scale)
      const pages = C.sliceVerticalPages(st.layout, st.pageMaxH)
      $('cLimitText').textContent = `${lim.reason}。将按所选策略导出（缩放为 ${scaledW}×${scaledH}，或分成 ${pages.length} 张长图）。`
    }
    const dis = !st.items.length || st.loading
    $('cExportSave').disabled = dis
    $('cExportCopy').disabled = dis
    if ($('cTopExport')) $('cTopExport').disabled = dis
    if ($('cTopCopy')) $('cTopCopy').disabled = dis
    if ($('cExportSliceZip')) $('cExportSliceZip').disabled = dis
    $('cCropCanvasBtn').disabled = dis
    const sliceInfo = $('cSliceInfo')
    if (sliceInfo && st.items.length) {
      const slices = C.computeSmartSlices(canvasW, canvasH, { mode: st.sliceMode, maxH: st.sliceMaxH })
      sliceInfo.textContent = `当前画布将切分为 ${slices.length} 张图片并打包 ZIP`
    }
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

  function endpointSvgHtml(epId) {
    const def = (C.LINE_ENDPOINTS || []).find((x) => x.id === epId) || { start: 'none', end: 'none' }
    const x1 = def.start === 'none' ? 4 : 8
    const x2 = def.end === 'none' ? 48 : 44
    let extra = ''
    if (def.start === 'dot') extra += '<circle cx="6" cy="9" r="3" fill="currentColor"/>'
    else if (def.start === 'open') extra += '<polyline points="11,5 4,9 11,13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    else if (def.start === 'solid') extra += '<polygon points="3,9 12,4.5 12,13.5" fill="currentColor"/>'
    if (def.end === 'dot') extra += '<circle cx="46" cy="9" r="3" fill="currentColor"/>'
    else if (def.end === 'open') extra += '<polyline points="41,5 48,9 41,13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
    else if (def.end === 'solid') extra += '<polygon points="49,9 40,4.5 40,13.5" fill="currentColor"/>'
    return `<svg width="52" height="18" viewBox="0 0 52 18" aria-hidden="true"><line x1="${x1}" y1="9" x2="${x2}" y2="9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>${extra}</svg>`
  }

  function dashSvgHtml(dashId) {
    const map = { solid: '', dashed: '7,4', dashdot: '8,3,2,3', dashdotdot: '8,2.5,2,2.5,2,2.5', dotted: '2,3' }
    const da = map[dashId] || ''
    return `<svg width="52" height="16" viewBox="0 0 52 16" aria-hidden="true"><line x1="3" y1="8" x2="49" y2="8" stroke="currentColor" stroke-width="2.2" stroke-linecap="${dashId === 'dotted' ? 'round' : 'butt'}"${da ? ` stroke-dasharray="${da}"` : ''}/></svg>`
  }

  function getToolEndpoint(tool) {
    if (tool && st.toolEndpoints && st.toolEndpoints[tool]) return st.toolEndpoints[tool]
    if (['line', 'polyline', 'blueprint', 'pen'].includes(tool)) return 'none-none'
    if (tool === 'doubleArrow') return 'solid-solid'
    return st.annoEndpoint || 'none-solid'
  }

  function syncVisualDropdowns(selA, effTool = st.tool) {
    const curEp = selA?.endpoint || getToolEndpoint(effTool)
    const curDash = selA?.dash || st.annoDash || 'solid'
    if ($('cEndpointPreview')) $('cEndpointPreview').innerHTML = endpointSvgHtml(curEp)
    if ($('cDashPreview')) $('cDashPreview').innerHTML = dashSvgHtml(curDash)
    document.querySelectorAll('#cEndpointMenu button[data-ep]').forEach((b) => b.classList.toggle('on', b.dataset.ep === curEp))
    document.querySelectorAll('#cDashMenu button[data-dash]').forEach((b) => b.classList.toggle('on', b.dataset.dash === curDash))
  }

  function updateToolPropsUI() {
    document.querySelectorAll('#cTools button[data-tool]').forEach((b) => {
      const isOn = b.dataset.tool === st.tool
      b.classList.toggle('on', isOn)
      if (isOn) {
        const grpEl = b.closest('.st-tgrp')
        const grpKey = grpEl?.dataset.group
        if (grpKey) st.groupActiveTool[grpKey] = st.tool
        const ico = grpEl?.querySelector('.st-tgrp-ico')
        const svg = b.querySelector('svg')
        if (ico && svg) ico.innerHTML = svg.outerHTML
      }
    })
    document.querySelectorAll('#cTools .st-tgrp').forEach((g) => {
      const hasOn = Boolean(g.querySelector('button[data-tool].on'))
      g.classList.toggle('on', hasOn)
      g.querySelector('.st-tgrp-btn')?.classList.toggle('on', hasOn)
    })
    const selA = st.annotations.find((x) => x.id === st.selAnnoId)
    const it = st.items.find((x) => x.id === st.selId)
    const isAnnoCtx = !st.canvasCrop && ((st.tool !== 'select' && st.tool !== 'hand') || Boolean(selA))
    const isImgCtx = !st.canvasCrop && !isAnnoCtx && Boolean(it)
    const bar = $('cUnifiedBar')
    if (bar) {
      bar.classList.toggle('hidden', !isAnnoCtx && !isImgCtx)
      bar.classList.toggle('collapsed', Boolean(st.propBarCollapsed))
    }
    if ($('cPropBarToggle')) {
      $('cPropBarToggle').textContent = st.propBarCollapsed ? '▾ 属性' : '▴'
      $('cPropBarToggle').title = st.propBarCollapsed ? '展开属性栏' : '收起属性栏'
    }
    $('cImgOnlyProps')?.classList.toggle('hidden', !isImgCtx)
    $('cAnnoOnlyProps')?.classList.toggle('hidden', !isAnnoCtx)

    const effTool = st.tool !== 'select' && st.tool !== 'hand' ? st.tool : selA ? selA.type : 'select'
    const isText = effTool === 'text' || effTool === 'callout'
    const isBubble = effTool === 'bubble'
    const isCloseableLine = ['polyline', 'blueprint', 'pen', 'brush'].includes(effTool)
    const isLineClosed = isCloseableLine && (selA ? Boolean(selA.closed) : Boolean(st.annoClosed))
    const isSwatch = effTool === 'colorSwatch'
    const swatchShowLeader = isSwatch && (selA?.type === 'colorSwatch' ? selA.showLeader !== false : st.swatchLeader !== false)
    const swatchCustomTheme = isSwatch && ((selA?.type === 'colorSwatch' ? selA.swatchTheme : st.swatchTheme) === 'custom')
    const isOpenLine = (['arrow', 'doubleArrow', 'curveArrow', 'line', 'polyline', 'blueprint', 'pen', 'callout'].includes(effTool) || swatchShowLeader) && !isLineClosed
    const isClosedShape = ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'parallelogram', 'polygon', 'star', 'cloud', 'bubble'].includes(effTool) || isLineClosed
    const isStroke = isOpenLine || isClosedShape || effTool === 'brace' || effTool === 'measure' || effTool === 'areaMeasure' || effTool === 'zoomBox' || effTool === 'obfuscateOut' || effTool === 'spotlight' || effTool === 'loupe'
    const isStrokeWidthable = isStroke || effTool === 'brush' || effTool === 'highlighter' || effTool === 'magicEraser'
    const isHi = effTool === 'highlighter' || effTool === 'areaHighlighter'
    const isSmoothable = ['brush', 'highlighter', 'polyline', 'blueprint'].includes(effTool)
    const isRadiusable = ['rect', 'roundRect', 'triangle', 'diamond', 'parallelogram', 'polygon', 'star', 'zoomBox', 'callout', 'colorSwatch', 'areaMeasure', 'keycap'].includes(effTool)
      || (effTool === 'bubble' && (selA?.shape || st.bubbleShape) !== 'ellipse')
      || (effTool === 'areaHighlighter' && (selA?.shape || st.areaHiShape) !== 'ellipse')
      || (effTool === 'spotlight' && (selA?.shape || st.spotShape) !== 'ellipse')
      || (effTool === 'obfuscateOut' && (selA?.shape || st.obfShape) !== 'ellipse')
    const isTextOrBadge = isText || isBubble || effTool === 'badge' || effTool === 'keycap'
    const isFontSizable = isTextOrBadge || effTool === 'tileWatermark' || effTool === 'areaMeasure' || effTool === 'measure' || isSwatch
    const isBp = effTool === 'blueprint'
    const isMosaic = effTool === 'mosaic' || effTool === 'mosaicBrush' || effTool === 'obfuscateOut'
    const isBadge = effTool === 'badge'
    const isLoupe = effTool === 'loupe' || effTool === 'zoomBox'
    const isSpot = effTool === 'spotlight'
    const isEye = effTool === 'eyedropper'
    const isEraser = effTool === 'eraser'
    const isCutout = effTool === 'cutout'
    const isTear = effTool === 'tear'
    const isPolygon = effTool === 'polygon'
    const isKeycap = effTool === 'keycap'
    const isMagic = effTool === 'magicEraser'
    const isTileWm = effTool === 'tileWatermark'
    const isSmart = effTool === 'smartDetect'

    if (isAnnoCtx) {
      const meta = ANNO_META[effTool]
      if ($('cSelName')) {
        $('cSelName').textContent = selA
          ? `${meta ? meta.ico + ' ' + meta.label : effTool}${selA.locked ? ' [已锁]' : ''}`
          : `${meta ? meta.ico + ' ' + meta.label : effTool}`
      }
      const hideMainColor = isEye || isEraser || isCutout || effTool === 'mosaic' || effTool === 'mosaicBrush' || isTear || isMagic || (isSwatch && !swatchCustomTheme)
      $('cQuickColors')?.classList.toggle('hidden', hideMainColor)
      $('cAnnoColorWrap')?.classList.toggle('hidden', hideMainColor)
      if ($('cAnnoColor') && selA?.color && /^#[0-9a-f]{6}$/i.test(selA.color)) {
        $('cAnnoColor').value = selA.color
      }
      $('cAnnoClosedWrap')?.classList.toggle('hidden', !isCloseableLine)
      if ($('cAnnoClosed')) $('cAnnoClosed').checked = isLineClosed
      $('cAnnoTextColorWrap')?.classList.toggle('hidden', !(isTextOrBadge || swatchCustomTheme))
      if ($('cAnnoTextColor')) {
        const tc = selA
          ? (selA.textColor || (selA.type === 'text' ? selA.color : selA.type === 'bubble' ? '#1e293b' : '#ffffff'))
          : (effTool === 'bubble' ? '#1e293b' : effTool === 'text' ? st.annoColor : st.annoTextColor)
        if (/^#[0-9a-f]{6}$/i.test(tc || '')) $('cAnnoTextColor').value = tc
      }
      $('cAnnoBoldBtn')?.classList.toggle('hidden', !(isTextOrBadge || isTileWm))
      if ($('cAnnoBoldBtn')) {
        const isBold = selA ? selA.bold !== false : st.annoBold !== false
        $('cAnnoBoldBtn').classList.toggle('on', isBold)
      }
      $('cAnnoFillWrap')?.classList.toggle('hidden', !(isClosedShape || effTool === 'areaMeasure'))
      $('cAnnoBgWrap')?.classList.toggle('hidden', !(isText || swatchCustomTheme))
      if ($('cAnnoBg') && selA?.bgColor && /^#[0-9a-f]{6}$/i.test(selA.bgColor)) {
        $('cAnnoBg').value = selA.bgColor
      }
      $('cAnnoBubbleWrap')?.classList.toggle('hidden', effTool !== 'text')
      const showCalloutLink = effTool === 'callout' || (isSwatch && swatchShowLeader)
      $('cCalloutLinkWrap')?.classList.toggle('hidden', !showCalloutLink)
      if ($('cCalloutLink')) {
        $('cCalloutLink').checked = selA && (selA.type === 'callout' || selA.type === 'colorSwatch')
          ? Boolean(selA.linkTail)
          : Boolean(st.calloutLinkTail)
      }
      $('cEndpointDd')?.classList.toggle('hidden', !isOpenLine)
      $('cDashDd')?.classList.toggle('hidden', !isStroke)
      $('cBraceKindWrap')?.classList.toggle('hidden', effTool !== 'brace')
      $('cHiCapWrap')?.classList.toggle('hidden', effTool !== 'highlighter')
      const isShapeToggleable = effTool === 'areaHighlighter' || effTool === 'spotlight' || effTool === 'obfuscateOut' || effTool === 'loupe'
      $('cAreaHiShapeWrap')?.classList.toggle('hidden', !isShapeToggleable)
      $('cHiModeWrap')?.classList.toggle('hidden', !isHi)
      $('cHiIntensityWrap')?.classList.toggle('hidden', !isHi)
      $('cBubbleShapeWrap')?.classList.toggle('hidden', !isBubble)
      $('cCutoutModeWrap')?.classList.toggle('hidden', !isCutout)
      $('cAnnoStrokeWrap')?.classList.toggle('hidden', !isStrokeWidthable)
      if ($('cAnnoStrokeLbl')) $('cAnnoStrokeLbl').textContent = isMagic ? '笔刷' : (isClosedShape || isSpot || effTool === 'obfuscateOut' || effTool === 'loupe' || effTool === 'zoomBox') ? '边框' : '线宽'
      if ($('cAnnoStroke')) {
        const swVal = selA && Number.isFinite(Number(selA.strokeWidth)) ? Number(selA.strokeWidth) : (effTool === 'highlighter' ? Math.max(12, st.annoStroke * 3) : st.annoStroke)
        $('cAnnoStroke').value = String(Math.max(0, Math.min(48, Math.round(swVal))))
        if ($('cAnnoStrokeVal')) $('cAnnoStrokeVal').textContent = String(Math.round(swVal))
      }
      $('cAnnoFontSizeWrap')?.classList.toggle('hidden', !isFontSizable)
      if ($('cAnnoFontSize')) {
        const fsVal = selA && Number.isFinite(Number(selA.fontSize))
          ? Number(selA.fontSize)
          : (isBadge ? (st.badgeFontSize || 42) : st.annoFontSize)
        $('cAnnoFontSize').value = String(Math.max(10, Math.min(120, Math.round(fsVal))))
        if ($('cAnnoFontSizeVal')) $('cAnnoFontSizeVal').textContent = String(Math.round(fsVal))
      }
      $('cLineHeightWrap')?.classList.toggle('hidden', !(isText || isBubble))
      if ($('cLineHeight')) {
        const lh = selA && Number.isFinite(Number(selA.lineHeight)) ? Number(selA.lineHeight) : st.lineHeight
        $('cLineHeight').value = String(lh)
        if ($('cLineHeightVal')) $('cLineHeightVal').textContent = Number(lh).toFixed(1)
      }
      $('cAnnoRadiusWrap')?.classList.toggle('hidden', !isRadiusable)
      if ($('cAnnoRadius')) {
        const rv = selA && Number.isFinite(Number(selA.radius)) ? Number(selA.radius) : st.annoRadius
        $('cAnnoRadius').value = String(rv)
        if ($('cAnnoRadiusVal')) $('cAnnoRadiusVal').textContent = String(rv)
      }
      const isPolyOrBp = effTool === 'polyline' || effTool === 'blueprint'
      const effSmooth = selA && typeof selA.smooth === 'boolean' ? selA.smooth : (isPolyOrBp ? Boolean(st.polySmooth) : Boolean(st.annoSmooth))
      $('cAnnoSmoothWrap')?.classList.toggle('hidden', !isSmoothable)
      if ($('cAnnoSmooth')) $('cAnnoSmooth').checked = effSmooth
      $('cAnnoSmoothLevelWrap')?.classList.toggle('hidden', !(isSmoothable && effSmooth))
      if ($('cAnnoSmoothLevel')) {
        const slv = selA && Number.isFinite(Number(selA.smoothLevel)) ? Number(selA.smoothLevel) : st.annoSmoothLevel
        $('cAnnoSmoothLevel').value = String(Math.max(10, Math.min(100, Math.round(slv))))
        if ($('cAnnoSmoothLevelVal')) $('cAnnoSmoothLevelVal').textContent = `${Math.round(slv)}%`
      }
      $('cBpRoute')?.classList.toggle('hidden', !isBp)
      if ($('cBpRoute')) $('cBpRoute').value = selA?.type === 'blueprint' ? selA.route || 'ortho' : st.bpRoute
      $('cBadgeStyle')?.classList.toggle('hidden', !isBadge)
      if ($('cBadgeStyle')) $('cBadgeStyle').value = selA?.type === 'badge' ? (selA.badgeStyle || 'circle') : st.badgeStyle
      $('cBadgeCtrlWrap')?.classList.toggle('hidden', !isBadge)
      if ($('cBadgeNext')) {
        const bn = selA?.type === 'badge' && Number.isFinite(Number(selA.num)) ? Number(selA.num) : st.badgeNext
        $('cBadgeNext').value = String(bn)
      }
      document.querySelectorAll('#cBadgeDirWrap button[data-bdir]').forEach((b) => b.classList.toggle('on', Number(b.dataset.bdir) === st.badgeStep))
      $('cMosaicKind')?.classList.toggle('hidden', effTool !== 'mosaic' && effTool !== 'obfuscateOut')
      $('cAnnoSizeWrap')?.classList.toggle('hidden', !(isMosaic || isBadge || effTool === 'loupe'))
      if ($('cAnnoSizeLbl')) $('cAnnoSizeLbl').textContent = isMosaic ? '粒度' : '半径'
      const sizeVal = isBadge
        ? (selA?.type === 'badge' && Number.isFinite(Number(selA.size)) ? Number(selA.size) : (st.badgeSize || 42))
        : st.annoSize
      if ($('cAnnoSize')) $('cAnnoSize').value = String(Math.round(sizeVal))
      if ($('cAnnoSizeVal')) $('cAnnoSizeVal').textContent = String(Math.round(sizeVal))
      $('cLoupeZoomWrap')?.classList.toggle('hidden', !isLoupe)
      if ($('cLoupeZoomVal')) $('cLoupeZoomVal').textContent = `${st.loupeZoom.toFixed(1)}×`
      $('cSpotDimWrap')?.classList.toggle('hidden', !isSpot)
      if ($('cSpotDimVal')) $('cSpotDimVal').textContent = `${Math.round(st.spotDim * 100)}%`
      $('cTearDirWrap')?.classList.toggle('hidden', !isTear)
      document.querySelectorAll('#cTearDirWrap button[data-tdir]').forEach((b) => b.classList.toggle('on', b.dataset.tdir === st.tearDir))
      $('cTearEdgeWrap')?.classList.toggle('hidden', !isTear)
      document.querySelectorAll('#cTearEdgeWrap button[data-tedge]').forEach((b) => b.classList.toggle('on', b.dataset.tedge === st.tearEdge))
      $('cPolySidesWrap')?.classList.toggle('hidden', !isPolygon)
      if ($('cPolySides')) $('cPolySides').value = String(selA?.type === 'polygon' ? (selA.sides || 6) : st.polySides)
      $('cKeycapStyleWrap')?.classList.toggle('hidden', !isKeycap)
      const curKs = selA?.type === 'keycap' ? (selA.keycapStyle || 'dark') : st.keycapStyle
      document.querySelectorAll('#cKeycapStyleWrap button[data-kstyle]').forEach((b) => b.classList.toggle('on', b.dataset.kstyle === curKs))
      $('cMagicModeWrap')?.classList.toggle('hidden', !isMagic)
      const curMm = selA?.type === 'magicEraser' ? (selA.magicMode || 'blend') : st.magicMode
      document.querySelectorAll('#cMagicModeWrap button[data-mmode]').forEach((b) => b.classList.toggle('on', b.dataset.mmode === curMm))
      $('cTileWmWrap')?.classList.toggle('hidden', !isTileWm)
      if ($('cTileWmText')) $('cTileWmText').value = selA?.type === 'tileWatermark' ? (selA.text || st.tileWmText) : st.tileWmText
      if ($('cTileWmAngle')) $('cTileWmAngle').value = String(selA?.type === 'tileWatermark' && Number.isFinite(Number(selA.angle)) ? selA.angle : st.tileWmAngle)
      $('cSmartOutWrap')?.classList.toggle('hidden', !isSmart)
      document.querySelectorAll('#cSmartOutWrap button[data-smout]').forEach((b) => b.classList.toggle('on', b.dataset.smout === st.smartOutMode))
      $('cSmartTuneWrap')?.classList.toggle('hidden', !isSmart)
      if ($('cSmartTol')) $('cSmartTol').value = String(st.smartTol || 26)
      if ($('cSmartTolVal')) $('cSmartTolVal').textContent = String(st.smartTol || 26)
      if ($('cSmartPad')) $('cSmartPad').value = String(st.smartPad ?? 4)
      if ($('cSmartPadVal')) $('cSmartPadVal').textContent = String(st.smartPad ?? 4)
      $('cTearAmpWrap')?.classList.toggle('hidden', !(isTear && st.tearEdge !== 'straight'))
      if ($('cTearAmp')) $('cTearAmp').value = String(st.tearAmp || 10)
      if ($('cTearAmpVal')) $('cTearAmpVal').textContent = String(st.tearAmp || 10)
      $('cKeycapFlatWrap')?.classList.toggle('hidden', !isKeycap)
      if ($('cKeycapFlat')) $('cKeycapFlat').checked = selA?.type === 'keycap' ? Boolean(selA.keycapFlat) : Boolean(st.keycapFlat)
      $('cMagicFeatherWrap')?.classList.toggle('hidden', !isMagic)
      const curMf = selA?.type === 'magicEraser' && Number.isFinite(Number(selA.magicFeather)) ? Number(selA.magicFeather) : (st.magicFeather ?? 3)
      if ($('cMagicFeather')) $('cMagicFeather').value = String(Math.round(curMf))
      if ($('cMagicFeatherVal')) $('cMagicFeatherVal').textContent = String(Math.round(curMf))
      const curWmGap = selA?.type === 'tileWatermark' && Number.isFinite(Number(selA.wmGap)) ? Number(selA.wmGap) : (st.tileWmGap || 2.4)
      if ($('cTileWmGap')) $('cTileWmGap').value = String(curWmGap)
      if ($('cTileWmGapVal')) $('cTileWmGapVal').textContent = Number(curWmGap).toFixed(1)
      $('cSwatchWrap')?.classList.toggle('hidden', !isSwatch)
      if (isSwatch) {
        const curSwStyle = selA?.type === 'colorSwatch' ? (selA.swatchStyle || 'card') : (st.swatchStyle || 'card')
        const curSwFmt = selA?.type === 'colorSwatch' ? (selA.swatchFormat || 'hex-rgb') : (st.swatchFormat || 'hex-rgb')
        const curSwTheme = selA?.type === 'colorSwatch' ? (selA.swatchTheme || 'dark') : (st.swatchTheme || 'dark')
        document.querySelectorAll('#cSwatchStyleWrap button[data-swstyle]').forEach((b) => b.classList.toggle('on', b.dataset.swstyle === curSwStyle))
        if ($('cSwatchFormat')) $('cSwatchFormat').value = curSwFmt
        document.querySelectorAll('#cSwatchThemeWrap button[data-swtheme]').forEach((b) => b.classList.toggle('on', b.dataset.swtheme === curSwTheme))
        if ($('cSwatchLeader')) $('cSwatchLeader').checked = swatchShowLeader
      }
      $('cMeasureUnit')?.classList.toggle('hidden', effTool !== 'measure')
      if ($('cMeasureUnit')) $('cMeasureUnit').value = selA?.type === 'measure' ? (selA.measureUnit || 'px') : (st.measureUnit || 'px')
      $('cAreaUnit')?.classList.toggle('hidden', effTool !== 'areaMeasure')
      if ($('cAreaUnit')) $('cAreaUnit').value = selA?.type === 'areaMeasure' ? (selA.areaUnit || 'px-ratio') : (st.areaUnit || 'px-ratio')
      $('cZoomLinkWrap')?.classList.toggle('hidden', effTool !== 'zoomBox')
      const curZl = selA?.type === 'zoomBox' ? (selA.zoomLink || 'tangent') : (st.zoomLink || 'tangent')
      document.querySelectorAll('#cZoomLinkWrap button[data-zlink]').forEach((b) => b.classList.toggle('on', b.dataset.zlink === curZl))
      $('cZoomBadgeWrap')?.classList.toggle('hidden', !isLoupe)
      if ($('cZoomBadge')) {
        const zb = selA?.type === 'zoomBox' ? selA.showBadge !== false : selA?.type === 'loupe' ? Boolean(selA.showBadge) : Boolean(st.zoomBadge)
        $('cZoomBadge').checked = zb
      }
      $('cLoupeCrossWrap')?.classList.toggle('hidden', effTool !== 'loupe')
      if ($('cLoupeCross')) $('cLoupeCross').checked = selA?.type === 'loupe' ? Boolean(selA.loupeCrosshair) : Boolean(st.loupeCrosshair)

      const curHiMode = (selA && (selA.type === 'highlighter' || selA.type === 'areaHighlighter')) ? (selA.hiMode || 'vivid') : st.hiMode
      document.querySelectorAll('#cHiModeWrap button[data-himode]').forEach((b) => b.classList.toggle('on', b.dataset.himode === curHiMode))
      const curHiInt = (selA && (selA.type === 'highlighter' || selA.type === 'areaHighlighter') && Number.isFinite(Number(selA.hiIntensity))) ? Number(selA.hiIntensity) : st.hiIntensity
      if ($('cHiIntensity')) $('cHiIntensity').value = String(Math.round(curHiInt))
      if ($('cHiIntensityVal')) $('cHiIntensityVal').textContent = `${Math.round(curHiInt)}%`

      const curBk = selA?.type === 'brace' ? selA.braceKind || '{' : st.braceKind
      document.querySelectorAll('#cBraceKindWrap button[data-bkind]').forEach((b) => b.classList.toggle('on', b.dataset.bkind === curBk))
      const curCap = selA?.type === 'highlighter' ? selA.cap || 'butt' : st.hiCap
      document.querySelectorAll('#cHiCapWrap button[data-hicap]').forEach((b) => b.classList.toggle('on', b.dataset.hicap === curCap))
      const curAh = effTool === 'spotlight'
        ? (selA?.type === 'spotlight' ? selA.shape || 'rect' : st.spotShape || 'rect')
        : effTool === 'obfuscateOut'
          ? (selA?.type === 'obfuscateOut' ? selA.shape || 'rect' : st.obfShape || 'rect')
          : effTool === 'loupe'
            ? (selA?.type === 'loupe' ? selA.shape || 'ellipse' : st.loupeShape || 'ellipse')
            : (selA?.type === 'areaHighlighter' ? selA.shape || 'rect' : st.areaHiShape)
      document.querySelectorAll('#cAreaHiShapeWrap button[data-ahshape]').forEach((b) => b.classList.toggle('on', b.dataset.ahshape === curAh))
      const curBs = selA?.type === 'bubble' ? selA.shape || 'rect' : st.bubbleShape
      document.querySelectorAll('#cBubbleShapeWrap button[data-bshape]').forEach((b) => b.classList.toggle('on', b.dataset.bshape === curBs))
      const curCm = selA?.type === 'cutout' ? selA.holeFill || 'cut' : st.cutoutMode
      document.querySelectorAll('#cCutoutModeWrap button[data-cmode]').forEach((b) => b.classList.toggle('on', b.dataset.cmode === curCm))
      syncVisualDropdowns(selA, effTool)
      if ($('cAnnoFillOn')) $('cAnnoFillOn').checked = selA ? Boolean(selA.fill && selA.fill !== 'none') : st.annoFillOn
      if ($('cAnnoFill')) $('cAnnoFill').value = (selA?.fill && selA.fill !== 'none') ? selA.fill : st.annoFill

      // 通用共享区域：标注选中时显示旋转/翻转/复制/删除
      const canXformAnno = Boolean(selA && !selA.locked)
      $('cSharedRotFlip')?.classList.toggle('hidden', !canXformAnno)
      if (canXformAnno && $('cSelRot')) $('cSelRot').value = String(Math.round(Number(selA.rot) || 0))
      const showOp = !(isEye || isEraser || isMosaic || isTear || isSmart)
      $('cSelOpBox')?.classList.toggle('hidden', !showOp)
      if (showOp) {
        const opPct = selA ? Math.round((selA.opacity ?? 1) * 100) : st.annoOpacity
        if ($('cSelOpacity')) $('cSelOpacity').value = String(opPct)
        if ($('cSelOpacityVal')) $('cSelOpacityVal').textContent = `${opPct}%`
      }
      $('cSelDup')?.classList.toggle('hidden', !canXformAnno)
      $('cSelDel')?.classList.toggle('hidden', !st.selAnnoId)
      if ($('cSelDel')) $('cSelDel').textContent = '删标注'
      $('cAnnoClear')?.classList.toggle('hidden', st.annotations.length === 0)
    } else if (isImgCtx) {
      const idx = st.items.indexOf(it)
      const isFree = st.workMode === 'free'
      const multiText = st.selIds.length > 1 ? `（已多选 ${st.selIds.length} 张）` : ''
      if ($('cSelName')) {
        $('cSelName').textContent = isFree
          ? `L${idx + 1}. ${it.name}${multiText}${it.locked ? ' [已锁]' : ''}${it.visible === false ? ' [隐藏]' : ''}`
          : `${idx + 1}. ${it.name}`
      }
      if ($('cSelZoom')) $('cSelZoom').textContent = `${Math.round((it.zoom || 1) * 100)}%`
      if ($('cSelRot')) $('cSelRot').value = String(Math.round(it.rot || 0))
      $('cCropImg')?.classList.toggle('on', C.isCropped(it.crop))
      $('cSharedRotFlip')?.classList.remove('hidden')
      $('cSelOpBox')?.classList.toggle('hidden', !isFree)
      const opPct = Math.round((it.opacity ?? 1) * 100)
      if ($('cSelOpacity')) $('cSelOpacity').value = String(opPct)
      if ($('cSelOpacityVal')) $('cSelOpacityVal').textContent = `${opPct}%`
      $('cSelDup')?.classList.remove('hidden')
      $('cSelDel')?.classList.remove('hidden')
      if ($('cSelDel')) $('cSelDel').textContent = '移除'
      $('cAnnoClear')?.classList.add('hidden')
      $('cLayerTop')?.classList.toggle('hidden', !isFree)
      $('cLayerUp')?.classList.toggle('hidden', !isFree)
      $('cLayerDown')?.classList.toggle('hidden', !isFree)
      $('cLayerBottom')?.classList.toggle('hidden', !isFree)
      if ($('cLayerTop')) $('cLayerTop').disabled = idx >= st.items.length - 1
      if ($('cLayerUp')) $('cLayerUp').disabled = idx >= st.items.length - 1
      if ($('cLayerDown')) $('cLayerDown').disabled = idx <= 0
      if ($('cLayerBottom')) $('cLayerBottom').disabled = idx <= 0
      syncColorPane()
    }

    if (st.tool !== 'eyedropper' && st.tool !== 'colorSwatch') $('cEyePreview')?.classList.add('hidden')
    if (st.tool !== 'smartDetect' && st.smartDetectBox) st.smartDetectBox = null
    const cur = st.canvasCrop
      ? 'crosshair'
      : st.tool === 'hand' || st.spacePanning
        ? 'grab'
        : st.tool === 'select'
          ? 'pointer'
          : isEye
            ? 'cell'
            : 'crosshair'
    $('cCanvas').style.cursor = cur
  }

  function syncColorPane() {
    const it = st.items.find((x) => x.id === st.selId)
    const f = C.normalizeFilter(it?.filter)
    document.querySelectorAll('#cFilterPresets button').forEach((b) => b.classList.toggle('on', b.dataset.preset === f.preset))
    $('cFltBright').value = String(f.brightness)
    $('cFltBrightVal').textContent = `${f.brightness}%`
    $('cFltContrast').value = String(f.contrast)
    $('cFltContrastVal').textContent = `${f.contrast}%`
    $('cFltSat').value = String(f.saturate)
    $('cFltSatVal').textContent = `${f.saturate}%`
    $('cFltSepia').value = String(f.sepia)
    $('cFltSepiaVal').textContent = `${f.sepia}%`
    $('cFltHue').value = String(f.hue)
    $('cFltHueVal').textContent = `${f.hue}°`
    $('cFltBlur').value = String(f.blur)
    $('cFltBlurVal').textContent = `${f.blur}px`
    $('cBlendMode').value = it?.blend || 'source-over'
    $('cImgBorderW').value = String(st.imgBorderW)
    $('cImgBorderVal').textContent = `${st.imgBorderW}px`
    $('cImgBorderColor').value = st.imgBorderColor
    $('cImgShadow').value = String(st.imgShadow)
    $('cImgShadowVal').textContent = `${st.imgShadow}px`
  }

  function updateSelBar() {
    updateToolPropsUI()
  }

  const ANNO_META = {
    loupe: { ico: '🔍', label: '局部放大镜' },
    spotlight: { ico: '☀', label: '聚光灯' },
    arrow: { ico: '↗', label: '箭头' },
    doubleArrow: { ico: '⇄', label: '双向箭头' },
    brace: { ico: '{', label: '括号标注' },
    curveArrow: { ico: '⤴', label: '弯曲箭头' },
    measure: { ico: '↔', label: '测量尺' },
    line: { ico: '／', label: '直线' },
    polyline: { ico: '折', label: '折线' },
    blueprint: { ico: '连', label: '蓝图连接线' },
    rect: { ico: '▭', label: '矩形框' },
    roundRect: { ico: '▢', label: '圆角矩形' },
    ellipse: { ico: '◯', label: '椭圆框' },
    triangle: { ico: '△', label: '三角形' },
    star: { ico: '★', label: '五角星' },
    cloud: { ico: '☁', label: '修订云线框' },
    brush: { ico: '✎', label: '画笔' },
    highlighter: { ico: '🖍', label: '荧光笔' },
    mosaic: { ico: '▦', label: '矩形打码' },
    mosaicBrush: { ico: '▒', label: '涂抹打码' },
    badge: { ico: '①', label: '序号' },
    text: { ico: 'T', label: '文字' },
    callout: { ico: '💬', label: '注释卡片' },
    stamp: { ico: '★', label: '矢量印章' },
    cutout: { ico: '✂', label: '画布抠图' },
    pen: { ico: '✒', label: '钢笔路径' },
    areaHighlighter: { ico: '▬', label: '区域荧光' },
    bubble: { ico: '💬', label: '文字气泡' },
    tear: { ico: '✂', label: '撕裂截断拼接' },
    diamond: { ico: '◇', label: '菱形框' },
    parallelogram: { ico: '▱', label: '平行四边形' },
    polygon: { ico: '⬡', label: '正多边形' },
    keycap: { ico: '⌨', label: '快捷键胶囊' },
    magicEraser: { ico: '✨', label: '智能涂抹消除' },
    obfuscateOut: { ico: '◉', label: '反选虚化聚焦' },
    zoomBox: { ico: '🔎', label: '矩形放大对比框' },
    tileWatermark: { ico: '▤', label: '局部平铺水印' },
    areaMeasure: { ico: '⊞', label: '面积尺寸标尺' },
    colorSwatch: { ico: '🎨', label: '色卡提取标签' },
    smartDetect: { ico: '🎯', label: '内容区自动识别' },
  }

  function renderHistoryList() {
    const box = $('cHistoryList')
    if (!box) return
    box.innerHTML = ''
    st.history.forEach((_, idx) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = idx === st.history.length - 1 ? 'on' : ''
      const lbl = st.historyLabels[idx] || (idx === 0 ? '初始画布' : `步骤 ${idx}`)
      btn.innerHTML = `<span>${idx + 1}. ${lbl}</span><small>${idx === st.history.length - 1 ? '当前' : '回溯'}</small>`
      btn.onclick = () => jumpHistory(idx)
      box.append(btn)
    })
  }

  function drawStampToMiniCanvas(canvas, def, sz, colorOverride) {
    if (!canvas || !def || typeof R.drawVectorStamp !== 'function') return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const cssW = canvas.clientWidth || Number(canvas.getAttribute('width')) || 92
    const cssH = canvas.clientHeight || Number(canvas.getAttribute('height')) || 44
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr)
      canvas.height = Math.round(cssH * dpr)
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)
    ctx.save()
    ctx.translate(cssW / 2, cssH / 2)
    R.drawVectorStamp(ctx, def, sz, colorOverride || def.color)
    ctx.restore()
  }

  function addStampToCanvas(stp, customColor, customSize) {
    if (!stp) return
    const cx = Math.round((st.layout.canvasW || 800) / 2)
    const cy = Math.round((st.layout.canvasH || 600) / 2)
    const a = {
      id: `anno_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'stamp',
      stampId: stp.id,
      color: customColor || stp.color,
      x: cx,
      y: cy,
      size: Math.max(24, Math.min(220, Number(customSize) || (stp.kind === 'symbol' ? 56 : 68))),
      opacity: 1,
    }
    st.annotations.push(a)
    st.selAnnoId = a.id
    st.tool = 'select'
    updateToolPropsUI()
    pushHistory(`添加贴纸「${stp.label}」`)
    renderList()
    recomputeAndDraw()
  }

  function renderVectorStamps() {
    const box = $('cStampGrid')
    if (!box || !Array.isArray(C.VECTOR_STAMPS)) return
    if (!st.stampCat) st.stampCat = 'all'
    if (!st.stampPreviewId) st.stampPreviewId = C.VECTOR_STAMPS[0]?.id || 'approved'
    if (!st.stampCustomSize) st.stampCustomSize = 68

    const findDef = (id) => C.VECTOR_STAMPS.find((x) => x.id === id) || C.VECTOR_STAMPS[0]
    const updatePreview = (def, useCustomColor) => {
      if (!def) return
      st.stampPreviewId = def.id
      const col = useCustomColor && st.stampCustomColor ? st.stampCustomColor : def.color
      if (!useCustomColor) {
        st.stampCustomColor = null
        if ($('cStampColor')) $('cStampColor').value = def.color
      }
      if ($('cStampPrevName')) $('cStampPrevName').textContent = `${def.label}`
      const sz = Math.max(32, Math.min(140, Number(st.stampCustomSize) || 68))
      if ($('cStampSize')) $('cStampSize').value = String(sz)
      if ($('cStampSizeVal')) $('cStampSizeVal').textContent = String(sz)
      const prevScale = Math.min(54, Math.max(28, Math.round(sz * 0.56)))
      drawStampToMiniCanvas($('cStampPreviewCanvas'), def, prevScale, col)
      box.querySelectorAll('.st-stamp-btn').forEach((b) => b.classList.toggle('on', b.dataset.stampId === def.id))
    }

    // 绑定预览控件（仅绑定一次）
    if (!box.dataset.stampBound) {
      box.dataset.stampBound = '1'
      $('cStampColor')?.addEventListener('input', () => {
        st.stampCustomColor = $('cStampColor').value
        updatePreview(findDef(st.stampPreviewId), true)
      })
      $('cStampSize')?.addEventListener('input', () => {
        st.stampCustomSize = Number($('cStampSize').value) || 68
        updatePreview(findDef(st.stampPreviewId), Boolean(st.stampCustomColor))
      })
      $('cStampResetColor')?.addEventListener('click', () => {
        st.stampCustomColor = null
        updatePreview(findDef(st.stampPreviewId), false)
      })
      $('cStampAddBtn')?.addEventListener('click', () => {
        const def = findDef(st.stampPreviewId)
        addStampToCanvas(def, st.stampCustomColor || def.color, st.stampCustomSize)
      })
    }

    // 渲染分类标签
    const catsBox = $('cStampCats')
    if (catsBox && Array.isArray(C.STAMP_CATEGORIES)) {
      catsBox.innerHTML = ''
      for (const cat of C.STAMP_CATEGORIES) {
        const cb = document.createElement('button')
        cb.type = 'button'
        cb.textContent = cat.label
        cb.className = st.stampCat === cat.id ? 'on' : ''
        cb.onclick = () => {
          st.stampCat = cat.id
          renderVectorStamps()
        }
        catsBox.append(cb)
      }
    }

    const list = st.stampCat === 'all' ? C.VECTOR_STAMPS : C.VECTOR_STAMPS.filter((x) => x.cat === st.stampCat)
    if ($('cStampCount')) $('cStampCount').textContent = `${list.length} 款`

    box.innerHTML = ''
    for (const stp of list) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `st-stamp-btn${st.stampPreviewId === stp.id ? ' on' : ''}`
      btn.dataset.stampId = stp.id
      btn.title = `${stp.label} — 单击直接添加到画布，悬停可实时预览`
      const cv = document.createElement('canvas')
      cv.className = 'st-stamp-thumb'
      cv.width = 92
      cv.height = 44
      const lbl = document.createElement('span')
      lbl.textContent = stp.label
      btn.append(cv, lbl)
      const thumbSz = stp.kind === 'symbol' ? 30 : stp.kind === 'circle' ? 30 : 28
      drawStampToMiniCanvas(cv, stp, thumbSz, stp.color)
      btn.onmouseenter = () => updatePreview(stp, false)
      btn.onclick = () => {
        updatePreview(stp, false)
        addStampToCanvas(stp, stp.color, st.stampCustomSize)
      }
      box.append(btn)
    }

    const activeDef = list.find((x) => x.id === st.stampPreviewId) || list[0]
    if (activeDef) updatePreview(activeDef, Boolean(st.stampCustomColor))
  }

  function renderPageAssets() {
    const box = $('cAssetGrid')
    if (!box) return
    box.innerHTML = ''
    const imgs = typeof globalThis.ccOvGetAllImages === 'function' ? globalThis.ccOvGetAllImages() : []
    if (!imgs.length) {
      box.innerHTML = '<div class="mute" style="grid-column:1/-1;font-size:11.5px;padding:8px 0">当前无网页图片素材，可点右上角「+ 本地」添加</div>'
      return
    }
    imgs.slice(0, 60).forEach((src, i) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'st-asset-card'
      btn.title = `点击追加：${src.name || src.url}`
      const im = document.createElement('img')
      im.referrerPolicy = 'no-referrer'
      im.loading = 'lazy'
      im.src = src.thumb || src.url
      const sp = document.createElement('span')
      sp.textContent = src.w && src.h ? `${src.w}×${src.h}` : `#${i + 1}`
      btn.append(im, sp)
      btn.onclick = async () => {
        try {
          cMsg('正在拉取素材并加入画布…')
          const blob = await globalThis.ccOvFetchBlob(src.url, st.page)
          const bmp = await createImageBitmap(blob)
          const thumbUrl = URL.createObjectURL(blob)
          st.items.push(
            makeDefaultItem({
              id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              url: src.url,
              name: src.name || `网页图片 ${st.items.length + 1}`,
              origIdx: st.items.length,
              bmp,
              thumbUrl,
              w: bmp.width,
              h: bmp.height,
            }),
          )
          if (st.workMode === 'free') initFreeFromAuto()
          pushHistory('追加网页素材')
          syncControls()
          renderList()
          recomputeAndDraw()
          cMsg(`已追加素材（共 ${st.items.length} 张）`, 'ok')
        } catch {
          cMsg('素材拉取失败（可能受跨域限制）', 'err')
        }
      }
      box.append(btn)
    })
  }

  function renderList() {
    const ul = $('cList')
    ul.innerHTML = ''
    const isFree = st.workMode === 'free'
    const totalLayers = st.annotations.length + st.items.length
    $('cCount').textContent = `图层 (${totalLayers})`

    // 1) 标注图层（顶层在上，支持显隐/锁定/改名/拖拽排序/删除）
    if (st.annotations.length && st.layerFilter !== 'img') {
      const secA = document.createElement('div')
      secA.className = 'st-layer-sec'
      secA.innerHTML = `<span>标注图层 (${st.annotations.length})</span>`
      ul.append(secA)
      ;[...st.annotations].reverse().forEach((a) => {
        const meta = ANNO_META[a.type] || { ico: '✦', label: a.type }
        const row = document.createElement('div')
        row.className = `c-item${a.id === st.selAnnoId ? ' on' : ''}${a.visible === false ? ' is-hidden' : ''}${a.locked ? ' is-locked' : ''}`
        row.draggable = true
        row.dataset.annoId = a.id

        const thumb = document.createElement('span')
        thumb.className = 'st-anno-thumb'
        thumb.style.color = a.type === 'badge' || a.type === 'arrow' || a.type === 'rect' ? a.color || '#ef4444' : '#cbd5e1'
        thumb.textContent = a.type === 'badge' ? String(a.num || 1) : meta.ico

        const info = document.createElement('div')
        info.className = 'c-meta'
        const t = document.createElement('b')
        const defaultName = a.type === 'text' ? (a.text || '文字').slice(0, 14) : a.type === 'badge' ? `序号 ${a.num || 1}` : meta.label
        t.textContent = a.name || `标注 - ${defaultName}`
        t.title = '双击重命名图层'
        t.ondblclick = (ev) => {
          ev.stopPropagation()
          const next = prompt('重命名标注图层：', a.name || defaultName)
          if (next !== null && next.trim()) {
            a.name = next.trim().slice(0, 32)
            pushHistory()
            renderList()
          }
        }
        const d = document.createElement('small')
        d.textContent = a.type === 'loupe' ? `${(a.zoom || 2.2).toFixed(1)}× 放大` : meta.label
        info.append(t, d)

        const acts = document.createElement('div')
        acts.className = 'c-acts'
        const vis = document.createElement('button')
        vis.type = 'button'
        vis.className = a.visible === false ? 'on' : ''
        vis.textContent = a.visible === false ? '◌' : '👁'
        vis.title = a.visible === false ? '显示标注' : '隐藏标注'
        vis.onclick = (ev) => {
          ev.stopPropagation()
          a.visible = a.visible === false
          pushHistory()
          renderList()
          recomputeAndDraw()
        }
        const lck = document.createElement('button')
        lck.type = 'button'
        lck.className = a.locked ? 'on' : ''
        lck.textContent = a.locked ? '🔒' : '🔓'
        lck.title = a.locked ? '解锁标注' : '锁定标注'
        lck.onclick = (ev) => {
          ev.stopPropagation()
          a.locked = !a.locked
          pushHistory()
          renderList()
        }
        const del = document.createElement('button')
        del.type = 'button'
        del.textContent = '✕'
        del.title = '删除标注'
        del.onclick = (ev) => {
          ev.stopPropagation()
          st.annotations = st.annotations.filter((x) => x.id !== a.id)
          if (st.selAnnoId === a.id) st.selAnnoId = null
          pushHistory()
          renderList()
          recomputeAndDraw()
        }
        acts.append(vis, lck, del)
        row.append(thumb, info, acts)

        row.onclick = () => {
          st.selAnnoId = a.id
          st.tool = 'select'
          renderList()
          recomputeAndDraw()
        }
        row.ondragstart = (ev) => {
          ev.dataTransfer.effectAllowed = 'move'
          ev.dataTransfer.setData('text/anno-id', a.id)
          row.classList.add('dragging')
        }
        row.ondragend = () => row.classList.remove('dragging')
        row.ondragover = (ev) => {
          if (ev.dataTransfer.types.includes('text/anno-id')) ev.preventDefault()
        }
        row.ondrop = (ev) => {
          const fromId = ev.dataTransfer.getData('text/anno-id')
          if (!fromId || fromId === a.id) return
          ev.preventDefault()
          const fi = st.annotations.findIndex((x) => x.id === fromId)
          const ti = st.annotations.findIndex((x) => x.id === a.id)
          if (fi < 0 || ti < 0) return
          const [moved] = st.annotations.splice(fi, 1)
          st.annotations.splice(ti, 0, moved)
          pushHistory()
          renderList()
          recomputeAndDraw()
        }
        ul.append(row)
      })
    }

    // 2) 照片图层
    if (st.layerFilter === 'anno') return
    if (st.items.length) {
      const secI = document.createElement('div')
      secI.className = 'st-layer-sec'
      secI.innerHTML = `<span>图片素材 (${st.items.length})</span>`
      ul.append(secI)
    }
    const ordered = isFree
      ? st.items.map((it, idx) => ({ it, idx })).reverse()
      : st.items.map((it, idx) => ({ it, idx }))
    const multiSet = new Set(st.selIds)
    ordered.forEach(({ it, idx }) => {
      const row = document.createElement('div')
      const isPrimary = it.id === st.selId
      const isMulti = !isPrimary && multiSet.has(it.id)
      row.className = `c-item${isPrimary ? ' on' : ''}${isMulti ? ' multi' : ''}${it.visible === false ? ' is-hidden' : ''}${it.locked ? ' is-locked' : ''}`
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
      const fltMark = !C.isDefaultFilter(it.filter) ? ' · 调色' : ''
      d.textContent = `${eff.w}×${eff.h}${C.isCropped(it.crop) ? ' · 裁切' : ''}${it.rot ? ` · ${Math.round(it.rot)}°` : ''}${fltMark}`
      info.append(t, d)
      const acts = document.createElement('div')
      acts.className = 'c-acts'
      if (true) {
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
        lck.title = it.locked ? '解锁图层' : '锁定图层'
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
      row.onclick = (e) => {
        if (isFree && (e.shiftKey || e.ctrlKey || e.metaKey)) {
          if (multiSet.has(it.id) && st.selIds.length > 1) {
            st.selIds = st.selIds.filter((id) => id !== it.id)
            if (st.selId === it.id) st.selId = st.selIds[0] || null
          } else {
            if (!st.selIds.includes(it.id)) st.selIds.push(it.id)
            st.selId = it.id
          }
        } else {
          st.selId = it.id
          st.selIds = [it.id]
        }
        st.selAnnoId = null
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
    // 只有没有复制体引用同一 bmp 时才释放
    if (gone.bmp && !st.items.some((x) => x.bmp === gone.bmp)) {
      try { gone.bmp.close() } catch { /* ignore */ }
    }
    if (gone.thumbUrl?.startsWith('blob:') && !st.items.some((x) => x.thumbUrl === gone.thumbUrl)) {
      URL.revokeObjectURL(gone.thumbUrl)
    }
    st.selIds = st.selIds.filter((x) => x !== id)
    if (st.selId === id) st.selId = st.selIds[0] || st.items[Math.min(idx, st.items.length - 1)]?.id || null
    if (!st.selIds.length && st.selId) st.selIds = [st.selId]
    renderStylePresets()
    pushHistory()
    renderList()
    recomputeAndDraw()
    checkPendingDraft()
  }

  function duplicateSelected() {
    const it = st.items.find((x) => x.id === st.selId)
    if (!it) return
    const copy = {
      ...it,
      id: `dup_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${it.name} 副本`,
      fx: Math.round((it.fx || 0) + 28),
      fy: Math.round((it.fy || 0) + 28),
      filter: { ...C.normalizeFilter(it.filter) },
      crop: { ...C.normalizeCrop(it.crop) },
      locked: false,
    }
    const idx = st.items.indexOf(it)
    st.items.splice(idx + 1, 0, copy)
    st.selId = copy.id
    st.selIds = [copy.id]
    pushHistory()
    renderList()
    recomputeAndDraw()
    cMsg('已复制当前图片图层', 'ok')
  }

  function syncControls() {
    document.querySelectorAll('#cWorkTabs button').forEach((b) => b.classList.toggle('on', b.dataset.work === st.workMode))
    $('cAutoOpts').classList.toggle('hidden', st.workMode !== 'auto')
    $('cCompareOpts').classList.toggle('hidden', st.workMode !== 'compare')
    $('cFreeOpts').classList.toggle('hidden', st.workMode !== 'free')

    document.querySelectorAll('#cRightTabs button').forEach((b) => b.classList.toggle('on', b.dataset.rtab === st.rightTab))
    $('cPaneLayout').classList.toggle('hidden', st.rightTab !== 'layout')
    $('cPaneColor').classList.toggle('hidden', st.rightTab !== 'color')
    $('cPaneDecor').classList.toggle('hidden', st.rightTab !== 'decor')
    $('cPaneExport').classList.toggle('hidden', st.rightTab !== 'export')

    document.querySelectorAll('#cAutoModes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.autoMode))
    $('cOptVert').classList.toggle('hidden', st.autoMode !== 'vertical')
    $('cOptHoriz').classList.toggle('hidden', st.autoMode !== 'horizontal')
    $('cOptGrid').classList.toggle('hidden', st.autoMode !== 'grid')
    $('cOptJust').classList.toggle('hidden', st.autoMode !== 'justified')
    $('cOptMasonry').classList.toggle('hidden', st.autoMode !== 'masonry')
    $('cOptMagazine').classList.toggle('hidden', st.autoMode !== 'magazine')
    $('cOptPolaroid').classList.toggle('hidden', st.autoMode !== 'polaroid')
    $('cOptSubtitle').classList.toggle('hidden', st.autoMode !== 'subtitle')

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
    $('cMasonryCols').value = st.cols
    $('cPolaroidCols').value = st.cols
    $('cPolaroidTilt').value = String(st.polaroidTilt)
    $('cPolaroidTiltVal').textContent = `${st.polaroidTilt}°`
    $('cPolaroidRatio').value = ['1:1', '4:3', '3:4'].includes(st.cellRatio) ? st.cellRatio : '1:1'
    $('cMagazineTpl').value = st.magazineTpl
    $('cMagFit').value = st.fit
    $('cSubKeep').value = String(Math.round(st.subtitleKeep * 100))
    $('cSubKeepVal').textContent = `${Math.round(st.subtitleKeep * 100)}%`
    $('cSubEdge').value = st.subtitleEdge

    $('cGridW').value = isPreset ? SIZE_PRESETS[st.sizeMode] : st.targetWidth
    $('cGridWBox')?.classList.toggle('hidden', isAutoSize)
    $('cCellRatio').value = st.cellRatio
    $('cFit').value = st.fit
    $('cJustW').value = isPreset ? SIZE_PRESETS[st.sizeMode] : st.targetWidth
    $('cJustWBox')?.classList.toggle('hidden', isAutoSize)
    $('cRowHBox')?.classList.toggle('hidden', isAutoSize)
    $('cRowH').value = st.rowHeight
    $('cLastRow').value = st.lastRow

    // 对比分屏 2.0 控件（支持 2~8 张动态分割线、标签与同步缩放）
    const activeCmpCount =
      st.compareCount === 'all'
        ? Math.min(8, Math.max(2, st.items.filter((x) => x.visible !== false).length || 2))
        : Math.max(2, Math.min(8, Number(st.compareCount) || 2))
    st.compareSplits = C.normalizeCompareSplits(activeCmpCount, st.compareSplits, st.compareSplit)
    st.compareSplit = st.compareSplits[0] ?? 0.5
    document.querySelectorAll('#cCompareCounts button').forEach((b) => {
      b.classList.toggle('on', String(b.dataset.ccount) === String(st.compareCount))
    })
    if ($('cCompareCountNum')) $('cCompareCountNum').value = String(activeCmpCount)
    document.querySelectorAll('#cCompareStyles button').forEach((b) => b.classList.toggle('on', b.dataset.cstyle === st.compareStyle))
    const isCurtain = ['split-h', 'split-v', 'diagonal'].includes(st.compareStyle)
    $('cCompareSplitWrap')?.classList.toggle('hidden', !isCurtain)
    if ($('cCompareEvenSplits')) $('cCompareEvenSplits').classList.toggle('hidden', !isCurtain)
    if ($('cCompareSplit')) $('cCompareSplit').value = String(Math.round(st.compareSplit * 100))
    if ($('cCompareSplitVal')) $('cCompareSplitVal').textContent = `${Math.round(st.compareSplit * 100)}%`
    if ($('cCompareSyncOn')) $('cCompareSyncOn').checked = Boolean(st.compareSyncOn)
    $('cCompareSyncBox')?.classList.toggle('hidden', !st.compareSyncOn)
    if ($('cCompareSyncZoom')) $('cCompareSyncZoom').value = String(Math.round((st.compareSyncZoom || 1) * 100))
    if ($('cCompareSyncZoomVal')) $('cCompareSyncZoomVal').textContent = `${Math.round((st.compareSyncZoom || 1) * 100)}%`
    if ($('cCompareLabelPos')) $('cCompareLabelPos').value = st.compareLabelPos || 'tl'
    $('cCompareLineColor').value = st.compareLineColor
    $('cCompareLineW').value = String(st.compareLineW)
    const lblBox = $('cCompareLabelsList')
    if (lblBox) {
      while (st.compareLabels.length < activeCmpCount) {
        const i = st.compareLabels.length
        st.compareLabels.push(i === 0 ? st.compareLabelA || 'Before' : i === 1 ? st.compareLabelB || 'After' : `图 ${i + 1}`)
      }
      lblBox.innerHTML = ''
      for (let i = 0; i < activeCmpCount; i++) {
        const row = document.createElement('label')
        row.innerHTML = `<span>图 ${i + 1}</span>`
        const inp = document.createElement('input')
        inp.type = 'text'
        inp.maxLength = 20
        inp.value = st.compareLabels[i] ?? ''
        inp.placeholder = `图 ${i + 1} 标签`
        inp.oninput = () => {
          st.compareLabels[i] = inp.value
          if (i === 0) st.compareLabelA = inp.value
          if (i === 1) st.compareLabelB = inp.value
          recomputeAndDraw()
        }
        row.append(inp)
        lblBox.append(row)
      }
    }

    // 自由画布控件
    $('cFreeW').value = st.freeW
    $('cFreeH').value = st.freeH
    document.querySelectorAll('#cMoveModes button').forEach((b) => b.classList.toggle('on', b.dataset.move === st.moveMode))
    $('cAngleBox')?.classList.toggle('hidden', st.moveMode !== 'angle')
    if ($('cMoveAngle')) $('cMoveAngle').value = String(st.moveAngle)
    document.querySelectorAll('#cAnglePresets button').forEach((b) => b.classList.toggle('on', Number(b.dataset.ang) === Number(st.moveAngle)))
    $('cCheckFitOnSave').checked = st.checkFitOnSave
    $('cCanvasCropBar')?.classList.toggle('hidden', !st.canvasCrop)
    $('cCropCanvasBtn')?.classList.toggle('on', Boolean(st.canvasCrop))
    $('cGridToggle')?.classList.toggle('on', st.showGrid)
    $('cSnapToggle')?.classList.toggle('on', st.smartGuides !== false)

    // 装饰控件
    $('cPad').value = st.padding
    $('cPadVal').textContent = `${st.padding}px`
    $('cGap').value = st.gap
    $('cGapVal').textContent = `${st.gap}px`
    $('cRad').value = st.radius
    $('cRadVal').textContent = `${st.radius}px`
    $('cFrameStyle').value = st.frameStyle
    document.querySelectorAll('#cBgTypes button').forEach((b) => b.classList.toggle('on', b.dataset.bgtype === st.bgType))
    $('cBgSolidBox').classList.toggle('hidden', st.bgType !== 'solid' && st.bgType !== 'pattern')
    $('cBgGradBox').classList.toggle('hidden', st.bgType !== 'gradient')
    $('cBgPatBox').classList.toggle('hidden', st.bgType !== 'pattern')
    if (st.bg !== 'transparent') $('cBgCustom').value = st.bg
    $('cBgGrad1').value = st.bgGrad1
    $('cBgGrad2').value = st.bgGrad2
    $('cBgGradAng').value = String(st.bgGradAngle)
    $('cBgGradAngVal').textContent = `${st.bgGradAngle}°`
    $('cBgPattern').value = st.bgPattern
    if ($('cHeaderLeft')) $('cHeaderLeft').value = st.headerLeft || ''
    if ($('cHeaderRight')) $('cHeaderRight').value = st.headerRight || ''
    $('cHeaderTitle').value = st.headerTitle
    $('cHeaderSub').value = st.headerSub
    if ($('cHeaderAlign')) $('cHeaderAlign').value = st.headerAlign || 'center'
    if ($('cHfDivider')) $('cHfDivider').checked = st.hfDivider !== false
    if ($('cShowTime')) $('cShowTime').checked = Boolean(st.showTime)
    if ($('cTimeOpts')) $('cTimeOpts').classList.toggle('hidden', !st.showTime)
    if ($('cTimeFormat')) $('cTimeFormat').value = st.timeFormat || 'YYYY-MM-DD HH:mm'
    if ($('cTimePos')) $('cTimePos').value = st.timePos || 'header'
    if ($('cCustomTime')) $('cCustomTime').value = st.customTime || ''
    $('cFooterText').value = st.footerText
    if ($('cFooterRight')) $('cFooterRight').value = st.footerRight || ''
    $('cShowLabel').checked = st.showLabel
    $('cWmEnabled').checked = st.wmEnabled
    $('cWmOpts').classList.toggle('hidden', !st.wmEnabled)
    $('cWmText').value = st.wmText
    $('cWmMode').value = st.wmMode
    $('cWmColor').value = st.wmColor
    $('cWmSize').value = String(st.wmSize)
    $('cWmOpacity').value = String(st.wmOpacity)
    $('cWmOpVal').textContent = `${st.wmOpacity}%`
    $('cWmAngle').value = String(st.wmAngle)
    $('cWmAngVal').textContent = `${st.wmAngle}°`

    // 导出控件
    $('cFormat').value = st.format
    $('cQualBox').classList.toggle('hidden', st.format === 'image/png')
    $('cQual').value = Math.round(st.quality * 100)
    $('cQualVal').textContent = `${Math.round(st.quality * 100)}%`
    $('cOverPolicy').value = st.overPolicy
    // Studio 2.0 套壳、辅助线与切图控件同步
    document.querySelectorAll('#cMockupStyles button').forEach((b) => b.classList.toggle('on', b.dataset.mockup === st.mockupStyle))
    if ($('cMockupShadow')) $('cMockupShadow').value = String(st.mockupShadow)
    if ($('cMockupShadowVal')) $('cMockupShadowVal').textContent = `${st.mockupShadow}%`
    if ($('cMockupBorder')) $('cMockupBorder').checked = st.mockupBorder !== false
    if ($('cSmartGuides')) $('cSmartGuides').checked = st.smartGuides !== false
    if ($('cMockupPad')) $('cMockupPad').value = String(st.mockupPadding)
    if ($('cMockupPadVal')) $('cMockupPadVal').textContent = `${st.mockupPadding} px`
    if ($('cMockupRad')) $('cMockupRad').value = String(st.mockupRadius)
    if ($('cMockupRadVal')) $('cMockupRadVal').textContent = `${st.mockupRadius} px`
    if ($('cMockupTitle')) $('cMockupTitle').value = st.mockupTitle || ''
    if ($('cSliceMode')) $('cSliceMode').value = st.sliceMode
    if ($('cSliceMaxHWrap')) $('cSliceMaxHWrap').classList.toggle('hidden', st.sliceMode !== 'customH')
    if ($('cSliceMaxH')) $('cSliceMaxH').value = String(st.sliceMaxH)
    // mockup 模式也显示自动排版模板选项
    $('cAutoOpts').classList.toggle('hidden', st.workMode !== 'auto' && st.workMode !== 'mockup')
    syncColorPane()
    updateToolPropsUI()
  }

  // ---------- 指针与画布交互 ----------

  function canvasPoint(e) {
    const cv = $('cCanvas')
    const r = cv.getBoundingClientRect()
    const mk = activeMockup(st.layout)
    return {
      x: (e.clientX - r.left) / (st.viewScale || 1) + (st.viewOffsetX || 0) - mk.contentX,
      y: (e.clientY - r.top) / (st.viewScale || 1) + (st.viewOffsetY || 0) - mk.contentY,
    }
  }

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

  function dragCropRect(drag, pt, maxW, maxH, minSize, aspect, { allowOutside = false } = {}) {
    const { mode, orig, startPt } = drag
    const dx = pt.x - startPt.x
    const dy = pt.y - startPt.y
    const clampFn = (rect, asp) =>
      allowOutside ? C.clampCanvasCropRect(rect, minSize, asp) : C.clampCropRect(rect, maxW, maxH, minSize, asp)
    if (mode === 'move') return clampFn({ x: orig.x + dx, y: orig.y + dy, w: orig.w, h: orig.h }, 0)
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
    st.canvasCrop = { rect, ws: C.cropWorkspaceBounds(cw, ch, rect), ratio: 'free', aspect: 0, drag: null }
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
    // 同步平移标注坐标（含抠图原位挖空框）
    for (const a of st.annotations) {
      shiftAnnotation(a, -r.x, -r.y)
      if (a.type === 'cutout' && a.holeRect) {
        a.holeRect.x -= r.x
        a.holeRect.y -= r.y
      }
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

  function shiftAnnotation(a, dx, dy) {
    if (!a) return
    if (a.type === 'pen' && Array.isArray(a.nodes)) {
      a.nodes = a.nodes.map((p) => ({
        x: p.x + dx,
        y: p.y + dy,
        inX: (p.inX ?? p.x) + dx,
        inY: (p.inY ?? p.y) + dy,
        outX: (p.outX ?? p.x) + dx,
        outY: (p.outY ?? p.y) + dy,
      }))
    } else if (a.type === 'bubble') {
      a.x += dx
      a.y += dy
      if (Array.isArray(a.tails)) {
        for (const t of a.tails) {
          if (t.active) {
            t.tx = (t.tx || 0) + dx
            t.ty = (t.ty || 0) + dy
          }
        }
      }
    } else if ((a.type === 'brush' || a.type === 'highlighter' || a.type === 'mosaicBrush' || a.type === 'magicEraser' || a.type === 'polyline' || a.type === 'blueprint') && Array.isArray(a.points)) {
      a.points = a.points.map((p) => ({ x: p.x + dx, y: p.y + dy }))
    } else if (a.type === 'line' || a.type === 'arrow' || a.type === 'doubleArrow' || a.type === 'brace' || a.type === 'measure') {
      a.x += dx
      a.y += dy
      a.x2 += dx
      a.y2 += dy
    } else if (a.type === 'curveArrow') {
      a.x += dx
      a.y += dy
      a.x2 += dx
      a.y2 += dy
      if (Number.isFinite(a.cx)) a.cx += dx
      if (Number.isFinite(a.cy)) a.cy += dy
    } else if (a.type === 'callout' || a.type === 'colorSwatch') {
      a.x += dx
      a.y += dy
      if (a.linkTail) {
        if (Number.isFinite(a.tailX)) a.tailX += dx
        if (Number.isFinite(a.tailY)) a.tailY += dy
      }
    } else if (a.type === 'loupe' || a.type === 'zoomBox') {
      a.x += dx
      a.y += dy
      if (Number.isFinite(a.srcX)) a.srcX += dx
      if (Number.isFinite(a.srcY)) a.srcY += dy
    } else {
      a.x += dx
      a.y += dy
    }
  }

  function openTextModal(anno, isNew = false) {
    st.textModal = { id: anno.id, type: anno.type || 'text', x: anno.x, y: anno.y, isNew }
    $('cTextInput').value = anno.text || ''
    $('cTextSize').value = String(anno.fontSize || Math.max(20, st.annoSize * 4))
    $('cTextHasBg').checked = anno.bgColor !== 'transparent'
    if ($('cTextBubble')) $('cTextBubble').checked = Boolean(anno.bubble)
    $('cTextModal').classList.remove('hidden')
    setTimeout(() => $('cTextInput').focus(), 20)
  }

  function closeTextModal() {
    st.textModal = null
    $('cTextModal').classList.add('hidden')
  }

  function openInlineTextEditor(anno, isNew = false) {
    const ed = $('cInlineTextEditor')
    const cv = $('cCanvas')
    const stage = $('cStage')
    if (!ed || !cv || !stage) return openTextModal(anno, isNew)
    const cr = cv.getBoundingClientRect()
    const sr = stage.getBoundingClientRect()
    const scale = st.viewScale || 1
    const mk = activeMockup(st.layout)
    const cx = anno.type === 'bubble' ? anno.x + (anno.w || 0) * 0.1 : anno.x
    const cy = anno.type === 'bubble' ? anno.y + (anno.h || 0) * 0.15 : anno.y
    const rawLeft = cr.left - sr.left + (cx - (st.viewOffsetX || 0) + (mk.contentX || 0)) * scale
    const rawTop = cr.top - sr.top + (cy - (st.viewOffsetY || 0) + (mk.contentY || 0)) * scale - 38
    const left = Math.max(8, Math.min(Math.max(8, stage.clientWidth - 280), Math.round(rawLeft)))
    const top = Math.max(8, Math.min(Math.max(8, stage.clientHeight - 130), Math.round(rawTop)))
    ed.style.left = `${left}px`
    ed.style.top = `${top}px`
    st.inlineEditing = { id: anno.id, type: anno.type || 'text', x: anno.x, y: anno.y, isNew }
    const inp = $('cIteInput')
    inp.value = anno.text || ''
    const fs = anno.fontSize || st.annoFontSize || 28
    const col = anno.type === 'bubble' ? (anno.textColor || '#1e293b') : anno.type === 'callout' ? (anno.textColor || '#ffffff') : (anno.textColor || anno.color || (st.annoColor === '#0f172a' ? '#ef4444' : st.annoColor))
    const lh = anno.lineHeight || st.lineHeight || 1.4
    if ($('cIteColor')) $('cIteColor').value = col.startsWith('#') && col.length === 7 ? col : '#ef4444'
    if ($('cIteSize')) $('cIteSize').value = String(Math.round(fs))
    if ($('cIteLh')) $('cIteLh').value = String(Number(lh).toFixed(1))
    if ($('cIteBold')) $('cIteBold').classList.toggle('on', anno.bold !== false)
    inp.style.color = col
    inp.style.fontSize = `${Math.max(13, Math.min(28, Math.round(fs * 0.6)))}px`
    inp.style.fontWeight = anno.bold !== false ? '700' : '400'
    inp.style.lineHeight = String(lh)
    ed.classList.remove('hidden')
    recomputeAndDraw()
    setTimeout(() => {
      inp.focus()
      inp.select()
    }, 15)
  }

  function closeInlineTextEditor() {
    const had = Boolean(st.inlineEditing)
    st.inlineEditing = null
    $('cInlineTextEditor')?.classList.add('hidden')
    if (had) recomputeAndDraw()
  }

  function commitInlineTextEditor() {
    if (!st.inlineEditing) return
    const info = st.inlineEditing
    const txt = ($('cIteInput')?.value || '').trim()
    const fs = Math.max(10, Math.min(140, Number($('cIteSize')?.value) || 32))
    const col = $('cIteColor')?.value || st.annoColor
    const lh = Math.max(1.0, Math.min(2.5, Number($('cIteLh')?.value) || 1.4))
    const bold = $('cIteBold')?.classList.contains('on') !== false
    if (info.isNew) {
      if (txt) {
        const isCallout = info.type === 'callout'
        const isKeycapNew = info.type === 'keycap'
        const a = isKeycapNew
          ? {
              id: info.id,
              type: 'keycap',
              x: Math.round(info.x),
              y: Math.round(info.y),
              text: txt,
              fontSize: Math.max(12, fs),
              keycapStyle: st.keycapStyle || 'dark',
              keycapFlat: Boolean(st.keycapFlat),
              radius: st.annoRadius ?? 8,
              bold,
              color: st.annoColor || '#5b7cfa',
              textColor: col || '#f8fafc',
              opacity: (st.annoOpacity || 100) / 100,
            }
          : isCallout
          ? {
              id: info.id,
              type: 'callout',
              x: Math.round(info.x + 28),
              y: Math.round(info.y - 54),
              tailX: Math.round(info.x),
              tailY: Math.round(info.y),
              text: txt,
              fontSize: fs,
              lineHeight: lh,
              bold,
              color: st.annoColor || '#5b7cfa',
              textColor: col || '#ffffff',
              bgColor: st.annoBg || '#0f172a',
              strokeWidth: Math.max(1.5, Math.min(8, st.annoStroke || 2.5)),
              dash: st.annoDash || 'solid',
              endpoint: getToolEndpoint('callout'),
              radius: st.annoRadius ?? 10,
              linkTail: Boolean(st.calloutLinkTail),
              opacity: (st.annoOpacity || 100) / 100,
            }
          : {
              id: info.id,
              type: 'text',
              x: Math.round(info.x),
              y: Math.round(info.y),
              text: txt,
              fontSize: fs,
              lineHeight: lh,
              bold,
              color: col,
              bgColor: 'transparent',
              bubble: Boolean(st.annoBubble),
              opacity: (st.annoOpacity || 100) / 100,
            }
        st.annotations.push(a)
        st.selAnnoId = a.id
        pushHistory(isCallout ? '添加引线注释卡' : '添加文字标注')
      }
    } else {
      const a = st.annotations.find((x) => x.id === info.id)
      if (a) {
        if (!txt && (a.type === 'text' || a.type === 'callout')) {
          st.annotations = st.annotations.filter((x) => x.id !== a.id)
          if (st.selAnnoId === a.id) st.selAnnoId = null
        } else {
          a.text = txt
          a.fontSize = fs
          a.lineHeight = lh
          a.bold = bold
          if (a.type === 'text') { a.color = col; a.textColor = col }
          else a.textColor = col
        }
        pushHistory(a.type === 'bubble' ? '编辑气泡文字' : a.type === 'callout' ? '编辑引线注释卡' : '编辑文字标注')
      }
    }
    closeInlineTextEditor()
    renderList()
    recomputeAndDraw()
  }

  function finishPenDraft(saveHistory = true) {
    if (!st.penDraftId) return false
    const id = st.penDraftId
    st.penDraftId = null
    const a = st.annotations.find((x) => x.id === id)
    if (!a || !Array.isArray(a.nodes) || a.nodes.length < 2) {
      st.annotations = st.annotations.filter((x) => x.id !== id)
      if (st.selAnnoId === id) st.selAnnoId = null
    } else if (saveHistory) {
      pushHistory(a.closed ? '绘制闭合钢笔路径' : '绘制钢笔路径')
      renderList()
    }
    recomputeAndDraw()
    return true
  }

  function captureCutoutDataUrl(rect) {
    const mk = activeMockup(st.layout)
    const off = document.createElement('canvas')
    off.width = Math.max(1, Math.round(mk.totalW))
    off.height = Math.max(1, Math.round(mk.totalH))
    const octx = off.getContext('2d')
    R.renderToContext(octx, st, st.layout, {
      scale: 1,
      outW: off.width,
      outH: off.height,
      viewOffsetX: 0,
      viewOffsetY: 0,
      viewW: mk.totalW,
      viewH: mk.totalH,
      showOverlay: false,
    })
    const sx = Math.max(0, Math.round(rect.x + (mk.contentX || 0)))
    const sy = Math.max(0, Math.round(rect.y + (mk.contentY || 0)))
    const sw = Math.max(1, Math.min(off.width - sx, Math.round(rect.w)))
    const sh = Math.max(1, Math.min(off.height - sy, Math.round(rect.h)))
    const slice = document.createElement('canvas')
    slice.width = sw
    slice.height = sh
    slice.getContext('2d').drawImage(off, sx, sy, sw, sh, 0, 0, sw, sh)
    let dataUrl = ''
    try {
      dataUrl = slice.toDataURL('image/png')
    } catch {
      dataUrl = ''
    }
    return { canvas: slice, dataUrl }
  }

  function commitTextModal() {
    if (!st.textModal) return
    const txt = $('cTextInput').value.trim()
    const fs = Math.max(12, Math.min(120, Number($('cTextSize').value) || 32))
    const bgColor = $('cTextHasBg').checked ? st.annoBg : 'transparent'
    if (st.textModal.isNew) {
      if (txt) {
        const isCallout = st.textModal.type === 'callout'
        const a = isCallout
          ? {
              id: st.textModal.id,
              type: 'callout',
              x: Math.round(st.textModal.x + 28),
              y: Math.round(st.textModal.y - 54),
              tailX: Math.round(st.textModal.x),
              tailY: Math.round(st.textModal.y),
              text: txt,
              fontSize: fs,
              color: st.annoColor === '#0f172a' ? '#ffffff' : st.annoColor,
              bgColor: bgColor === 'transparent' ? '#0f172a' : bgColor,
              opacity: st.annoOpacity / 100,
            }
          : {
              id: st.textModal.id,
              type: 'text',
              x: Math.round(st.textModal.x),
              y: Math.round(st.textModal.y),
              text: txt,
              fontSize: fs,
              color: st.annoColor === '#0f172a' ? '#ffffff' : st.annoColor,
              bgColor,
              bubble: Boolean($('cTextBubble')?.checked),
              opacity: st.annoOpacity / 100,
            }
        st.annotations.push(a)
        st.selAnnoId = a.id
        pushHistory(isCallout ? '添加引线注释' : '添加文字标注')
      }
    } else {
      const a = st.annotations.find((x) => x.id === st.textModal.id)
      if (a) {
        if (!txt) {
          st.annotations = st.annotations.filter((x) => x.id !== a.id)
          if (st.selAnnoId === a.id) st.selAnnoId = null
        } else {
          a.text = txt
          a.fontSize = fs
          a.bgColor = bgColor
          a.bubble = Boolean($('cTextBubble')?.checked)
        }
        pushHistory('编辑文字标注')
      }
    }
    closeTextModal()
    renderList()
    recomputeAndDraw()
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

  /** 检测自由画布当前选中图层的旋转手柄或 8 方向缩放手柄。 */
  function hitFreeTransformHandle(pt, box) {
    const tol = Math.max(10, 12 / (st.viewScale || 1))
    const rotDist = Math.max(22, 26 / (st.viewScale || 1))
    const rx = box.x + box.w / 2
    const ry = box.y - rotDist
    if (Math.hypot(pt.x - rx, pt.y - ry) <= tol) return 'rotate'
    const mode = hitCropHandle(pt, box, tol)
    if (mode !== 'move' && mode !== 'new') return mode
    return null
  }

  /** 完成正在绘制的折线草稿（少于 2 个顶点则丢弃）。 */
  function finishPolylineDraft(saveHistory = true) {
    if (!st.polyDraftId) return false
    const id = st.polyDraftId
    st.polyDraftId = null
    st.polyPreviewPt = null
    const a = st.annotations.find((x) => x.id === id)
    if (!a || !Array.isArray(a.points) || a.points.length < 2) {
      st.annotations = st.annotations.filter((x) => x.id !== id)
      if (st.selAnnoId === id) st.selAnnoId = null
    } else if (saveHistory) {
      pushHistory('绘制折线')
      renderList()
    }
    recomputeAndDraw()
    return true
  }

  /** 检测选中标注的旋转手柄或 8 方向缩放手柄（支持已旋转标注的逆旋转命中）。 */
  function hitAnnoTransformHandle(pt, a) {
    if (!a || a.locked || a.visible === false) return null
    const b = C.annotationBounds(a)
    const box = { x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 }
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    const localPt = Number(a.rot) && C.rotatePointAround ? C.rotatePointAround(pt, cx, cy, -Number(a.rot)) : pt
    const tol = Math.max(10, 12 / (st.viewScale || 1))
    if (a.type !== 'loupe' && a.type !== 'mosaic' && a.type !== 'mosaicBrush' && a.type !== 'magicEraser') {
      const rotDist = Math.max(20, 24 / (st.viewScale || 1))
      const rx = box.x + box.w / 2
      const ry = box.y - rotDist
      if (Math.hypot(localPt.x - rx, localPt.y - ry) <= tol) return 'rotate'
    }
    const mode = hitCropHandle(localPt, box, tol)
    if (mode !== 'move' && mode !== 'new') return mode
    return null
  }

  /** 为标注缩放创建原始状态快照。 */
  function snapshotAnnoForResize(a) {
    return {
      bounds: C.annotationBounds(a),
      data: JSON.parse(JSON.stringify(a)),
    }
  }

  /** 根据 8 方向手柄拖拽缩放任意标注对象（支持按住 Shift 锁定纵横比）。 */
  function applyAnnoResize(a, snap, handle, dx, dy, keepAspect) {
    const ob = snap.bounds
    const od = snap.data
    let nx = ob.x
    let ny = ob.y
    let nw = ob.w
    let nh = ob.h
    if (handle.includes('e')) nw = Math.max(16, ob.w + dx)
    if (handle.includes('s')) nh = Math.max(16, ob.h + dy)
    if (handle.includes('w')) {
      nw = Math.max(16, ob.w - dx)
      nx = ob.x + (ob.w - nw)
    }
    if (handle.includes('n')) {
      nh = Math.max(16, ob.h - dy)
      ny = ob.y + (ob.h - nh)
    }
    if (keepAspect && ob.w > 0 && ob.h > 0 && handle.length === 2) {
      const asp = ob.w / ob.h
      if (nw / nh > asp) nw = nh * asp
      else nh = nw / asp
      if (handle.includes('w')) nx = ob.x + (ob.w - nw)
      if (handle.includes('n')) ny = ob.y + (ob.h - nh)
    }
    const sx = nw / Math.max(1, ob.w)
    const sy = nh / Math.max(1, ob.h)
    const sAvg = (sx + sy) / 2
    if (['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'parallelogram', 'polygon', 'star', 'cloud', 'mosaic', 'spotlight', 'obfuscateOut', 'areaHighlighter', 'cutout', 'bubble', 'tileWatermark', 'areaMeasure', 'zoomBox'].includes(a.type)) {
      a.x = Math.round(nx)
      a.y = Math.round(ny)
      a.w = Math.round(nw)
      a.h = Math.round(nh)
      if (a.type === 'bubble' && Array.isArray(od.tails)) {
        a.tails = od.tails.map((t) => (t.active ? {
          ...t,
          tx: Math.round(nx + (t.tx - ob.x) * sx),
          ty: Math.round(ny + (t.ty - ob.y) * sy),
        } : { ...t }))
      }
    } else if (a.type === 'badge') {
      a.x = Math.round(nx + nw / 2)
      a.y = Math.round(ny + nh / 2)
      a.size = Math.max(12, Math.min(160, Math.round((od.size || 22) * sAvg)))
    } else if (a.type === 'stamp') {
      a.x = Math.round(nx + nw / 2)
      a.y = Math.round(ny + nh / 2)
      a.size = Math.max(24, Math.min(260, Math.round((od.size || 64) * sAvg)))
    } else if (a.type === 'loupe') {
      a.x = Math.round(nx + nw / 2)
      a.y = Math.round(ny + nh / 2)
      a.r = Math.max(28, Math.min(240, Math.round((od.r || 72) * sAvg)))
    } else if (a.type === 'text' || a.type === 'callout') {
      a.x = Math.round(nx)
      a.y = Math.round(ny)
      a.fontSize = Math.max(12, Math.min(160, Math.round((od.fontSize || 28) * sAvg)))
    } else if (['line', 'arrow', 'doubleArrow', 'brace', 'measure', 'curveArrow'].includes(a.type)) {
      const mapPt = (px, py) => ({ x: Math.round(nx + (px - ob.x) * sx), y: Math.round(ny + (py - ob.y) * sy) })
      const p1 = mapPt(od.x, od.y)
      const p2 = mapPt(od.x2, od.y2)
      a.x = p1.x
      a.y = p1.y
      a.x2 = p2.x
      a.y2 = p2.y
      if (a.type === 'curveArrow' && Number.isFinite(od.cx) && Number.isFinite(od.cy)) {
        const pc = mapPt(od.cx, od.cy)
        a.cx = pc.x
        a.cy = pc.y
      }
    } else if (a.type === 'pen' && Array.isArray(od.nodes)) {
      a.nodes = od.nodes.map((p) => ({
        x: Math.round(nx + (p.x - ob.x) * sx),
        y: Math.round(ny + (p.y - ob.y) * sy),
        inX: Math.round(nx + ((p.inX ?? p.x) - ob.x) * sx),
        inY: Math.round(ny + ((p.inY ?? p.y) - ob.y) * sy),
        outX: Math.round(nx + ((p.outX ?? p.x) - ob.x) * sx),
        outY: Math.round(ny + ((p.outY ?? p.y) - ob.y) * sy),
      }))
    } else if (Array.isArray(od.points)) {
      a.points = od.points.map((p) => ({
        x: Math.round(nx + (p.x - ob.x) * sx),
        y: Math.round(ny + (p.y - ob.y) * sy),
      }))
    }
  }

  function startViewportPan(e, captureEl) {
    e.preventDefault()
    st.drag = {
      kind: 'hand-pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: st.viewPanX || 0,
      startPanY: st.viewPanY || 0,
    }
    $('cCanvas').style.cursor = 'grabbing'
    captureEl?.setPointerCapture?.(e.pointerId)
  }

  /** 执行撕裂截断拼接：挖去画布横向或纵向中间段并自动合拢，接头支持锯齿/波浪/直线边。 */
  async function performTearCut(tr) {
    if (!tr || !st.layout || !st.items.length) return
    const cw = Math.max(1, Math.round(st.layout.canvasW))
    const ch = Math.max(1, Math.round(st.layout.canvasH))
    const isH = tr.dir !== 'v'
    const c0 = Math.max(12, Math.min((isH ? ch : cw) - 12, Math.round(isH ? Math.min(tr.y1, tr.y2) : Math.min(tr.x1, tr.x2))))
    const c1 = Math.max(12, Math.min((isH ? ch : cw) - 12, Math.round(isH ? Math.max(tr.y1, tr.y2) : Math.max(tr.x1, tr.x2))))
    const cutSpan = c1 - c0
    if (cutSpan < 8) return
    const outW = isH ? cw : cw - cutSpan
    const outH = isH ? ch - cutSpan : ch
    if (outW < 24 || outH < 24) return
    try {
      const fullCv = document.createElement('canvas')
      fullCv.width = cw
      fullCv.height = ch
      const fctx = fullCv.getContext('2d')
      R.renderToContext(fctx, st, st.layout, { scale: 1, outW: cw, outH: ch, showOverlay: false })

      const outCv = document.createElement('canvas')
      outCv.width = outW
      outCv.height = outH
      const octx = outCv.getContext('2d')
      const edge = st.tearEdge || 'zigzag'
      const amp = edge === 'straight' ? 0 : Math.max(4, Math.min(24, Number(st.tearAmp) || 10))
      const step = edge === 'wave' ? 22 : 16

      const traceSeam = (ctx, pos, horizontal) => {
        if (horizontal) {
          ctx.moveTo(0, pos)
          if (amp === 0) {
            ctx.lineTo(outW, pos)
          } else if (edge === 'wave') {
            for (let x = 0; x < outW; x += step) {
              ctx.quadraticCurveTo(x + step * 0.25, pos - amp, x + step * 0.5, pos)
              ctx.quadraticCurveTo(x + step * 0.75, pos + amp, x + step, pos)
            }
          } else {
            let up = true
            for (let x = step / 2; x <= outW + step; x += step) {
              ctx.lineTo(Math.min(outW, x), pos + (up ? -amp : amp))
              up = !up
            }
            ctx.lineTo(outW, pos)
          }
        } else {
          ctx.moveTo(pos, 0)
          if (amp === 0) {
            ctx.lineTo(pos, outH)
          } else if (edge === 'wave') {
            for (let y = 0; y < outH; y += step) {
              ctx.quadraticCurveTo(pos - amp, y + step * 0.25, pos, y + step * 0.5)
              ctx.quadraticCurveTo(pos + amp, y + step * 0.75, pos, y + step)
            }
          } else {
            let left = true
            for (let y = step / 2; y <= outH + step; y += step) {
              ctx.lineTo(pos + (left ? -amp : amp), Math.min(outH, y))
              left = !left
            }
            ctx.lineTo(pos, outH)
          }
        }
      }

      // 先绘后半段（下/右），再绘前半段（上/左）并裁出撕裂边 + 轻阴影，视觉层次自然
      if (isH) {
        octx.drawImage(fullCv, 0, c1 - amp, cw, ch - c1 + amp, 0, c0 - amp, outW, ch - c1 + amp)
        octx.save()
        octx.beginPath()
        octx.moveTo(0, 0)
        octx.lineTo(outW, 0)
        octx.lineTo(outW, c0)
        // 反向描撕裂线回到 x=0
        if (amp === 0) {
          octx.lineTo(0, c0)
        } else {
          for (let x = outW; x >= 0; x -= step) {
            if (edge === 'wave') {
              octx.quadraticCurveTo(x - step * 0.25, c0 + amp, x - step * 0.5, c0)
              octx.quadraticCurveTo(x - step * 0.75, c0 - amp, Math.max(0, x - step), c0)
            } else {
              octx.lineTo(Math.max(0, x - step / 2), c0 + amp)
              octx.lineTo(Math.max(0, x - step), c0 - amp)
            }
          }
        }
        octx.closePath()
        octx.clip()
        octx.drawImage(fullCv, 0, 0, cw, c0 + amp, 0, 0, outW, c0 + amp)
        octx.restore()
      } else {
        octx.drawImage(fullCv, c1 - amp, 0, cw - c1 + amp, ch, c0 - amp, 0, cw - c1 + amp, outH)
        octx.save()
        octx.beginPath()
        octx.moveTo(0, 0)
        octx.lineTo(c0, 0)
        if (amp === 0) {
          octx.lineTo(c0, outH)
        } else {
          for (let y = 0; y <= outH; y += step) {
            if (edge === 'wave') {
              octx.quadraticCurveTo(c0 + amp, y + step * 0.25, c0, y + step * 0.5)
              octx.quadraticCurveTo(c0 - amp, y + step * 0.75, c0, Math.min(outH, y + step))
            } else {
              octx.lineTo(c0 + amp, Math.min(outH, y + step / 2))
              octx.lineTo(c0 - amp, Math.min(outH, y + step))
            }
          }
        }
        octx.lineTo(0, outH)
        octx.closePath()
        octx.clip()
        octx.drawImage(fullCv, 0, 0, c0 + amp, ch, 0, 0, c0 + amp, outH)
        octx.restore()
      }

      // 接缝高光与微阴影线
      octx.save()
      octx.strokeStyle = 'rgba(15, 23, 42, 0.35)'
      octx.lineWidth = 2
      octx.shadowColor = 'rgba(0, 0, 0, 0.25)'
      octx.shadowBlur = 4
      octx.beginPath()
      traceSeam(octx, c0, isH)
      octx.stroke()
      octx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
      octx.lineWidth = 1
      octx.shadowBlur = 0
      octx.beginPath()
      traceSeam(octx, c0 - 1, isH)
      octx.stroke()
      octx.restore()

      const blob = await new Promise((res) => outCv.toBlob(res, 'image/png'))
      if (!blob) return
      const bmp = await createImageBitmap(blob)
      const thumbUrl = URL.createObjectURL(blob)
      const newItem = {
        id: `tear_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: `撕裂拼接_${outW}x${outH}.png`,
        bmp,
        w: outW,
        h: outH,
        thumbUrl,
        crop: { x: 0, y: 0, w: 1, h: 1 },
        rot: 0,
        flipX: false,
        flipY: false,
        zoom: 1,
        panX: 0,
        panY: 0,
        fx: 0,
        fy: 0,
        fw: outW,
        fh: outH,
        opacity: 1,
      }
      st.items = [newItem]
      st.annotations = []
      st.selId = newItem.id
      st.selIds = [newItem.id]
      st.selAnnoId = null
      st.workMode = 'free'
      st.freeW = outW
      st.freeH = outH
      st.tool = 'select'
      pushHistory('撕裂截断拼接')
      renderList()
      updateToolPropsUI()
      recomputeAndDraw()
      cMsg(`已截去 ${cutSpan} px 并自动合拢（新尺寸 ${outW}×${outH}，可 Ctrl+Z 撤销）`, 'ok')
    } catch {
      cMsg('撕裂截断拼接失败', 'err')
    }
  }

  const NON_SNAP_HOVER_TOOLS = new Set(['select', 'hand', 'eraser', 'eyedropper', 'colorSwatch', 'smartDetect', 'brush', 'mosaicBrush', 'magicEraser'])

  /** 全局智能点捕捉封装：受 st.smartGuides 开关控制，自动适配缩放比例容差与网格状态。 */
  function snapPointGlobal(pt, opts = {}) {
    if (st.smartGuides === false || !C.snapCanvasPoint) {
      return { x: Math.round(pt.x), y: Math.round(pt.y), snappedX: false, snappedY: false, guides: [] }
    }
    const tol = Math.max(7, 10 / (st.viewScale || 1))
    return C.snapCanvasPoint(pt, st.layout, st.annotations, {
      tol,
      showGrid: st.showGrid,
      ...opts,
    })
  }

  function applySnapFeedback(sp) {
    st.guides = sp.guides || []
    st.measureSnapPt = sp.snappedX || sp.snappedY ? { x: sp.x, y: sp.y } : null
    return sp
  }

  function onPointerDown(e) {
    // 中键拖拽平移画布（与鼠标同向移动）
    if (e.button === 1) {
      startViewportPan(e, $('cCanvas'))
      return
    }
    if (e.button !== 0) return
    const pt = canvasPoint(e)

    if (st.canvasCrop) {
      const tol = Math.max(10, 12 / (st.viewScale || 1))
      const mode = hitCropHandle(pt, st.canvasCrop.rect, tol)
      st.canvasCrop.drag = { mode, orig: { ...st.canvasCrop.rect }, startPt: pt }
      $('cCanvas').setPointerCapture?.(e.pointerId)
      return
    }

    // 抓手工具或按住空格平移画布视口（同向平移 + 侧边栏相对边界钳制）
    if (st.tool === 'hand' || st.spacePanning) {
      startViewportPan(e, $('cCanvas'))
      return
    }

    // 标注绘制工具（全局智能捕捉起笔点）
    if (st.tool !== 'select') {
      const id = `anno_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      const op = (st.annoOpacity || 100) / 100
      if (!NON_SNAP_HOVER_TOOLS.has(st.tool)) {
        const sp0 = applySnapFeedback(snapPointGlobal(pt))
        pt.x = sp0.x
        pt.y = sp0.y
      }
      if (st.tool === 'text') {
        openInlineTextEditor({ id, type: 'text', x: pt.x, y: pt.y, text: '', fontSize: st.annoFontSize || 28, color: st.annoColor, lineHeight: st.lineHeight, bold: true }, true)
        return
      }
      if (st.tool === 'callout') {
        openInlineTextEditor({ id, type: 'callout', x: pt.x, y: pt.y, text: '', fontSize: st.annoFontSize || 24, color: '#ffffff', bgColor: st.annoBg || '#0f172a', lineHeight: st.lineHeight, bold: true }, true)
        return
      }
      if (st.tool === 'cutout') {
        st.cutoutRect = { x: Math.round(pt.x), y: Math.round(pt.y), w: 0, h: 0 }
        st.drag = { kind: 'cutout-marquee', startPt: pt }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        recomputeAndDraw()
        return
      }
      if (st.tool === 'pen') {
        const tolPen = Math.max(12, 14 / (st.viewScale || 1))
        if (st.penDraftId) {
          const draft = st.annotations.find((x) => x.id === st.penDraftId)
          if (draft && Array.isArray(draft.nodes)) {
            const p0 = draft.nodes[0]
            if (draft.nodes.length >= 3 && Math.hypot(pt.x - p0.x, pt.y - p0.y) <= tolPen) {
              draft.closed = true
              draft.fill = st.annoFillOn ? st.annoFill : 'none'
              finishPenDraft(true)
              return
            }
            const node = { x: Math.round(pt.x), y: Math.round(pt.y), inX: Math.round(pt.x), inY: Math.round(pt.y), outX: Math.round(pt.x), outY: Math.round(pt.y) }
            draft.nodes.push(node)
            st.drag = { kind: 'pen-handle', anno: draft, idx: draft.nodes.length - 1 }
            $('cCanvas').setPointerCapture?.(e.pointerId)
            recomputeAndDraw()
            return
          }
          st.penDraftId = null
        }
        const penA = {
          id,
          type: 'pen',
          nodes: [{ x: Math.round(pt.x), y: Math.round(pt.y), inX: Math.round(pt.x), inY: Math.round(pt.y), outX: Math.round(pt.x), outY: Math.round(pt.y) }],
          closed: false,
          color: st.annoColor,
          fill: st.annoFillOn ? st.annoFill : 'none',
          strokeWidth: st.annoStroke,
          dash: st.annoDash,
          endpoint: st.annoEndpoint,
          opacity: op,
        }
        st.annotations.push(penA)
        st.selAnnoId = penA.id
        st.penDraftId = penA.id
        st.drag = { kind: 'pen-handle', anno: penA, idx: 0 }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        recomputeAndDraw()
        return
      }
      if (st.tool === 'eraser') {
        const tol = Math.max(12, 14 / (st.viewScale || 1))
        const hitE = C.hitAnnotation(pt, st.annotations, tol, { skipLocked: true })
        if (hitE) {
          st.annotations = st.annotations.filter((x) => x.id !== hitE.id)
          if (st.selAnnoId === hitE.id) st.selAnnoId = null
          renderList()
          recomputeAndDraw()
        }
        st.drag = { kind: 'erase-anno', erased: Boolean(hitE) }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
      if (st.tool === 'tear') {
        st.tearRect = { dir: st.tearDir || 'h', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y }
        st.drag = { kind: 'tear-drag', startPt: pt }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        recomputeAndDraw()
        return
      }
      if (st.tool === 'smartDetect') {
        const sb = st.smartDetectBox
        if (sb && sb.w >= 8 && sb.h >= 8) {
          const mode = st.smartOutMode || 'rect'
          const na = mode === 'areaHighlighter'
            ? { id, type: 'areaHighlighter', x: sb.x, y: sb.y, w: sb.w, h: sb.h, shape: 'rect', radius: 6, color: '#fefe33', hiIntensity: st.hiIntensity ?? 80, hiMode: st.hiMode || 'vivid', opacity: op }
            : mode === 'mosaic'
              ? { id, type: 'mosaic', x: sb.x, y: sb.y, w: sb.w, h: sb.h, mosaicKind: st.mosaicKind || 'pixel', mosaicSize: Math.max(8, st.annoSize * 2), color: st.annoColor }
              : { id, type: 'rect', x: sb.x, y: sb.y, w: sb.w, h: sb.h, color: st.annoColor || '#ef4444', strokeWidth: Math.max(2, Math.min(8, st.annoStroke || 4)), dash: st.annoDash, fill: 'none', radius: 6, opacity: op }
          st.annotations.push(na)
          st.selAnnoId = na.id
          st.smartDetectBox = null
          pushHistory('自动识别生成标注')
          renderList()
          recomputeAndDraw()
          cMsg(`已识别元素 (${sb.w}×${sb.h}) 并生成标注`, 'ok')
        }
        return
      }
      if (st.tool === 'colorSwatch') {
        const pxCol = sampleCanvasPixel(pt)
        if (pxCol) {
          const hex = `#${[pxCol.r, pxCol.g, pxCol.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
          const rgb = `rgb(${pxCol.r}, ${pxCol.g}, ${pxCol.b})`
          const cardX = Math.round(pt.x + 34)
          const cardY = Math.round(pt.y - 26)
          const swVals = C.formatColorSwatchValues ? C.formatColorSwatchValues(pxCol.r, pxCol.g, pxCol.b, st.swatchFormat || 'hex-rgb') : { hex, rgb, copyText: hex }
          navigator.clipboard?.writeText?.(swVals.copyText || hex).catch(() => {})
          const swA = {
            id,
            type: 'colorSwatch',
            x: cardX,
            y: cardY,
            w: 168,
            h: 54,
            tailX: Math.round(pt.x),
            tailY: Math.round(pt.y),
            sampledHex: hex,
            sampledRgb: rgb,
            swatchFormat: st.swatchFormat || 'hex-rgb',
            swatchStyle: st.swatchStyle || 'card',
            swatchTheme: st.swatchTheme || 'dark',
            showLeader: st.swatchLeader !== false,
            linkTail: Boolean(st.calloutLinkTail),
            endpoint: getToolEndpoint('colorSwatch'),
            dash: st.annoDash || 'solid',
            strokeWidth: Math.max(1.5, Math.min(6, st.annoStroke || 2)),
            radius: st.swatchStyle === 'pill' ? 24 : (st.annoRadius ?? 10),
            color: st.annoColor || hex,
            textColor: st.annoTextColor || '#f8fafc',
            bgColor: st.annoBg || '#121621',
            fontSize: Math.max(11, Math.min(24, st.annoFontSize || 13)),
            opacity: op,
          }
          st.annotations.push(swA)
          st.selAnnoId = swA.id
          pushHistory('添加色卡提取标签')
          renderList()
          recomputeAndDraw()
          cMsg(`已生成色卡 ${hex} / ${rgb}（已复制 HEX）`, 'ok')
        } else {
          cMsg('无法读取该像素颜色', 'err')
        }
        return
      }
      if (st.tool === 'keycap') {
        openInlineTextEditor({
          id,
          type: 'keycap',
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          text: 'Ctrl+Shift+S',
          fontSize: Math.max(16, st.annoFontSize || 18),
          textColor: '#f8fafc',
          keycapStyle: st.keycapStyle || 'dark',
        }, true)
        return
      }
      if (st.tool === 'eyedropper') {
        const pxCol = sampleCanvasPixel(pt)
        if (pxCol) {
          const hex = `#${[pxCol.r, pxCol.g, pxCol.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
          st.annoColor = hex
          $('cAnnoColor').value = hex
          navigator.clipboard?.writeText?.(hex).catch(() => {})
          cMsg(`已吸取画布颜色 ${hex}（已复制色值）`, 'ok')
        } else {
          cMsg('无法读取该区域颜色', 'err')
        }
        $('cEyePreview')?.classList.add('hidden')
        st.tool = 'select'
        updateToolPropsUI()
        return
      }
      if (st.tool === 'badge') {
        const curNum = Number.isFinite(Number(st.badgeNext)) ? Number(st.badgeNext) : 1
        st.badgeNext = Math.max(0, curNum + (st.badgeStep === -1 ? -1 : 1))
        const a = {
          id,
          type: 'badge',
          x: Math.round(pt.x),
          y: Math.round(pt.y),
          num: curNum,
          color: st.annoColor,
          textColor: st.annoTextColor || '#ffffff',
          fontSize: st.badgeFontSize || 42,
          bold: st.annoBold !== false,
          size: Math.max(12, st.badgeSize || 42),
          badgeStyle: st.badgeStyle || 'circle',
          opacity: op,
        }
        st.annotations.push(a)
        st.selAnnoId = a.id
        pushHistory('添加序号徽章')
        renderList()
        recomputeAndDraw()
        return
      }
      if (st.tool === 'loupe') {
        const r = Math.max(48, Math.min(180, st.annoSize * 8))
        const a = {
          id,
          type: 'loupe',
          srcX: Math.round(pt.x),
          srcY: Math.round(pt.y),
          x: Math.round(pt.x + r * 1.15),
          y: Math.round(pt.y - r * 1.05),
          r,
          zoom: st.loupeZoom,
          color: st.annoColor || '#ffffff',
          strokeWidth: Math.max(2, Math.min(12, st.annoStroke || 4)),
          shape: st.loupeShape || 'ellipse',
          showBadge: Boolean(st.zoomBadge),
          loupeCrosshair: Boolean(st.loupeCrosshair),
        }
        st.annotations.push(a)
        st.selAnnoId = a.id
        st.drag = { kind: 'draw-anno', anno: a, startPt: pt, moved: true }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        renderList()
        recomputeAndDraw()
        return
      }
      if (st.tool === 'spotlight') {
        const a = {
          id,
          type: 'spotlight',
          x: pt.x,
          y: pt.y,
          w: 0,
          h: 0,
          shape: st.spotShape || 'rect',
          dimOpacity: st.spotDim,
          color: st.annoColor || '#ffffff',
          strokeWidth: Math.max(0, Math.min(12, st.annoStroke || 2)),
          radius: st.annoRadius ?? 12,
        }
        st.annotations.push(a)
        st.selAnnoId = a.id
        st.drag = { kind: 'draw-anno', anno: a, startPt: pt, moved: false }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        renderList()
        recomputeAndDraw()
        return
      }
      let a
      if (st.tool === 'brush') {
        a = { id, type: 'brush', points: [{ x: pt.x, y: pt.y }], color: st.annoColor, fill: st.annoFillOn ? st.annoFill : 'none', closed: Boolean(st.annoClosed), strokeWidth: Math.max(1, st.annoStroke), smooth: st.annoSmooth, smoothLevel: st.annoSmoothLevel, opacity: op }
      } else if (st.tool === 'highlighter') {
        a = { id, type: 'highlighter', points: [{ x: pt.x, y: pt.y }], color: st.annoColor, strokeWidth: Math.max(12, st.annoStroke * 3), cap: st.hiCap || 'butt', hiIntensity: st.hiIntensity ?? 80, hiMode: st.hiMode || 'vivid', smooth: st.annoSmooth, smoothLevel: st.annoSmoothLevel, opacity: op }
      } else if (st.tool === 'areaHighlighter') {
        a = { id, type: 'areaHighlighter', x: pt.x, y: pt.y, w: 0, h: 0, shape: st.areaHiShape || 'rect', radius: st.annoRadius || 0, color: st.annoColor, hiIntensity: st.hiIntensity ?? 80, hiMode: st.hiMode || 'vivid', opacity: op }
      } else if (st.tool === 'bubble') {
        a = {
          id,
          type: 'bubble',
          x: pt.x,
          y: pt.y,
          w: 0,
          h: 0,
          shape: st.bubbleShape || 'rect',
          text: '双击编辑气泡文字',
          fontSize: st.annoFontSize || 24,
          lineHeight: st.lineHeight || 1.4,
          bold: false,
          color: st.annoColor,
          textColor: '#1e293b',
          fill: st.annoFillOn ? st.annoFill : '#fef9c3',
          strokeWidth: Math.max(0, st.annoStroke),
          dash: st.annoDash,
          radius: st.annoRadius || 12,
          tails: [
            { t: 0.68, spread: 0.045, active: false, tx: 0, ty: 0 },
            { t: 0.82, spread: 0.045, active: false, tx: 0, ty: 0 },
          ],
          opacity: op,
        }
      } else if (st.tool === 'mosaicBrush') {
        a = { id, type: 'mosaicBrush', points: [{ x: pt.x, y: pt.y }], strokeWidth: Math.max(18, st.annoSize * 3), mosaicSize: Math.max(8, st.annoSize * 2) }
      } else if (st.tool === 'polyline') {
        if (st.polyDraftId) {
          const draft = st.annotations.find((x) => x.id === st.polyDraftId)
          if (draft && Array.isArray(draft.points)) {
            const first = draft.points[0]
            const closeTol = Math.max(12, 14 / (st.viewScale || 1))
            if (draft.points.length >= 3 && Math.hypot(pt.x - first.x, pt.y - first.y) <= closeTol) {
              draft.closed = true
              if ((!draft.fill || draft.fill === 'none') && st.annoFillOn) draft.fill = st.annoFill
              finishPolylineDraft(true)
              cMsg('折线已闭合，可在顶部属性栏开启填充', 'ok')
              return
            }
            const last = draft.points[draft.points.length - 1]
            const rawNext = e.shiftKey && C.snapLineShift ? C.snapLineShift(last.x, last.y, pt.x, pt.y) : pt
            const spNext = applySnapFeedback(snapPointGlobal(rawNext, { excludeId: draft.id, anchorPt: last }))
            const nextPt = { x: spNext.x, y: spNext.y }
            if (Math.hypot(nextPt.x - last.x, nextPt.y - last.y) > 3) {
              draft.points.push({ x: nextPt.x, y: nextPt.y })
            }
            st.polyPreviewPt = { x: nextPt.x, y: nextPt.y }
            recomputeAndDraw()
            return
          }
          st.polyDraftId = null
        }
        const poly = {
          id,
          type: 'polyline',
          points: [{ x: Math.round(pt.x), y: Math.round(pt.y) }],
          color: st.annoColor,
          strokeWidth: Math.max(1, st.annoStroke),
          dash: st.annoDash,
          endpoint: getToolEndpoint('polyline'),
          fill: st.annoFillOn ? st.annoFill : 'none',
          closed: Boolean(st.annoClosed),
          smooth: Boolean(st.polySmooth),
          smoothLevel: st.annoSmoothLevel,
          opacity: op,
        }
        st.annotations.push(poly)
        st.selAnnoId = poly.id
        st.polyDraftId = poly.id
        st.polyPreviewPt = { x: Math.round(pt.x), y: Math.round(pt.y) }
        recomputeAndDraw()
        return
      } else if (st.tool === 'blueprint') {
        a = {
          id,
          type: 'blueprint',
          points: [
            { x: Math.round(pt.x), y: Math.round(pt.y) },
            { x: Math.round(pt.x), y: Math.round(pt.y) },
          ],
          route: st.bpRoute || 'ortho',
          color: st.annoColor,
          strokeWidth: Math.max(1, st.annoStroke),
          dash: st.annoDash,
          endpoint: getToolEndpoint('blueprint'),
          fill: st.annoFillOn ? st.annoFill : 'none',
          closed: Boolean(st.annoClosed),
          smooth: Boolean(st.polySmooth),
          smoothLevel: st.annoSmoothLevel,
          opacity: op,
        }
      } else if (st.tool === 'curveArrow') {
        a = { id, type: 'curveArrow', x: pt.x, y: pt.y, x2: pt.x, y2: pt.y, cx: pt.x, cy: pt.y, color: st.annoColor, strokeWidth: Math.max(1, st.annoStroke), dash: st.annoDash, endpoint: getToolEndpoint('curveArrow'), opacity: op }
      } else if (st.tool === 'brace') {
        a = { id, type: 'brace', x: pt.x, y: pt.y, x2: pt.x, y2: pt.y, braceKind: st.braceKind || '{', color: st.annoColor, strokeWidth: Math.max(1, st.annoStroke), dash: st.annoDash, opacity: op }
      } else if (st.tool === 'measure') {
        const mTol = Math.max(8, 12 / (st.viewScale || 1))
        const sp = C.snapMeasurePoint ? C.snapMeasurePoint(pt, st.layout, st.annotations, { tol: mTol, showGrid: st.showGrid }) : { x: Math.round(pt.x), y: Math.round(pt.y), guides: [] }
        st.guides = sp.guides || []
        st.measureSnapPt = sp.snappedX || sp.snappedY ? { x: sp.x, y: sp.y } : null
        a = { id, type: 'measure', x: sp.x, y: sp.y, x2: sp.x, y2: sp.y, color: st.annoColor, strokeWidth: Math.max(1, st.annoStroke), dash: st.annoDash, measureUnit: st.measureUnit || 'px', fontSize: Math.max(10, st.annoFontSize || 13), opacity: op }
      } else if (st.tool === 'arrow' || st.tool === 'doubleArrow' || st.tool === 'line') {
        const epDef = getToolEndpoint(st.tool)
        a = { id, type: st.tool, x: pt.x, y: pt.y, x2: pt.x, y2: pt.y, color: st.annoColor, strokeWidth: Math.max(1, st.annoStroke), dash: st.annoDash, endpoint: epDef, opacity: op }
      } else if (st.tool === 'mosaic') {
        a = { id, type: 'mosaic', x: pt.x, y: pt.y, w: 0, h: 0, mosaicKind: st.mosaicKind, mosaicSize: Math.max(8, st.annoSize * 2), color: st.annoColor }
      } else if (st.tool === 'magicEraser') {
        a = { id, type: 'magicEraser', points: [{ x: pt.x, y: pt.y }], strokeWidth: Math.max(12, st.annoStroke * 2), magicMode: st.magicMode || 'blend', magicFeather: st.magicFeather ?? 3, opacity: op }
      } else if (st.tool === 'obfuscateOut') {
        a = { id, type: 'obfuscateOut', x: pt.x, y: pt.y, w: 0, h: 0, shape: st.obfShape || 'rect', mosaicKind: st.mosaicKind === 'pixel' ? 'pixel' : 'blur', mosaicSize: Math.max(8, st.annoSize * 1.5), color: st.annoColor || '#ffffff', strokeWidth: Math.max(1, Math.min(12, st.annoStroke || 2)), radius: st.annoRadius ?? 12 }
      } else if (st.tool === 'zoomBox') {
        a = { id, type: 'zoomBox', srcX: pt.x, srcY: pt.y, srcW: 0, srcH: 0, x: pt.x + 24, y: pt.y + 24, w: 0, h: 0, zoom: st.loupeZoom || 2.2, zoomLink: st.zoomLink || 'tangent', showBadge: st.zoomBadge !== false, dash: st.annoDash || 'dashed', color: st.annoColor || '#ef4444', strokeWidth: Math.max(2, Math.min(8, st.annoStroke || 3)), radius: st.annoRadius ?? 10, opacity: op }
      } else if (st.tool === 'tileWatermark') {
        a = { id, type: 'tileWatermark', x: pt.x, y: pt.y, w: 0, h: 0, text: st.tileWmText || '仅供内部评审', angle: Number.isFinite(Number(st.tileWmAngle)) ? Number(st.tileWmAngle) : -28, wmGap: st.tileWmGap || 2.4, bold: st.annoBold !== false, fontSize: Math.max(14, st.annoFontSize || 20), color: st.annoColor || '#ef4444', opacity: Math.min(0.85, Math.max(0.15, (st.annoOpacity || 35) / 100)) }
      } else if (st.tool === 'areaMeasure') {
        const mTol = Math.max(8, 12 / (st.viewScale || 1))
        const sp = C.snapMeasurePoint ? C.snapMeasurePoint(pt, st.layout, st.annotations, { tol: mTol, showGrid: st.showGrid }) : { x: Math.round(pt.x), y: Math.round(pt.y), guides: [] }
        st.guides = sp.guides || []
        st.measureSnapPt = sp.snappedX || sp.snappedY ? { x: sp.x, y: sp.y } : null
        a = { id, type: 'areaMeasure', x: sp.x, y: sp.y, w: 0, h: 0, color: st.annoColor || '#ec4899', fill: st.annoFillOn ? st.annoFill : 'none', strokeWidth: Math.max(1.5, Math.min(6, st.annoStroke || 2)), dash: st.annoDash || 'dashed', radius: st.annoRadius || 0, areaUnit: st.areaUnit || 'px-ratio', fontSize: Math.max(12, st.annoFontSize || 13), opacity: op }
      } else if (st.tool === 'polygon') {
        a = { id, type: 'polygon', x: pt.x, y: pt.y, w: 0, h: 0, sides: Math.max(3, Math.min(12, Number(st.polySides) || 6)), color: st.annoColor, strokeWidth: Math.max(0, st.annoStroke), dash: st.annoDash, fill: st.annoFillOn ? st.annoFill : 'none', radius: st.annoRadius || 0, opacity: op }
      } else {
        a = { id, type: st.tool, x: pt.x, y: pt.y, w: 0, h: 0, color: st.annoColor, strokeWidth: Math.max(0, st.annoStroke), dash: st.annoDash, fill: st.annoFillOn ? st.annoFill : 'none', radius: st.annoRadius || 0, opacity: op }
      }
      st.annotations.push(a)
      st.selAnnoId = a.id
      st.drag = { kind: 'draw-anno', anno: a, startPt: pt, moved: false }
      $('cCanvas').setPointerCapture?.(e.pointerId)
      recomputeAndDraw()
      return
    }

    // 选择工具：先检测当前选中标注的特殊控制点（弯曲箭头中点 / 引线卡片尾锚点）
    const tolCtrl = Math.max(14, 16 / (st.viewScale || 1))
    const curSelA = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked && x.visible !== false)
    if (curSelA?.type === 'bubble' && C.hitBubbleGreenHandle) {
      const gh = C.hitBubbleGreenHandle(pt, curSelA, tolCtrl)
      if (gh) {
        if (gh.kind === 'tip') {
          st.drag = { kind: 'bubble-tail-tip', anno: curSelA, tailIdx: gh.tailIdx, moved: false }
        } else if (gh.kind === 'rootA' || gh.kind === 'rootB') {
          st.drag = { kind: 'bubble-tail-root', anno: curSelA, tailIdx: gh.tailIdx, side: gh.kind, moved: false }
        } else if (gh.kind === 'anchor') {
          const tl = curSelA.tails?.[gh.tailIdx]
          if (tl) {
            tl.active = true
            tl.tx = Math.round(pt.x)
            tl.ty = Math.round(pt.y)
            st.drag = { kind: 'bubble-tail-tip', anno: curSelA, tailIdx: gh.tailIdx, moved: true }
          }
        }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        recomputeAndDraw()
        return
      }
    }
    // 钢笔路径锚点与贝塞尔控制杆拖拽（优先于通用缩放/旋转框）
    if (curSelA?.type === 'pen' && C.hitPenHandle) {
      const ph = C.hitPenHandle(pt, curSelA, tolCtrl)
      if (ph) {
        const n = curSelA.nodes[ph.idx]
        const b = C.annotationBounds(curSelA)
        const xform = (Number(curSelA.rot) || curSelA.flipX || curSelA.flipY)
          ? { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rot: Number(curSelA.rot) || 0, flipX: Boolean(curSelA.flipX), flipY: Boolean(curSelA.flipY) }
          : null
        const kind = ph.kind === 'node' ? 'move-pen-node' : ph.kind === 'in' ? 'move-pen-in' : 'move-pen-out'
        const origInLen = n ? Math.hypot((n.inX ?? n.x) - n.x, (n.inY ?? n.y) - n.y) : 0
        const origOutLen = n ? Math.hypot((n.outX ?? n.x) - n.x, (n.outY ?? n.y) - n.y) : 0
        st.drag = {
          kind,
          anno: curSelA,
          idx: ph.idx,
          xform,
          origDragLen: ph.kind === 'in' ? origInLen : origOutLen,
          origOppLen: ph.kind === 'in' ? origOutLen : origInLen,
          moved: false,
        }
        st.activePenHandle = { annoId: curSelA.id, kind: ph.kind, idx: ph.idx }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        scheduleDraw()
        return
      }
    }
    if (curSelA?.type === 'curveArrow') {
      const b = C.annotationBounds(curSelA)
      const xform = (Number(curSelA.rot) || curSelA.flipX || curSelA.flipY)
        ? { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rot: Number(curSelA.rot) || 0, flipX: Boolean(curSelA.flipX), flipY: Boolean(curSelA.flipY) }
        : null
      if (C.hitCurveControl?.(pt, curSelA, tolCtrl)) {
        st.drag = { kind: 'move-curve-ctrl', anno: curSelA, xform, moved: false }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
      const ep = C.hitLineEndpoint?.(pt, curSelA, tolCtrl)
      if (ep) {
        st.drag = { kind: 'move-line-end', anno: curSelA, which: ep, xform, moved: false }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
    }
    if ((curSelA?.type === 'callout' || curSelA?.type === 'colorSwatch') && C.hitCalloutTail?.(pt, curSelA, tolCtrl)) {
      st.drag = { kind: 'move-callout-tail', anno: curSelA, moved: false }
      $('cCanvas').setPointerCapture?.(e.pointerId)
      return
    }
    if (curSelA && (curSelA.type === 'line' || curSelA.type === 'arrow' || curSelA.type === 'doubleArrow' || curSelA.type === 'brace') && C.hitLineEndpoint) {
      const ep = C.hitLineEndpoint(pt, curSelA, tolCtrl)
      if (ep) {
        const b = C.annotationBounds(curSelA)
        const xform = (Number(curSelA.rot) || curSelA.flipX || curSelA.flipY)
          ? { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rot: Number(curSelA.rot) || 0, flipX: Boolean(curSelA.flipX), flipY: Boolean(curSelA.flipY) }
          : null
        st.drag = { kind: 'move-line-end', anno: curSelA, which: ep, xform, moved: false }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
    }
    if (curSelA?.type === 'measure') {
      const ep = C.hitLineEndpoint ? C.hitLineEndpoint(pt, curSelA, tolCtrl) : (
        Math.hypot(pt.x - curSelA.x, pt.y - curSelA.y) <= tolCtrl ? 'start'
          : Math.hypot(pt.x - curSelA.x2, pt.y - curSelA.y2) <= tolCtrl ? 'end' : null
      )
      if (ep) {
        st.drag = { kind: 'move-measure-end', anno: curSelA, which: ep, moved: false }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
    }
    if (curSelA && (curSelA.type === 'polyline' || curSelA.type === 'blueprint') && C.hitPolylineVertex) {
      const vIdx = C.hitPolylineVertex(pt, curSelA, tolCtrl)
      if (vIdx >= 0) {
        st.drag = { kind: 'move-poly-pt', anno: curSelA, vIdx, moved: false }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
    }
    if (curSelA) {
      const aHandle = hitAnnoTransformHandle(pt, curSelA)
      if (aHandle === 'rotate') {
        const b = C.annotationBounds(curSelA)
        const cx = b.x + b.w / 2
        const cy = b.y + b.h / 2
        st.drag = {
          kind: 'rotate-anno',
          anno: curSelA,
          cx,
          cy,
          startAngle: Math.atan2(pt.y - cy, pt.x - cx),
          origRot: Number(curSelA.rot) || 0,
          moved: false,
        }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
      if (aHandle) {
        st.drag = {
          kind: 'resize-anno',
          anno: curSelA,
          handle: aHandle,
          startPt: pt,
          snap: snapshotAnnoForResize(curSelA),
          moved: false,
        }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        return
      }
    }

    // 命中未锁定的可见标注对象（按住 Alt 拖拽可直接复制一份）
    let hitA = C.hitAnnotation(pt, st.annotations, Math.max(8, 10 / (st.viewScale || 1)), { skipLocked: true })
    if (hitA) {
      if (e.altKey) {
        const clone = JSON.parse(JSON.stringify(hitA))
        clone.id = `anno_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        st.annotations.push(clone)
        hitA = clone
      }
      st.selAnnoId = hitA.id
      const isLoupeSrc = hitA.type === 'loupe' && C.hitLoupeSource(pt, hitA, tolCtrl)
      const isZoomBoxSrc = hitA.type === 'zoomBox' && C.hitZoomBoxSource?.(pt, hitA, tolCtrl)
      st.drag = { kind: isLoupeSrc ? 'move-loupe-src' : isZoomBoxSrc ? 'move-zoombox-src' : 'move-anno', anno: hitA, startPt: pt, lastPt: pt, origSnap: snapshotAnnoForResize(hitA), moved: false }
      $('cCanvas').setPointerCapture?.(e.pointerId)
      renderList()
      recomputeAndDraw()
      return
    }
    st.selAnnoId = null

    // 对比分屏 2.0：放在标注命中检测之后，避免选中/拖动标注时穿透到底层分割线
    if (st.workMode === 'compare' && st.tool === 'select' && st.layout.compare && ['split-h', 'split-v', 'diagonal'].includes(st.layout.compare.style)) {
      const cmp = st.layout.compare
      const tol = Math.max(18, 22 / (st.viewScale || 1))
      const hitIdx = C.hitCompareDivider ? C.hitCompareDivider(pt, cmp, st.layout.headerH || 0, tol) : -1
      if (hitIdx >= 0) {
        st.drag = { kind: 'compare-split', splitIdx: hitIdx, startPt: pt }
        $('cCanvas').setPointerCapture?.(e.pointerId)
        renderList()
        recomputeAndDraw()
        return
      }
    }

    // 自由模式：先检查当前单选图层的旋转/8 方向缩放手柄
    if (st.workMode === 'free' && st.selId && st.selIds.length <= 1) {
      const selBox = st.layout.boxes.find((b) => b.id === st.selId)
      const selIt = st.items.find((x) => x.id === st.selId)
      if (selBox && selIt && !selIt.locked) {
        const handle = hitFreeTransformHandle(pt, selBox)
        if (handle === 'rotate') {
          const cx = selBox.x + selBox.w / 2
          const cy = selBox.y + selBox.h / 2
          st.drag = {
            kind: 'rotate',
            id: selIt.id,
            cx,
            cy,
            startAngle: Math.atan2(pt.y - cy, pt.x - cx),
            origRot: selIt.rot || 0,
            moved: false,
          }
          $('cCanvas').setPointerCapture?.(e.pointerId)
          return
        }
        if (handle) {
          st.drag = {
            kind: 'resize',
            handle,
            id: selIt.id,
            startPt: pt,
            origX: selBox.x,
            origY: selBox.y,
            origW: selBox.w,
            origH: selBox.h,
            moved: false,
          }
          $('cCanvas').setPointerCapture?.(e.pointerId)
          return
        }
      }
    }

    const box = hitBox(pt)
    if (!box) {
      st.selId = null
      st.selIds = []
      if (st.workMode === 'free') {
        st.marquee = { x: pt.x, y: pt.y, w: 0, h: 0 }
        st.drag = { kind: 'marquee', startPt: pt }
        $('cCanvas').setPointerCapture?.(e.pointerId)
      }
      renderList()
      recomputeAndDraw()
      return
    }

    if (st.workMode === 'free' && e.shiftKey) {
      if (st.selIds.includes(box.id) && st.selIds.length > 1) {
        st.selIds = st.selIds.filter((id) => id !== box.id)
        st.selId = st.selIds[0]
      } else {
        if (!st.selIds.includes(box.id)) st.selIds.push(box.id)
        st.selId = box.id
      }
      renderList()
      recomputeAndDraw()
      return
    }

    if (!st.selIds.includes(box.id)) {
      st.selIds = [box.id]
    }
    st.selId = box.id
    renderList()

    const it = st.items.find((x) => x.id === box.id)
    const multiOrig = st.selIds.map((id) => {
      const m = st.items.find((x) => x.id === id)
      return m ? { id, fx: m.fx || 0, fy: m.fy || 0 } : null
    }).filter(Boolean)

    st.drag = {
      id: box.id,
      kind: st.workMode === 'free' ? 'move' : 'swap',
      startPt: pt,
      origX: box.x,
      origY: box.y,
      origW: box.w,
      origH: box.h,
      multiOrig,
      origPanX: it?.panX || 0,
      origPanY: it?.panY || 0,
      moved: false,
    }
    $('cCanvas').setPointerCapture?.(e.pointerId)
    recomputeAndDraw()
  }

  function toDragLocalPt(pt, xform) {
    if (!xform) return pt
    let lp = xform.rot && C.rotatePointAround ? C.rotatePointAround(pt, xform.cx, xform.cy, -xform.rot) : { x: pt.x, y: pt.y }
    if (xform.flipX || xform.flipY) {
      lp = {
        x: xform.flipX ? 2 * xform.cx - lp.x : lp.x,
        y: xform.flipY ? 2 * xform.cy - lp.y : lp.y,
      }
    }
    return lp
  }

  function onPointerMove(e) {
    const pt = canvasPoint(e)
    // 吸管实时取色浮标（走 CPU 底层采样缓存，零 GPU 读回卡顿）
    if ((st.tool === 'eyedropper' || st.tool === 'colorSwatch') && !st.drag && !st.canvasCrop) {
      const eye = $('cEyePreview')
      if (eye) {
        const pxCol = sampleCanvasPixel(pt)
        if (pxCol) {
          const hex = `#${[pxCol.r, pxCol.g, pxCol.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
          eye.classList.remove('hidden')
          eye.style.left = `${e.clientX + 16}px`
          eye.style.top = `${e.clientY + 16}px`
          if ($('cEyeSwatch')) $('cEyeSwatch').style.background = hex
          if ($('cEyeHex')) $('cEyeHex').textContent = hex
        }
      }
    }

    if (st.canvasCrop?.drag) {
      st.canvasCrop.rect = dragCropRect(st.canvasCrop.drag, pt, st.layout.canvasW, st.layout.canvasH, 24, st.canvasCrop.aspect, { allowOutside: true })
      updateCanvasCropInfo()
      scheduleLayoutDraw()
      return
    }
    if (!st.drag) {
      if (st.polyDraftId) {
        const draft = st.annotations.find((x) => x.id === st.polyDraftId)
        if (draft && draft.points?.length) {
          const last = draft.points[draft.points.length - 1]
          const rawNext = e.shiftKey && C.snapLineShift ? C.snapLineShift(last.x, last.y, pt.x, pt.y) : pt
          const spNext = applySnapFeedback(snapPointGlobal(rawNext, { excludeId: draft.id, anchorPt: last }))
          st.polyPreviewPt = { x: spNext.x, y: spNext.y }
          scheduleDraw()
        }
      } else if (st.tool === 'smartDetect' && C.detectElementBoxFromRGBA) {
        const now = Date.now()
        if (now - (st._lastSmartDetectAt || 0) >= 45) {
          st._lastSmartDetectAt = now
          const cache = getSampleData()
          if (cache && cache.imgData && cache.w > 4 && cache.h > 4) {
            const sx = Math.max(0, Math.min(cache.w - 1, Math.round((pt.x + cache.mkContentX) * cache.scale)))
            const sy = Math.max(0, Math.min(cache.h - 1, Math.round((pt.y + cache.mkContentY) * cache.scale)))
            try {
              const tolVal = Math.max(10, Math.min(60, Number(st.smartTol) || 26))
              const padVal = Math.max(0, Math.min(24, Number(st.smartPad) || 0))
              const boxPx = C.detectElementBoxFromRGBA(cache.imgData.data, cache.w, cache.h, sx, sy, { threshold: tolVal, maxRadius: Math.round(Math.min(cache.w, cache.h) * 0.45) })
              if (boxPx && cache.scale > 0) {
                st.smartDetectBox = {
                  x: Math.round(boxPx.x / cache.scale - cache.mkContentX - padVal),
                  y: Math.round(boxPx.y / cache.scale - cache.mkContentY - padVal),
                  w: Math.max(12, Math.round(boxPx.w / cache.scale + padVal * 2)),
                  h: Math.max(12, Math.round(boxPx.h / cache.scale + padVal * 2)),
                }
              } else {
                st.smartDetectBox = null
              }
              scheduleDraw()
            } catch { /* ignore */ }
          }
        }
      } else if (st.tool === 'select' && st.selAnnoId && C.hitPenHandle) {
        const curSelA = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked && x.visible !== false)
        let nextHover = null
        if (curSelA?.type === 'pen') {
          const tolCtrl = Math.max(12, 14 / (st.viewScale || 1))
          const ph = C.hitPenHandle(pt, curSelA, tolCtrl)
          if (ph) nextHover = { annoId: curSelA.id, kind: ph.kind, idx: ph.idx }
        }
        const prev = st.hoverPenHandle
        const changed = (prev?.annoId !== nextHover?.annoId) || (prev?.kind !== nextHover?.kind) || (prev?.idx !== nextHover?.idx)
        if (changed) {
          st.hoverPenHandle = nextHover
          scheduleDraw()
        }
      } else if (st.tool === 'select' && st.workMode === 'compare' && st.layout?.compare && C.hitCompareDivider) {
        const cmp = st.layout.compare
        const tol = Math.max(18, 22 / (st.viewScale || 1))
        const hitAnno = C.hitAnnotation(pt, st.annotations, Math.max(8, 10 / (st.viewScale || 1)), { skipLocked: true })
        const hitIdx = hitAnno ? -1 : C.hitCompareDivider(pt, cmp, st.layout.headerH || 0, tol)
        const cv = $('cCanvas')
        if (cv) {
          cv.style.cursor = hitIdx >= 0
            ? (cmp.style === 'split-v' ? 'ns-resize' : 'ew-resize')
            : 'pointer'
        }
      } else if (st.smartGuides !== false && !NON_SNAP_HOVER_TOOLS.has(st.tool)) {
        applySnapFeedback(snapPointGlobal(pt))
        scheduleDraw()
      } else if (st.measureSnapPt) {
        st.measureSnapPt = null
        st.guides = []
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'hand-pan') {
      const stage = $('cStage')
      const cv = $('cCanvas')
      const rawX = st.drag.startPanX + (e.clientX - st.drag.startClientX)
      const rawY = st.drag.startPanY + (e.clientY - st.drag.startClientY)
      const cssW = cv.offsetWidth || 1
      const cssH = cv.offsetHeight || 1
      if (C.clampViewportPan) {
        const c = C.clampViewportPan(rawX, rawY, cssW, cssH, stage.clientWidth, stage.clientHeight, 24)
        st.viewPanX = c.panX
        st.viewPanY = c.panY
      } else {
        st.viewPanX = Math.round(rawX)
        st.viewPanY = Math.round(rawY)
      }
      cv.style.transform = `translate(${st.viewPanX}px, ${st.viewPanY}px)`
      return
    }

    if (st.drag.kind === 'tear-drag' && st.tearRect) {
      const isH = st.tearRect.dir !== 'v'
      const sp = applySnapFeedback(snapPointGlobal(pt, { allowX: !isH, allowY: isH }))
      st.tearRect.x2 = isH ? pt.x : sp.x
      st.tearRect.y2 = isH ? sp.y : pt.y
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'cutout-marquee') {
      const sp = applySnapFeedback(snapPointGlobal(pt, { anchorPt: st.drag.startPt }))
      st.cutoutRect = {
        x: Math.round(Math.min(st.drag.startPt.x, sp.x)),
        y: Math.round(Math.min(st.drag.startPt.y, sp.y)),
        w: Math.round(Math.abs(sp.x - st.drag.startPt.x)),
        h: Math.round(Math.abs(sp.y - st.drag.startPt.y)),
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'pen-handle') {
      const node = st.drag.anno.nodes[st.drag.idx]
      if (node) {
        const dx = Math.round(pt.x - node.x)
        const dy = Math.round(pt.y - node.y)
        node.outX = node.x + dx
        node.outY = node.y + dy
        if (!e.altKey) {
          node.inX = node.x - dx
          node.inY = node.y - dy
        }
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'move-pen-node') {
      const n = st.drag.anno.nodes?.[st.drag.idx]
      if (n) {
        st.drag.moved = true
        const lp = toDragLocalPt(pt, st.drag.xform)
        const sp = !st.drag.xform ? applySnapFeedback(snapPointGlobal(lp, { excludeId: st.drag.anno.id })) : { x: Math.round(lp.x), y: Math.round(lp.y) }
        const dx = sp.x - n.x
        const dy = sp.y - n.y
        n.x = sp.x
        n.y = sp.y
        n.inX = (n.inX ?? n.x) + dx
        n.inY = (n.inY ?? n.y) + dy
        n.outX = (n.outX ?? n.x) + dx
        n.outY = (n.outY ?? n.y) + dy
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'move-pen-in' || st.drag.kind === 'move-pen-out') {
      const n = st.drag.anno.nodes?.[st.drag.idx]
      if (n) {
        st.drag.moved = true
        const lp = toDragLocalPt(pt, st.drag.xform)
        const hx = Math.round(lp.x)
        const hy = Math.round(lp.y)
        const isIn = st.drag.kind === 'move-pen-in'
        if (isIn) {
          n.inX = hx
          n.inY = hy
        } else {
          n.outX = hx
          n.outY = hy
        }
        if (!e.altKey) {
          const vx = hx - n.x
          const vy = hy - n.y
          const len = Math.hypot(vx, vy)
          const origOppLen = st.drag.origOppLen || 0
          const origDragLen = st.drag.origDragLen || 0
          const keepOppLen = origOppLen > 1.5 && Math.abs(origOppLen - origDragLen) > 2
          let ox = n.x
          let oy = n.y
          if (len >= 0.5) {
            const targetLen = keepOppLen ? origOppLen : len
            ox = Math.round(n.x - (vx / len) * targetLen)
            oy = Math.round(n.y - (vy / len) * targetLen)
          }
          if (isIn) {
            n.outX = ox
            n.outY = oy
          } else {
            n.inX = ox
            n.inY = oy
          }
        }
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'bubble-tail-tip') {
      st.drag.moved = true
      const a = st.drag.anno
      const tail = a.tails?.[st.drag.tailIdx]
      if (tail) {
        tail.active = true
        const spTip = applySnapFeedback(snapPointGlobal(pt, { excludeId: a.id }))
        tail.tx = spTip.x
        tail.ty = spTip.y
        if (C.nearestBubbleT) tail.t = C.nearestBubbleT(a, pt)
        tail._retract = Boolean(C.isInsideBubble && C.isInsideBubble(a, pt))
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'bubble-tail-root') {
      st.drag.moved = true
      const a = st.drag.anno
      const tail = a.tails?.[st.drag.tailIdx]
      if (tail && C.adjustBubbleTailRoot) {
        C.adjustBubbleTailRoot(a, tail, st.drag.side, pt)
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'marquee') {
      st.marquee = {
        x: Math.min(st.drag.startPt.x, pt.x),
        y: Math.min(st.drag.startPt.y, pt.y),
        w: Math.abs(pt.x - st.drag.startPt.x),
        h: Math.abs(pt.y - st.drag.startPt.y),
      }
      const m = st.marquee
      const ids = []
      for (const b of st.layout.boxes) {
        const it = st.items.find((x) => x.id === b.id)
        if (!it || it.locked || it.visible === false) continue
        if (b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y) ids.push(b.id)
      }
      st.selIds = ids
      st.selId = ids[0] || null
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'erase-anno') {
      const tol = Math.max(12, 14 / (st.viewScale || 1))
      const hitE = C.hitAnnotation(pt, st.annotations, tol, { skipLocked: true })
      if (hitE) {
        st.annotations = st.annotations.filter((x) => x.id !== hitE.id)
        if (st.selAnnoId === hitE.id) st.selAnnoId = null
        st.drag.erased = true
        renderList()
        scheduleDraw()
      }
      return
    }

    if (st.drag.kind === 'compare-split') {
      const cmp = st.layout.compare
      if (!cmp) return
      const ratio = C.computeCompareSplitRatio
        ? C.computeCompareSplitRatio(pt, cmp, st.layout.headerH || 0)
        : 0.5
      const idx = st.drag.splitIdx || 0
      const splits = [...(st.compareSplits || [st.compareSplit])]
      const lo = idx === 0 ? 0.04 : splits[idx - 1] + 0.04
      const hi = idx === splits.length - 1 ? 0.96 : splits[idx + 1] - 0.04
      splits[idx] = Math.max(lo, Math.min(hi, Math.round(ratio * 1000) / 1000))
      st.compareSplits = splits
      st.compareSplit = splits[0] ?? 0.5
      cmp.splits = splits
      cmp.split = st.compareSplit
      if (idx === 0 && $('cCompareSplit')) {
        $('cCompareSplit').value = String(Math.round(st.compareSplit * 100))
        $('cCompareSplitVal').textContent = `${Math.round(st.compareSplit * 100)}%`
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'draw-anno') {
      const a = st.drag.anno
      st.drag.moved = true
      if (a.type === 'brush' || a.type === 'highlighter' || a.type === 'mosaicBrush' || a.type === 'magicEraser') {
        a.points.push({ x: pt.x, y: pt.y })
      } else if (a.type === 'blueprint') {
        const p0 = a.points[0]
        const cand = e.shiftKey && C.snapLineShift ? C.snapLineShift(p0.x, p0.y, pt.x, pt.y) : pt
        const sp = applySnapFeedback(snapPointGlobal(cand, { excludeId: a.id, anchorPt: p0 }))
        a.points[a.points.length - 1] = { x: sp.x, y: sp.y }
      } else if (a.type === 'curveArrow') {
        const cand = e.shiftKey && C.snapLineShift ? C.snapLineShift(a.x, a.y, pt.x, pt.y) : pt
        const sp = applySnapFeedback(snapPointGlobal(cand, { excludeId: a.id, anchorPt: { x: a.x, y: a.y } }))
        a.x2 = sp.x
        a.y2 = sp.y
        const mx = (a.x + a.x2) / 2
        const my = (a.y + a.y2) / 2
        const dx = a.x2 - a.x
        const dy = a.y2 - a.y
        a.cx = mx - dy * 0.24
        a.cy = my + dx * 0.24
      } else if (a.type === 'measure') {
        const mTol = Math.max(8, 12 / (st.viewScale || 1))
        let cand = pt
        let allowX = true
        let allowY = true
        if (e.shiftKey && C.snapLineShift) {
          cand = C.snapLineShift(a.x, a.y, pt.x, pt.y)
          if (cand.x === a.x) allowX = false
          if (cand.y === a.y) allowY = false
        }
        const sp = C.snapMeasurePoint
          ? C.snapMeasurePoint(cand, st.layout, st.annotations, { tol: mTol, showGrid: st.showGrid, excludeId: a.id, anchorPt: { x: a.x, y: a.y }, allowX, allowY })
          : { x: Math.round(cand.x), y: Math.round(cand.y), guides: [] }
        a.x2 = sp.x
        a.y2 = sp.y
        st.guides = sp.guides || []
        st.measureSnapPt = sp.snappedX || sp.snappedY ? { x: sp.x, y: sp.y } : null
      } else if (a.type === 'arrow' || a.type === 'doubleArrow' || a.type === 'brace' || a.type === 'line') {
        let cand = pt
        let allowX = true
        let allowY = true
        if (e.shiftKey && C.snapLineShift) {
          cand = C.snapLineShift(a.x, a.y, pt.x, pt.y)
          if (cand.x === a.x) allowX = false
          if (cand.y === a.y) allowY = false
        }
        const sp = applySnapFeedback(snapPointGlobal(cand, { excludeId: a.id, anchorPt: { x: a.x, y: a.y }, allowX, allowY }))
        a.x2 = sp.x
        a.y2 = sp.y
      } else if (a.type === 'loupe') {
        const sp = applySnapFeedback(snapPointGlobal(pt, { excludeId: a.id }))
        a.x = sp.x
        a.y = sp.y
      } else if (a.type === 'zoomBox') {
        const sx = Math.min(st.drag.startPt.x, pt.x)
        const sy = Math.min(st.drag.startPt.y, pt.y)
        const sw = Math.abs(pt.x - st.drag.startPt.x)
        const sh = Math.abs(pt.y - st.drag.startPt.y)
        a.srcX = Math.round(sx)
        a.srcY = Math.round(sy)
        a.srcW = Math.round(sw)
        a.srcH = Math.round(sh)
        const z = Math.max(1.4, Math.min(4.5, Number(a.zoom) || 2.2))
        const tw = Math.round(sw * z)
        const th = Math.round(sh * z)
        const cw = st.layout?.canvasW || 1200
        a.w = tw
        a.h = th
        if (sx + sw + 28 + tw <= cw) {
          a.x = Math.round(sx + sw + 28)
          a.y = Math.round(Math.max(8, sy - (th - sh) / 2))
        } else {
          a.x = Math.round(Math.max(8, sx - tw - 28))
          a.y = Math.round(Math.max(8, sy - (th - sh) / 2))
        }
      } else if (a.type === 'areaMeasure') {
        const mTol = Math.max(8, 12 / (st.viewScale || 1))
        const sp = C.snapMeasurePoint
          ? C.snapMeasurePoint(pt, st.layout, st.annotations, { tol: mTol, showGrid: st.showGrid, excludeId: a.id })
          : { x: Math.round(pt.x), y: Math.round(pt.y), guides: [] }
        st.guides = sp.guides || []
        st.measureSnapPt = sp.snappedX || sp.snappedY ? { x: sp.x, y: sp.y } : null
        a.w = sp.x - a.x
        a.h = sp.y - a.y
      } else {
        const spRect = applySnapFeedback(snapPointGlobal(pt, { excludeId: a.id, anchorPt: st.drag.startPt }))
        let dw = spRect.x - st.drag.startPt.x
        let dh = spRect.y - st.drag.startPt.y
        if (e.shiftKey) {
          const side = Math.max(Math.abs(dw), Math.abs(dh))
          dw = (dw < 0 ? -1 : 1) * side
          dh = (dh < 0 ? -1 : 1) * side
        }
        if (e.altKey) {
          a.x = st.drag.startPt.x - dw
          a.y = st.drag.startPt.y - dh
          a.w = dw * 2
          a.h = dh * 2
        } else {
          a.x = st.drag.startPt.x
          a.y = st.drag.startPt.y
          a.w = dw
          a.h = dh
        }
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-loupe-src') {
      st.drag.moved = true
      const sp = applySnapFeedback(snapPointGlobal(pt, { excludeId: st.drag.anno.id }))
      st.drag.anno.srcX = sp.x
      st.drag.anno.srcY = sp.y
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-zoombox-src') {
      st.drag.moved = true
      const dx = pt.x - st.drag.lastPt.x
      const dy = pt.y - st.drag.lastPt.y
      st.drag.lastPt = pt
      const candX = Math.round((st.drag.anno.srcX || 0) + dx)
      const candY = Math.round((st.drag.anno.srcY || 0) + dy)
      if (st.smartGuides !== false && C.snapAnnotationBox) {
        const sn = C.snapAnnotationBox({ id: st.drag.anno.id, x: candX, y: candY, w: st.drag.anno.srcW || 40, h: st.drag.anno.srcH || 40 }, st.layout, st.annotations, { tol: Math.max(7, 10 / (st.viewScale || 1)), showGrid: st.showGrid, excludeId: st.drag.anno.id })
        st.drag.anno.srcX = sn.x
        st.drag.anno.srcY = sn.y
        st.guides = sn.guides || []
      } else {
        st.drag.anno.srcX = candX
        st.drag.anno.srcY = candY
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-curve-ctrl') {
      st.drag.moved = true
      const lp = toDragLocalPt(pt, st.drag.xform)
      const sp = !st.drag.xform ? applySnapFeedback(snapPointGlobal(lp, { excludeId: st.drag.anno.id })) : { x: Math.round(lp.x), y: Math.round(lp.y) }
      st.drag.anno.cx = sp.x
      st.drag.anno.cy = sp.y
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-line-end') {
      st.drag.moved = true
      const a = st.drag.anno
      const isStart = st.drag.which === 'start'
      const anchor = isStart ? { x: a.x2, y: a.y2 } : { x: a.x, y: a.y }
      const lp = toDragLocalPt(pt, st.drag.xform)
      let cand = lp
      let allowX = true
      let allowY = true
      if (e.shiftKey && C.snapLineShift) {
        cand = C.snapLineShift(anchor.x, anchor.y, lp.x, lp.y)
        if (cand.x === anchor.x) allowX = false
        if (cand.y === anchor.y) allowY = false
      }
      const sp = !st.drag.xform
        ? applySnapFeedback(snapPointGlobal(cand, { excludeId: a.id, anchorPt: anchor, allowX, allowY }))
        : { x: Math.round(cand.x), y: Math.round(cand.y) }
      if (isStart) {
        a.x = sp.x
        a.y = sp.y
      } else {
        a.x2 = sp.x
        a.y2 = sp.y
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-callout-tail') {
      st.drag.moved = true
      const a = st.drag.anno
      const sp = applySnapFeedback(snapPointGlobal(pt, { excludeId: a.id }))
      a.tailX = sp.x
      a.tailY = sp.y
      if (a.type === 'colorSwatch') {
        const pxCol = sampleCanvasPixel({ x: a.tailX, y: a.tailY })
        if (pxCol) {
          const hex = `#${[pxCol.r, pxCol.g, pxCol.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
          a.sampledHex = hex
          a.sampledRgb = `rgb(${pxCol.r}, ${pxCol.g}, ${pxCol.b})`
        }
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-measure-end') {
      st.drag.moved = true
      const a = st.drag.anno
      const isStart = st.drag.which === 'start'
      const anchor = isStart ? { x: a.x2, y: a.y2 } : { x: a.x, y: a.y }
      const mTol = Math.max(8, 12 / (st.viewScale || 1))
      let cand = pt
      let allowX = true
      let allowY = true
      if (e.shiftKey && C.snapLineShift) {
        cand = C.snapLineShift(anchor.x, anchor.y, pt.x, pt.y)
        if (cand.x === anchor.x) allowX = false
        if (cand.y === anchor.y) allowY = false
      }
      const sp = C.snapMeasurePoint
        ? C.snapMeasurePoint(cand, st.layout, st.annotations, { tol: mTol, showGrid: st.showGrid, excludeId: a.id, anchorPt: anchor, allowX, allowY })
        : { x: Math.round(cand.x), y: Math.round(cand.y), guides: [] }
      if (isStart) {
        a.x = sp.x
        a.y = sp.y
      } else {
        a.x2 = sp.x
        a.y2 = sp.y
      }
      st.guides = sp.guides || []
      st.measureSnapPt = sp.snappedX || sp.snappedY ? { x: sp.x, y: sp.y } : null
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-poly-pt') {
      st.drag.moved = true
      const a = st.drag.anno
      const idx = st.drag.vIdx
      let nx = Math.round(pt.x)
      let ny = Math.round(pt.y)
      if (e.shiftKey && C.snapLineShift && a.points.length > 1) {
        const ref = idx > 0 ? a.points[idx - 1] : a.points[idx + 1]
        const snapped = C.snapLineShift(ref.x, ref.y, nx, ny)
        nx = snapped.x
        ny = snapped.y
      }
      const refPt = idx > 0 ? a.points[idx - 1] : a.points[idx + 1]
      const spPoly = applySnapFeedback(snapPointGlobal({ x: nx, y: ny }, { excludeId: a.id, anchorPt: refPt }))
      a.points[idx] = { x: spPoly.x, y: spPoly.y }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'rotate-anno') {
      st.drag.moved = true
      const curAng = Math.atan2(pt.y - st.drag.cy, pt.x - st.drag.cx)
      let deg = st.drag.origRot + ((curAng - st.drag.startAngle) * 180) / Math.PI
      deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg)
      while (deg > 180) deg -= 360
      while (deg < -180) deg += 360
      st.drag.anno.rot = deg
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'resize-anno') {
      st.drag.moved = true
      const a = st.drag.anno
      let rdx = pt.x - st.drag.startPt.x
      let rdy = pt.y - st.drag.startPt.y
      if (Number(a.rot)) {
        const rad = (-Number(a.rot) * Math.PI) / 180
        const c = Math.cos(rad)
        const s = Math.sin(rad)
        const tx = rdx * c - rdy * s
        const ty = rdx * s + rdy * c
        rdx = tx
        rdy = ty
      }
      applyAnnoResize(a, st.drag.snap, st.drag.handle, rdx, rdy, e.shiftKey)
      if (!Number(a.rot) && st.smartGuides !== false && C.snapResizeEdge && ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'parallelogram', 'polygon', 'star', 'cloud', 'mosaic', 'spotlight', 'obfuscateOut', 'areaHighlighter', 'cutout', 'bubble', 'tileWatermark', 'areaMeasure', 'zoomBox'].includes(a.type)) {
        const ab = C.annotationBounds(a)
        const sn = C.snapResizeEdge(ab, st.drag.handle, st.layout, st.annotations, { tol: Math.max(7, 10 / (st.viewScale || 1)), showGrid: st.showGrid, excludeId: a.id })
        a.x = Math.round(sn.x)
        a.y = Math.round(sn.y)
        a.w = Math.round(sn.w)
        a.h = Math.round(sn.h)
        st.guides = sn.guides || []
      }
      scheduleDraw()
      return
    }

    if (st.drag.kind === 'move-anno') {
      let totalDx = pt.x - st.drag.startPt.x
      let totalDy = pt.y - st.drag.startPt.y
      if (Math.abs(totalDx) > 2 || Math.abs(totalDy) > 2) st.drag.moved = true
      let allowX = true
      let allowY = true
      if (e.shiftKey) {
        if (Math.abs(totalDx) >= Math.abs(totalDy)) { totalDy = 0; allowY = false }
        else { totalDx = 0; allowX = false }
      }
      const ob = st.drag.origSnap?.bounds
      if (ob && st.smartGuides !== false && C.snapAnnotationBox) {
        const cand = { id: st.drag.anno.id, x: ob.x + totalDx, y: ob.y + totalDy, w: ob.w, h: ob.h }
        const sn = C.snapAnnotationBox(cand, st.layout, st.annotations, {
          tol: Math.max(7, 10 / (st.viewScale || 1)),
          showGrid: st.showGrid,
          excludeId: st.drag.anno.id,
          allowX,
          allowY,
        })
        const curB = C.annotationBounds(st.drag.anno)
        shiftAnnotation(st.drag.anno, sn.x - curB.x, sn.y - curB.y)
        st.guides = sn.guides || []
        st.distances = sn.distances || []
      } else {
        const targetX = st.drag.startPt.x + totalDx
        const targetY = st.drag.startPt.y + totalDy
        const dx = targetX - st.drag.lastPt.x
        const dy = targetY - st.drag.lastPt.y
        st.drag.lastPt = { x: targetX, y: targetY }
        shiftAnnotation(st.drag.anno, dx, dy)
        st.guides = []
        st.distances = []
      }
      scheduleDraw()
      return
    }

    const it = st.items.find((x) => x.id === st.drag.id)
    if (!it) return

    if (st.drag.kind === 'rotate') {
      st.drag.moved = true
      const curAng = Math.atan2(pt.y - st.drag.cy, pt.x - st.drag.cx)
      let deg = st.drag.origRot + ((curAng - st.drag.startAngle) * 180) / Math.PI
      if (e.shiftKey) deg = Math.round(deg / 15) * 15
      else deg = Math.round(deg)
      while (deg > 180) deg -= 360
      while (deg < -180) deg += 360
      it.rot = deg
      scheduleLayoutDraw()
      return
    }

    const dx = pt.x - st.drag.startPt.x
    const dy = pt.y - st.drag.startPt.y
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) st.drag.moved = true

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

      if (st.drag.multiOrig.length > 1) {
        for (const mo of st.drag.multiOrig) {
          const target = st.items.find((x) => x.id === mo.id)
          if (target && !target.locked) {
            target.fx = Math.round(mo.fx + cdx)
            target.fy = Math.round(mo.fy + cdy)
          }
        }
        st.guides = []
      } else {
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
          if (st.smartGuides !== false) {
            it.fx = snapped.x
            it.fy = snapped.y
            st.guides = snapped.guides
            st.distances = snapped.distances || []
          } else {
            it.fx = Math.round(cand.x)
            it.fy = Math.round(cand.y)
            st.guides = []
            st.distances = []
          }
        }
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
      scheduleLayoutDraw()
    } else if (st.drag.kind === 'resize') {
      const h = st.drag.handle || 'se'
      const ratio = st.drag.origW / Math.max(1, st.drag.origH)
      let left = st.drag.origX
      let top = st.drag.origY
      let right = st.drag.origX + st.drag.origW
      let bottom = st.drag.origY + st.drag.origH
      if (h.includes('w')) left = Math.min(right - 32, st.drag.origX + dx)
      if (h.includes('e')) right = Math.max(left + 32, st.drag.origX + st.drag.origW + dx)
      if (h.includes('n')) top = Math.min(bottom - 32, st.drag.origY + dy)
      if (h.includes('s')) bottom = Math.max(top + 32, st.drag.origY + st.drag.origH + dy)
      let nw = Math.max(32, right - left)
      let nh = Math.max(32, bottom - top)
      if (!e.shiftKey) {
        // 默认保持原比例，按住 Shift 允许自由拉伸
        if (h === 'n' || h === 's') nw = Math.max(32, nh * ratio)
        else nh = Math.max(32, nw / ratio)
        if (h.includes('w')) left = right - nw
        if (h.includes('n')) top = bottom - nh
      }
      it.fx = Math.round(left)
      it.fy = Math.round(top)
      it.fw = Math.round(nw)
      it.fh = Math.round(nh)
      scheduleLayoutDraw()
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
    st.activePenHandle = null
    st.guides = []
    st.distances = []
    st.measureSnapPt = null
    st.moveGuide = null
    if (d.kind === 'tear-drag') {
      const tr = st.tearRect
      st.tearRect = null
      if (tr) performTearCut(tr)
      recomputeAndDraw()
      return
    }
    if (d.kind === 'hand-pan') {
      updateToolPropsUI()
    } else if (d.kind === 'cutout-marquee') {
      const r = st.cutoutRect
      st.cutoutRect = null
      if (r && r.w >= 8 && r.h >= 8) {
        try {
          const captured = captureCutoutDataUrl(r)
          const ca = {
            id: `anno_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'cutout',
            x: r.x,
            y: r.y,
            w: r.w,
            h: r.h,
            _canvas: captured.canvas,
            dataUrl: captured.dataUrl,
            holeRect: { x: r.x, y: r.y, w: r.w, h: r.h },
            holeFill: st.cutoutMode || 'cut',
            opacity: 1,
          }
          st.annotations.push(ca)
          st.selAnnoId = ca.id
          st.tool = 'select'
          pushHistory('画布区域抠图')
          renderList()
          updateToolPropsUI()
          recomputeAndDraw()
          cMsg('已切割抠出选中区域，可直接拖拽移动或缩放旋转', 'ok')
        } catch {
          cMsg('画布抠图失败', 'err')
        }
      }
    } else if (d.kind === 'pen-handle') {
      // 保持钢笔续画状态，直到闭合或双击/回车结束
    } else if (d.kind === 'bubble-tail-tip') {
      const tail = d.anno.tails?.[d.tailIdx]
      if (tail && tail._retract) {
        tail.active = false
        delete tail._retract
        pushHistory('收回气泡尖角')
      } else if (d.moved) {
        if (tail) delete tail._retract
        pushHistory('调整气泡尖角')
      }
    } else if (d.kind === 'bubble-tail-root') {
      if (d.moved) pushHistory('调整气泡尖角宽度')
    } else if (d.kind === 'marquee') {
      st.marquee = null
      renderList()
    } else if (d.kind === 'erase-anno') {
      if (d.erased) pushHistory('擦除标注')
    } else if (d.kind === 'compare-split') {
      pushHistory('调整对比分割线')
    } else if (d.kind === 'draw-anno') {
      const b = C.annotationBounds(d.anno)
      if (!d.moved || (b.w < 6 && b.h < 6)) {
        st.annotations = st.annotations.filter((x) => x.id !== d.anno.id)
        if (st.selAnnoId === d.anno.id) st.selAnnoId = null
      } else {
        pushHistory(`绘制${ANNO_META[d.anno.type]?.label || '标注'}`)
        renderList()
      }
    } else if ((d.kind === 'move-anno' || d.kind === 'move-loupe-src' || d.kind === 'move-zoombox-src' || d.kind === 'move-curve-ctrl' || d.kind === 'move-line-end' || d.kind === 'move-pen-node' || d.kind === 'move-pen-in' || d.kind === 'move-pen-out' || d.kind === 'move-callout-tail' || d.kind === 'move-poly-pt' || d.kind === 'move-measure-end' || d.kind === 'rotate-anno' || d.kind === 'resize-anno') && d.moved) {
      const histLabel = (d.kind === 'move-pen-node' || d.kind === 'move-pen-in' || d.kind === 'move-pen-out')
        ? '调整钢笔路径'
        : d.kind === 'move-line-end'
          ? '调整端点'
          : '移动标注'
      pushHistory(histLabel)
    } else if (d.kind === 'swap' && d.moved) {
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
    } else if ((d.kind === 'move' || d.kind === 'resize' || d.kind === 'rotate') && d.moved) {
      pushHistory()
      renderList()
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
    R.drawCropOverlay(ctx, st.imgCrop.rect, it.w, it.h, s * dpr)
    ctx.restore()
    const r = st.imgCrop.rect
    $('cImgCropInfo').textContent = `${r.w} × ${r.h} px（原图 ${it.w}×${it.h}）`
    document.querySelectorAll('#cImgCropRatios button').forEach((b) => b.classList.toggle('on', b.dataset.ratio === st.imgCrop.ratio))
  }

  function openImgCrop() {
    const it = st.items.find((x) => x.id === st.selId)
    if (!it?.bmp) return
    const src = C.croppedSourceRect(it.w, it.h, it.crop)
    st.imgCrop = { id: it.id, rect: { x: src.sx, y: src.sy, w: src.sw, h: src.sh }, ratio: 'free', aspect: 0, viewScale: 1, drag: null }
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

  // ---------- 导出 ----------

  async function renderBlob(layout, { scale = 1, offsetX = 0, offsetY = 0, outW, outH, mime = st.format, quality = st.quality }) {
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.round(outW))
    cv.height = Math.max(1, Math.round(outH))
    const ctx = cv.getContext('2d')
    R.renderToContext(ctx, st, layout, { scale, offsetX, offsetY, outW: cv.width, outH: cv.height, showOverlay: false })
    return await new Promise((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error('导出编码失败'))), mime, quality))
  }

  async function exportSlicedZip() {
    if (!st.items.length) return
    if (st.canvasCrop) applyCanvasCrop()
    if (!globalThis.ccZip?.buildZip) {
      cMsg('未加载 ZIP 打包模块', 'err')
      return
    }
    const layout = st.layout
    const mk = activeMockup(layout)
    const slices = C.computeSmartSlices(mk.totalW, mk.totalH, { mode: st.sliceMode, maxH: st.sliceMaxH })
    const baseName = (typeof ccNaming !== 'undefined' ? ccNaming.cleanName(st.title, 40) : '') || 'clearclip-collage'
    const ext = exportExt()
    try {
      cMsg(`正在切分为 ${slices.length} 张图片并打包 ZIP…`)
      const entries = []
      for (let i = 0; i < slices.length; i++) {
        const sl = slices[i]
        const lim = C.checkLimits(sl.w, sl.h)
        const k = lim.ok ? 1 : lim.scale
        const blob = await renderBlob(layout, { scale: k, offsetX: sl.x, offsetY: sl.y, outW: sl.w * k, outH: sl.h * k })
        const buf = new Uint8Array(await blob.arrayBuffer())
        entries.push({ name: `${baseName}-切片-${String(i + 1).padStart(2, '0')}.${ext}`, data: buf })
      }
      const zipBytes = globalThis.ccZip.buildZip(entries)
      triggerDownload(new Blob([zipBytes], { type: 'application/zip' }), `${baseName}-切图-${slices.length}张.zip`)
      cMsg(`已切图打包 ${slices.length} 张为 ZIP`, 'ok')
    } catch (e) {
      cMsg(e?.message || '切图打包失败', 'err')
    }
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
    const mk = activeMockup(layout)
    const lim = C.checkLimits(mk.totalW, mk.totalH)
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
        const blob = await renderBlob(layout, { scale: k, outW: mk.totalW * k, outH: mk.totalH * k })
        triggerDownload(blob, `${baseName}-拼图-${st.items.length}张.${ext}`)
        cMsg(`已保存拼图（${Math.round(mk.totalW * k)}×${Math.round(mk.totalH * k)}）`, 'ok')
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
    const mk = activeMockup(layout)
    const lim = C.checkLimits(mk.totalW, mk.totalH)
    const k = lim.ok ? 1 : lim.scale
    try {
      cMsg('正在复制到剪贴板…')
      const blob = await renderBlob(layout, { scale: k, outW: mk.totalW * k, outH: mk.totalH * k, mime: 'image/png', quality: 1 })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      cMsg('已复制拼图到剪贴板', 'ok')
    } catch (e) {
      cMsg(`复制失败：${e?.message || '请改用“保存本地”'}`, 'err')
    }
  }

  // ---------- 打开 / 关闭 / 导入本地图片 ----------

  function releaseItems() {
    const closed = new Set()
    for (const it of st.items) {
      if (it.bmp && !closed.has(it.bmp)) {
        closed.add(it.bmp)
        try { it.bmp.close() } catch { /* ignore */ }
      }
      if (it.thumbUrl?.startsWith('blob:')) URL.revokeObjectURL(it.thumbUrl)
    }
    st.items = []
    st.selId = null
    st.selIds = []
    st.annotations = []
    st.selAnnoId = null
    st.badgeNext = 1
    st.history = []
    st.future = []
    st.historyLabels = []
    st.futureLabels = []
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
        st.items.push(
          makeDefaultItem({
            id: `local_${startIdx + i}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            url: thumbUrl,
            name: f.name || `本地图片 ${startIdx + i + 1}`,
            origIdx: startIdx + i,
            bmp,
            thumbUrl,
            w: bmp.width,
            h: bmp.height,
          }),
        )
        added++
      } catch { /* skip unreadable */ }
    }
    if (!added) return cMsg('选中的文件无法作为图片读取', 'err')
    if (!st.selId) {
      st.selId = st.items[0]?.id || null
      st.selIds = st.selId ? [st.selId] : []
    }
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

  async function openCollage(list, { page = '', title = '', standalone = false, workMode = 'auto' } = {}) {
    releaseItems()
    const hasInitial = Boolean(list && list.length)
    $('cDropEmpty')?.classList.toggle('hidden', hasInitial)
    $('cCanvas')?.classList.toggle('hidden', !hasInitial)
    await loadPrefs()
    st.open = true
    st.standalone = Boolean(standalone)
    st.page = page
    st.title = title
    st.workMode = ['auto', 'free', 'mockup', 'compare'].includes(workMode) ? workMode : 'auto'
    st.tool = 'select'
    st.viewZoom = null
    $('collage').classList.remove('hidden')
    document.body.classList.add('noscroll')
    renderPageAssets()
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
          results[idx] = makeDefaultItem({
            id: `img_${idx}_${Date.now()}`,
            url: src.url,
            name,
            origIdx: idx,
            bmp,
            thumbUrl,
            w: bmp.width,
            h: bmp.height,
          })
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
    st.selIds = st.selId ? [st.selId] : []
    if (!st.items.length) {
      cMsg('没有成功加载到可拼接的图片（可能是网站防盗链限制，可尝试添加本地图片或授权扩展访问该网站）', 'err')
    } else {
      const rec = C.recommendLayout(st.items)
      st.autoMode = rec.mode
      st.cols = rec.cols
      if (st.workMode === 'compare') {
        st.compareCount = Math.min(8, Math.max(2, st.items.length))
        st.compareSplits = C.normalizeCompareSplits(st.compareCount, [])
        st.compareSplit = st.compareSplits[0] ?? 0.5
        st.compareLabels = st.items.slice(0, st.compareCount).map((it, idx) => it.name?.slice(0, 12) || (idx === 0 ? 'Before' : idx === 1 ? 'After' : `图 ${idx + 1}`))
      }
      syncControls()
      cMsg(
        failCount
          ? `已加载 ${st.items.length} 张图片（${failCount} 张因跨域或失效跳过）`
          : `已加载 ${st.items.length} 张图片，支持 8 种排版、对比分屏、调色滤镜、标注打码与自由画布`,
        'ok',
      )
    }
    pushHistory()
    renderList()
    recomputeAndDraw()
  }

  function closeCollage() {
    st.open = false
    st.canvasCrop = null
    closeImgCrop()
    closeTextModal()
    if (st.fitModalResolve) finishFitModal('cancel')
    $('collage').classList.add('hidden')
    document.body.classList.remove('noscroll')
    document.documentElement.classList.remove('cc-direct-collage')
    releaseItems()
    if (st.standalone) window.close()
  }

  // ---------- 事件绑定 ----------

  function initGradPresets() {
    const wrap = $('cGradPresets')
    if (!wrap) return
    wrap.innerHTML = ''
    for (const g of C.BG_GRADIENTS) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.title = g.name
      btn.style.background = `linear-gradient(${g.angle}deg, ${g.c1}, ${g.c2})`
      btn.onclick = () => {
        st.bgType = 'gradient'
        st.bgGrad1 = g.c1
        st.bgGrad2 = g.c2
        st.bgGradAngle = g.angle
        savePrefs()
        syncControls()
        recomputeAndDraw()
      }
      wrap.append(btn)
    }
    const qWrap = $('cWallQuick')
    if (qWrap) {
      qWrap.innerHTML = ''
      for (const g of C.BG_GRADIENTS) {
        const b = document.createElement('button')
        b.type = 'button'
        b.title = g.name
        b.style.background = `linear-gradient(${g.angle}deg, ${g.c1}, ${g.c2})`
        b.onclick = () => {
          st.bgType = 'gradient'
          st.bgGrad1 = g.c1
          st.bgGrad2 = g.c2
          st.bgGradAngle = g.angle
          qWrap.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b))
          savePrefs()
          syncControls()
          recomputeAndDraw()
        }
        qWrap.append(b)
      }
    }
  }

  function applyStylePreset(preset) {
    if (!preset) return
    st.mockupStyle = preset.mockupStyle || 'none'
    st.mockupPadding = Number.isFinite(Number(preset.mockupPadding)) ? Number(preset.mockupPadding) : 48
    st.mockupRadius = Number.isFinite(Number(preset.mockupRadius)) ? Number(preset.mockupRadius) : 16
    st.mockupShadow = Number.isFinite(Number(preset.mockupShadow)) ? Number(preset.mockupShadow) : 40
    st.mockupBorder = preset.mockupBorder !== false
    st.bgType = preset.bgType || 'solid'
    st.bg = preset.bg || '#ffffff'
    st.bgGrad1 = preset.bgGrad1 || '#667eea'
    st.bgGrad2 = preset.bgGrad2 || '#c084fc'
    st.bgGradAngle = Number.isFinite(Number(preset.bgGradAngle)) ? Number(preset.bgGradAngle) : 135
    if (preset.bgPattern) st.bgPattern = preset.bgPattern
    st.padding = Number.isFinite(Number(preset.padding)) ? Number(preset.padding) : 16
    st.gap = Number.isFinite(Number(preset.gap)) ? Number(preset.gap) : 12
    st.radius = Number.isFinite(Number(preset.radius)) ? Number(preset.radius) : 0
    st.frameStyle = preset.frameStyle || 'none'
    st.imgShadow = Number.isFinite(Number(preset.imgShadow)) ? Number(preset.imgShadow) : 0
    if (typeof preset.wmEnabled === 'boolean') st.wmEnabled = preset.wmEnabled
    if (preset.wmText) st.wmText = preset.wmText
    savePrefs()
    pushHistory()
    syncControls()
    recomputeAndDraw()
    cMsg(`已套用风格预设「${preset.name}」`, 'ok')
  }

  function renderStylePresets() {
    const wrap = $('cStylePresets')
    if (!wrap) return
    wrap.innerHTML = ''
    const all = [...C.STYLE_PRESETS, ...(st.userStylePresets || [])]
    for (const pr of all) {
      const card = document.createElement('div')
      card.className = 'st-preset-card'
      const sw = document.createElement('div')
      sw.className = 'st-preset-swatch'
      sw.style.background =
        pr.bgType === 'gradient'
          ? `linear-gradient(${pr.bgGradAngle || 135}deg, ${pr.bgGrad1}, ${pr.bgGrad2})`
          : pr.bg || '#ffffff'
      const nm = document.createElement('div')
      nm.className = 'st-preset-name'
      nm.textContent = pr.name
      card.append(sw, nm)
      card.onclick = () => applyStylePreset(pr)
      if (!pr.builtin) {
        const del = document.createElement('button')
        del.type = 'button'
        del.className = 'st-preset-del'
        del.textContent = '✕'
        del.title = '删除自定义预设'
        del.onclick = (ev) => {
          ev.stopPropagation()
          st.userStylePresets = st.userStylePresets.filter((x) => x.id !== pr.id)
          try {
            ;(globalThis.browser ?? globalThis.chrome)?.storage?.local?.set({ collageStylePresets: st.userStylePresets })
          } catch { /* ignore */ }
          renderStylePresets()
        }
        card.append(del)
      }
      wrap.append(card)
    }
  }

  function bindEvents() {
    if (R.setAsyncRedrawHook) R.setAsyncRedrawHook(() => recomputeAndDraw())
    initGradPresets()
    $('cClose').onclick = closeCollage
    $('cUndo').onclick = undo
    $('cRedo').onclick = redo

    // 顶部工作模式切换
    document.querySelectorAll('#cWorkTabs button').forEach((b) => {
      b.onclick = () => {
        const next = b.dataset.work
        if (next === st.workMode) return
        st.canvasCrop = null
        if (next === 'free') initFreeFromAuto()
        if (next === 'mockup') {
          if (st.mockupStyle === 'none') st.mockupStyle = 'macos'
          if (st.bgType === 'solid' && st.bg === '#ffffff') {
            st.bgType = 'gradient'
            st.bgGrad1 = '#667eea'
            st.bgGrad2 = '#c084fc'
            st.bgGradAngle = 135
          }
          if (st.radius < 8) st.radius = 12
        }
        st.workMode = next
        st.rightTab = 'layout'
        pushHistory()
        syncControls()
        renderList()
        recomputeAndDraw()
      }
    })

    // 右侧四标签页切换
    document.querySelectorAll('#cRightTabs button').forEach((b) => {
      b.onclick = () => {
        st.rightTab = b.dataset.rtab || 'layout'
        syncControls()
      }
    })

    // 分类收纳工具轨：统一悬停容错桥梁 + 单组互斥同步 + 点击切换
    let flyoutCloseTimer = null
    const closeAllFlyouts = () => {
      clearTimeout(flyoutCloseTimer)
      document.querySelectorAll('#cTools .st-tgrp.open').forEach((el) => el.classList.remove('open'))
    }
    const openFlyout = (grpEl) => {
      clearTimeout(flyoutCloseTimer)
      document.querySelectorAll('#cTools .st-tgrp.open').forEach((el) => {
        if (el !== grpEl) el.classList.remove('open')
      })
      grpEl?.classList.add('open')
    }
    const scheduleCloseFlyout = (grpEl) => {
      clearTimeout(flyoutCloseTimer)
      flyoutCloseTimer = setTimeout(() => {
        grpEl?.classList.remove('open')
      }, 220)
    }
    document.querySelectorAll('#cTools .st-tgrp').forEach((grpEl) => {
      grpEl.addEventListener('pointerenter', () => openFlyout(grpEl))
      grpEl.addEventListener('pointerleave', () => scheduleCloseFlyout(grpEl))
    })
    document.querySelectorAll('#cTools .st-tgrp-btn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation()
        const grpEl = btn.closest('.st-tgrp')
        const grp = btn.dataset.groupTrigger
        if (grp && st.groupActiveTool[grp] && st.tool !== st.groupActiveTool[grp]) {
          finishPolylineDraft(true)
          finishPenDraft(true)
          st.tool = st.groupActiveTool[grp]
          updateToolPropsUI()
          recomputeAndDraw()
        }
        openFlyout(grpEl)
      }
    })
    document.addEventListener('click', (e) => {
      if (!e.target?.closest?.('#cRail')) closeAllFlyouts()
      if (!e.target?.closest?.('#cEndpointDd')) $('cEndpointDd')?.classList.remove('open')
      if (!e.target?.closest?.('#cDashDd')) $('cDashDd')?.classList.remove('open')
    })
    if ($('cPropBarToggle')) {
      $('cPropBarToggle').onclick = (e) => {
        e.stopPropagation()
        st.propBarCollapsed = !st.propBarCollapsed
        updateToolPropsUI()
      }
    }
    document.querySelectorAll('#cTools button[data-tool]').forEach((b) => {
      b.onclick = () => {
        finishPolylineDraft(true)
        finishPenDraft(true)
        closeInlineTextEditor()
        st.tool = b.dataset.tool || 'select'
        if ((st.tool === 'highlighter' || st.tool === 'areaHighlighter') && ['#ef4444', '#0f172a', '#ffffff', '#1e293b'].includes((st.annoColor || '').toLowerCase())) {
          st.annoColor = '#fefe33'
          if ($('cAnnoColor')) $('cAnnoColor').value = st.annoColor
        }
        closeAllFlyouts()
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    $('cAnnoColor').oninput = () => {
      st.annoColor = $('cAnnoColor').value
      const a = st.annotations.find((x) => x.id === st.selAnnoId)
      if (a) {
        a.color = st.annoColor
        recomputeAndDraw()
      }
    }
    $('cAnnoBg').oninput = () => {
      st.annoBg = $('cAnnoBg').value
      const a = st.annotations.find((x) => x.id === st.selAnnoId)
      if (a && (a.type === 'text' || a.type === 'callout' || a.type === 'colorSwatch')) {
        a.bgColor = st.annoBg
        recomputeAndDraw()
      }
    }
    if ($('cAnnoStroke')) {
      $('cAnnoStroke').oninput = () => {
        const v = Math.max(0, Math.min(48, Number($('cAnnoStroke').value) || 0))
        st.annoStroke = v
        if ($('cAnnoStrokeVal')) $('cAnnoStrokeVal').textContent = String(v)
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a) {
          a.strokeWidth = v
          recomputeAndDraw()
        }
      }
      $('cAnnoStroke').onchange = () => {
        if (st.selAnnoId) pushHistory('调整边缘线粗细')
      }
    }
    if ($('cAnnoFontSize')) {
      $('cAnnoFontSize').oninput = () => {
        const v = Math.max(10, Math.min(120, Number($('cAnnoFontSize').value) || 12))
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (st.tool === 'badge' || a?.type === 'badge') st.badgeFontSize = v
        else st.annoFontSize = v
        if ($('cAnnoFontSizeVal')) $('cAnnoFontSizeVal').textContent = String(v)
        if (a && (a.type === 'text' || a.type === 'callout' || a.type === 'bubble' || a.type === 'badge' || a.type === 'keycap' || a.type === 'tileWatermark' || a.type === 'areaMeasure' || a.type === 'measure' || a.type === 'colorSwatch')) {
          a.fontSize = v
          if (a.type === 'text' || a.type === 'callout') { delete a.w; delete a.h }
          recomputeAndDraw()
        }
      }
      $('cAnnoFontSize').onchange = () => {
        if (st.selAnnoId) pushHistory('调整文字字号')
      }
    }
    if ($('cHiIntensity')) {
      $('cHiIntensity').oninput = () => {
        const v = Math.max(25, Math.min(100, Number($('cHiIntensity').value) || 80))
        st.hiIntensity = v
        if ($('cHiIntensityVal')) $('cHiIntensityVal').textContent = `${v}%`
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'highlighter' || a.type === 'areaHighlighter')) {
          a.hiIntensity = v
          recomputeAndDraw()
        }
      }
      $('cHiIntensity').onchange = () => {
        if (st.selAnnoId) pushHistory('调整荧光亮度')
      }
    }
    document.querySelectorAll('#cHiModeWrap button[data-himode]').forEach((b) => {
      b.onclick = () => {
        st.hiMode = b.dataset.himode || 'vivid'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'highlighter' || a.type === 'areaHighlighter')) {
          a.hiMode = st.hiMode
          pushHistory('切换荧光叠加模式')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    $('cAnnoSize').oninput = () => {
      const v = Number($('cAnnoSize').value) || 12
      const a = st.annotations.find((x) => x.id === st.selAnnoId)
      if (st.tool === 'badge' || a?.type === 'badge') st.badgeSize = Math.max(12, v)
      else st.annoSize = v
      $('cAnnoSizeVal').textContent = String(v)
      if (a) {
        if (a.type === 'mosaic' || a.type === 'mosaicBrush' || a.type === 'obfuscateOut') a.mosaicSize = Math.max(6, v * 2)
        else if (a.type === 'badge') a.size = Math.max(12, v)
        else if (a.type === 'loupe') a.r = Math.max(36, Math.min(200, v * 8))
        recomputeAndDraw()
      }
    }
    $('cMosaicKind').onchange = () => {
      st.mosaicKind = $('cMosaicKind').value
      const a = st.annotations.find((x) => x.id === st.selAnnoId)
      if (a && (a.type === 'mosaic' || a.type === 'obfuscateOut')) {
        a.mosaicKind = st.mosaicKind
        pushHistory()
        recomputeAndDraw()
      }
    }
    if ($('cAnnoDel')) $('cAnnoDel').onclick = () => {
      if (!st.selAnnoId) return
      st.annotations = st.annotations.filter((x) => x.id !== st.selAnnoId)
      st.selAnnoId = null
      pushHistory()
      recomputeAndDraw()
    }
    $('cAnnoClear').onclick = () => {
      if (!st.annotations.length) return
      st.annotations = []
      st.selAnnoId = null
      st.badgeNext = 1
      pushHistory()
      recomputeAndDraw()
      cMsg('已清空所有标注与打码')
    }

    // 视图缩放与网格
    $('cGridToggle').onclick = () => {
      st.showGrid = !st.showGrid
      syncControls()
      recomputeAndDraw()
    }
    if ($('cSnapToggle')) {
      $('cSnapToggle').onclick = () => {
        st.smartGuides = st.smartGuides === false
        if ($('cSmartGuides')) $('cSmartGuides').checked = st.smartGuides
        if (!st.smartGuides) { st.guides = []; st.distances = []; st.measureSnapPt = null }
        savePrefs()
        syncControls()
        recomputeAndDraw()
        cMsg(st.smartGuides ? '已开启全局智能捕捉' : '已关闭全局智能捕捉', 'ok')
      }
    }
    $('cViewOut').onclick = () => {
      const cur = st.viewZoom ?? st.viewScale
      st.viewZoom = Math.max(0.2, Math.round((cur - 0.15) * 100) / 100)
      recomputeAndDraw()
    }
    $('cViewIn').onclick = () => {
      const cur = st.viewZoom ?? st.viewScale
      st.viewZoom = Math.min(4, Math.round((cur + 0.15) * 100) / 100)
      recomputeAndDraw()
    }
    $('cViewFit').onclick = () => {
      st.viewZoom = null
      st.viewPanX = 0
      st.viewPanY = 0
      recomputeAndDraw()
    }

    // 自动排版模式与选项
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
    $('cMasonryCols').oninput = () => ((st.cols = Number($('cMasonryCols').value) || 3), recomputeAndDraw())
    $('cPolaroidCols').oninput = () => ((st.cols = Number($('cPolaroidCols').value) || 3), recomputeAndDraw())
    $('cPolaroidTilt').oninput = () => ((st.polaroidTilt = Number($('cPolaroidTilt').value) || 0), ($('cPolaroidTiltVal').textContent = `${st.polaroidTilt}°`), recomputeAndDraw())
    $('cPolaroidRatio').onchange = () => ((st.cellRatio = $('cPolaroidRatio').value), recomputeAndDraw())
    $('cMagazineTpl').onchange = () => ((st.magazineTpl = $('cMagazineTpl').value), recomputeAndDraw())
    $('cMagFit').onchange = () => ((st.fit = $('cMagFit').value), recomputeAndDraw())
    $('cSubKeep').oninput = () => ((st.subtitleKeep = (Number($('cSubKeep').value) || 22) / 100), ($('cSubKeepVal').textContent = `${Math.round(st.subtitleKeep * 100)}%`), recomputeAndDraw())
    $('cSubEdge').onchange = () => ((st.subtitleEdge = $('cSubEdge').value), recomputeAndDraw())
    $('cGridW').oninput = () => ((st.targetWidth = Number($('cGridW').value) || 1440), recomputeAndDraw())
    $('cCellRatio').onchange = () => ((st.cellRatio = $('cCellRatio').value), recomputeAndDraw())
    $('cFit').onchange = () => ((st.fit = $('cFit').value), recomputeAndDraw())
    $('cJustW').oninput = () => ((st.targetWidth = Number($('cJustW').value) || 1440), recomputeAndDraw())
    $('cRowH').oninput = () => ((st.rowHeight = Number($('cRowH').value) || 360), recomputeAndDraw())
    $('cLastRow').onchange = () => ((st.lastRow = $('cLastRow').value), recomputeAndDraw())

    // 对比分屏 2.0 控件事件
    document.querySelectorAll('#cCompareCounts button').forEach((b) => {
      b.onclick = () => {
        const v = b.dataset.ccount
        st.compareCount = v === 'all' ? 'all' : Math.max(2, Math.min(8, Number(v) || 2))
        const effN = st.compareCount === 'all' ? Math.min(8, Math.max(2, st.items.length || 2)) : st.compareCount
        st.compareSplits = C.normalizeCompareSplits(effN, [])
        st.compareSplit = st.compareSplits[0] ?? 0.5
        pushHistory('修改对比张数')
        syncControls()
        recomputeAndDraw()
      }
    })
    if ($('cCompareCountNum')) {
      $('cCompareCountNum').oninput = () => {
        const n = Math.max(2, Math.min(8, Number($('cCompareCountNum').value) || 2))
        st.compareCount = n
        st.compareSplits = C.normalizeCompareSplits(n, [])
        st.compareSplit = st.compareSplits[0] ?? 0.5
        syncControls()
        recomputeAndDraw()
      }
    }
    document.querySelectorAll('#cCompareStyles button').forEach((b) => {
      b.onclick = () => {
        st.compareStyle = b.dataset.cstyle || 'split-h'
        pushHistory('切换对比样式')
        syncControls()
        recomputeAndDraw()
      }
    })
    if ($('cCompareSplit')) {
      $('cCompareSplit').oninput = () => {
        const v = (Number($('cCompareSplit').value) || 50) / 100
        const splits = [...(st.compareSplits || [0.5])]
        const max0 = splits.length > 1 ? splits[1] - 0.04 : 0.96
        splits[0] = Math.max(0.04, Math.min(max0, v))
        st.compareSplits = splits
        st.compareSplit = splits[0]
        $('cCompareSplitVal').textContent = `${Math.round(st.compareSplit * 100)}%`
        recomputeAndDraw()
      }
    }
    if ($('cCompareEvenSplits')) {
      $('cCompareEvenSplits').onclick = () => {
        const n = st.compareCount === 'all' ? Math.min(8, Math.max(2, st.items.length || 2)) : Math.max(2, Math.min(8, Number(st.compareCount) || 2))
        st.compareSplits = C.normalizeCompareSplits(n, [])
        st.compareSplit = st.compareSplits[0] ?? 0.5
        pushHistory('等分对比分割线')
        syncControls()
        recomputeAndDraw()
      }
    }
    if ($('cCompareSyncOn')) {
      $('cCompareSyncOn').onchange = () => {
        st.compareSyncOn = $('cCompareSyncOn').checked
        syncControls()
        recomputeAndDraw()
      }
    }
    if ($('cCompareSyncZoom')) {
      $('cCompareSyncZoom').oninput = () => {
        st.compareSyncZoom = (Number($('cCompareSyncZoom').value) || 100) / 100
        $('cCompareSyncZoomVal').textContent = `${Math.round(st.compareSyncZoom * 100)}%`
        recomputeAndDraw()
      }
    }
    if ($('cCompareSyncReset')) {
      $('cCompareSyncReset').onclick = () => {
        st.compareSyncZoom = 1
        st.compareSyncPanX = 0
        st.compareSyncPanY = 0
        syncControls()
        recomputeAndDraw()
      }
    }
    if ($('cCompareLabelPos')) {
      $('cCompareLabelPos').onchange = () => {
        st.compareLabelPos = $('cCompareLabelPos').value
        recomputeAndDraw()
      }
    }
    $('cCompareLineColor').oninput = () => ((st.compareLineColor = $('cCompareLineColor').value), recomputeAndDraw())
    $('cCompareLineW').oninput = () => ((st.compareLineW = Number($('cCompareLineW').value) || 4), recomputeAndDraw())
    $('cCompareSwap').onclick = () => {
      const n = Math.min(st.items.length, st.compareCount === 'all' ? 8 : Math.max(2, Number(st.compareCount) || 2))
      if (n < 2) return
      const first = st.items.shift()
      st.items.splice(n - 1, 0, first)
      pushHistory('轮换对比图顺序')
      renderList()
      recomputeAndDraw()
    }

    // 多选对齐与分布
    document.querySelectorAll('#cAlignBar button').forEach((b) => {
      b.onclick = () => {
        if (st.workMode !== 'free') return
        const ids = st.selIds.length >= 2 ? st.selIds : st.items.filter((x) => x.visible !== false && !x.locked).map((x) => x.id)
        if (ids.length < 2) return cMsg('至少需要 2 张未锁定图片才能对齐', 'err')
        const boxes = st.layout.boxes
        let updates = []
        if (b.dataset.align) updates = C.alignBoxes(boxes, ids, b.dataset.align)
        else if (b.dataset.dist) {
          if (ids.length < 3) return cMsg('等距分布需要至少 3 张图片', 'err')
          updates = C.distributeBoxes(boxes, ids, b.dataset.dist)
        } else if (b.dataset.match) {
          updates = C.matchBoxSize(boxes, ids, b.dataset.match)
        }
        if (!updates.length) return
        for (const u of updates) {
          const it = st.items.find((x) => x.id === u.id)
          if (!it || it.locked) continue
          if (Number.isFinite(u.x)) it.fx = u.x
          if (Number.isFinite(u.y)) it.fy = u.y
          if (Number.isFinite(u.w)) it.fw = u.w
          if (Number.isFinite(u.h)) it.fh = u.h
        }
        pushHistory()
        recomputeAndDraw()
        cMsg('已应用对齐/分布', 'ok')
      }
    })

    // 滤镜与调色面板
    const updateSelFilter = (patch, commit = false) => {
      const it = st.items.find((x) => x.id === st.selId)
      if (!it) return
      it.filter = C.normalizeFilter({ ...C.normalizeFilter(it.filter), ...patch })
      syncColorPane()
      recomputeAndDraw()
      if (commit) {
        pushHistory()
        renderList()
      }
    }
    document.querySelectorAll('#cFilterPresets button').forEach((b) => {
      b.onclick = () => {
        const key = b.dataset.preset || 'none'
        const p = C.FILTER_PRESETS[key]
        if (!p) return
        updateSelFilter({ ...p, preset: key }, true)
      }
    })
    $('cFltBright').oninput = () => updateSelFilter({ brightness: Number($('cFltBright').value), preset: 'none' })
    $('cFltBright').onchange = () => (pushHistory(), renderList())
    $('cFltContrast').oninput = () => updateSelFilter({ contrast: Number($('cFltContrast').value), preset: 'none' })
    $('cFltContrast').onchange = () => (pushHistory(), renderList())
    $('cFltSat').oninput = () => updateSelFilter({ saturate: Number($('cFltSat').value), preset: 'none' })
    $('cFltSat').onchange = () => (pushHistory(), renderList())
    $('cFltSepia').oninput = () => updateSelFilter({ sepia: Number($('cFltSepia').value), preset: 'none' })
    $('cFltSepia').onchange = () => (pushHistory(), renderList())
    $('cFltHue').oninput = () => updateSelFilter({ hue: Number($('cFltHue').value), preset: 'none' })
    $('cFltHue').onchange = () => (pushHistory(), renderList())
    $('cFltBlur').oninput = () => updateSelFilter({ blur: Number($('cFltBlur').value), preset: 'none' })
    $('cFltBlur').onchange = () => (pushHistory(), renderList())
    $('cBlendMode').onchange = () => {
      const it = st.items.find((x) => x.id === st.selId)
      if (!it) {
        cMsg('请先选中一张图片图层再切换混合模式', 'warn')
        return
      }
      it.blend = $('cBlendMode').value
      pushHistory()
      recomputeAndDraw()
    }
    $('cFilterApplyAll').onclick = () => {
      const src = st.items.find((x) => x.id === st.selId)
      if (!src) return
      const f = C.normalizeFilter(src.filter)
      for (const it of st.items) it.filter = { ...f }
      pushHistory()
      renderList()
      recomputeAndDraw()
      cMsg('已将当前调色应用到全部图片', 'ok')
    }
    $('cFilterReset').onclick = () => updateSelFilter({ ...C.DEFAULT_FILTER }, true)
    $('cImgBorderW').oninput = () => ((st.imgBorderW = Number($('cImgBorderW').value) || 0), ($('cImgBorderVal').textContent = `${st.imgBorderW}px`), savePrefs(), recomputeAndDraw())
    $('cImgBorderColor').oninput = () => ((st.imgBorderColor = $('cImgBorderColor').value), savePrefs(), recomputeAndDraw())
    $('cImgShadow').oninput = () => ((st.imgShadow = Number($('cImgShadow').value) || 0), ($('cImgShadowVal').textContent = `${st.imgShadow}px`), savePrefs(), recomputeAndDraw())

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

    // 自由画布尺寸 & 约束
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

    // 画布裁切条
    $('cCanvasCropCancel').onclick = cancelCanvasCrop
    $('cCanvasCropApply').onclick = applyCanvasCrop
    $('cCanvasCropExpand').onclick = () => {
      if (!st.canvasCrop) return
      const r = st.canvasCrop.rect
      const step = 100
      st.canvasCrop.rect = C.clampCanvasCropRect({ x: r.x - step, y: r.y - step, w: r.w + step * 2, h: r.h + step * 2 }, 24, st.canvasCrop.aspect)
      st.canvasCrop.ws = C.cropWorkspaceBounds(st.layout.canvasW, st.layout.canvasH, st.canvasCrop.rect)
      updateCanvasCropInfo()
      recomputeAndDraw()
    }
    $('cCanvasCropFit').onclick = () => {
      if (!st.canvasCrop) return
      const b = C.contentBounds(st.layout.boxes, labelHeight())
      if (!b) return
      const pad = st.padding
      st.canvasCrop.rect = C.clampCanvasCropRect({ x: b.minX - pad, y: b.minY - pad, w: b.width + pad * 2, h: b.height + pad * 2 }, 24, st.canvasCrop.aspect)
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

    // 弹窗按钮
    $('cTextCancel').onclick = closeTextModal
    $('cTextApply').onclick = commitTextModal
    $('cCheckFitOnSave').onchange = () => ((st.checkFitOnSave = $('cCheckFitOnSave').checked), savePrefs())
    $('cFitModalCancel').onclick = () => finishFitModal('cancel')
    $('cFitModalKeep').onclick = () => finishFitModal('keep')
    $('cFitModalApply').onclick = () => finishFitModal('fit')

    // 单图裁切弹窗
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
        if (aspect > 0) st.imgCrop.rect = C.clampCropRect(st.imgCrop.rect, it.w, it.h, 20, aspect)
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
    const endImgCropDrag = () => { if (st.imgCrop) st.imgCrop.drag = null }
    icv.addEventListener('pointerup', endImgCropDrag)
    icv.addEventListener('pointercancel', endImgCropDrag)

    // 装饰与背景
    $('cPad').oninput = () => ((st.padding = Number($('cPad').value) || 0), ($('cPadVal').textContent = `${st.padding}px`), savePrefs(), recomputeAndDraw())
    $('cGap').oninput = () => ((st.gap = Number($('cGap').value) || 0), ($('cGapVal').textContent = `${st.gap}px`), savePrefs(), recomputeAndDraw())
    $('cRad').oninput = () => ((st.radius = Number($('cRad').value) || 0), ($('cRadVal').textContent = `${st.radius}px`), savePrefs(), recomputeAndDraw())
    $('cFrameStyle').onchange = () => ((st.frameStyle = $('cFrameStyle').value), savePrefs(), recomputeAndDraw())
    document.querySelectorAll('#cBgTypes button').forEach((b) => {
      b.onclick = () => {
        st.bgType = b.dataset.bgtype || 'solid'
        if (st.bgType === 'transparent') st.bg = 'transparent'
        else if (st.bg === 'transparent') st.bg = '#ffffff'
        savePrefs()
        syncControls()
        recomputeAndDraw()
      }
    })
    document.querySelectorAll('#cBgSwatches button').forEach((b) => {
      b.onclick = () => {
        st.bg = b.dataset.bg
        if (st.bgType === 'transparent') st.bgType = 'solid'
        savePrefs()
        syncControls()
        recomputeAndDraw()
      }
    })
    $('cBgCustom').oninput = () => {
      st.bg = $('cBgCustom').value
      if (st.bgType === 'transparent') st.bgType = 'solid'
      savePrefs()
      recomputeAndDraw()
    }
    $('cBgGrad1').oninput = () => ((st.bgGrad1 = $('cBgGrad1').value), savePrefs(), recomputeAndDraw())
    $('cBgGrad2').oninput = () => ((st.bgGrad2 = $('cBgGrad2').value), savePrefs(), recomputeAndDraw())
    $('cBgGradAng').oninput = () => ((st.bgGradAngle = Number($('cBgGradAng').value) || 135), ($('cBgGradAngVal').textContent = `${st.bgGradAngle}°`), savePrefs(), recomputeAndDraw())
    $('cBgPattern').onchange = () => ((st.bgPattern = $('cBgPattern').value), savePrefs(), recomputeAndDraw())
    if ($('cHeaderLeft')) $('cHeaderLeft').oninput = () => ((st.headerLeft = $('cHeaderLeft').value), recomputeAndDraw())
    if ($('cHeaderRight')) $('cHeaderRight').oninput = () => ((st.headerRight = $('cHeaderRight').value), recomputeAndDraw())
    $('cHeaderTitle').oninput = () => ((st.headerTitle = $('cHeaderTitle').value), recomputeAndDraw())
    $('cHeaderSub').oninput = () => ((st.headerSub = $('cHeaderSub').value), recomputeAndDraw())
    if ($('cHeaderAlign')) $('cHeaderAlign').onchange = () => ((st.headerAlign = $('cHeaderAlign').value), recomputeAndDraw())
    if ($('cHfDivider')) $('cHfDivider').onchange = () => ((st.hfDivider = $('cHfDivider').checked), recomputeAndDraw())
    if ($('cShowTime')) $('cShowTime').onchange = () => ((st.showTime = $('cShowTime').checked), syncControls(), recomputeAndDraw())
    if ($('cTimeFormat')) $('cTimeFormat').onchange = () => ((st.timeFormat = $('cTimeFormat').value), recomputeAndDraw())
    if ($('cTimePos')) $('cTimePos').onchange = () => ((st.timePos = $('cTimePos').value), recomputeAndDraw())
    if ($('cCustomTime')) $('cCustomTime').oninput = () => ((st.customTime = $('cCustomTime').value), recomputeAndDraw())
    if ($('cRefreshTime')) {
      $('cRefreshTime').onclick = () => {
        st.customTime = ''
        if ($('cCustomTime')) $('cCustomTime').value = ''
        st.showTime = true
        syncControls()
        recomputeAndDraw()
        cMsg('已刷新为当前时间戳', 'ok')
      }
    }
    $('cFooterText').oninput = () => ((st.footerText = $('cFooterText').value), recomputeAndDraw())
    if ($('cFooterRight')) $('cFooterRight').oninput = () => ((st.footerRight = $('cFooterRight').value), recomputeAndDraw())
    $('cShowLabel').onchange = () => ((st.showLabel = $('cShowLabel').checked), recomputeAndDraw())
    $('cWmEnabled').onchange = () => ((st.wmEnabled = $('cWmEnabled').checked), syncControls(), recomputeAndDraw())
    $('cWmText').oninput = () => ((st.wmText = $('cWmText').value), recomputeAndDraw())
    $('cWmMode').onchange = () => ((st.wmMode = $('cWmMode').value), recomputeAndDraw())
    $('cWmColor').oninput = () => ((st.wmColor = $('cWmColor').value), recomputeAndDraw())
    $('cWmSize').oninput = () => ((st.wmSize = Number($('cWmSize').value) || 28), recomputeAndDraw())
    $('cWmOpacity').oninput = () => ((st.wmOpacity = Number($('cWmOpacity').value) || 28), ($('cWmOpVal').textContent = `${st.wmOpacity}%`), recomputeAndDraw())
    $('cWmAngle').oninput = () => ((st.wmAngle = Number($('cWmAngle').value) || 0), ($('cWmAngVal').textContent = `${st.wmAngle}°`), recomputeAndDraw())

    // 导出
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
    const mutateActiveAnno = (label, fn) => {
      const a = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked)
      if (!a) return false
      fn(a)
      pushHistory(label)
      renderList()
      recomputeAndDraw()
      return true
    }
    $('cRotL').onclick = () => {
      if (mutateActiveAnno('逆时针旋转标注', (a) => { let r = (Number(a.rot) || 0) - 90; while (r < -180) r += 360; a.rot = r })) return
      editSel((it) => (it.rot = ((Math.round(it.rot || 0) + 270) % 360)))
    }
    $('cRotR').onclick = () => {
      if (mutateActiveAnno('顺时针旋转标注', (a) => { let r = (Number(a.rot) || 0) + 90; while (r > 180) r -= 360; a.rot = r })) return
      editSel((it) => (it.rot = ((Math.round(it.rot || 0) + 90) % 360)))
    }
    $('cSelRot').oninput = () => {
      const v = Number($('cSelRot').value)
      if (!Number.isFinite(v)) return
      const clamped = Math.max(-180, Math.min(180, Math.round(v)))
      const a = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked)
      if (a) {
        a.rot = clamped
        recomputeAndDraw()
        return
      }
      const it = st.items.find((x) => x.id === st.selId)
      if (!it) return
      it.rot = clamped
      recomputeAndDraw()
    }
    $('cSelRot').onchange = () => (pushHistory('旋转对象'), renderList())
    $('cFlipX').onclick = () => {
      if (mutateActiveAnno('水平镜像标注', (a) => (a.flipX = !a.flipX))) return
      editSel((it) => (it.flipX = !it.flipX))
    }
    $('cFlipY').onclick = () => {
      if (mutateActiveAnno('垂直镜像标注', (a) => (a.flipY = !a.flipY))) return
      editSel((it) => (it.flipY = !it.flipY))
    }
    $('cZoomIn').onclick = () => editSel((it) => (it.zoom = Math.min(4, Math.round(((it.zoom || 1) + 0.15) * 100) / 100)))
    $('cZoomOut').onclick = () => editSel((it) => (it.zoom = Math.max(1, Math.round(((it.zoom || 1) - 0.15) * 100) / 100)))
    $('cSelOpacity').oninput = () => {
      const pct = Math.max(10, Math.min(100, Number($('cSelOpacity').value) || 100))
      $('cSelOpacityVal').textContent = `${pct}%`
      const isAnnoCtx = (st.tool !== 'select' && st.tool !== 'hand') || Boolean(st.selAnnoId)
      if (isAnnoCtx) {
        st.annoOpacity = pct
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a) {
          a.opacity = pct / 100
          recomputeAndDraw()
        }
        return
      }
      const it = st.items.find((x) => x.id === st.selId)
      if (!it) return
      it.opacity = pct / 100
      recomputeAndDraw()
    }
    $('cSelOpacity').onchange = () => pushHistory('调整不透明度')
    $('cSelDup').onclick = () => {
      const a = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked)
      if (a) {
        const clone = JSON.parse(JSON.stringify(a))
        clone.id = `anno_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        if (a._canvas) clone._canvas = a._canvas
        shiftAnnotation(clone, 24, 24)
        st.annotations.push(clone)
        st.selAnnoId = clone.id
        pushHistory('复制标注')
        renderList()
        recomputeAndDraw()
        return
      }
      duplicateSelected()
    }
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
    $('cSelDel').onclick = () => {
      if (st.selAnnoId) {
        st.annotations = st.annotations.filter((x) => x.id !== st.selAnnoId)
        st.selAnnoId = null
        pushHistory('删除标注')
        renderList()
        recomputeAndDraw()
        return
      }
      if (st.selId) removeItem(st.selId)
    }

    const cv = $('cCanvas')
    cv.addEventListener('pointerdown', onPointerDown)
    cv.addEventListener('pointermove', onPointerMove)
    cv.addEventListener('pointerup', onPointerUp)
    cv.addEventListener('pointercancel', onPointerUp)
    cv.addEventListener('dblclick', (e) => {
      if (st.canvasCrop) return
      if (st.polyDraftId) {
        finishPolylineDraft(true)
        return
      }
      if (st.penDraftId) {
        finishPenDraft(true)
        return
      }
      const pt = canvasPoint(e)
      const tol = Math.max(12, 14 / (st.viewScale || 1))
      const curSelA = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked && x.visible !== false)
      if (curSelA?.type === 'pen' && C.hitPenHandle) {
        const ph = C.hitPenHandle(pt, curSelA, tol)
        if (ph && ph.kind === 'node') {
          const nodes = curSelA.nodes || []
          const idx = ph.idx
          const n = nodes[idx]
          if (n) {
            const isSmooth = Math.hypot((n.inX ?? n.x) - n.x, (n.inY ?? n.y) - n.y) > 1.5
              || Math.hypot((n.outX ?? n.x) - n.x, (n.outY ?? n.y) - n.y) > 1.5
            if (isSmooth) {
              n.inX = n.x
              n.inY = n.y
              n.outX = n.x
              n.outY = n.y
            } else {
              const prev = idx > 0 ? nodes[idx - 1] : (curSelA.closed && nodes.length > 2 ? nodes[nodes.length - 1] : null)
              const next = idx < nodes.length - 1 ? nodes[idx + 1] : (curSelA.closed && nodes.length > 2 ? nodes[0] : null)
              if (prev && next) {
                const tx = next.x - prev.x
                const ty = next.y - prev.y
                const tLen = Math.hypot(tx, ty) || 1
                const ux = tx / tLen
                const uy = ty / tLen
                const dPrev = Math.hypot(n.x - prev.x, n.y - prev.y) * 0.28
                const dNext = Math.hypot(next.x - n.x, next.y - n.y) * 0.28
                n.inX = Math.round(n.x - ux * dPrev)
                n.inY = Math.round(n.y - uy * dPrev)
                n.outX = Math.round(n.x + ux * dNext)
                n.outY = Math.round(n.y + uy * dNext)
              } else if (next) {
                const dx = (next.x - n.x) * 0.28
                const dy = (next.y - n.y) * 0.28
                n.outX = Math.round(n.x + dx)
                n.outY = Math.round(n.y + dy)
                n.inX = Math.round(n.x - dx)
                n.inY = Math.round(n.y - dy)
              } else if (prev) {
                const dx = (n.x - prev.x) * 0.28
                const dy = (n.y - prev.y) * 0.28
                n.inX = Math.round(n.x - dx)
                n.inY = Math.round(n.y - dy)
                n.outX = Math.round(n.x + dx)
                n.outY = Math.round(n.y + dy)
              }
            }
            pushHistory('切换钢笔节点平滑/尖角')
            recomputeAndDraw()
            return
          }
        }
      }
      if (curSelA && (curSelA.type === 'blueprint' || curSelA.type === 'polyline') && C.findNearestSegmentInsert) {
        const ins = C.findNearestSegmentInsert(pt, curSelA, tol)
        if (ins) {
          curSelA.points.splice(ins.index, 0, { x: ins.x, y: ins.y })
          pushHistory('插入拐点')
          recomputeAndDraw()
          cMsg('已插入新拐点（右键拐点可删除）', 'ok')
          return
        }
      }
      const hitA = C.hitAnnotation(pt, st.annotations, tol)
      if (hitA && (hitA.type === 'text' || hitA.type === 'bubble' || hitA.type === 'callout' || hitA.type === 'keycap' || hitA.type === 'tileWatermark')) {
        st.selAnnoId = hitA.id
        openInlineTextEditor(hitA, false)
      } else if (hitA && (hitA.type === 'blueprint' || hitA.type === 'polyline') && C.findNearestSegmentInsert) {
        st.selAnnoId = hitA.id
        const ins = C.findNearestSegmentInsert(pt, hitA, tol)
        if (ins) {
          hitA.points.splice(ins.index, 0, { x: ins.x, y: ins.y })
          pushHistory('插入拐点')
          recomputeAndDraw()
          cMsg('已插入新拐点（右键拐点可删除）', 'ok')
        }
      }
    })
    cv.addEventListener('contextmenu', (e) => {
      if (!st.open || st.canvasCrop) return
      const pt = canvasPoint(e)
      const tol = Math.max(12, 14 / (st.viewScale || 1))
      const curSelA = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked && x.visible !== false)
      if (curSelA && (curSelA.type === 'blueprint' || curSelA.type === 'polyline') && curSelA.points.length > 2 && C.hitPolylineVertex) {
        const vIdx = C.hitPolylineVertex(pt, curSelA, tol)
        if (vIdx > 0 && vIdx < curSelA.points.length - 1) {
          e.preventDefault()
          curSelA.points.splice(vIdx, 1)
          pushHistory('删除拐点')
          recomputeAndDraw()
          cMsg('已删除该拐点', 'ok')
        }
      }
    })
    const stageEl = $('cStage')
    stageEl.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault()
    })
    stageEl.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault()
    })
    stageEl.addEventListener('pointerdown', (e) => {
      if (e.target === cv) return
      if (e.button === 1 || (e.button === 0 && (st.tool === 'hand' || st.spacePanning))) {
        startViewportPan(e, stageEl)
      }
    })
    stageEl.addEventListener('pointermove', (e) => {
      if (st.drag?.kind === 'hand-pan' && e.target !== cv) onPointerMove(e)
    })
    stageEl.addEventListener('pointerup', (e) => {
      if (st.drag?.kind === 'hand-pan' && e.target !== cv) onPointerUp(e)
    })
    stageEl.addEventListener(
      'wheel',
      (e) => {
        if (!st.open || st.canvasCrop) return
        e.preventDefault()
        const oldScale = st.viewZoom ?? st.viewScale ?? 1
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12
        const newScale = Math.max(0.15, Math.min(4, Math.round(oldScale * factor * 1000) / 1000))
        const mk = activeMockup(st.layout)
        const sr = stageEl.getBoundingClientRect()
        const isCursorAnchor = e.ctrlKey || e.metaKey
        const curOffX = isCursorAnchor ? e.clientX - (sr.left + sr.width / 2) : 0
        const curOffY = isCursorAnchor ? e.clientY - (sr.top + sr.height / 2) : 0
        if (C.zoomViewportAt) {
          const next = C.zoomViewportAt(
            st.viewPanX || 0,
            st.viewPanY || 0,
            oldScale,
            newScale,
            curOffX,
            curOffY,
            mk.totalW,
            mk.totalH,
            stageEl.clientWidth,
            stageEl.clientHeight,
            24,
          )
          st.viewPanX = next.panX
          st.viewPanY = next.panY
        }
        st.viewZoom = newScale
        recomputeAndDraw()
      },
      { passive: false },
    )

    window.addEventListener('resize', () => {
      if (!st.open) return
      recomputeAndDraw()
      if (st.imgCrop) renderImgCrop()
    })

    const TOOL_KEYS = {
      v: 'select',
      h: 'hand',
      1: 'cutout',
      2: 'pen',
      3: 'areaHighlighter',
      4: 'bubble',
      t: 'text',
      k: 'callout',
      n: 'badge',
      a: 'arrow',
      w: 'doubleArrow',
      q: 'brace',
      u: 'curveArrow',
      d: 'measure',
      l: 'line',
      y: 'polyline',
      j: 'blueprint',
      r: 'rect',
      f: 'roundRect',
      o: 'ellipse',
      x: 'triangle',
      5: 'star',
      6: 'cloud',
      7: 'tear',
      8: 'keycap',
      9: 'smartDetect',
      b: 'brush',
      g: 'highlighter',
      e: 'eraser',
      m: 'mosaic',
      p: 'mosaicBrush',
      z: 'loupe',
      s: 'spotlight',
      i: 'eyedropper',
    }
    document.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && st.spacePanning) {
        st.spacePanning = false
        updateToolPropsUI()
      }
    })
    document.addEventListener('keydown', (e) => {
      if (!st.open) return
      const tag = e.target?.tagName
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      if (e.key === 'Escape') {
        e.preventDefault()
        if (st.inlineEditing) closeInlineTextEditor()
        else if (st.textModal) closeTextModal()
        else if (st.fitModalResolve) finishFitModal('cancel')
        else if (st.imgCrop) closeImgCrop()
        else if (st.polyDraftId) finishPolylineDraft(true)
        else if (st.penDraftId) finishPenDraft(true)
        else if (st.canvasCrop) cancelCanvasCrop()
        else if (st.tool !== 'select') ((st.tool = 'select'), updateToolPropsUI(), recomputeAndDraw())
        else closeCollage()
        return
      }
      if (e.key === 'Enter' && !inInput) {
        if (st.imgCrop) return void (e.preventDefault(), applyImgCrop())
        if (st.polyDraftId) return void (e.preventDefault(), finishPolylineDraft(true))
        if (st.penDraftId) return void (e.preventDefault(), finishPenDraft(true))
        if (st.canvasCrop) return void (e.preventDefault(), applyCanvasCrop())
      }
      if (inInput) return
      const low = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && low === 'z' && !e.shiftKey) return void (e.preventDefault(), undo())
      if ((e.ctrlKey || e.metaKey) && (low === 'y' || (e.shiftKey && low === 'z'))) return void (e.preventDefault(), redo())
      if ((e.ctrlKey || e.metaKey) && low === 'd') return void (e.preventDefault(), duplicateSelected())
      if ((e.ctrlKey || e.metaKey) && low === '0') return void (e.preventDefault(), (st.viewZoom = null), (st.viewPanX = 0), (st.viewPanY = 0), recomputeAndDraw())
      if ((e.ctrlKey || e.metaKey) && low === 'a' && st.workMode === 'free') {
        e.preventDefault()
        st.selIds = st.items.filter((x) => x.visible !== false && !x.locked).map((x) => x.id)
        if (st.selIds.length) st.selId = st.selIds[0]
        renderList()
        recomputeAndDraw()
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.selAnnoId) {
        e.preventDefault()
        st.annotations = st.annotations.filter((x) => x.id !== st.selAnnoId)
        st.selAnnoId = null
        pushHistory()
        recomputeAndDraw()
        return
      }
      if (e.code === 'Space' && !st.spacePanning) {
        e.preventDefault()
        st.spacePanning = true
        updateToolPropsUI()
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && low === 'c') {
        e.preventDefault()
        st.canvasCrop ? cancelCanvasCrop() : startCanvasCrop()
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '?') {
        e.preventDefault()
        $('cKeysModal')?.classList.toggle('hidden')
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && TOOL_KEYS[low]) {
        st.tool = TOOL_KEYS[low]
        updateToolPropsUI()
        recomputeAndDraw()
        return
      }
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
          const targets = st.selIds.length > 1 ? st.selIds : [it.id]
          for (const tid of targets) {
            const t = st.items.find((x) => x.id === tid)
            if (t && !t.locked) {
              t.fx = Math.round((t.fx || 0) + dx)
              t.fy = Math.round((t.fy || 0) + dy)
            }
          }
          pushHistory()
          recomputeAndDraw()
        }
      }
    })
    // Studio 2.0 新增控件事件绑定
    if ($('cTopCopy')) $('cTopCopy').onclick = exportCopy
    if ($('cTopExport')) $('cTopExport').onclick = exportSave
    if ($('cExportSliceZip')) $('cExportSliceZip').onclick = exportSlicedZip
    if ($('cSliceMode')) {
      $('cSliceMode').onchange = () => {
        st.sliceMode = $('cSliceMode').value
        syncControls()
        updateExportInfo()
      }
    }
    if ($('cSliceMaxH')) {
      $('cSliceMaxH').oninput = () => {
        st.sliceMaxH = Math.max(400, Math.min(8000, Number($('cSliceMaxH').value) || 1600))
        updateExportInfo()
      }
    }
    document.querySelectorAll('#cMockupStyles button').forEach((b) => {
      b.onclick = () => {
        st.mockupStyle = b.dataset.mockup || 'none'
        if (st.mockupStyle !== 'none' && st.bgType === 'solid' && st.bg === '#ffffff') {
          st.bgType = 'gradient'
          st.bgGrad1 = '#667eea'
          st.bgGrad2 = '#c084fc'
          st.bgGradAngle = 135
        }
        savePrefs()
        pushHistory()
        syncControls()
        recomputeAndDraw()
      }
    })
    if ($('cMockupShadow')) {
      $('cMockupShadow').oninput = () => {
        st.mockupShadow = Number($('cMockupShadow').value) || 0
        $('cMockupShadowVal').textContent = `${st.mockupShadow}%`
        savePrefs()
        recomputeAndDraw()
      }
    }
    if ($('cMockupBorder')) {
      $('cMockupBorder').onchange = () => {
        st.mockupBorder = $('cMockupBorder').checked
        savePrefs()
        recomputeAndDraw()
      }
    }
    if ($('cSmartGuides')) {
      $('cSmartGuides').onchange = () => {
        st.smartGuides = $('cSmartGuides').checked
        savePrefs()
        recomputeAndDraw()
      }
    }
    if ($('cMockupPad')) {
      $('cMockupPad').oninput = () => {
        st.mockupPadding = Number($('cMockupPad').value) || 0
        $('cMockupPadVal').textContent = `${st.mockupPadding} px`
        savePrefs()
        recomputeAndDraw()
      }
    }
    if ($('cMockupRad')) {
      $('cMockupRad').oninput = () => {
        st.mockupRadius = Number($('cMockupRad').value) || 0
        $('cMockupRadVal').textContent = `${st.mockupRadius} px`
        savePrefs()
        recomputeAndDraw()
      }
    }
    if ($('cMockupTitle')) {
      $('cMockupTitle').oninput = () => {
        st.mockupTitle = $('cMockupTitle').value
        recomputeAndDraw()
      }
    }
    if ($('cLoupeZoom')) {
      $('cLoupeZoom').oninput = () => {
        st.loupeZoom = Number($('cLoupeZoom').value) || 2.2
        $('cLoupeZoomVal').textContent = `${st.loupeZoom.toFixed(1)}×`
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'loupe' || a.type === 'zoomBox')) {
          a.zoom = st.loupeZoom
          if (a.type === 'zoomBox' && a.srcW && a.srcH) {
            a.w = Math.round(a.srcW * st.loupeZoom)
            a.h = Math.round(a.srcH * st.loupeZoom)
          }
          recomputeAndDraw()
        }
      }
    }
    if ($('cSpotDim')) {
      $('cSpotDim').oninput = () => {
        const pct = Number($('cSpotDim').value) || 60
        st.spotDim = pct / 100
        $('cSpotDimVal').textContent = `${pct}%`
        for (const a of st.annotations) {
          if (a.type === 'spotlight') a.dimOpacity = st.spotDim
        }
        recomputeAndDraw()
      }
    }
    document.querySelectorAll('#cTearDirWrap button[data-tdir]').forEach((b) => {
      b.onclick = () => {
        st.tearDir = b.dataset.tdir || 'h'
        updateToolPropsUI()
      }
    })
    document.querySelectorAll('#cTearEdgeWrap button[data-tedge]').forEach((b) => {
      b.onclick = () => {
        st.tearEdge = b.dataset.tedge || 'zigzag'
        updateToolPropsUI()
      }
    })
    if ($('cPolySides')) {
      $('cPolySides').oninput = () => {
        const v = Math.max(3, Math.min(12, Math.round(Number($('cPolySides').value) || 6)))
        st.polySides = v
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'polygon') {
          a.sides = v
          recomputeAndDraw()
        }
      }
      $('cPolySides').onchange = () => { if (st.selAnnoId) pushHistory('调整正多边形边数') }
    }
    document.querySelectorAll('#cKeycapStyleWrap button[data-kstyle]').forEach((b) => {
      b.onclick = () => {
        st.keycapStyle = b.dataset.kstyle || 'dark'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'keycap') {
          a.keycapStyle = st.keycapStyle
          pushHistory('切换快捷键胶囊样式')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    })
    document.querySelectorAll('#cMagicModeWrap button[data-mmode]').forEach((b) => {
      b.onclick = () => {
        st.magicMode = b.dataset.mmode || 'blend'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'magicEraser') {
          a.magicMode = st.magicMode
          pushHistory('切换智能消除模式')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    })
    if ($('cTileWmText')) {
      $('cTileWmText').oninput = () => {
        st.tileWmText = $('cTileWmText').value || '仅供内部评审'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'tileWatermark') {
          a.text = st.tileWmText
          recomputeAndDraw()
        }
      }
      $('cTileWmText').onchange = () => { if (st.selAnnoId) pushHistory('修改局部水印文字') }
    }
    if ($('cTileWmAngle')) {
      $('cTileWmAngle').oninput = () => {
        const v = Math.max(-90, Math.min(90, Math.round(Number($('cTileWmAngle').value) || -28)))
        st.tileWmAngle = v
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'tileWatermark') {
          a.angle = v
          recomputeAndDraw()
        }
      }
      $('cTileWmAngle').onchange = () => { if (st.selAnnoId) pushHistory('调整局部水印角度') }
    }
    document.querySelectorAll('#cSmartOutWrap button[data-smout]').forEach((b) => {
      b.onclick = () => {
        st.smartOutMode = b.dataset.smout || 'rect'
        updateToolPropsUI()
      }
    })
    if ($('cCalloutLink')) {
      $('cCalloutLink').onchange = () => {
        st.calloutLinkTail = $('cCalloutLink').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'callout' || a.type === 'colorSwatch')) {
          a.linkTail = st.calloutLinkTail
          pushHistory(st.calloutLinkTail ? '开启引线端点联动' : '关闭引线端点联动')
        }
        updateToolPropsUI()
      }
    }
    if ($('cKeycapFlat')) {
      $('cKeycapFlat').onchange = () => {
        st.keycapFlat = $('cKeycapFlat').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'keycap') {
          a.keycapFlat = st.keycapFlat
          pushHistory(st.keycapFlat ? '切换扁平键帽' : '切换立体键帽')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    }
    if ($('cMagicFeather')) {
      $('cMagicFeather').oninput = () => {
        const v = Math.max(0, Math.min(16, Math.round(Number($('cMagicFeather').value) || 0)))
        st.magicFeather = v
        if ($('cMagicFeatherVal')) $('cMagicFeatherVal').textContent = String(v)
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'magicEraser') {
          a.magicFeather = v
          recomputeAndDraw()
        }
      }
      $('cMagicFeather').onchange = () => { if (st.selAnnoId) pushHistory('调整智能消除羽化') }
    }
    if ($('cTileWmGap')) {
      $('cTileWmGap').oninput = () => {
        const v = Math.max(1.2, Math.min(4.5, Number($('cTileWmGap').value) || 2.4))
        st.tileWmGap = v
        if ($('cTileWmGapVal')) $('cTileWmGapVal').textContent = v.toFixed(1)
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'tileWatermark') {
          a.wmGap = v
          recomputeAndDraw()
        }
      }
      $('cTileWmGap').onchange = () => { if (st.selAnnoId) pushHistory('调整水印平铺间距') }
    }
    document.querySelectorAll('#cSwatchStyleWrap button[data-swstyle]').forEach((b) => {
      b.onclick = () => {
        st.swatchStyle = b.dataset.swstyle || 'card'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'colorSwatch') {
          a.swatchStyle = st.swatchStyle
          pushHistory('切换色卡版式')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    })
    if ($('cSwatchFormat')) {
      $('cSwatchFormat').onchange = () => {
        st.swatchFormat = $('cSwatchFormat').value || 'hex-rgb'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'colorSwatch') {
          a.swatchFormat = st.swatchFormat
          pushHistory('切换色卡色值格式')
          recomputeAndDraw()
        }
      }
    }
    document.querySelectorAll('#cSwatchThemeWrap button[data-swtheme]').forEach((b) => {
      b.onclick = () => {
        st.swatchTheme = b.dataset.swtheme || 'dark'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'colorSwatch') {
          a.swatchTheme = st.swatchTheme
          pushHistory('切换色卡主题')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    })
    if ($('cSwatchLeader')) {
      $('cSwatchLeader').onchange = () => {
        st.swatchLeader = $('cSwatchLeader').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'colorSwatch') {
          a.showLeader = st.swatchLeader
          pushHistory(st.swatchLeader ? '显示色卡引线' : '隐藏色卡引线')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    }
    if ($('cSwatchCopy')) {
      $('cSwatchCopy').onclick = () => {
        const a = st.annotations.find((x) => x.id === st.selAnnoId && x.type === 'colorSwatch')
        const hex = String(a?.sampledHex || a?.color || st.annoColor || '#5B7CFA').toUpperCase()
        const rgb = C.hexToRgb ? C.hexToRgb(hex) : { r: 91, g: 124, b: 250 }
        const fmt = a?.swatchFormat || st.swatchFormat || 'hex-rgb'
        const vals = C.formatColorSwatchValues ? C.formatColorSwatchValues(rgb.r, rgb.g, rgb.b, fmt) : { copyText: hex }
        navigator.clipboard?.writeText?.(vals.copyText || hex).catch(() => {})
        cMsg(`已复制色值：${vals.copyText || hex}`, 'ok')
      }
    }
    if ($('cMeasureUnit')) {
      $('cMeasureUnit').onchange = () => {
        st.measureUnit = $('cMeasureUnit').value || 'px'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'measure') {
          a.measureUnit = st.measureUnit
          pushHistory('切换间距测量单位')
          recomputeAndDraw()
        }
      }
    }
    if ($('cAreaUnit')) {
      $('cAreaUnit').onchange = () => {
        st.areaUnit = $('cAreaUnit').value || 'px-ratio'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'areaMeasure') {
          a.areaUnit = st.areaUnit
          pushHistory('切换面积标尺格式')
          recomputeAndDraw()
        }
      }
    }
    document.querySelectorAll('#cZoomLinkWrap button[data-zlink]').forEach((b) => {
      b.onclick = () => {
        st.zoomLink = b.dataset.zlink || 'tangent'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'zoomBox') {
          a.zoomLink = st.zoomLink
          pushHistory('切换放大框连线样式')
          recomputeAndDraw()
        }
        updateToolPropsUI()
      }
    })
    if ($('cZoomBadge')) {
      $('cZoomBadge').onchange = () => {
        st.zoomBadge = $('cZoomBadge').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'zoomBox' || a.type === 'loupe')) {
          a.showBadge = st.zoomBadge
          pushHistory(st.zoomBadge ? '显示倍率角标' : '隐藏倍率角标')
          recomputeAndDraw()
        }
      }
    }
    if ($('cLoupeCross')) {
      $('cLoupeCross').onchange = () => {
        st.loupeCrosshair = $('cLoupeCross').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'loupe') {
          a.loupeCrosshair = st.loupeCrosshair
          pushHistory(st.loupeCrosshair ? '开启放大镜准星' : '关闭放大镜准星')
          recomputeAndDraw()
        }
      }
    }
    if ($('cSmartTol')) {
      $('cSmartTol').oninput = () => {
        st.smartTol = Math.max(10, Math.min(60, Math.round(Number($('cSmartTol').value) || 26)))
        if ($('cSmartTolVal')) $('cSmartTolVal').textContent = String(st.smartTol)
      }
    }
    if ($('cSmartPad')) {
      $('cSmartPad').oninput = () => {
        st.smartPad = Math.max(0, Math.min(24, Math.round(Number($('cSmartPad').value) || 0)))
        if ($('cSmartPadVal')) $('cSmartPadVal').textContent = String(st.smartPad)
      }
    }
    if ($('cTearAmp')) {
      $('cTearAmp').oninput = () => {
        st.tearAmp = Math.max(4, Math.min(24, Math.round(Number($('cTearAmp').value) || 10)))
        if ($('cTearAmpVal')) $('cTearAmpVal').textContent = String(st.tearAmp)
      }
    }
    if ($('cAnnoBubble')) {
      $('cAnnoBubble').onchange = () => {
        st.annoBubble = $('cAnnoBubble').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'text') {
          a.bubble = st.annoBubble
          pushHistory()
          recomputeAndDraw()
        }
      }
    }
    // 替换当前选中图片
    if ($('cReplaceImg') && $('cReplaceFile')) {
      $('cReplaceImg').onclick = () => $('cReplaceFile').click()
      $('cReplaceFile').onchange = async () => {
        const file = $('cReplaceFile').files?.[0]
        $('cReplaceFile').value = ''
        const it = st.items.find((x) => x.id === st.selId)
        if (!file || !it) return
        try {
          const bmp = await createImageBitmap(file)
          const oldBmp = it.bmp
          const oldThumb = it.thumbUrl
          it.bmp = bmp
          it.w = bmp.width
          it.h = bmp.height
          it.name = file.name || it.name
          it.thumbUrl = URL.createObjectURL(file)
          it.crop = { x: 0, y: 0, w: 1, h: 1 }
          if (oldBmp) try { oldBmp.close() } catch { /* ignore */ }
          if (oldThumb?.startsWith('blob:')) URL.revokeObjectURL(oldThumb)
          pushHistory()
          renderList()
          recomputeAndDraw()
          cMsg(`已替换图片为 ${it.name}`, 'ok')
        } catch {
          cMsg('替换图片失败，请确认文件格式有效', 'err')
        }
      }
    }
    // 保存自定义风格预设
    if ($('cSavePresetBtn')) {
      $('cSavePresetBtn').onclick = () => {
        const name = prompt('输入新风格预设名称：', `我的风格 ${st.userStylePresets.length + 1}`)
        if (!name || !name.trim()) return
        const preset = C.extractStylePreset(st, name)
        st.userStylePresets = [preset, ...(st.userStylePresets || [])].slice(0, 12)
        try {
          ;(globalThis.browser ?? globalThis.chrome)?.storage?.local?.set({ collageStylePresets: st.userStylePresets })
        } catch { /* ignore */ }
        renderStylePresets()
        cMsg(`已保存风格预设「${preset.name}」`, 'ok')
      }
    }
    // 草稿恢复与忽略
    if ($('cDraftRestore')) {
      $('cDraftRestore').onclick = () => {
        const d = st.pendingDraft
        if (!d) return
        if (d.workMode) st.workMode = d.workMode
        if (d.autoMode) st.autoMode = d.autoMode
        if (C.MOCKUP_STYLES.includes(d.mockupStyle)) st.mockupStyle = d.mockupStyle
        if (Number.isFinite(Number(d.mockupPadding))) st.mockupPadding = Number(d.mockupPadding)
        if (Number.isFinite(Number(d.mockupRadius))) st.mockupRadius = Number(d.mockupRadius)
        if (Number.isFinite(Number(d.mockupShadow))) st.mockupShadow = Number(d.mockupShadow)
        if (typeof d.mockupBorder === 'boolean') st.mockupBorder = d.mockupBorder
        if (typeof d.mockupTitle === 'string') st.mockupTitle = d.mockupTitle
        if (d.bgType) st.bgType = d.bgType
        if (d.bg) st.bg = d.bg
        if (d.bgGrad1) st.bgGrad1 = d.bgGrad1
        if (d.bgGrad2) st.bgGrad2 = d.bgGrad2
        if (Number.isFinite(Number(d.bgGradAngle))) st.bgGradAngle = Number(d.bgGradAngle)
        if (Number.isFinite(Number(d.padding))) st.padding = Number(d.padding)
        if (Number.isFinite(Number(d.gap))) st.gap = Number(d.gap)
        if (Number.isFinite(Number(d.radius))) st.radius = Number(d.radius)
        if (typeof d.headerTitle === 'string') st.headerTitle = d.headerTitle
        if (typeof d.headerSub === 'string') st.headerSub = d.headerSub
        if (typeof d.footerText === 'string') st.footerText = d.footerText
        if (Array.isArray(d.annotations)) st.annotations = d.annotations
        if (Number.isFinite(Number(d.badgeNext))) st.badgeNext = Number(d.badgeNext)
        st.pendingDraft = null
        $('cDraftBanner')?.classList.add('hidden')
        pushHistory()
        syncControls()
        renderList()
        recomputeAndDraw()
        cMsg('已恢复上次自动保存的草稿', 'ok')
      }
    }
    if ($('cDraftDiscard')) $('cDraftDiscard').onclick = clearSavedDraft
    // 快捷键速查弹窗
    if ($('cKeysHelpBtn')) $('cKeysHelpBtn').onclick = () => $('cKeysModal')?.classList.remove('hidden')
    if ($('cKeysClose')) $('cKeysClose').onclick = () => $('cKeysModal')?.classList.add('hidden')
    if ($('cKeysModal')) {
      $('cKeysModal').onclick = (ev) => {
        if (ev.target === $('cKeysModal')) $('cKeysModal').classList.add('hidden')
      }
    }
    // Studio 2.1 左侧四合一抽屉、图层筛选、快捷色板与深度标注属性
    document.querySelectorAll('#cLeftTabs button').forEach((b) => {
      b.onclick = () => {
        st.leftTab = b.dataset.ltab || 'layers'
        document.querySelectorAll('#cLeftTabs button').forEach((x) => x.classList.toggle('on', x.dataset.ltab === st.leftTab))
        $('cLPaneLayers')?.classList.toggle('hidden', st.leftTab !== 'layers')
        $('cLPaneAssets')?.classList.toggle('hidden', st.leftTab !== 'assets')
        $('cLPaneStamps')?.classList.toggle('hidden', st.leftTab !== 'stamps')
        $('cLPaneHistory')?.classList.toggle('hidden', st.leftTab !== 'history')
        if (st.leftTab === 'assets') renderPageAssets()
        if (st.leftTab === 'history') renderHistoryList()
      }
    })
    if ($('cAddLocalAsset')) $('cAddLocalAsset').onclick = pickLocal
    document.querySelectorAll('#cLayerFilters button[data-lf]').forEach((b) => {
      b.onclick = () => {
        st.layerFilter = b.dataset.lf || 'all'
        document.querySelectorAll('#cLayerFilters button[data-lf]').forEach((x) => x.classList.toggle('on', x.dataset.lf === st.layerFilter))
        renderList()
      }
    })
    if ($('cToggleAllAnnos')) {
      $('cToggleAllAnnos').onclick = () => {
        if (!st.annotations.length) return
        const anyVis = st.annotations.some((a) => a.visible !== false)
        for (const a of st.annotations) a.visible = !anyVis
        pushHistory(anyVis ? '隐藏全部标注' : '显示全部标注')
        renderList()
        recomputeAndDraw()
      }
    }
    const qColors = ['#fefe33', '#39ff14', '#00f0ff', '#ff2bd6', '#ef4444', '#f59e0b', '#3b82f6', '#ffffff', '#0f172a']
    const qBox = $('cQuickColors')
    if (qBox) {
      qBox.innerHTML = ''
      for (const hex of qColors) {
        const b = document.createElement('button')
        b.type = 'button'
        b.style.background = hex
        b.title = hex
        b.onclick = () => {
          st.annoColor = hex
          if ($('cAnnoColor')) $('cAnnoColor').value = hex
          const a = st.annotations.find((x) => x.id === st.selAnnoId)
          if (a) {
            a.color = hex
            pushHistory('修改标注颜色')
            recomputeAndDraw()
          }
        }
        qBox.append(b)
      }
    }
    if ($('cAnnoFillOn')) {
      $('cAnnoFillOn').onchange = () => {
        st.annoFillOn = $('cAnnoFillOn').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'parallelogram', 'polygon', 'star', 'cloud', 'bubble'].includes(a.type) || (['pen', 'polyline', 'blueprint', 'brush'].includes(a.type) && a.closed))) {
          a.fill = st.annoFillOn ? st.annoFill : 'none'
          pushHistory('切换图形填充')
          recomputeAndDraw()
        }
      }
    }
    if ($('cAnnoFill')) {
      $('cAnnoFill').oninput = () => {
        st.annoFill = $('cAnnoFill').value
        st.annoFillOn = true
        if ($('cAnnoFillOn')) $('cAnnoFillOn').checked = true
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (['rect', 'roundRect', 'ellipse', 'triangle', 'star', 'cloud', 'bubble'].includes(a.type) || (['pen', 'polyline', 'blueprint', 'brush'].includes(a.type) && a.closed))) {
          a.fill = st.annoFill
          recomputeAndDraw()
        }
      }
    }
    // 10 种端点可视化下拉菜单
    const epMenu = $('cEndpointMenu')
    if (epMenu && Array.isArray(C.LINE_ENDPOINTS)) {
      epMenu.innerHTML = ''
      for (const ep of C.LINE_ENDPOINTS) {
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.ep = ep.id
        b.title = ep.label
        b.innerHTML = `${endpointSvgHtml(ep.id)}<span>${ep.label}</span>`
        b.onclick = (e) => {
          e.stopPropagation()
          st.annoEndpoint = ep.id
          const a = st.annotations.find((x) => x.id === st.selAnnoId)
          const targetTool = st.tool !== 'select' && st.tool !== 'hand' ? st.tool : a?.type
          if (targetTool && st.toolEndpoints) st.toolEndpoints[targetTool] = ep.id
          $('cEndpointDd')?.classList.remove('open')
          if (a) {
            a.endpoint = ep.id
            pushHistory('修改端点样式')
          }
          updateToolPropsUI()
          recomputeAndDraw()
        }
        b.className = 'st-vis-dd-item'
        epMenu.append(b)
      }
    }
    if ($('cEndpointBtn')) {
      $('cEndpointBtn').onclick = (e) => {
        e.stopPropagation()
        $('cDashDd')?.classList.remove('open')
        $('cEndpointDd')?.classList.toggle('open')
      }
    }
    // 5 种线型可视化下拉菜单
    const dashMenu = $('cDashMenu')
    if (dashMenu && Array.isArray(C.LINE_DASHES)) {
      dashMenu.innerHTML = ''
      for (const ds of C.LINE_DASHES) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'st-vis-dd-item'
        b.dataset.dash = ds.id
        b.title = ds.label
        b.innerHTML = `${dashSvgHtml(ds.id)}<span>${ds.label}</span>`
        b.onclick = (e) => {
          e.stopPropagation()
          st.annoDash = ds.id
          $('cDashDd')?.classList.remove('open')
          const a = st.annotations.find((x) => x.id === st.selAnnoId)
          if (a) {
            a.dash = ds.id
            pushHistory('修改标注线型')
          }
          updateToolPropsUI()
          recomputeAndDraw()
        }
        dashMenu.append(b)
      }
    }
    if ($('cDashBtn')) {
      $('cDashBtn').onclick = (e) => {
        e.stopPropagation()
        $('cEndpointDd')?.classList.remove('open')
        $('cDashDd')?.classList.toggle('open')
      }
    }
    // 6 种括号样式
    document.querySelectorAll('#cBraceKindWrap button[data-bkind]').forEach((b) => {
      b.onclick = () => {
        st.braceKind = b.dataset.bkind || '{'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'brace') {
          a.braceKind = st.braceKind
          pushHistory('切换括号样式')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    // 线形荧光笔笔头（扁平 / 圆形）
    document.querySelectorAll('#cHiCapWrap button[data-hicap]').forEach((b) => {
      b.onclick = () => {
        st.hiCap = b.dataset.hicap || 'butt'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'highlighter') {
          a.cap = st.hiCap
          pushHistory('切换荧光笔笔头')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    // 区域荧光笔形状（矩形 / 圆形）
    document.querySelectorAll('#cAreaHiShapeWrap button[data-ahshape]').forEach((b) => {
      b.onclick = () => {
        const shapeVal = b.dataset.ahshape || 'rect'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        const effT = st.tool !== 'select' && st.tool !== 'hand' ? st.tool : a?.type
        if (effT === 'spotlight') st.spotShape = shapeVal
        else if (effT === 'obfuscateOut') st.obfShape = shapeVal
        else if (effT === 'loupe') st.loupeShape = shapeVal
        else st.areaHiShape = shapeVal
        if (a && ['areaHighlighter', 'spotlight', 'obfuscateOut', 'loupe'].includes(a.type)) {
          a.shape = shapeVal
          pushHistory('切换选区形状')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    // 文字气泡形状（矩形 / 椭圆）
    document.querySelectorAll('#cBubbleShapeWrap button[data-bshape]').forEach((b) => {
      b.onclick = () => {
        st.bubbleShape = b.dataset.bshape || 'rect'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'bubble') {
          a.shape = st.bubbleShape
          pushHistory('切换气泡形状')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    // 画布抠图原位挖空模式
    document.querySelectorAll('#cCutoutModeWrap button[data-cmode]').forEach((b) => {
      b.onclick = () => {
        st.cutoutMode = b.dataset.cmode || 'cut'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'cutout') {
          a.holeFill = st.cutoutMode
          pushHistory('切换抠图原位模式')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    })
    // 封闭形状圆角
    if ($('cAnnoRadius')) {
      $('cAnnoRadius').oninput = () => {
        st.annoRadius = Number($('cAnnoRadius').value) || 0
        if ($('cAnnoRadiusVal')) $('cAnnoRadiusVal').textContent = String(st.annoRadius)
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a) {
          a.radius = st.annoRadius
          recomputeAndDraw()
        }
      }
    }
    // 自由画笔 / 折线 / 荧光笔平滑开关
    if ($('cAnnoSmooth')) {
      $('cAnnoSmooth').onchange = () => {
        const checked = $('cAnnoSmooth').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        const effT = st.tool !== 'select' && st.tool !== 'hand' ? st.tool : a?.type
        if (effT === 'polyline' || effT === 'blueprint') st.polySmooth = checked
        else st.annoSmooth = checked
        if (a) {
          a.smooth = checked
          pushHistory('切换曲线平滑')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    }
    if ($('cAnnoSmoothLevel')) {
      $('cAnnoSmoothLevel').oninput = () => {
        const v = Math.max(10, Math.min(100, Number($('cAnnoSmoothLevel').value) || 55))
        st.annoSmoothLevel = v
        if ($('cAnnoSmoothLevelVal')) $('cAnnoSmoothLevelVal').textContent = `${v}%`
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a) {
          a.smoothLevel = v
          recomputeAndDraw()
        }
      }
      $('cAnnoSmoothLevel').onchange = () => {
        if (st.selAnnoId) pushHistory('调整平滑强度')
      }
    }
    if ($('cAnnoClosed')) {
      $('cAnnoClosed').onchange = () => {
        st.annoClosed = $('cAnnoClosed').checked
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && ['polyline', 'blueprint', 'pen', 'brush'].includes(a.type)) {
          a.closed = st.annoClosed
          if (a.closed && (!a.fill || a.fill === 'none') && st.annoFillOn) a.fill = st.annoFill
          pushHistory(a.closed ? '闭合路径' : '取消闭合路径')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    }
    if ($('cAnnoTextColor')) {
      $('cAnnoTextColor').oninput = () => {
        const tc = $('cAnnoTextColor').value
        st.annoTextColor = tc
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'text' || a.type === 'callout' || a.type === 'bubble' || a.type === 'badge' || a.type === 'keycap' || a.type === 'colorSwatch')) {
          a.textColor = tc
          if (a.type === 'text') a.color = tc
          recomputeAndDraw()
        }
      }
      $('cAnnoTextColor').onchange = () => {
        if (st.selAnnoId) pushHistory('修改文字颜色')
      }
    }
    if ($('cAnnoBoldBtn')) {
      $('cAnnoBoldBtn').onclick = () => {
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        const nextBold = a ? a.bold === false : st.annoBold === false
        st.annoBold = nextBold
        if (a && (a.type === 'text' || a.type === 'callout' || a.type === 'bubble' || a.type === 'badge' || a.type === 'keycap' || a.type === 'tileWatermark')) {
          a.bold = nextBold
          if (a.type === 'text' || a.type === 'callout') { delete a.w; delete a.h }
          pushHistory(nextBold ? '文字加粗' : '取消文字加粗')
        }
        updateToolPropsUI()
        recomputeAndDraw()
      }
    }
    if ($('cBadgeNext')) {
      $('cBadgeNext').oninput = () => {
        const v = Math.max(0, Math.min(9999, Math.round(Number($('cBadgeNext').value) || 0)))
        st.badgeNext = v
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'badge') {
          a.num = v
          recomputeAndDraw()
        }
      }
      $('cBadgeNext').onchange = () => {
        if (st.selAnnoId) pushHistory('修改序号值')
      }
    }
    document.querySelectorAll('#cBadgeDirWrap button[data-bdir]').forEach((b) => {
      b.onclick = () => {
        st.badgeStep = Number(b.dataset.bdir) === -1 ? -1 : 1
        updateToolPropsUI()
      }
    })
    if ($('cBadgeReset')) {
      $('cBadgeReset').onclick = () => {
        st.badgeNext = 0
        if ($('cBadgeNext')) $('cBadgeNext').value = '0'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'badge') {
          a.num = 0
          pushHistory('序号归零')
          recomputeAndDraw()
        } else {
          cMsg('序号计数器已归零（下一个将从 0 开始）', 'ok')
        }
      }
    }
    // 文字 / 气泡行距
    if ($('cLineHeight')) {
      $('cLineHeight').oninput = () => {
        st.lineHeight = Number($('cLineHeight').value) || 1.4
        if ($('cLineHeightVal')) $('cLineHeightVal').textContent = st.lineHeight.toFixed(1)
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && (a.type === 'text' || a.type === 'callout' || a.type === 'bubble')) {
          a.lineHeight = st.lineHeight
          recomputeAndDraw()
        }
      }
    }
    // 画布就地浮窗文字编辑器绑定
    if ($('cIteOk')) $('cIteOk').onclick = commitInlineTextEditor
    if ($('cIteCancel')) $('cIteCancel').onclick = closeInlineTextEditor
    if ($('cIteBold')) {
      $('cIteBold').onclick = () => {
        $('cIteBold').classList.toggle('on')
        if ($('cIteInput')) $('cIteInput').style.fontWeight = $('cIteBold').classList.contains('on') ? '700' : '400'
      }
    }
    if ($('cIteColor')) {
      $('cIteColor').oninput = () => {
        if ($('cIteInput')) $('cIteInput').style.color = $('cIteColor').value
      }
    }
    if ($('cIteSize')) {
      $('cIteSize').oninput = () => {
        const v = Number($('cIteSize').value) || 28
        if ($('cIteInput')) $('cIteInput').style.fontSize = `${Math.max(13, Math.min(28, Math.round(v * 0.6)))}px`
      }
    }
    if ($('cIteLh')) {
      $('cIteLh').oninput = () => {
        if ($('cIteInput')) $('cIteInput').style.lineHeight = $('cIteLh').value || '1.4'
      }
    }
    if ($('cIteInput')) {
      $('cIteInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          commitInlineTextEditor()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          closeInlineTextEditor()
        }
      })
    }
    if ($('cBpRoute')) {
      $('cBpRoute').onchange = () => {
        st.bpRoute = $('cBpRoute').value || 'ortho'
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'blueprint') {
          a.route = st.bpRoute
          pushHistory('切换蓝图路由模式')
          recomputeAndDraw()
        }
      }
    }
    const mutateSelAnno = (label, fn) => {
      const a = st.annotations.find((x) => x.id === st.selAnnoId && !x.locked)
      if (!a) return
      fn(a)
      pushHistory(label)
      recomputeAndDraw()
    }
    if ($('cAnnoRotL')) {
      $('cAnnoRotL').onclick = () =>
        mutateSelAnno('逆时针旋转标注', (a) => {
          let r = (Number(a.rot) || 0) - 90
          while (r < -180) r += 360
          a.rot = r
        })
    }
    if ($('cAnnoRotR')) {
      $('cAnnoRotR').onclick = () =>
        mutateSelAnno('顺时针旋转标注', (a) => {
          let r = (Number(a.rot) || 0) + 90
          while (r > 180) r -= 360
          a.rot = r
        })
    }
    if ($('cAnnoRotVal')) {
      $('cAnnoRotVal').onchange = () =>
        mutateSelAnno('旋转标注', (a) => {
          const v = Math.max(-180, Math.min(180, Math.round(Number($('cAnnoRotVal').value) || 0)))
          a.rot = v
        })
    }
    if ($('cAnnoFlipX')) {
      $('cAnnoFlipX').onclick = () =>
        mutateSelAnno('水平镜像标注', (a) => {
          a.flipX = !a.flipX
        })
    }
    if ($('cAnnoFlipY')) {
      $('cAnnoFlipY').onclick = () =>
        mutateSelAnno('垂直镜像标注', (a) => {
          a.flipY = !a.flipY
        })
    }
    if ($('cAnnoDup')) {
      $('cAnnoDup').onclick = () => {
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (!a) return
        const clone = JSON.parse(JSON.stringify(a))
        clone.id = `anno_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        shiftAnnotation(clone, 24, 24)
        st.annotations.push(clone)
        st.selAnnoId = clone.id
        pushHistory('复制标注')
        renderList()
        recomputeAndDraw()
      }
    }
    if ($('cAnnoOpacity')) {
      $('cAnnoOpacity').oninput = () => {
        st.annoOpacity = Number($('cAnnoOpacity').value) || 100
        if ($('cAnnoOpacityVal')) $('cAnnoOpacityVal').textContent = `${st.annoOpacity}%`
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a) {
          a.opacity = st.annoOpacity / 100
          recomputeAndDraw()
        }
      }
    }
    if ($('cBadgeStyle')) {
      $('cBadgeStyle').onchange = () => {
        st.badgeStyle = $('cBadgeStyle').value
        const a = st.annotations.find((x) => x.id === st.selAnnoId)
        if (a && a.type === 'badge') {
          a.badgeStyle = st.badgeStyle
          pushHistory('修改序号样式')
          recomputeAndDraw()
        }
      }
    }
    cv.addEventListener('pointerleave', () => {
      $('cEyePreview')?.classList.add('hidden')
      let dirty = false
      if (st.hoverPenHandle) { st.hoverPenHandle = null; dirty = true }
      if (st.measureSnapPt) { st.measureSnapPt = null; st.guides = []; dirty = true }
      if (dirty) scheduleDraw()
    })

    renderStylePresets()
    renderVectorStamps()
    renderHistoryList()
  }

  bindEvents()
  globalThis.ccCollageUI = { open: openCollage, close: closeCollage }

  // 直接从扩展入口打开拼图工作台或截图编辑：无定时器竞态，确保立即进入拼图工作台
  try {
    const qs = new URLSearchParams(location.search)
    if (qs.get('collage') === '1') {
      document.title = '清影 · 拼图工作台'
      openCollage([], { title: '本地拼图', standalone: true })
    } else if (qs.get('shot')) {
      const key = qs.get('shot')
      const extApi = globalThis.browser ?? globalThis.chrome
      const store = extApi?.storage?.session || extApi?.storage?.local
      store?.get(key).then((res) => {
        const got = res?.[key]
        if (!got || !got.dataUrl) {
          cMsg('截图数据已过期，请重新截图', 'err')
          openCollage([], { title: '网页截图', standalone: true })
          return
        }
        document.title = `截图编辑 - ${got.title || '网页截图'}`
        openCollage(
          [{ kind: 'image', url: got.dataUrl, name: got.name || 'screenshot', w: got.w || 0, h: got.h || 0 }],
          { page: got.url || '', title: got.title || '网页截图', standalone: true },
        )
      }).catch(() => {
        openCollage([], { title: '网页截图', standalone: true })
      })
    }
  } catch { /* ignore */ }
})()
