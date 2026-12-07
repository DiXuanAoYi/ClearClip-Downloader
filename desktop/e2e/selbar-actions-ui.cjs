// 划词浮窗 × 清影写作共用操作清单：一级条默认 5 项、更多搜索、智能排序、敏感内容拦截、结果卡片增强、操作管理与试一下预览。
const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')
const PORT = Number(process.env.E2E_PORT) || 5199

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) pass++
  else fail++
  console.log(`${cond ? '  ok ' : 'FAIL '} ${name}${cond ? '' : '  ← ' + extra}`)
}

const baseSettings = JSON.parse(fs.readFileSync(path.join(__dirname, 'merge-settings.json'), 'utf8'))

const SELBAR_INIT = (payload, selbarCfg = {}) => `
(() => {
  const cbs = {}; let cbId = 1; let evId = 1; let jobId = 1
  const jobs = {}
  window.__calls = []
  window.__actionRuns = []
  window.__replaced = null
  window.__undone = false
  window.__continued = null
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
  window.__settings = ${JSON.stringify({
    ...baseSettings,
    theme: 'light',
    selbar: { enabled: true, clipboardFallback: true, hotkey: '', offApps: [], replaceEnabled: false, sensitiveGuard: true, actions: [], ...selbarCfg },
  })}
  window.__payload = ${JSON.stringify(payload)}
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'selbar' }, currentWebview: { windowLabel: 'selbar', label: 'selbar' } },
    transformCallback(cb) { const id = cbId++; cbs[id] = cb; return id },
    unregisterCallback(id) { delete cbs[id] },
    convertFileSrc(p) { return p },
    async invoke(cmd, args) {
      window.__calls.push({ cmd, args })
      switch (cmd) {
        case 'plugin:event|listen': return evId++
        case 'plugin:event|unlisten': return null
        case 'get_settings': return window.__settings
        case 'app_info': return { version: '1.16.0', repo: 'DiXuanAoYi/ClearClip-Downloader', os: 'windows' }
        case 'lock_status': return { enabled: false, locked: false, lockedOutSecs: 0 }
        case 'selbar_state': return window.__payload
        case 'selbar_resolve': return window.__payload.rawText || window.__payload.text || ''
        case 'selbar_fit': return null
        case 'selbar_hide': return null
        case 'selbar_replace': window.__replaced = args.text; return '已替换'
        case 'selbar_undo': window.__undone = true; return true
        case 'selbar_continue': window.__continued = args.text; return true
        case 'selbar_excerpt_text': return true
        case 'actions_list': return null
        case 'action_run': {
          const id = jobId++
          window.__actionRuns.push(args.req)
          const mod = args.req.modifier ? '[' + args.req.modifier + '] ' : ''
          jobs[id] = { candidates: [{ text: mod + '结果(' + args.req.actionId + '): ' + args.req.text.slice(0, 30) }] }
          return id
        }
        case 'write_job': return { state: 'done', result: jobs[args.id] }
        case 'write_cancel': return true
        default: throw new Error('unmocked: ' + cmd)
      }
    },
  }
})()
`

const SETTINGS_INIT = () => `
(() => {
  const cbs = {}; let cbId = 1; let evId = 1; let jobId = 1
  const jobs = {}
  window.__savedActions = null
  window.__previewRuns = []
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
  window.__settings = ${JSON.stringify({
    ...baseSettings,
    theme: 'light',
    onboarded: true,
    selbar: { enabled: true, clipboardFallback: true, hotkey: '', offApps: [], replaceEnabled: false, sensitiveGuard: true, actions: [] },
  })}
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback(cb) { const id = cbId++; cbs[id] = cb; return id },
    unregisterCallback(id) { delete cbs[id] },
    convertFileSrc(p) { return p },
    async invoke(cmd, args) {
      switch (cmd) {
        case 'plugin:event|listen': return evId++
        case 'plugin:event|unlisten': return null
        case 'get_settings': return window.__settings
        case 'save_settings': return { settings: args.settings, shortcutError: null }
        case 'app_info': return { version: '1.16.0', repo: 'DiXuanAoYi/ClearClip-Downloader', os: 'windows' }
        case 'lock_status': return { enabled: false, locked: false, lockedOutSecs: 0 }
        case 'list_tasks': return []
        case 'list_accounts': return []
        case 'phone_info': return { enabled: false, port: 0, token: '', devices: [], pending: [] }
        case 'inbox_counts': return { total: 0, unhandled: 0 }
        case 'is_portable': return false
        case 'actions_list': return window.__savedActions
        case 'actions_save': window.__savedActions = args.actions; return args.actions
        case 'actions_export': return JSON.stringify({ version: 1, actions: window.__savedActions || [] }, null, 2)
        case 'actions_import': window.__savedActions = JSON.parse(args.raw).actions || JSON.parse(args.raw); return window.__savedActions
        case 'action_run': {
          const id = jobId++
          window.__previewRuns.push(args.req)
          jobs[id] = { candidates: [{ text: '预览输出：' + args.req.promptOverride.slice(0, 20) }] }
          return id
        }
        case 'write_job': return { state: 'done', result: jobs[args.id] }
        case 'write_cancel': return true
        default: throw new Error('unmocked: ' + cmd)
      }
    },
  }
})()
`

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const errors = []

  // 1. 划词浮窗：默认一级条 5 项（复制 / 翻译 / 解释 / 摘要 / 写作）+ 更多 ▾
  {
    const page = await browser.newPage({ viewport: { width: 720, height: 640 } })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(SELBAR_INIT({ text: '普通中文短句', rawText: '普通中文短句', app: 'notepad.exe', hasText: true, seq: 1, canReplace: true, sensitiveHint: '', autoAction: '' }))
    await page.goto(`http://127.0.0.1:${PORT}/merge-harness.html#selbar`)
    await page.waitForTimeout(1000)

    const barBtns = await page.locator('.bar button').allInnerTexts()
    ok('默认一级条包含 复制 / 翻译 / 解释 / 摘要 / 写作 / 更多 ▾', ['复制', '翻译', '解释', '摘要', '写作', '更多 ▾'].every((x) => barBtns.includes(x)), barBtns.join('|'))

    // 展开更多 + 搜索
    await page.locator('.morebtn').click()
    await page.locator('.menu .search').fill('扩写')
    const menuItems = await page.locator('.menulist .mname').allInnerTexts()
    ok('更多菜单搜索“扩写”能精确过滤', menuItems.length === 1 && menuItems[0] === '扩写', menuItems.join('|'))
    await page.locator('.menulist .mitem').first().click()
    await page.waitForFunction(() => document.querySelector('.card .body')?.textContent?.includes('结果(expand)'), null, { timeout: 4000 }).catch(() => {})
    ok('点击更多里的“扩写”走 action_run 并展示卡片结果', (await page.locator('.card .body').innerText()).includes('结果(expand)'))
    ok('“替换原文”默认关闭时不显示', (await page.locator('.foot button', { hasText: '替换原文' }).count()) === 0)

    // 再来一次 / 更短 / 更正式 / 在写作窗继续
    await page.locator('.foot button', { hasText: '更短' }).click()
    await page.waitForFunction(() => document.querySelector('.card .body')?.textContent?.includes('[shorter]'), null, { timeout: 4000 }).catch(() => {})
    ok('结果卡片“更短”带上 modifier=shorter', (await page.evaluate(() => window.__actionRuns.at(-1)?.modifier)) === 'shorter')
    await page.locator('.foot button', { hasText: '更正式' }).click()
    await page.waitForFunction(() => document.querySelector('.card .body')?.textContent?.includes('[formal]'), null, { timeout: 4000 }).catch(() => {})
    ok('结果卡片“更正式”带上 modifier=formal', (await page.evaluate(() => window.__actionRuns.at(-1)?.modifier)) === 'formal')
    await page.locator('.foot button', { hasText: '在写作窗继续' }).click()
    await page.waitForTimeout(150)
    ok('点击“在写作窗继续”调用 selbar_continue', Boolean(await page.evaluate(() => window.__continued)))
    await page.close()
  }

  // 2. 智能排序（代码）+ 开启替换原文 + 撤销
  {
    const page = await browser.newPage({ viewport: { width: 720, height: 640 } })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(
      SELBAR_INIT(
        { text: 'pub fn add(a: i32) -> i32 { return a + 1; }', rawText: 'pub fn add(a: i32) -> i32 { return a + 1; }', app: 'code.exe', hasText: true, seq: 2, canReplace: true, sensitiveHint: '', autoAction: '' },
        { replaceEnabled: true },
      ),
    )
    await page.goto(`http://127.0.0.1:${PORT}/merge-harness.html#selbar`)
    await page.waitForTimeout(1000)

    const firstAi = await page.locator('.bar button.act').first().innerText()
    ok('在 VS Code 选中代码时“解释代码”智能置顶', firstAi.includes('解释代码'), firstAi)
    await page.locator('.bar button.act').first().click()
    await page.waitForFunction(() => document.querySelector('.card .body')?.textContent?.includes('explain_code'), null, { timeout: 4000 }).catch(() => {})
    ok('开启替换原文且可写位置时显示“替换原文”按钮', (await page.locator('.foot button', { hasText: '替换原文' }).count()) === 1)
    await page.locator('.foot button', { hasText: '替换原文' }).click()
    await page.waitForTimeout(200)
    ok('点击“替换原文”写回并展示“撤销替换”', Boolean(await page.evaluate(() => window.__replaced)) && (await page.locator('.foot button', { hasText: '撤销替换' }).count()) === 1)
    await page.locator('.foot button', { hasText: '撤销替换' }).click()
    await page.waitForTimeout(150)
    ok('点击“撤销替换”调用 selbar_undo', (await page.evaluate(() => window.__undone)) === true)
    await page.close()
  }

  // 3. 敏感内容发送前默认拦截确认
  {
    const page = await browser.newPage({ viewport: { width: 720, height: 640 } })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(
      SELBAR_INIT({ text: 'sk-1234567890abcdefghijklmnop', rawText: 'sk-1234567890abcdefghijklmnop', app: 'notepad.exe', hasText: true, seq: 3, canReplace: false, sensitiveHint: '', autoAction: '' }),
    )
    await page.goto(`http://127.0.0.1:${PORT}/merge-harness.html#selbar`)
    await page.waitForTimeout(900)
    await page.locator('.bar button.act', { hasText: '翻译' }).click()
    await page.waitForTimeout(250)
    ok('检测到 API Key 时默认拦截并弹出敏感内容提醒', (await page.locator('.warn-card').count()) === 1 && (await page.evaluate(() => window.__actionRuns.length)) === 0)
    await page.locator('.warn-card button', { hasText: '仍然发送' }).click()
    await page.waitForFunction(() => window.__actionRuns.length === 1, null, { timeout: 4000 }).catch(() => {})
    ok('确认“仍然发送”后正常执行', (await page.evaluate(() => window.__actionRuns.length)) === 1)
    await page.close()
  }

  // 4. 操作管理页（设置 → 写作）：列表、新建、试一下预览、保存
  {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(SETTINGS_INIT())
    await page.goto(`http://127.0.0.1:${PORT}/merge-harness.html#settings`)
    await page.waitForTimeout(1000)
    await page.locator('.cats .cat', { hasText: '写作' }).click()
    await page.waitForTimeout(500)

    const countBefore = await page.locator('.mgr .arow').count()
    ok('操作管理页列出全部 17 个内置操作', countBefore === 17, `count=${countBefore}`)

    await page.locator('.mgr-tools button', { hasText: '新建操作' }).click()
    await page.waitForTimeout(300)
    await page.locator('.el-dialog input[placeholder*="提炼行动项"]').fill('提炼待办')
    await page.locator('.el-dialog textarea.ptxt').first().fill('把 {text} 整理成待办清单')
    await page.locator('.trybox button', { hasText: '试一下' }).click()
    await page.waitForFunction(() => document.querySelector('.tryout')?.textContent?.includes('预览输出'), null, { timeout: 4000 }).catch(() => {})
    ok('编辑弹窗“试一下”免保存直接预览输出', (await page.locator('.tryout').innerText()).includes('预览输出'))

    await page.locator('.el-dialog__footer button', { hasText: '保存' }).click()
    await page.waitForTimeout(300)
    const countAfter = await page.locator('.mgr .arow').count()
    ok('保存新建操作后列表更新并持久化', countAfter === 18 && (await page.evaluate(() => window.__savedActions?.length)) === 18, `after=${countAfter}`)
    await page.close()
  }

  ok('没有页面错误', !errors.length, errors.join(' | '))
  await browser.close()
  console.log(`\n${pass} 通过，${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
