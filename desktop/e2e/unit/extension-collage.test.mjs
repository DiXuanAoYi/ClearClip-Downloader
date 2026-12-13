// 页面媒体总览拼图工作台的纯排版逻辑测试。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../extension')
const ctx = vm.createContext({ Math, Number, Object, Array, String, JSON })
vm.runInContext(fs.readFileSync(path.join(dir, 'collage-logic.js'), 'utf8'), ctx, { filename: 'collage-logic.js' })
const C = vm.runInContext('globalThis.ccCollage', ctx)
const plain = (v) => JSON.parse(JSON.stringify(v))

const imgs = [
  { id: 'a', w: 1000, h: 500, rot: 0 },
  { id: 'b', w: 600, h: 900, rot: 0 },
  { id: 'c', w: 800, h: 800, rot: 0 },
]

// ---- 旋转有效尺寸
{
  assert.deepEqual(plain(C.effectiveSize(1000, 500, 0)), { w: 1000, h: 500 })
  assert.deepEqual(plain(C.effectiveSize(1000, 500, 90)), { w: 500, h: 1000 })
  assert.deepEqual(plain(C.effectiveSize(1000, 500, 270)), { w: 500, h: 1000 })
  assert.deepEqual(plain(C.effectiveSize(1000, 500, 180)), { w: 1000, h: 500 })
}

// ---- 竖向长图（等宽）
{
  const r = C.computeLayout(imgs, { mode: 'vertical', widthBase: 'custom', targetWidth: 1000, padding: 10, gap: 20 })
  assert.equal(r.canvasW, 1020)
  assert.equal(r.boxes.length, 3)
  assert.equal(r.boxes[0].h, 500)
  assert.equal(r.boxes[1].h, 1500)
  assert.equal(r.boxes[2].h, 1000)
  assert.equal(r.canvasH, 10 + 500 + 20 + 1500 + 20 + 1000 + 10)
}

// ---- 横向长图（等高）
{
  const r = C.computeLayout(imgs, { mode: 'horizontal', heightBase: 'min', padding: 0, gap: 10 })
  assert.equal(r.canvasH, 500)
  assert.equal(r.boxes[0].w, 1000)
  assert.equal(r.boxes[1].w, 333)
  assert.equal(r.boxes[2].w, 500)
  assert.equal(r.canvasW, 1000 + 10 + 333 + 10 + 500)
}

// ---- 规整宫格
{
  const r = C.computeLayout(imgs, { mode: 'grid', cols: 2, targetWidth: 1030, padding: 10, gap: 10, cellRatio: '1:1', fit: 'cover' })
  assert.equal(r.boxes[0].w, 500)
  assert.equal(r.boxes[0].h, 500)
  assert.equal(r.boxes[1].x, 520)
  assert.equal(r.boxes[2].y, 520)
  assert.equal(r.boxes[0].fit, 'cover')
}

// ---- 智能砖墙（Justified）
{
  const r = C.computeLayout(imgs, { mode: 'justified', targetWidth: 1020, padding: 10, gap: 10, rowHeight: 300, lastRow: 'justify' })
  assert.equal(r.canvasW, 1020)
  assert.equal(r.boxes.length, 3)
  // 第一行最右端对齐到 canvasW - padding
  const row0 = r.boxes.filter((b) => b.y === 10)
  const last0 = row0[row0.length - 1]
  assert.equal(last0.x + last0.w, 1010)
}

// ---- 画布安全上限与分页切片
{
  assert.equal(C.checkLimits(2000, 3000).ok, true)
  const lim = C.checkLimits(1000, 20000)
  assert.equal(lim.ok, false)
  assert.ok(lim.scale < 1)

  const tall = C.computeLayout(
    Array.from({ length: 10 }, (_, i) => ({ id: String(i), w: 1000, h: 1500, rot: 0 })),
    { mode: 'vertical', widthBase: 'custom', targetWidth: 1000, padding: 0, gap: 0 },
  )
  const pages = C.sliceVerticalPages(tall, 5000)
  assert.ok(pages.length >= 3)
  // 每页切线尽量对齐到图片边界（1500 的倍数）
  assert.equal(pages[0].h % 1500, 0)
  assert.equal(pages.reduce((s, p) => s + p.h, 0), tall.canvasH)
}

// ---- 自由画布磁吸对齐
{
  const s = C.snapBox({ id: 'a', x: 103, y: 205, w: 200, h: 100 }, [{ id: 'b', x: 100, y: 50, w: 200, h: 100 }], 1000, 1000, 8)
  assert.equal(s.x, 100)
  assert.ok(s.guides.some((g) => g.axis === 'x' && g.pos === 100))
}

// ---- 焦点绘制计算
{
  const cov = C.imageDrawRect(1000, 500, 400, 400, 'cover', 1, 0, 0)
  assert.equal(cov.dw, 800)
  assert.equal(cov.dh, 400)
  assert.equal(cov.dx, -200)
  const covLeft = C.imageDrawRect(1000, 500, 400, 400, 'cover', 1, 1, 0)
  assert.equal(covLeft.dx, 0)
}

// ---- 原始尺寸自适应、倍率缩放与智能推荐排版
{
  const items = [
    { id: '1', w: 600, h: 400 },
    { id: '2', w: 1200, h: 800 },
  ]
  const orig = C.computeLayout(items, { mode: 'vertical', widthBase: 'original', padding: 10, gap: 10 })
  assert.equal(orig.canvasW, 1220)
  assert.equal(orig.boxes[0].w, 600)
  assert.equal(orig.boxes[0].x, 310) // 居中不拉伸
  assert.equal(orig.boxes[1].w, 1200)

  const half = C.computeLayout(items, { mode: 'vertical', widthBase: 'original', padding: 10, gap: 10, scale: 0.5 })
  assert.equal(half.canvasW, 610)
  assert.equal(half.boxes[1].w, 600)

  const gAuto = C.computeLayout(
    [
      { id: '1', w: 800, h: 800 },
      { id: '2', w: 800, h: 800 },
      { id: '3', w: 800, h: 800 },
      { id: '4', w: 800, h: 800 },
    ],
    { mode: 'grid', sizeMode: 'auto', cols: 2, padding: 10, gap: 10 },
  )
  assert.equal(gAuto.canvasW, 1630)
  assert.equal(C.recommendLayout([{ w: 500, h: 900 }, { w: 500, h: 900 }]).mode, 'horizontal')
  assert.equal(C.recommendLayout([{ w: 600, h: 600 }, { w: 600, h: 600 }, { w: 600, h: 600 }, { w: 600, h: 600 }]).mode, 'grid')
}

// ---- 方向约束移动（左右 / 上下 / 自定义角度 / Shift 45° 吸附）
{
  const h = C.constrainMove(120, 45, 'horizontal')
  assert.equal(h.dx, 120)
  assert.equal(h.dy, 0)

  const v = C.constrainMove(120, -60, 'vertical')
  assert.equal(v.dx, 0)
  assert.equal(v.dy, -60)

  // 45° 斜线投影：(100, 100) 沿 45° 投影仍为 (100, 100)
  const a45 = C.constrainMove(100, 100, 'angle', 45)
  assert.ok(Math.abs(a45.dx - 100) < 0.01)
  assert.ok(Math.abs(a45.dy - 100) < 0.01)
  // (100, 0) 沿 45° 投影应为 (50, 50)
  const a45p = C.constrainMove(100, 0, 'angle', 45)
  assert.ok(Math.abs(a45p.dx - 50) < 0.01)
  assert.ok(Math.abs(a45p.dy - 50) < 0.01)

  // 负角度 -45°：dx 与 dy 符号相反且绝对值相等
  const an45 = C.constrainMove(80, -60, 'angle', -45)
  assert.ok(Math.abs(an45.dx + an45.dy) < 0.01)

  // Shift 45° 吸附
  const s0 = C.snapAngle45(100, 10)
  assert.equal(s0.angleDeg, 0)
  assert.equal(Math.round(s0.dy), 0)
  const s90 = C.snapAngle45(8, 100)
  assert.equal(s90.angleDeg, 90)
  assert.equal(Math.round(s90.dx), 0)

  // snapBox 轴锁定：allowY=false 时绝不修改 y
  const sy = C.snapBox({ id: 'a', x: 103, y: 52, w: 200, h: 100 }, [{ id: 'b', x: 100, y: 50, w: 200, h: 100 }], 1000, 1000, 8, { allowX: true, allowY: false })
  assert.equal(sy.x, 100)
  assert.equal(sy.y, 52)
}

// ---- 画布适应内容检查（溢出 / 多余留白 / 贴合转换）
{
  // 超出画布下边和右边
  const over = C.inspectCanvasFit(
    {
      canvasW: 1000,
      canvasH: 800,
      boxes: [
        { id: '1', x: -20, y: 10, w: 500, h: 400 },
        { id: '2', x: 600, y: 500, w: 500, h: 400 },
      ],
    },
    16,
  )
  assert.equal(over.hasOverflow, true)
  assert.equal(over.needsFit, true)
  assert.equal(over.overflow.left, 20)
  assert.equal(over.overflow.right, 100)
  assert.equal(over.overflow.bottom, 100)
  assert.equal(over.idealW, 1120 + 32)
  assert.equal(over.idealH, 890 + 32)
  const fitted = C.fitLayoutToContent(
    {
      canvasW: 1000,
      canvasH: 800,
      boxes: [
        { id: '1', x: -20, y: 10, w: 500, h: 400 },
        { id: '2', x: 600, y: 500, w: 500, h: 400 },
      ],
    },
    16,
  )
  assert.equal(fitted.canvasW, 1152)
  assert.equal(fitted.canvasH, 922)
  assert.equal(fitted.boxes[0].x, 16)
  assert.equal(fitted.boxes[0].y, 16)
  assert.equal(C.inspectCanvasFit(fitted, 16).needsFit, false)

  // 画布底部留白过多（上移遮挡后的常见情况）
  const blank = C.inspectCanvasFit(
    {
      canvasW: 1000,
      canvasH: 2000,
      boxes: [
        { id: '1', x: 16, y: 16, w: 968, h: 600 },
        { id: '2', x: 16, y: 500, w: 968, h: 600 },
      ],
    },
    16,
  )
  assert.equal(blank.hasOverflow, false)
  assert.equal(blank.extraBlank, true)
  assert.equal(blank.needsFit, true)
  assert.equal(blank.idealH, 1084 + 32)
}

// ---- 图片裁切与画布裁切矩形约束 + 隐藏图层过滤
{
  const src = C.croppedSourceRect(1000, 800, { x: 0.1, y: 0.25, w: 0.5, h: 0.5 })
  assert.deepEqual(plain(src), { sx: 100, sy: 200, sw: 500, sh: 400 })
  assert.equal(C.isCropped({ x: 0, y: 0, w: 1, h: 1 }), false)
  assert.equal(C.isCropped({ x: 0.1, y: 0, w: 0.9, h: 1 }), true)
  assert.deepEqual(plain(C.effectiveSize(1000, 800, 90, { x: 0, y: 0, w: 0.5, h: 0.5 })), { w: 400, h: 500 })

  const visLayout = C.computeLayout(
    [
      { id: '1', w: 500, h: 500, visible: true },
      { id: '2', w: 500, h: 500, visible: false },
    ],
    { mode: 'vertical', widthBase: 'original', padding: 0, gap: 0 },
  )
  assert.equal(visLayout.boxes.length, 1)
  assert.equal(visLayout.canvasH, 500)

  const clamped = C.clampCropRect({ x: 900, y: 900, w: 500, h: 500 }, 1000, 1000, 20, 1)
  assert.equal(clamped.w, 500)
  assert.equal(clamped.h, 500)
  assert.equal(clamped.x, 500)
  assert.equal(clamped.y, 500)

  // 画布裁切支持向外扩展（负起点 + 超出原画布宽高）
  const outCrop = C.clampCanvasCropRect({ x: -120, y: -80, w: 1400, h: 1200 }, 24, 0)
  assert.deepEqual(plain(outCrop), { x: -120, y: -80, w: 1400, h: 1200 })

  // 锁定比例时以当前中心为基准扩展，允许负坐标
  const outRatio = C.clampCanvasCropRect({ x: 0, y: 0, w: 1000, h: 600 }, 24, 1)
  assert.equal(outRatio.w, 1000)
  assert.equal(outRatio.h, 1000)
  assert.equal(outRatio.x, 0)
  assert.equal(outRatio.y, -200)

  // 工作区自动包住原画布与向外扩展后的裁切框
  const ws = C.cropWorkspaceBounds(1000, 800, { x: -400, y: -200, w: 2000, h: 1400 })
  assert.ok(ws.minX < -400)
  assert.ok(ws.minY < -200)
  assert.ok(ws.minX + ws.width > 1600)
  assert.ok(ws.minY + ws.height > 1200)
}

// ---- 钢笔路径锚点/控制杆与矢量端点命中检测（含旋转与色卡引线）
{
  const penA = {
    id: 'p1',
    type: 'pen',
    nodes: [
      { x: 100, y: 100, inX: 100, inY: 100, outX: 140, outY: 100 },
      { x: 200, y: 150, inX: 192, inY: 150, outX: 208, outY: 150 },
    ],
  }
  // 展开的 out/in 杆优先于锚点命中
  assert.deepEqual(plain(C.hitPenHandle({ x: 140, y: 100 }, penA, 12)), { kind: 'out', idx: 0 })
  assert.deepEqual(plain(C.hitPenHandle({ x: 192, y: 150 }, penA, 12)), { kind: 'in', idx: 1 })
  // 重合的尖角杆不遮挡锚点本身
  assert.deepEqual(plain(C.hitPenHandle({ x: 100, y: 100 }, penA, 12)), { kind: 'node', idx: 0 })
  assert.equal(C.hitPenHandle({ x: 500, y: 500 }, penA, 12), null)

  // 旋转 90° 的钢笔路径逆旋转命中
  const rotPen = {
    id: 'p2',
    type: 'pen',
    rot: 90,
    nodes: [
      { x: 100, y: 100, inX: 100, inY: 100, outX: 100, outY: 100 },
      { x: 200, y: 100, inX: 200, inY: 100, outX: 200, outY: 100 },
    ],
  }
  const rb = C.annotationBounds(rotPen)
  const rcx = rb.x + rb.w / 2
  const rcy = rb.y + rb.h / 2
  const rotNode0 = C.rotatePointAround({ x: 100, y: 100 }, rcx, rcy, 90)
  assert.deepEqual(plain(C.hitPenHandle(rotNode0, rotPen, 12)), { kind: 'node', idx: 0 })

  // 直线/箭头/双向箭头/括弧/曲线箭头起终点命中
  for (const type of ['line', 'arrow', 'doubleArrow', 'brace', 'measure', 'curveArrow']) {
    const la = { id: 'l1', type, x: 50, y: 60, x2: 250, y2: 180, cx: 150, cy: 90 }
    assert.equal(C.hitLineEndpoint({ x: 52, y: 62 }, la, 14), 'start')
    assert.equal(C.hitLineEndpoint({ x: 248, y: 179 }, la, 14), 'end')
    assert.equal(C.hitLineEndpoint({ x: 150, y: 120 }, la, 14), null)
  }

  // 色卡与说明标注引线端点命中
  const swOn = { id: 's1', type: 'colorSwatch', x: 100, y: 100, w: 160, h: 54, tailX: 40, tailY: 80, showLeader: true }
  const swOff = { ...swOn, showLeader: false }
  assert.equal(C.hitCalloutTail({ x: 42, y: 81 }, swOn, 14), true)
  assert.equal(C.hitCalloutTail({ x: 42, y: 81 }, swOff, 14), false)
}

// ---- 对比分屏多分割线精确命中与斜切反算（修复非中间分割线偏移 Bug）
{
  const cmpH = { style: 'split-h', x: 100, y: 50, w: 800, h: 400, splits: [0.25, 0.75] }
  assert.equal(C.hitCompareDivider({ x: 300, y: 200 }, cmpH, 0, 16), 0)
  assert.equal(C.hitCompareDivider({ x: 700, y: 200 }, cmpH, 0, 16), 1)
  assert.equal(C.hitCompareDivider({ x: 500, y: 200 }, cmpH, 0, 16), -1)

  const cmpV = { style: 'split-v', x: 100, y: 50, w: 800, h: 400, splits: [0.3, 0.7] }
  assert.equal(C.hitCompareDivider({ x: 400, y: 170 }, cmpV, 0, 16), 0)
  assert.equal(C.hitCompareDivider({ x: 400, y: 330 }, cmpV, 0, 16), 1)

  const cmpD = { style: 'diagonal', x: 100, y: 50, w: 800, h: 400, splits: [0.25, 0.5, 0.75] }
  const diagTilt = cmpD.h * 0.22
  for (const [idx, sp] of [0.25, 0.5, 0.75].entries()) {
    // 顶部、中部、底部三点均精准命中对应斜线，且反算比例与原 sp 严格一致
    for (const ty of [0, 0.5, 1]) {
      const py = cmpD.y + cmpD.h * ty
      const px = cmpD.x + cmpD.w * sp + diagTilt * (1 - 2 * ty)
      assert.equal(C.hitCompareDivider({ x: px, y: py }, cmpD, 0, 14), idx)
      const inv = C.computeCompareSplitRatio({ x: px, y: py }, cmpD, 0)
      assert.ok(Math.abs(inv - sp) < 1e-6, `diagonal inverse ratio mismatch: ${inv} vs ${sp}`)
    }
  }
}

console.log('extension-collage: ok')
