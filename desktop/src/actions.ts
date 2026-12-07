/** 划词浮窗 × 清影写作：共用操作清单默认值、智能排序、内容分类、敏感内容检测与导入校验（纯逻辑，可单测）。 */
import type { ActionDef, ActionKind, ActionOutput, ActionSurface } from './types.ts'

export const PLACEHOLDERS = [
  { token: '{text}', alias: '{选中文字}', label: '选中文字' },
  { token: '{app}', alias: '{程序名}', label: '来源程序' },
  { token: '{lang}', alias: '{语言}', label: '目标语言' },
  { token: '{clipboard}', alias: '{剪贴板}', label: '剪贴板内容' },
] as const

export const OUTPUT_OPTIONS: { value: ActionOutput; label: string; desc: string }[] = [
  { value: 'view', label: '只看结果', desc: '在卡片里展示结果，可复制或存摘录' },
  { value: 'replace', label: '可替换原文', desc: '开启“替换原文”且目标可写时显示替换按钮' },
  { value: 'continue', label: '转写作窗继续', desc: '适合多轮修改或直接转入清影写作' },
]

export const KIND_OPTIONS: { value: ActionKind; label: string }[] = [
  { value: 'any', label: '通用' },
  { value: 'code', label: '代码' },
  { value: 'question', label: '疑问句' },
  { value: 'foreign', label: '外语' },
  { value: 'longzh', label: '中文长段' },
]

export const SURFACE_OPTIONS: { value: ActionSurface; label: string }[] = [
  { value: 'selbar', label: '划词浮窗' },
  { value: 'write', label: '清影写作' },
]

export const CORE_WRITE_IDS = new Set([
  'reply',
  'rewrite',
  'optimize',
  'concise',
  'shorten',
  'polite',
  'persuasive',
  'grammar',
  'translate',
  'summarize',
  'continue',
  'persona',
])

/** 与后端 `actions::builtin_actions` 保持一致的只读默认内置操作。 */
export const BUILTIN_ACTIONS: readonly ActionDef[] = [
  {
    id: 'translate',
    name: '翻译',
    icon: '译',
    prompt: '将以下内容翻译为 {lang}，保留原意、语气和原有换行格式，只输出译文。',
    output: 'view',
    builtin: true,
    pinned: true,
    hidden: false,
    order: 10,
    apps: [],
    kinds: ['foreign'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'explain',
    name: '解释',
    icon: '解',
    prompt: '用清晰易懂的中文解释说明以下内容的核心含义、背景或要点；如有专业术语一并简明说明。',
    output: 'view',
    builtin: true,
    pinned: true,
    hidden: false,
    order: 20,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'summarize',
    name: '摘要',
    icon: '摘',
    prompt: '提炼以下内容的核心要点，用简洁条理的要点形式输出摘要，保留关键结论和数字。',
    output: 'view',
    builtin: true,
    pinned: true,
    hidden: false,
    order: 30,
    apps: [],
    kinds: ['longzh'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'rewrite',
    name: '改写',
    icon: '改',
    prompt: '在不改变原意的前提下改写以下文字，使表达更自然流畅。只输出改写后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 40,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'expand',
    name: '扩写',
    icon: '扩',
    prompt: '在保持原意和语气一致的前提下对以下内容进行合理扩写，补充清晰的阐述或过渡，不要编造具体数据或事实。只输出扩写后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 50,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'shorten',
    name: '缩短',
    icon: '缩',
    prompt: '明显缩短以下文字的长度，只保留最关键的信息与核心意思。只输出缩短后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 60,
    apps: [],
    kinds: ['longzh'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'optimize',
    name: '润色',
    icon: '润',
    prompt: '润色以下文字：修正错漏、理顺句式、提升表达清晰度与质感，不改变原意。只输出润色后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 70,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'concise',
    name: '更简洁',
    icon: '简',
    prompt: '去掉赘词和重复表达，让以下文字更精炼直接，保留每个要点。只输出改后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 80,
    apps: [],
    kinds: ['longzh'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'grammar',
    name: '语法检查',
    icon: '检',
    prompt: '检查以下文字中的错别字、语法错误、标点问题和不通顺之处，并给出修正后的版本。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 90,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'answer',
    name: '回答此问题',
    icon: '答',
    prompt: '直接、清晰、准确地回答以下问题；先给结论，再补充必要的简短依据或步骤。',
    output: 'view',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 100,
    apps: [],
    kinds: ['question'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'explain_code',
    name: '解释代码',
    icon: '码',
    prompt: '解释以下代码片段的功能、关键逻辑、输入输出以及潜在边界情况或风险，用中文分点说明。',
    output: 'view',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 110,
    apps: [],
    kinds: ['code'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'define',
    name: '释义',
    icon: '词',
    prompt: '解释以下词语或短语的含义、词性、常见用法，并给出一两个简短例句。',
    output: 'view',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 120,
    apps: [],
    kinds: ['foreign'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'continue',
    name: '续写',
    icon: '续',
    prompt: '沿着以下文字的思路与语气自然续写，只输出续写的新内容，不要重复原文。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 130,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'reply',
    name: '回复',
    icon: '回',
    prompt: '以下是一条收到的消息，请帮我拟一条得体、自然的回复（与原消息同语言），只输出回复内容。',
    output: 'continue',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 140,
    apps: [],
    kinds: ['question'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'polite',
    name: '更礼貌',
    icon: '礼',
    prompt: '把以下文字改写得更礼貌、客气、得体，不改变原意。只输出改写后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 150,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'persuasive',
    name: '更有说服力',
    icon: '说',
    prompt: '增强以下文字的逻辑性与说服力，使论点更鲜明有力，不夸大或编造事实。只输出改写后的文字。',
    output: 'replace',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 160,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
  },
  {
    id: 'persona',
    name: '人设',
    icon: '设',
    prompt: '按照选定的人设语气处理以下内容。',
    output: 'continue',
    builtin: true,
    pinned: false,
    hidden: false,
    order: 170,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['write'],
  },
]

const VALID_OUTPUTS = new Set<ActionOutput>(['view', 'replace', 'continue'])
const VALID_KINDS = new Set<ActionKind>(['code', 'question', 'foreign', 'longzh', 'any'])
const VALID_SURFACES = new Set<ActionSurface>(['selbar', 'write'])

const CODE_EDITORS = new Set([
  'code.exe',
  'code - insiders.exe',
  'cursor.exe',
  'windsurf.exe',
  'idea64.exe',
  'pycharm64.exe',
  'webstorm64.exe',
  'clion64.exe',
  'goland64.exe',
  'rustrover64.exe',
  'rider64.exe',
  'datagrip64.exe',
  'devenv.exe',
  'sublime_text.exe',
  'notepad++.exe',
  'zed.exe',
  'neovide.exe',
  'androidstudio64.exe',
  'studio64.exe',
])

const CHAT_APPS = new Set([
  'weixin.exe',
  'wechat.exe',
  'wechatapp.exe',
  'qq.exe',
  'qqnt.exe',
  'tim.exe',
  'dingtalk.exe',
  'feishu.exe',
  'lark.exe',
  'wxwork.exe',
  'telegram.exe',
  'slack.exe',
  'teams.exe',
  'ms-teams.exe',
  'whatsapp.exe',
  'discord.exe',
  'outlook.exe',
  'olk.exe',
  'foxmail.exe',
  'thunderbird.exe',
  'hxoutlook.exe',
  'mailmaster.exe',
])

export function cloneAction(a: ActionDef): ActionDef {
  return {
    ...a,
    apps: [...(a.apps ?? [])],
    kinds: [...(a.kinds ?? ['any'])],
    surfaces: [...(a.surfaces ?? ['selbar', 'write'])],
  }
}

export function sanitizeAction(raw: Partial<ActionDef>): ActionDef {
  const id = String(raw.id ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 40)
  const name = String(raw.name ?? '').trim().slice(0, 24)
  const icon = String(raw.icon ?? '').trim().slice(0, 4)
  const prompt = String(raw.prompt ?? '').trim().slice(0, 4000)
  const output: ActionOutput = VALID_OUTPUTS.has(raw.output as ActionOutput) ? (raw.output as ActionOutput) : 'view'
  const order = Number.isFinite(Number(raw.order)) ? Math.max(-9999, Math.min(99999, Math.round(Number(raw.order)))) : 100
  const apps = [...new Set((raw.apps ?? []).map((s) => normalizeExe(String(s))).filter((s) => s.length > 0 && s.length <= 80))].slice(0, 40)
  const kinds = [...new Set((raw.kinds ?? []).map((s) => String(s).trim().toLowerCase() as ActionKind).filter((k) => VALID_KINDS.has(k)))]
  const surfaces = [...new Set((raw.surfaces ?? []).map((s) => String(s).trim().toLowerCase() as ActionSurface).filter((s) => VALID_SURFACES.has(s)))]
  return {
    id,
    name,
    icon,
    prompt,
    output,
    builtin: Boolean(raw.builtin),
    pinned: Boolean(raw.pinned),
    hidden: Boolean(raw.hidden),
    order,
    apps,
    kinds: kinds.length ? kinds : ['any'],
    hotkey: String(raw.hotkey ?? '').trim().slice(0, 40),
    surfaces: surfaces.length ? surfaces : ['selbar', 'write'],
  }
}

/** 合并只读内置清单与用户覆盖项 / 自定义项（保证升级新增内置操作自动出现）。 */
export function mergeActions(overrides?: Partial<ActionDef>[] | null): ActionDef[] {
  const builtinIds = new Set(BUILTIN_ACTIONS.map((b) => b.id))
  const ovMap = new Map<string, ActionDef>()
  const customs: ActionDef[] = []

  for (const raw of (overrides ?? []).slice(0, 100)) {
    const clean = sanitizeAction(raw)
    if (!clean.id) continue
    if (builtinIds.has(clean.id)) {
      ovMap.set(clean.id, clean)
    } else if (clean.name && !customs.some((c) => c.id === clean.id)) {
      customs.push({ ...clean, builtin: false })
    }
  }

  const out: { idx: number; item: ActionDef }[] = []
  BUILTIN_ACTIONS.forEach((base, idx) => {
    const ov = ovMap.get(base.id)
    if (!ov) {
      out.push({ idx, item: cloneAction(base) })
    } else {
      out.push({
        idx,
        item: {
          ...cloneAction(base),
          name: ov.name || base.name,
          icon: ov.icon || base.icon,
          prompt: ov.prompt || base.prompt,
          output: ov.output,
          builtin: true,
          pinned: ov.pinned,
          hidden: ov.hidden,
          order: ov.order,
          apps: ov.apps,
          kinds: ov.kinds,
          hotkey: ov.hotkey,
          surfaces: ov.surfaces,
        },
      })
    }
  })

  const baseLen = out.length
  customs.forEach((c, i) => out.push({ idx: baseLen + i, item: c }))
  out.sort((a, b) => a.item.order - b.item.order || a.idx - b.idx)
  return out.slice(0, 100).map((x) => x.item)
}

export function normalizeExe(app?: string): string {
  const k = (app ?? '').trim().toLowerCase()
  return k.split(/[\\/]/).pop() ?? k
}

export function isCodeEditor(exe?: string): boolean {
  const e = normalizeExe(exe)
  return Boolean(e) && CODE_EDITORS.has(e)
}

export function isChatApp(exe?: string): boolean {
  const e = normalizeExe(exe)
  return Boolean(e) && CHAT_APPS.has(e)
}

/** 翻译目标语言自动取反：中文为主 → English，外语为主 → 简体中文。 */
export function autoTargetLang(text: string): 'English' | '简体中文' {
  let cjk = 0
  let kanaOrHangul = 0
  let latin = 0
  for (const ch of text) {
    const u = ch.codePointAt(0) ?? 0
    if ((u >= 0x4e00 && u <= 0x9fff) || (u >= 0x3400 && u <= 0x4dbf)) cjk++
    else if ((u >= 0x3040 && u <= 0x30ff) || (u >= 0xac00 && u <= 0xd7af)) kanaOrHangul++
    else if (/[A-Za-z]/.test(ch) || (u >= 0x00c0 && u <= 0x024f) || (u >= 0x0400 && u <= 0x04ff)) latin++
  }
  if (kanaOrHangul >= 2) return '简体中文'
  if (cjk >= 2 && cjk * 3 >= latin) return 'English'
  if (cjk > 0 && latin === 0) return 'English'
  return '简体中文'
}

/** 识别选中文本的类型，用于划词浮窗智能排序。 */
export function detectTextKind(text: string): ActionKind {
  const t = text.trim()
  if (!t) return 'any'
  if (looksLikeCode(t)) return 'code'
  if (looksLikeQuestion(t)) return 'question'
  let cjk = 0
  let kanaOrHangul = 0
  let foreign = 0
  for (const ch of t) {
    const u = ch.codePointAt(0) ?? 0
    if ((u >= 0x4e00 && u <= 0x9fff) || (u >= 0x3400 && u <= 0x4dbf)) cjk++
    else if ((u >= 0x3040 && u <= 0x30ff) || (u >= 0xac00 && u <= 0xd7af)) kanaOrHangul++
    else if (/[A-Za-z]/.test(ch) || (u >= 0x00c0 && u <= 0x024f) || (u >= 0x0400 && u <= 0x04ff)) foreign++
  }
  if (kanaOrHangul >= 2 || (foreign >= 4 && foreign > cjk * 2)) return 'foreign'
  if (cjk >= 60) return 'longzh'
  return 'any'
}

function looksLikeCode(t: string): boolean {
  if (t.includes('```')) return true
  let score = 0
  const kws = ['fn ', 'pub fn ', 'let mut ', 'impl ', 'struct ', 'function ', 'const ', 'import ', 'export ', 'return ', 'async ', 'await ', 'def ', 'class ', 'SELECT ', 'FROM ', 'console.log(', 'println!(', '#!/']
  for (const kw of kws) if (t.includes(kw)) score += 2
  for (const sym of ['=>', '->', '::', '!=', '===', '&&', '||', '</', '/>']) if (t.includes(sym)) score += 1
  if (t.includes('{') && t.includes('}')) score += 2
  const lines = t.split('\n')
  if (lines.length >= 2 && lines.filter((l) => l.trimEnd().endsWith(';') || l.startsWith('  ') || l.startsWith('\t')).length >= 2) score += 2
  return score >= 3
}

function looksLikeQuestion(t: string): boolean {
  if (t.endsWith('?') || t.endsWith('？')) return true
  const lower = t.toLowerCase()
  const en = ['what ', 'why ', 'how ', 'when ', 'where ', 'who ', 'which ', 'is ', 'are ', 'can ', 'could ', 'would ', 'should ', 'do ', 'does ', 'did ']
  if (t.length <= 240 && en.some((p) => lower.startsWith(p))) return true
  const zh = ['为什么', '怎么', '如何', '什么是', '请问', '能否', '可否', '是否', '是不是', '有没有', '哪里', '哪个', '多少']
  return t.length <= 160 && zh.some((p) => t.startsWith(p))
}

/** 按目标界面、来源程序和选中内容过滤并智能排序。 */
export function filterAndSortActions(actions: ActionDef[], opts: { app?: string; text?: string; surface?: ActionSurface }): ActionDef[] {
  const exe = normalizeExe(opts.app)
  const text = opts.text ?? ''
  const kind = detectTextKind(text)
  const inCode = isCodeEditor(exe)
  const inChat = isChatApp(exe)

  const scored = actions
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => {
      if (a.hidden) return false
      if (opts.surface && !a.surfaces.includes(opts.surface)) return false
      if (a.apps.length > 0 && (!exe || !a.apps.some((x) => normalizeExe(x) === exe))) return false
      return true
    })
    .map(({ a, idx }) => {
      let boost = 0
      if (a.apps.length > 0 && exe) boost += 50
      if (kind !== 'any' && a.kinds.includes(kind)) boost += 40
      if (
        (kind === 'code' && a.id === 'explain_code') ||
        (kind === 'question' && a.id === 'answer') ||
        (kind === 'foreign' && a.id === 'translate') ||
        (kind === 'longzh' && a.id === 'summarize')
      ) {
        boost += 30
      }
      if (inCode && (a.id === 'explain_code' || a.kinds.includes('code'))) boost += 35
      if (inChat && a.id === 'reply') boost += 45
      return { a, idx, boost }
    })

  scored.sort((x, y) => y.boost - x.boost || x.a.order - y.a.order || x.idx - y.idx)
  return scored.map((x) => x.a)
}

/** 为划词浮窗一级条挑出常驻项与智能首推项，保持一级条小巧（默认 3 个常驻 AI 操作 + 复制 + 写作 = 5 项）。 */
export function pickSelbarSlots(sorted: ActionDef[], opts: { app?: string; text?: string; maxAi?: number }): { primary: ActionDef[]; smartId: string } {
  const maxAi = opts.maxAi ?? 4
  const pinned = sorted.filter((a) => a.pinned)
  const kind = detectTextKind(opts.text ?? '')
  const exe = normalizeExe(opts.app)

  // 判断是否存在强智能推荐（代码→解释代码、疑问→回答此问题、聊天软件→回复、明确绑定当前程序）
  let smart: ActionDef | undefined
  if (sorted.length > 0) {
    const top = sorted[0]
    const strong =
      (top.apps.length > 0 && Boolean(exe)) ||
      (kind === 'code' && (top.id === 'explain_code' || top.kinds.includes('code'))) ||
      (kind === 'question' && top.id === 'answer') ||
      (isCodeEditor(exe) && (top.id === 'explain_code' || top.kinds.includes('code'))) ||
      (isChatApp(exe) && top.id === 'reply')
    if (strong) smart = top
  }

  const primary: ActionDef[] = []
  if (smart && !pinned.some((p) => p.id === smart!.id)) {
    primary.push(smart)
  }
  for (const p of pinned) {
    if (primary.length >= maxAi) break
    if (!primary.some((x) => x.id === p.id)) primary.push(p)
  }
  // 如果用户把 pinned 全取消了，兜底展示排序前 3 个
  if (!primary.length) {
    primary.push(...sorted.slice(0, 3))
  }
  return { primary, smartId: smart?.id ?? '' }
}

/** 单遍替换占位符（前端预览用，与 Rust `render_prompt` 行为一致）。 */
export function renderPrompt(template: string, ctx: { text: string; app?: string; lang?: string; clipboard?: string }): string {
  const map: Record<string, string> = {
    '{text}': ctx.text,
    '{选中文字}': ctx.text,
    '{app}': ctx.app ?? '',
    '{程序名}': ctx.app ?? '',
    '{lang}': ctx.lang ?? autoTargetLang(ctx.text),
    '{语言}': ctx.lang ?? autoTargetLang(ctx.text),
    '{clipboard}': ctx.clipboard ?? '',
    '{剪贴板}': ctx.clipboard ?? '',
  }
  return template.replace(/\{(text|选中文字|app|程序名|lang|语言|clipboard|剪贴板)\}/g, (m) => map[m] ?? m)
}

const SENSITIVE_NAME_WORDS = ['password', 'passwd', 'pwd', '密码', '口令', '验证码', '短信码', 'cvv', 'cvc', 'card number', 'cardnumber', '银行卡', '卡号', '身份证', '支付', 'pin code', 'otp', 'security code']

function luhnOk(digits: number[]): boolean {
  let sum = 0
  let dbl = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let v = digits[i]
    if (dbl) {
      v *= 2
      if (v > 9) v -= 9
    }
    sum += v
    dbl = !dbl
  }
  return sum % 10 === 0
}

/** 敏感内容检测：返回风险原因（空串表示无敏感内容）。 */
export function checkSensitiveText(text: string, controlHint = ''): string {
  const hint = controlHint.trim()
  if (hint) {
    const low = hint.toLowerCase()
    if (SENSITIVE_NAME_WORDS.some((w) => low.includes(w))) return hint
  }
  const t = text.trim()
  if (!t) return ''
  if (t.includes('-----BEGIN ') && t.includes('PRIVATE KEY-----')) return '选中内容疑似包含私钥（Private Key）'
  const prefixes = ['sk-', 'sk_live_', 'sk_test_', 'ghp_', 'gho_', 'ghu_', 'ghs_', 'AKIA', 'AIzaSy', 'xoxb-', 'xoxp-']
  for (const tok of t.split(/[\s"'=:,;()]+/)) {
    if (tok.length >= 20 && prefixes.some((p) => tok.startsWith(p))) return '选中内容疑似包含 API 密钥或访问令牌'
  }
  const lower = t.toLowerCase()
  for (const kw of ['password=', 'password:', 'passwd=', 'secret=', 'api_key=', 'apikey=', 'access_token=', '密码：', '密码:']) {
    const idx = lower.indexOf(kw)
    if (idx >= 0 && lower.slice(idx + kw.length).trim().length >= 4) return '选中内容疑似包含明文密码或密钥'
  }
  // 银行卡号（16-19 位数字且 Luhn 校验通过）
  const cardMatches = t.match(/\b[3-6](?:[\s-]?\d){15,18}\b/g) ?? []
  for (const m of cardMatches) {
    const ds = m.replace(/[\s-]/g, '').split('').map(Number)
    if (ds.length >= 16 && ds.length <= 19 && luhnOk(ds)) return '选中内容疑似包含银行卡号'
  }
  // 18 位中国身份证号
  const idMatches = t.match(/\b\d{17}[\dXx]\b/g) ?? []
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const codes = '10X98765432'
  for (const m of idMatches) {
    const y = Number(m.slice(6, 10))
    const mo = Number(m.slice(10, 12))
    const d = Number(m.slice(12, 14))
    if (y < 1900 || y > 2099 || mo < 1 || mo > 12 || d < 1 || d > 31) continue
    let s = 0
    for (let i = 0; i < 17; i++) s += Number(m[i]) * weights[i]
    if (m[17].toUpperCase() === codes[s % 11]) return '选中内容疑似包含身份证号'
  }
  return ''
}

export function validateImportJson(raw: string): { ok: true; actions: ActionDef[] } | { ok: false; error: string } {
  const s = raw.trim()
  if (!s) return { ok: false, error: '导入内容为空' }
  if (s.length > 512 * 1024) return { ok: false, error: '导入文件过大（上限 512 KB）' }
  let parsed: unknown
  try {
    parsed = JSON.parse(s)
  } catch {
    return { ok: false, error: 'JSON 语法错误，无法解析' }
  }
  const arr = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && Array.isArray((parsed as { actions?: unknown }).actions) ? (parsed as { actions: unknown[] }).actions : null
  if (!arr || !arr.length) return { ok: false, error: '需要包含操作数组的 JSON' }
  if (arr.length > 100) return { ok: false, error: '最多导入 100 条操作' }
  const builtinIds = new Set(BUILTIN_ACTIONS.map((b) => b.id))
  const out: ActionDef[] = []
  const seen = new Set<string>()
  let seq = 1
  for (const item of arr) {
    if (!item || typeof item !== 'object') return { ok: false, error: '操作条目格式不正确' }
    const clean = sanitizeAction(item as Partial<ActionDef>)
    if (!clean.name && !builtinIds.has(clean.id)) return { ok: false, error: '存在缺少名称的自定义操作' }
    if (!clean.id) {
      while (builtinIds.has(`u_imp_${seq}`) || seen.has(`u_imp_${seq}`)) seq++
      clean.id = `u_imp_${seq++}`
    }
    if (seen.has(clean.id)) continue
    seen.add(clean.id)
    clean.builtin = builtinIds.has(clean.id)
    out.push(clean)
  }
  if (!out.length) return { ok: false, error: '没有可导入的有效操作' }
  return { ok: true, actions: out }
}

export function createCustomAction(partial: Partial<ActionDef> = {}): ActionDef {
  const id = 'u_' + Math.random().toString(36).slice(2, 8)
  return sanitizeAction({
    id,
    name: '',
    icon: '✨',
    prompt: '',
    output: 'view',
    builtin: false,
    pinned: false,
    hidden: false,
    order: 200,
    apps: [],
    kinds: ['any'],
    hotkey: '',
    surfaces: ['selbar', 'write'],
    ...partial,
  })
}

export function duplicateAsCustom(src: ActionDef): ActionDef {
  return createCustomAction({
    name: `${src.name} 副本`.slice(0, 24),
    icon: src.icon,
    prompt: src.prompt,
    output: src.output,
    pinned: false,
    hidden: false,
    order: src.order + 1,
    apps: [...src.apps],
    kinds: [...src.kinds],
    hotkey: '',
    surfaces: [...src.surfaces],
  })
}
