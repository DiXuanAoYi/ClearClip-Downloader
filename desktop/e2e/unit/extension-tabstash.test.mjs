// 标签收纳（Tab Stash）纯逻辑与多格式导入导出单元测试。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../extension')
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8')

const ctx = vm.createContext({ URL, Date, Math, Set, Map, JSON, Array, Object, Number, String, Boolean })
vm.runInContext(read('tab-stash-logic.js'), ctx, { filename: 'tab-stash-logic.js' })
vm.runInContext(read('tab-stash-io.js'), ctx, { filename: 'tab-stash-io.js' })
const S = vm.runInContext('ccTabStash', ctx)
const IO = vm.runInContext('ccTabStashIO', ctx)

test('旧版 later 数据可无损迁移至内置稍后看/收集箱分类', () => {
  const legacy = [
    { url: 'https://example.com/a', title: '页面 A', icon: 'https://example.com/fav.ico', at: 1700000000000, seen: false },
    { url: 'chrome://settings', title: '系统页应被忽略', at: 1700000001000, seen: false },
    { url: 'https://example.com/b/', title: '页面 B', at: 1700000002000, seen: true },
  ]
  const st = S.normalizeState(null, legacy, 1700000005000)
  assert.equal(st.categories.length, 1)
  assert.equal(st.categories[0].id, S.INBOX_ID)
  assert.equal(st.items.length, 2)
  assert.equal(st.items[0].title, '页面 A')
  assert.equal(st.items[0].catId, S.INBOX_ID)
  assert.equal(st.items[1].seen, true)
  assert.equal(st.items[1].key, 'https://example.com/b')
})

test('filterStashableTabs 正确跳过系统页、固定页与正在播放声音的页面', () => {
  const tabs = [
    { id: 1, url: 'https://github.com/a', pinned: false, audible: false },
    { id: 2, url: 'https://music.example.com', pinned: false, audible: true },
    { id: 3, url: 'https://mail.example.com', pinned: true, audible: false },
    { id: 4, url: 'chrome://extensions', pinned: false, audible: false },
    { id: 5, url: 'https://docs.rs/tokio', pinned: false, audible: false },
  ]
  const r = S.filterStashableTabs(tabs, { skipPinned: true, skipAudible: true })
  assert.equal(r.stashable.length, 2)
  assert.equal(r.skippedPinned, 1)
  assert.equal(r.skippedAudible, 1)
  assert.equal(r.skippedSystem, 1)
})

test('addItems 去重合并保留原有备注与标签并集', () => {
  const now = 1765000000000
  let st = S.normalizeState(null, null, now)
  const r1 = S.addItems(st, [{ url: 'https://tokio.rs/docs/', title: 'Tokio', tags: ['Rust'], note: '重点看异步' }], { now })
  assert.equal(r1.added, 1)
  const r2 = S.addItems(r1.state, [{ url: 'https://tokio.rs/docs#spawning', title: 'Tokio 更新标题', tags: ['性能', 'Rust'] }], { now: now + 1000 })
  assert.equal(r2.added, 0)
  assert.equal(r2.merged, 1)
  assert.equal(r2.state.items.length, 1)
  assert.equal(r2.state.items[0].title, 'Tokio 更新标题')
  assert.equal(r2.state.items[0].note, '重点看异步')
  assert.deepEqual([...r2.state.items[0].tags], ['Rust', '性能'])
})

test('分类管理、按域名归类、积灰筛选与回收站恢复', () => {
  const day = 86400 * 1000
  const now = 1765000000000
  let st = S.normalizeState(null, null, now)
  const cRes = S.addCategory(st, { name: '开发', icon: '💻' }, now)
  st = cRes.state
  st = S.addItems(
    st,
    [
      { url: 'https://github.com/a/1', title: 'Repo 1', createdAt: now - 40 * day },
      { url: 'https://github.com/b/2', title: 'Repo 2', createdAt: now - 2 * day },
      { url: 'https://linear.app/method', title: 'Linear', createdAt: now - 35 * day, catId: cRes.category.id },
    ],
    { now },
  ).state

  // 积灰筛选（>30天）
  const stale = S.queryItems(st, { view: 'stale', now })
  assert.equal(stale.length, 2)

  // 按域名归类
  const grp = S.autoGroupByDomain(st, { minCount: 2, now })
  assert.equal(grp.createdCats, 1)
  assert.equal(grp.moved, 2)
  st = grp.state

  // 删除分类后条目自动回流到收集箱不丢失
  const beforeCount = st.items.length
  st = S.deleteCategory(st, cRes.category.id, now)
  assert.equal(st.items.length, beforeCount)

  // 软删除到回收站再恢复
  const targetId = st.items[0].id
  st = S.deleteItems(st, [targetId], now)
  assert.equal(st.items.length, beforeCount - 1)
  assert.equal(st.trash.length, 1)
  st = S.restoreFromTrash(st, [targetId], now + 1000)
  assert.equal(st.items.length, beforeCount)
  assert.equal(st.trash.length, 0)
})

test('planBatchOpen 超过阈值自动分批节流', () => {
  const list = Array.from({ length: 8 }, (_, i) => ({ url: `https://example.com/${i}`, title: `T${i}` }))
  const plan = S.planBatchOpen(list, { throttleThreshold: 5, throttleBatchSize: 3, throttleDelayMs: 400, openMode: 'group' })
  assert.equal(plan.throttled, true)
  assert.equal(plan.batches.length, 3)
  assert.equal(plan.batches[0].length, 3)
  assert.equal(plan.batches[2].length, 2)
  assert.equal(plan.delayMs, 400)
})

test('Markdown / OneTab / JSON / 书签 HTML 导出与自动识别导入双向无损', () => {
  const now = 1765000000000
  let st = S.normalizeState(null, null, now)
  const { state: s1, category } = S.addCategory(st, { name: '开源资料', icon: '💻' }, now)
  st = S.addItems(
    s1,
    [
      { url: 'https://github.com/k2-fsa/sherpa-onnx', title: 'sherpa-onnx [ASR]', tags: ['ASR', '开源'], note: '离线模型', catId: category.id },
      { url: 'https://tokio.rs/', title: 'Tokio Runtime', tags: ['Rust'], catId: S.INBOX_ID },
    ],
    { now },
  ).state

  // Markdown 导出与解析
  const md = IO.toMarkdown(st, { now })
  assert.equal(IO.detectFormat(md), 'markdown')
  const pMd = IO.parseImport(md)
  assert.equal(pMd.items.length, 2)
  assert.equal(pMd.items[1].note, '离线模型')
  assert.deepEqual([...pMd.items[1].tags], ['ASR', '开源'])

  // OneTab 导出与解析
  const txt = IO.toOneTabText(st.items)
  assert.equal(IO.detectFormat(txt), 'onetab')
  const pTxt = IO.parseImport(txt)
  assert.equal(pTxt.items.length, 2)

  // 书签 HTML 导出与解析
  const html = IO.toBookmarkHtml(st)
  assert.equal(IO.detectFormat(html), 'html')
  const pHtml = IO.parseImport(html)
  assert.equal(pHtml.items.length, 2)

  // JSON 导出与解析
  const json = IO.toJson(st, { now })
  assert.equal(IO.detectFormat(json), 'json')
  const pJson = IO.parseImport(json)
  assert.equal(pJson.items.length, 2)
  assert.equal(pJson.categories.length, 2)

  // 本地目录落盘文件映射
  const files = IO.toFolderFiles(st, now)
  assert.ok(files['index.json'])
  assert.ok(Object.keys(files).some((k) => k.endsWith('.md')))
})

test('options-logic 正确展平 unlockOn 规则并统计 tabStash 存储空间', () => {
  const c2 = vm.createContext({ URL, TextEncoder })
  vm.runInContext(read('options-logic.js'), c2, { filename: 'options-logic.js' })
  const OPT = c2.ccOptions
  const rows = OPT.flattenSiteRules({ off: { floatButton: ['a.com'] }, unlockOn: ['b.com', 'a.com'] }, { sitePresets: { 'b.com': 'voice' } })
  assert.equal(rows.length, 2)
  assert.deepEqual([...rows[0].off], ['floatButton'])
  assert.deepEqual([...rows[0].on], ['unlock'])
  assert.equal(rows[1].audioPreset, 'voice')
  assert.deepEqual([...rows[1].on], ['unlock'])

  const sum = OPT.summarizeStorage({ tabStash: { items: [{ url: 'https://example.com' }] } })
  const bucket = sum.buckets.find((b) => b.id === 'tabStash')
  assert.ok(bucket && bucket.bytes > 0)
})

test('later.js 的 saveLater 在存在 ccTabStash 时同步回写并保留分类信息', async () => {
  const mem = {}
  const api = {
    storage: {
      local: {
        async get(k) {
          if (typeof k === 'string') return { [k]: mem[k] }
          if (Array.isArray(k)) return Object.fromEntries(k.map((x) => [x, mem[x]]))
          return { ...mem }
        },
        async set(obj) {
          Object.assign(mem, obj)
        },
      },
    },
  }
  const c3 = vm.createContext({ URL, Date, Math, Set, Map, JSON, Array, Object, Number, String, Boolean, api })
  vm.runInContext(read('tab-stash-logic.js'), c3, { filename: 'tab-stash-logic.js' })
  vm.runInContext(read('later.js'), c3, { filename: 'later.js' })
  const TS = vm.runInContext('ccTabStash', c3)
  const st0 = TS.addCategory(TS.normalizeState(null, null, 1000), { name: '技术' }, 1000)
  const st1 = TS.addItems(st0.state, [
    { url: 'https://a.example.com', title: 'A', catId: st0.category.id },
    { url: 'https://b.example.com', title: 'B', catId: TS.INBOX_ID },
  ], { now: 2000 }).state
  await TS.saveState(st1)

  // 通过 later.js 读取、更新 A 的备注、删除 B，再 saveLater
  const laterRemove = vm.runInContext('laterRemove', c3)
  const list = await c3.getLater()
  assert.equal(list.length, 2)
  const updated = laterRemove(c3.laterUpdateMeta(list, 'https://a.example.com', { note: '已同步', seen: true }), 'https://b.example.com')
  await c3.saveLater(updated)

  const after = await TS.loadState()
  assert.equal(after.items.length, 1)
  assert.equal(after.items[0].catId, st0.category.id)
  assert.equal(after.items[0].note, '已同步')
  assert.equal(after.items[0].seen, true)
})

test('queryItems 支持 openFilter（all / open / closed）按浏览器已打开标签筛选', () => {
  const now = 1765000000000
  let st = S.normalizeState(null, null, now)
  st = S.addItems(
    st,
    [
      { url: 'https://example.com/open-1/', title: 'Open 1' },
      { url: 'https://example.com/open-2#sec', title: 'Open 2' },
      { url: 'https://example.com/closed-1', title: 'Closed 1' },
    ],
    { now },
  ).state

  const openKeys = new Set([S.canonUrlKey('https://example.com/open-1'), S.canonUrlKey('https://example.com/open-2')])
  assert.equal(S.queryItems(st, { openFilter: 'all', openKeys }).length, 3)
  const opened = S.queryItems(st, { openFilter: 'open', openKeys })
  assert.equal(opened.length, 2)
  assert.deepEqual([...opened.map((x) => x.title).sort()], ['Open 1', 'Open 2'])
  const closed = S.queryItems(st, { openFilter: 'closed', openKeys })
  assert.equal(closed.length, 1)
  assert.equal(closed[0].title, 'Closed 1')
})
