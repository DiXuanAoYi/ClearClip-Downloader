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

console.log('extension-collage: ok')
