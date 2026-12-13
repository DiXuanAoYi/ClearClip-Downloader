// 双引擎 AI 调度（清影桌面端 + 浏览器直连多协议 OpenAI / Responses / Anthropic / Gemini + SSE 流式输出 + 自动拉取模型列表）。
// 优先使用清影桌面端（支持本地 Whisper、yt-dlp、词库）；当桌面端未启动或用户选择“浏览器直连”时，
// 自动接管 cc-ai-status / cc-ai-run / cc-ai-job / cc-ai-cancel / cc-ai-models。

const ccDirectAI = (() => {
  const JOBS = new Map()
  let seq = 1

  const PROTOCOLS = ['openai', 'openai_responses', 'anthropic', 'gemini']
  const DNR_RULE_ID = 98761
  const CLIENT_PROFILES = {
    clearclip: { label: 'ClearClip 桌面客户端（默认）', ua: 'ClearClip/1.31.0', extraHeaders: {} },
    claude_cli: {
      label: 'Claude Code CLI',
      ua: 'claude-cli/1.0.51 (external, cli)',
      extraHeaders: { 'x-app': 'cli', 'anthropic-beta': 'claude-code-20250219,interleaved-thinking-2025-05-14' },
    },
    codex_cli: { label: 'OpenAI Codex CLI', ua: 'codex_cli_rs/0.21.0 (Linux; x86_64)', extraHeaders: { originator: 'codex_cli_rs' } },
    gemini_cli: { label: 'Google Gemini CLI', ua: 'GeminiCLI/0.1.12 (linux; x64)', extraHeaders: {} },
    openai_sdk: { label: 'OpenAI Node SDK', ua: 'OpenAI/JS 4.80.0', extraHeaders: { 'x-stainless-runtime': 'node', 'x-stainless-lang': 'js' } },
    custom: { label: '自定义 User-Agent', ua: '', extraHeaders: {} },
  }

  function defaultBaseUrl(protocol) {
    if (protocol === 'anthropic') return 'https://api.anthropic.com/v1'
    if (protocol === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta'
    return 'https://api.openai.com/v1'
  }

  function trimSlash(u) {
    return String(u || '').trim().replace(/\/+$/, '')
  }

  function isLocalHostUrl(urlStr) {
    try {
      const h = new URL(urlStr).hostname.toLowerCase()
      return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]'
    } catch {
      return false
    }
  }

  function originPatternOf(urlStr) {
    try {
      const u = new URL(urlStr)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
      return `${u.origin}/*`
    } catch {
      return ''
    }
  }

  function resolveClientProfile(cfg) {
    const key = CLIENT_PROFILES[cfg?.clientProfile] ? cfg.clientProfile : 'clearclip'
    const prof = CLIENT_PROFILES[key]
    const ua = key === 'custom' ? String(cfg?.customUa || '').trim() || 'ClearClip/1.31.0' : prof.ua
    return { key, ua, extraHeaders: prof.extraHeaders || {} }
  }

  /** 检查扩展是否已获得目标接口域名的跨域访问权限（未授权时给出清晰的一键授权错误码，而非误报 Ollama）。 */
  async function ensureHostPermission(urlStr) {
    if (isLocalHostUrl(urlStr)) return true
    const originPat = originPatternOf(urlStr)
    if (!originPat || !api?.permissions?.contains) return true
    let has = false
    try {
      has = !!(await api.permissions.contains({ origins: [originPat] }))
    } catch {
      return true
    }
    if (!has) {
      const origin = originPat.slice(0, -2)
      const err = new Error(`扩展尚未获得访问 ${origin} 的跨域权限（请求会被浏览器 CORS 拦截）。请点下方「一键授权此接口域名」或在扩展设置中开启「访问所有网页」。`)
      err.code = 'no_host_perm'
      err.origin = originPat
      throw err
    }
    return true
  }

  /**
   * 通过 declarativeNetRequest 会话规则改写请求头：
   * 1) 将 User-Agent 替换为 ClearClip 桌面端或指定的 CLI 标识（解决“密钥仅限 CLI 使用”限制）；
   * 2) 剥离浏览器自带的 Origin / Referer / Sec-Fetch-* / Sec-Ch-Ua*，与桌面端 Rust reqwest 行为完全一致。
   */
  async function ensureApiHeaderRule(urlStr, cfg) {
    const dnr = api?.declarativeNetRequest
    if (!dnr?.updateSessionRules) return false
    let host = ''
    try {
      host = new URL(urlStr).hostname
    } catch {
      return false
    }
    if (!host) return false
    const { ua, extraHeaders } = resolveClientProfile(cfg)
    const requestHeaders = [
      { header: 'User-Agent', operation: 'set', value: ua },
      { header: 'Origin', operation: 'remove' },
      { header: 'Referer', operation: 'remove' },
      { header: 'Sec-Fetch-Site', operation: 'remove' },
      { header: 'Sec-Fetch-Mode', operation: 'remove' },
      { header: 'Sec-Fetch-Dest', operation: 'remove' },
      { header: 'Sec-Ch-Ua', operation: 'remove' },
      { header: 'Sec-Ch-Ua-Mobile', operation: 'remove' },
      { header: 'Sec-Ch-Ua-Platform', operation: 'remove' },
      ...Object.entries(extraHeaders).map(([h, v]) => ({ header: h, operation: 'set', value: String(v) })),
    ]
    try {
      const cond = { urlFilter: `||${host}/`, resourceTypes: ['xmlhttprequest'] }
      if (api?.runtime?.id) cond.initiatorDomains = [api.runtime.id]
      await dnr.updateSessionRules({
        removeRuleIds: [DNR_RULE_ID],
        addRules: [
          {
            id: DNR_RULE_ID,
            priority: 100,
            action: { type: 'modifyHeaders', requestHeaders },
            condition: cond,
          },
        ],
      })
      return true
    } catch {
      return false
    }
  }

  /** 读取直连配置：优先 vsumAiCfg（摘要面板专属），未填则复用 transCfg.services.custom。 */
  async function getConfig(override = null) {
    const raw = await api.storage.local.get(['vsumAiCfg', 'transCfg']).catch(() => ({}))
    const v = { ...(raw.vsumAiCfg && typeof raw.vsumAiCfg === 'object' ? raw.vsumAiCfg : {}), ...(override && typeof override === 'object' ? override : {}) }
    const mode = ['auto', 'desktop', 'direct'].includes(v.mode) ? v.mode : 'auto'
    const protocol = PROTOCOLS.includes(v.protocol) ? v.protocol : 'openai'
    const clientProfile = CLIENT_PROFILES[v.clientProfile] ? v.clientProfile : 'clearclip'
    const customUa = String(v.customUa || '').trim()
    const tc = raw.transCfg?.services?.custom || {}
    const url = String(v.url || tc.url || '').trim()
    const key = String(v.key || tc.key || '').trim()
    const model = String(v.model || tc.model || '').trim()
    const ready = !!(url && model)
    return { mode, protocol, clientProfile, customUa, url, key, model, ready, fromTrans: !v.url && !!tc.url }
  }

  function isDirectId(id) {
    return typeof id === 'string' && id.startsWith('direct_')
  }

  function pruneJobs() {
    const now = Date.now()
    for (const [id, j] of JOBS) {
      if (j.state !== 'running' && now - j.ts > 20 * 60_000) JOBS.delete(id)
    }
  }

  function fmtMs(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = s % 60
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
  }

  function formatLines(lines, maxChars = 60000) {
    const out = []
    let len = 0
    for (const l of lines || []) {
      const row = `[${fmtMs(l.t)}] ${String(l.text || '').trim()}`
      if (!row.trim()) continue
      if (len + row.length > maxChars) break
      out.push(row)
      len += row.length + 1
    }
    return out.join('\n')
  }

  function extractJson(text) {
    const s = String(text || '').trim()
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
    const body = fenced ? fenced[1].trim() : s
    const start = body.search(/[\[{]/)
    if (start < 0) return null
    const open = body[start]
    const close = open === '{' ? '}' : ']'
    const end = body.lastIndexOf(close)
    if (end <= start) return null
    const raw = body.slice(start, end + 1)
    try {
      return JSON.parse(raw)
    } catch {
      let fixed = ''
      let inStr = false
      let esc = false
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i]
        if (esc) { fixed += ch; esc = false; continue }
        if (ch === '\\') { fixed += ch; esc = true; continue }
        if (ch === '"') { inStr = !inStr; fixed += ch; continue }
        if (inStr && ch === '\n') { fixed += '\\n'; continue }
        if (inStr && ch === '\r') { fixed += '\\r'; continue }
        fixed += ch
      }
      try {
        return JSON.parse(fixed)
      } catch {
        return null
      }
    }
  }

  function buildMessages(req) {
    const lang = req.lang || '中文'
    const title = req.title || '未命名内容'
    const customSys = req.system ? String(req.system).replace(/\{lang\}/g, lang) : ''
    const transcript = formatLines(req.lines, 55000)

    if (req.kind === 'summary') {
      const styleHint =
        req.style === 'brief' ? '极简速览：3-5条核心要点，总字数精炼。'
          : req.style === 'deep' ? '深度精读：详尽梳理逻辑脉络、案例、论据与细节。'
            : req.style === 'study' ? '学习笔记风格：提炼概念、原理、公式/步骤与复习要点。'
              : '标准结构化摘要：清晰易读，重点突出。'
      const sys = customSys || `你是专业视频/文章摘要助手。请使用${lang}输出严格 JSON（不要加多余解释），字段：{"summary":"首句为一句话总结，空行后分段总结","keywords":["词1"],"points":["[m:ss] **标题** 细节说明"],"chapters":[{"startMs":0,"title":"章节名"}]}。风格要求：${styleHint}`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `标题：${title}\n\n文稿：\n${transcript || req.text || ''}` },
      ]
    }
    if (req.kind === 'ask') {
      const sys = customSys || `你是视频内容问答助手。请基于提供的文稿使用${lang}回答用户问题，并在关键依据处用 [m:ss] 标注时间戳。若文稿未提及请明确说明。`
      const msgs = [{ role: 'system', content: `${sys}\n\n标题：${title}\n文稿：\n${transcript}` }]
      for (const m of (req.history || []).slice(-6)) {
        msgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.text || '') })
      }
      msgs.push({ role: 'user', content: String(req.question || '') })
      return msgs
    }
    if (req.kind === 'explain') {
      const sys = customSys || `请用${lang}简洁清晰地解释选中的概念或句子，结合上下文说明其含义与背景。`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `选中内容：${req.text || ''}\n\n上下文：\n${req.context || ''}` },
      ]
    }
    if (req.kind === 'mindmap') {
      const sys = customSys || `你是思维导图整理专家。请使用${lang}输出严格 JSON：{"outline":{"title":"中心主题","children":[{"title":"分支1","t":0,"children":[{"title":"细节","t":12000}]}]}}，其中 t 为对应毫秒时间戳。`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `标题：${title}\n\n文稿：\n${transcript}` },
      ]
    }
    if (req.kind === 'cards') {
      const sys = customSys || `你是学习卡片（Anki）专家。请基于文稿用${lang}生成 6-12 张问答复习卡片，输出严格 JSON：{"cards":[{"q":"问题","a":"答案","t":0}]}，t 为毫秒时间戳。`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `标题：${title}\n\n文稿：\n${transcript}` },
      ]
    }
    if (req.kind === 'quotes') {
      const sys = customSys || `请从文稿中精选 5-10 句最有洞察力的原话金句，使用${lang}输出严格 JSON：{"quotes":[{"text":"金句","t":0}]}，t 为毫秒时间戳。`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `标题：${title}\n\n文稿：\n${transcript}` },
      ]
    }
    if (req.kind === 'rewrite') {
      const sys = customSys || `请将以下摘要改写为“${req.format || '文章'}”风格，使用${lang}直接输出改写后的正文。`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: String(req.text || transcript) },
      ]
    }
    if (req.kind === 'translate' || req.kind === 'webtrans') {
      const sys = customSys || `请将每条文稿准确翻译为${lang}，保持顺序与条数完全一致，输出严格 JSON 数组 ["译文1","译文2",...]`
      const arr = (req.lines || []).map((l) => String(l.text || ''))
      return [
        { role: 'system', content: sys },
        { role: 'user', content: JSON.stringify(arr) },
      ]
    }
    if (req.kind === 'imgtrans') {
      const sys = customSys || `你是图片文字识别与翻译助手。请识别图片中的所有文字块并翻译为${lang}，按阅读顺序输出严格 JSON：{"blocks":[{"text":"原文","translation":"译文","x":0.05,"y":0.05,"w":0.9,"h":0.15}]}，其中 x/y/w/h 为 0~1 的相对坐标。若图片无文字则输出 {"blocks":[]}。`
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `请识别并翻译这张图片里的文字为${lang}。`, image: String(req.image || '') },
      ]
    }
    if (req.kind === 'comments') {
      const sys = customSys || `你是评论区舆情与观点分析助手。请用${lang}总结评论区的主流观点、争议焦点、高频提问与高赞神评，输出结构化 Markdown。`
      const cText = (req.comments || []).slice(0, 150).map((c) => `- (${c.likes || 0}赞) ${c.text}`).join('\n')
      return [
        { role: 'system', content: sys },
        { role: 'user', content: `视频标题：${title}\n\n评论样本：\n${cText}` },
      ]
    }
    const sys = customSys || `请使用${lang}高质量完成用户的文本处理请求。`
    return [
      { role: 'system', content: sys },
      { role: 'user', content: String(req.text || transcript || req.question || '') },
    ]
  }

  function parseDataUrl(url) {
    const m = /^data:([^;,]+);base64,(.+)$/i.exec(String(url || '').trim())
    return m ? { mime: m[1], data: m[2] } : null
  }

  /** 按接口协议构造请求 URL、Headers、Body（支持 openai / openai_responses / anthropic / gemini，含多模态图片）。 */
  function buildProtocolRequest(cfg, messages, temperature) {
    const base = trimSlash(cfg.url || defaultBaseUrl(cfg.protocol))
    const sysMsg = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
    const conv = messages.filter((m) => m.role !== 'system')

    if (cfg.protocol === 'openai_responses') {
      const url = /\/responses$/i.test(base) ? base : `${base}/responses`
      const headers = { 'Content-Type': 'application/json', ...(cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {}) }
      const body = {
        model: cfg.model,
        temperature,
        stream: true,
        ...(sysMsg ? { instructions: sysMsg } : {}),
        input: conv.map((m) => ({
          role: m.role,
          content: m.image
            ? [{ type: 'input_text', text: m.content }, { type: 'input_image', image_url: m.image }]
            : m.content,
        })),
      }
      return { url, headers, body }
    }

    if (cfg.protocol === 'anthropic') {
      const url = /\/messages$/i.test(base) ? base : `${base}/messages`
      const headers = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(cfg.key ? { 'x-api-key': cfg.key } : {}),
      }
      const body = {
        model: cfg.model,
        max_tokens: 4096,
        temperature,
        stream: true,
        ...(sysMsg ? { system: sysMsg } : {}),
        messages: conv.map((m) => {
          const img = m.image ? parseDataUrl(m.image) : null
          return {
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: img
              ? [{ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } }, { type: 'text', text: m.content }]
              : m.content,
          }
        }),
      }
      return { url, headers, body }
    }

    if (cfg.protocol === 'gemini') {
      const root = base.replace(/\/models\/.*$/i, '')
      const modelPath = cfg.model.startsWith('models/') ? cfg.model : `models/${cfg.model}`
      const qs = `alt=sse${cfg.key ? `&key=${encodeURIComponent(cfg.key)}` : ''}`
      const url = `${root}/${modelPath}:streamGenerateContent?${qs}`
      const headers = { 'Content-Type': 'application/json' }
      const body = {
        ...(sysMsg ? { systemInstruction: { parts: [{ text: sysMsg }] } } : {}),
        contents: conv.map((m) => {
          const img = m.image ? parseDataUrl(m.image) : null
          const parts = img
            ? [{ inlineData: { mimeType: img.mime, data: img.data } }, { text: m.content }]
            : [{ text: m.content }]
          return { role: m.role === 'assistant' ? 'model' : 'user', parts }
        }),
        generationConfig: { temperature },
      }
      return { url, headers, body }
    }

    // Default: OpenAI Chat Completions
    const url = ccTrans.chatUrl(base)
    const headers = { 'Content-Type': 'application/json', ...(cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {}) }
    const body = {
      model: cfg.model,
      temperature,
      stream: true,
      messages: messages.map((m) => (m.image
        ? { role: m.role, content: [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: m.image } }] }
        : { role: m.role, content: m.content })),
    }
    return { url, headers, body }
  }

  /** 从各协议的 SSE JSON chunk 中提取增量文本。 */
  function extractStreamDelta(protocol, j) {
    if (!j || typeof j !== 'object') return ''
    if (protocol === 'openai_responses') {
      if (j.type === 'response.output_text.delta' && typeof j.delta === 'string') return j.delta
      if (typeof j.delta === 'string') return j.delta
      return ''
    }
    if (protocol === 'anthropic') {
      if (j.type === 'content_block_delta' && typeof j.delta?.text === 'string') return j.delta.text
      return ''
    }
    if (protocol === 'gemini') {
      const parts = j.candidates?.[0]?.content?.parts
      return Array.isArray(parts) ? parts.map((p) => p?.text || '').join('') : ''
    }
    return j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? ''
  }

  /** 非流式 JSON 响应回退提取。 */
  function extractFullText(protocol, j) {
    if (!j || typeof j !== 'object') return ''
    if (protocol === 'openai_responses') {
      if (typeof j.output_text === 'string') return j.output_text
      if (Array.isArray(j.output)) return j.output.flatMap((o) => o?.content || []).map((c) => c?.text || '').join('')
      return ''
    }
    if (protocol === 'anthropic') {
      return Array.isArray(j.content) ? j.content.map((c) => c?.text || '').join('') : ''
    }
    if (protocol === 'gemini') {
      const parts = j.candidates?.[0]?.content?.parts
      return Array.isArray(parts) ? parts.map((p) => p?.text || '').join('') : ''
    }
    return String(j.choices?.[0]?.message?.content || '')
  }

  /** 提取服务端错误详情（兼容 OpenAI / Anthropic / Gemini 错误体）。 */
  async function readServerErr(r) {
    const text = await r.text().catch(() => '')
    try {
      const j = JSON.parse(text)
      const msg = j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '')
      if (msg) return String(msg).slice(0, 180)
    } catch {}
    return text.trim().slice(0, 180)
  }

  /** 自动拉取模型列表（完整复刻桌面端 ai_probe.rs：支持 4 种协议 + CLI 请求头伪装 + 跨域权限诊断）。 */
  async function listModels(override = null) {
    const cfg = await getConfig(override)
    const base = trimSlash(cfg.url || defaultBaseUrl(cfg.protocol))
    if (!base) throw new Error('请先填写接口地址（Base URL）')
    let url = ''
    let headers = {}
    if (cfg.protocol === 'gemini') {
      const root = base.replace(/\/models\/.*$/i, '')
      url = `${root}/models${cfg.key ? `?key=${encodeURIComponent(cfg.key)}` : ''}`
      headers = cfg.key ? { 'x-goog-api-key': cfg.key } : {}
    } else if (cfg.protocol === 'anthropic') {
      const root = base.replace(/\/messages$/i, '')
      url = `${root}/models`
      headers = {
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(cfg.key ? { 'x-api-key': cfg.key } : {}),
      }
    } else {
      const root = base.replace(/\/(chat\/completions|responses)$/i, '')
      url = `${root}/models`
      headers = cfg.key ? { Authorization: `Bearer ${cfg.key}`, 'x-goog-api-key': cfg.key } : {}
    }

    await ensureHostPermission(url)
    await ensureApiHeaderRule(url, cfg)

    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 20_000)
    let r
    try {
      r = await fetch(url, { method: 'GET', headers, signal: ctl.signal })
    } catch (e) {
      if (isLocalHostUrl(url)) {
        throw new Error(`连不上本机接口（${url}）。请确认服务已启动；本机 Ollama 请设置 OLLAMA_ORIGINS=*`)
      }
      throw new Error(`无法连接模型列表接口（${url}）：${e?.name === 'AbortError' ? '请求超时' : '网络不通或被目标站拦截，可检查网络/代理或切换上方「客户端身份」后重试'}`)
    } finally {
      clearTimeout(timer)
    }
    if (r.status === 404) throw new Error('该服务未提供 /models 接口（HTTP 404），请直接手动填写模型名并点「测试连接」')
    if (r.status === 401 || r.status === 403) {
      const detail = await readServerErr(r)
      throw new Error(`鉴权或客户端校验未通过（HTTP ${r.status}）${detail ? `：${detail}` : ''}。若密钥仅限 CLI 使用，请切换上方「客户端身份」为 Claude Code CLI / Codex CLI / Gemini CLI`)
    }
    if (!r.ok) {
      const detail = await readServerErr(r)
      throw new Error(`拉取模型列表失败（HTTP ${r.status}）${detail ? `：${detail}` : ''}`)
    }
    const j = await r.json().catch(() => null)
    let rawList = []
    if (cfg.protocol === 'gemini' && Array.isArray(j?.models)) {
      rawList = j.models
        .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
    } else if (Array.isArray(j?.data)) {
      rawList = j.data.map((m) => String(m.id || m.name || ''))
    } else if (Array.isArray(j?.models)) {
      rawList = j.models.map((m) => String(m.id || m.name || ''))
    } else if (Array.isArray(j)) {
      rawList = j.map((m) => (typeof m === 'string' ? m : String(m?.id || m?.name || '')))
    }
    const models = [...new Set(rawList.filter(Boolean))].sort((a, b) => a.localeCompare(b))
    if (!models.length) throw new Error('接口已连通，但未返回可用模型列表，可直接在输入框手动填写模型名')
    return { models, protocol: cfg.protocol, url }
  }

  /** 发送极简连通性测试请求（对齐桌面端 ai_probe_test，验证协议、密钥、模型与 CLI 伪装头）。 */
  async function testConnection(override = null) {
    const cfg = await getConfig(override)
    if (!cfg.url) throw new Error('请先填写接口地址（Base URL）')
    if (!cfg.model) throw new Error('请先选择或填写模型名')
    const { url, headers, body } = buildProtocolRequest(
      cfg,
      [
        { role: 'system', content: 'You are a connectivity test. Answer with the single word: OK' },
        { role: 'user', content: 'ping' },
      ],
      0,
    )
    await ensureHostPermission(url)
    await ensureApiHeaderRule(url, cfg)
    const t0 = Date.now()
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 25_000)
    let r
    try {
      r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal })
    } catch (e) {
      throw new Error(`无法连接接口（${url}）：${e?.name === 'AbortError' ? '请求超时' : '网络不通或被拦截'}`)
    } finally {
      clearTimeout(timer)
    }
    if (!r.ok) {
      const detail = await readServerErr(r)
      throw new Error(`测试失败（HTTP ${r.status}）${detail ? `：${detail}` : ''}`)
    }
    const ct = String(r.headers?.get?.('content-type') || '').toLowerCase()
    let reply = ''
    if (ct.includes('text/event-stream') && r.body?.getReader) {
      const reader = r.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const parts = buf.split('\n')
        buf = parts.pop() || ''
        for (const line of parts) {
          const s = line.trim()
          if (!s.startsWith('data:')) continue
          const payload = s.slice(5).trim()
          if (!payload || payload === '[DONE]') continue
          try {
            reply += extractStreamDelta(cfg.protocol, JSON.parse(payload))
          } catch {}
        }
        if (reply.length >= 40) {
          try { await reader.cancel() } catch {}
          break
        }
      }
    } else {
      const j = await r.json().catch(() => null)
      reply = extractFullText(cfg.protocol, j)
    }
    return { ok: true, ms: Date.now() - t0, reply: reply.trim().slice(0, 60) || 'OK', model: cfg.model, protocol: cfg.protocol }
  }

  function parseResult(req, rawText) {
    const text = String(rawText || '').trim()
    if (req.kind === 'summary') {
      const j = extractJson(text)
      if (j && typeof j === 'object') {
        return {
          summary: String(j.summary || text),
          keywords: Array.isArray(j.keywords) ? j.keywords.map(String).slice(0, 12) : [],
          points: Array.isArray(j.points) ? j.points.map(String) : [],
          chapters: Array.isArray(j.chapters) ? j.chapters.map((c) => ({ startMs: Number(c.startMs ?? c.start_ms ?? 0) || 0, title: String(c.title || '') })).filter((c) => c.title) : [],
        }
      }
      return { summary: text, keywords: [], points: [], chapters: [] }
    }
    if (req.kind === 'ask') return { answer: text }
    if (req.kind === 'explain' || req.kind === 'rewrite' || req.kind === 'note' || req.kind === 'refine' || req.kind === 'comments') return { text }
    if (req.kind === 'mindmap') {
      const j = extractJson(text)
      return { outline: j?.outline || j || { title: req.title || '导图', children: [{ title: text.slice(0, 120) }] } }
    }
    if (req.kind === 'cards') {
      const j = extractJson(text)
      return { cards: Array.isArray(j?.cards) ? j.cards : Array.isArray(j) ? j : [] }
    }
    if (req.kind === 'quotes') {
      const j = extractJson(text)
      return { quotes: Array.isArray(j?.quotes) ? j.quotes : Array.isArray(j) ? j : [] }
    }
    if (req.kind === 'translate' || req.kind === 'webtrans') {
      const j = extractJson(text)
      const arr = Array.isArray(j) ? j : Array.isArray(j?.lines) ? j.lines : []
      return { lines: (req.lines || []).map((l, i) => ({ t: l.t, text: String(arr[i]?.text ?? arr[i] ?? l.text) })) }
    }
    if (req.kind === 'imgtrans') {
      const j = extractJson(text)
      const raw = Array.isArray(j?.blocks) ? j.blocks : Array.isArray(j) ? j : []
      const blocks = raw
        .filter((b) => b && (b.translation || b.text))
        .map((b, i) => ({
          text: String(b.text || ''),
          translation: String(b.translation || b.text || ''),
          x: Number.isFinite(Number(b.x)) ? Number(b.x) : 0.04,
          y: Number.isFinite(Number(b.y)) ? Number(b.y) : Math.min(0.85, 0.04 + i * 0.14),
          w: Number.isFinite(Number(b.w)) ? Number(b.w) : 0.92,
          h: Number.isFinite(Number(b.h)) ? Number(b.h) : 0.12,
        }))
      if (blocks.length) return { blocks }
      if (text && !/^\{?\s*"?blocks"?\s*:\s*\[\s*\]\s*\}?$/.test(text)) {
        return { blocks: [{ text: '', translation: text, x: 0.04, y: 0.04, w: 0.92, h: 0.25 }] }
      }
      return { blocks: [] }
    }
    return { text }
  }

  /** 启动浏览器直连 SSE 流式任务（多协议统一调度）。 */
  async function startJob(req) {
    pruneJobs()
    if (req.kind === 'preclean') {
      const cleaned = []
      let hearing = 0
      for (const l of req.lines || []) {
        const t0 = String(l.text || '')
        const t1 = t0.replace(/^\s*[\[（(](?:music|applause|laughter|音乐|掌声|笑声)[\]）)]\s*$/gi, '').trim()
        if (t1 !== t0.trim()) hearing++
        if (t1) cleaned.push({ t: l.t, text: t1 })
      }
      const id = `direct_${seq++}`
      JOBS.set(id, { id, state: 'done', done: 1, total: 1, note: '本地预处理完成', ts: Date.now(), result: { lines: cleaned, report: { hearing, filler: 0, emptied: 0 }, punct: false } })
      return { id, engine: 'direct' }
    }
    if (req.kind === 'tracks' || req.kind === 'subtitles' || req.kind === 'transcribe') {
      throw new Error('语音转写 / yt-dlp 字幕拉取需要启动清影桌面端；文本摘要与问答已支持浏览器直连')
    }
    const cfg = await getConfig()
    if (!cfg.ready) throw new Error('未配置直连大模型：请在摘要“更多 → AI 引擎”或“设置 → 翻译”中填写接口地址和模型名')

    const id = `direct_${seq++}`
    const ctl = new AbortController()
    const job = { id, state: 'running', done: 0, total: 100, note: `直连 ${cfg.model} 生成中…`, partial: { text: '' }, result: null, error: '', ts: Date.now(), ctl }
    JOBS.set(id, job)

    ;(async () => {
      const timer = setTimeout(() => ctl.abort(), 180_000)
      try {
        const { url, headers, body } = buildProtocolRequest(cfg, buildMessages(req), req.kind === 'translate' ? 0.2 : 0.4)
        await ensureHostPermission(url)
        await ensureApiHeaderRule(url, cfg)
        const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal })
        if (r.status === 401 || r.status === 403) throw new Error('直连接口鉴权失败（API Key 无效或无权限）')
        if (r.status === 429) throw new Error('直连接口触发限流（HTTP 429），请稍后再试')
        if (!r.ok) throw new Error(`直连接口报错（HTTP ${r.status}）：${(await r.text().catch(() => '')).slice(0, 160)}`)

        const ct = String(r.headers?.get?.('content-type') || '').toLowerCase()
        let full = ''
        if (ct.includes('text/event-stream') && r.body?.getReader) {
          const reader = r.body.getReader()
          const dec = new TextDecoder()
          let buf = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buf += dec.decode(value, { stream: true })
            const parts = buf.split('\n')
            buf = parts.pop() || ''
            for (const line of parts) {
              const s = line.trim()
              if (!s.startsWith('data:')) continue
              const payload = s.slice(5).trim()
              if (!payload || payload === '[DONE]') continue
              try {
                const delta = extractStreamDelta(cfg.protocol, JSON.parse(payload))
                if (delta) {
                  full += delta
                  job.partial = { text: full }
                  job.done = Math.min(95, Math.max(5, Math.round(full.length / 24)))
                  job.note = `直连 ${cfg.model} 流式输出中（${full.length} 字）…`
                }
              } catch {
                // 忽略残缺 chunk
              }
            }
          }
        } else {
          const j = await r.json().catch(() => null)
          full = extractFullText(cfg.protocol, j)
        }

        if (!full.trim()) throw new Error('直连模型返回了空内容，请检查协议类型、模型名和接口地址')
        job.result = parseResult(req, full)
        job.done = 100
        job.state = 'done'
        job.note = '生成完成'
      } catch (e) {
        if (job.state === 'cancelled') return
        job.state = 'error'
        job.error = e?.name === 'AbortError' ? '直连生成超时或已取消' : String(e?.message || e)
      } finally {
        clearTimeout(timer)
        job.ts = Date.now()
      }
    })()

    return { id, engine: 'direct' }
  }

  function getJob(id) {
    const j = JOBS.get(id)
    if (!j) return { state: 'error', error: '任务已过期或不存在' }
    return { id: j.id, state: j.state, done: j.done, total: j.total, note: j.note, partial: j.partial, result: j.result, error: j.error }
  }

  function cancelJob(id) {
    const j = JOBS.get(id)
    if (j && j.state === 'running') {
      j.state = 'cancelled'
      try { j.ctl?.abort() } catch {}
    }
    return { ok: true }
  }

  async function status(desktopCall) {
    const cfg = await getConfig()
    if (cfg.mode !== 'direct') {
      try {
        const d = await desktopCall()
        if (d && (d.ready || cfg.mode === 'desktop' || !cfg.ready)) {
          return { ...d, engine: 'desktop', directReady: cfg.ready, aiMode: cfg.mode, protocol: cfg.protocol }
        }
      } catch (e) {
        if (cfg.mode === 'desktop' || !cfg.ready) throw e
      }
    }
    if (cfg.ready) {
      return { ready: true, engine: 'direct', protocol: cfg.protocol, model: cfg.model, lang: '中文', transcribe: false, subtitles: false, maxChars: 120000, directReady: true, aiMode: cfg.mode }
    }
    return { ready: false, engine: 'direct', protocol: cfg.protocol, directReady: false, aiMode: cfg.mode }
  }

  async function run(req, desktopCall) {
    const cfg = await getConfig()
    const desktopOnly = req.kind === 'tracks' || req.kind === 'subtitles' || req.kind === 'transcribe'
    if (cfg.mode !== 'direct' || desktopOnly) {
      try {
        return await desktopCall()
      } catch (e) {
        if (desktopOnly || cfg.mode === 'desktop' || !cfg.ready) throw e
      }
    }
    return await startJob(req)
  }

  return { PROTOCOLS, CLIENT_PROFILES, defaultBaseUrl, getConfig, isDirectId, status, run, getJob, cancelJob, listModels, testConnection, ensureHostPermission, ensureApiHeaderRule, resolveClientProfile, buildProtocolRequest, extractStreamDelta, extractJson, buildMessages, parseResult }
})()
