// 划词浮窗 × 清影写作共用操作清单：合并、智能排序、内容识别、目标语言取反、占位符替换、敏感拦截与导入校验。
import assert from 'node:assert/strict'
import * as A from '../../src/actions.ts'

// 1. 默认内置一级条常驻项与所有者拍板一致（翻译 / 解释 / 摘要，加上固定按钮 复制 / 写作 = 5 项）
assert.deepEqual(
  A.BUILTIN_ACTIONS.filter((a) => a.pinned).map((a) => a.name),
  ['翻译', '解释', '摘要'],
)

// 2. 合并：内置缺失时自动补全（升级新增内置自动出现），覆盖项与自定义项按 order 排序
{
  const merged = A.mergeActions([
    { id: 'translate', name: '中英翻译', pinned: false, hidden: false, order: 99, output: 'view', kinds: ['foreign'], surfaces: ['selbar', 'write'] },
    { id: 'u_todo', name: '提炼待办', prompt: '提取 {text} 的行动项', pinned: true, order: 5, output: 'view', kinds: ['any'], surfaces: ['selbar', 'write'] },
  ])
  assert.equal(merged.length, A.BUILTIN_ACTIONS.length + 1)
  assert.equal(merged[0].id, 'u_todo')
  assert.equal(merged[0].builtin, false)
  const tr = merged.find((a) => a.id === 'translate')
  assert.ok(tr)
  assert.equal(tr.builtin, true)
  assert.equal(tr.name, '中英翻译')
  assert.equal(tr.pinned, false)
}

// 3. 内容类型识别
assert.equal(A.detectTextKind('export function sum(a: number, b: number) { return a + b; }'), 'code')
assert.equal(A.detectTextKind('为什么 Rust 不需要垃圾回收？'), 'question')
assert.equal(A.detectTextKind('How does Tauri IPC work?'), 'question')
assert.equal(A.detectTextKind('This is a clean English paragraph for translation testing.'), 'foreign')
assert.equal(A.detectTextKind('これは日本語のテスト文章です。'), 'foreign')
assert.equal(A.detectTextKind('这是一段很长的中文文章用于触发智能摘要推荐。'.repeat(4)), 'longzh')
assert.equal(A.detectTextKind('普通中文短句'), 'any')

// 4. 翻译目标语言自动取反
assert.equal(A.autoTargetLang('今天天气真不错，适合出门散步'), 'English')
assert.equal(A.autoTargetLang('Good morning everyone, let us begin.'), '简体中文')
assert.equal(A.autoTargetLang('こんにちは世界'), '简体中文')
assert.equal(A.autoTargetLang('안녕하세요'), '简体中文')

// 5. 按程序过滤 & 智能排序 & 一级条选槽
{
  const list = A.mergeActions([
    { id: 'u_code', name: '写单测', prompt: '写单测', apps: ['code.exe'], kinds: ['code'], surfaces: ['selbar'], order: 200, output: 'view' },
  ])
  const inCode = A.filterAndSortActions(list, { app: 'C:\\Users\\x\\Code.exe', text: 'const add = (a, b) => { return a + b; }', surface: 'selbar' })
  assert.ok(inCode.some((a) => a.id === 'u_code'))
  const top2 = inCode.slice(0, 2).map((a) => a.id)
  assert.ok(top2.includes('explain_code') && top2.includes('u_code'), JSON.stringify(top2))

  const slots = A.pickSelbarSlots(inCode, { app: 'code.exe', text: 'const add = (a, b) => { return a + b; }' })
  assert.ok(slots.primary.some((a) => a.id === 'explain_code' || a.id === 'u_code'))

  const inNotepad = A.filterAndSortActions(list, { app: 'notepad.exe', text: '今天天气不错', surface: 'selbar' })
  assert.ok(!inNotepad.some((a) => a.id === 'u_code'))

  const inWechat = A.filterAndSortActions(list, { app: 'WeChat.exe', text: '周末方便一起吃饭吗？', surface: 'selbar' })
  assert.equal(inWechat[0].id, 'reply')
}

// 6. 占位符替换（单遍，防止 {text} 中的 {app} 被二次展开）
{
  const rendered = A.renderPrompt('来自 {程序名}({app}) 目标 {语言}({lang}) 剪贴板 {剪贴板}：\n{选中文字}', {
    text: '原文包含 {app} 和 {clipboard}',
    app: 'code.exe',
    lang: 'English',
    clipboard: '剪贴板参考',
  })
  assert.ok(rendered.includes('来自 code.exe(code.exe)'))
  assert.ok(rendered.includes('目标 English(English)'))
  assert.ok(rendered.includes('剪贴板 剪贴板参考'))
  assert.ok(rendered.includes('原文包含 {app} 和 {clipboard}'))
}

// 7. 敏感内容检测
assert.ok(A.checkSensitiveText('hello', '银行卡密码输入框'))
assert.ok(A.checkSensitiveText('sk-1234567890abcdefghij123456'))
assert.ok(A.checkSensitiveText('-----BEGIN RSA PRIVATE KEY-----\nabc'))
assert.ok(A.checkSensitiveText('卡号 4532 0151 1283 0366'))
assert.ok(A.checkSensitiveText('password=MySecret123'))
assert.equal(A.checkSensitiveText('普通文章内容，版本 20260412', '正文'), '')

// 8. 导入导出校验
{
  const r1 = A.validateImportJson(JSON.stringify([{ id: 'u_x', name: '转表格', prompt: '转成 Markdown 表格' }]))
  assert.equal(r1.ok, true)
  if (r1.ok) {
    assert.equal(r1.actions.length, 1)
    assert.equal(r1.actions[0].builtin, false)
  }

  const r2 = A.validateImportJson(JSON.stringify({ version: 1, actions: [{ id: 'translate', name: '速译', pinned: true }] }))
  assert.equal(r2.ok, true)
  if (r2.ok) assert.equal(r2.actions[0].builtin, true)

  assert.equal(A.validateImportJson('not json').ok, false)
  assert.equal(A.validateImportJson('[]').ok, false)
}

console.log('selbar-actions: ok')
