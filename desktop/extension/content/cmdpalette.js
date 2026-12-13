// 页内快捷命令面板（Spotlight 风格）：按快捷键呼出，键盘搜索即可一键触发扩展任意功能。再注入一次 = 关闭。
;(() => {
  if (globalThis.__ccCmdPaletteStop) {
    globalThis.__ccCmdPaletteStop()
    return
  }
  const { mount, h, send, toast } = globalThis.ccUI

  const COMMANDS = [
    { id: 'overview', label: '打开页面媒体总览（采图 / 打包 ZIP / 嗅探）', keys: 'media image zip overview 媒体 图片 总览' },
    { id: 'shot', label: '截图翻译（框选识字并原位覆盖译文）', keys: 'shot translate ocr 截图 翻译' },
    { id: 'shotAreaEdit', label: '区域截图并进入标注 / 打码编辑台', keys: 'screenshot area edit mosaic 截图 标注 打码' },
    { id: 'shotVisibleEdit', label: '可见区域截图并进入标注编辑台', keys: 'screenshot visible edit 截图 可见 标注' },
    { id: 'shotFull', label: '整页长截图', keys: 'screenshot full long 长截图 整页' },
    { id: 'sublayer', label: '开关双语字幕层', keys: 'subtitle srt vtt 字幕 双语' },
    { id: 'vsum', label: '打开 / 收起视频摘要面板', keys: 'summary video ai 视频 摘要 总结' },
    { id: 'webtrans', label: '翻译 / 还原当前网页', keys: 'translate web 网页 翻译' },
    { id: 'transbox', label: '打开独立多引擎翻译窗', keys: 'transbox 翻译窗' },
    { id: 'md', label: '保存当前网页为 Markdown（分栏预览 / 图文 ZIP）', keys: 'markdown md save 保存 网页' },
    { id: 'collage', label: '打开拼图与标注工作台', keys: 'collage stitch 拼图 拼接 编辑' },
    { id: 'stashWindow', label: '收起当前窗口全部标签页到标签收纳', keys: 'stash tabs window 收起 标签页 内存' },
    { id: 'openTabStash', label: '打开「标签收纳」全屏工作台', keys: 'stash tabs later manager 标签 收纳 稍后看 工作台' },
    { id: 'later', label: '把当前网页加入「标签收纳 / 稍后看」', keys: 'later bookmark stash 稍后看 收纳 收藏' },
    { id: 'writing', label: '打开 AI 写作浮窗', keys: 'writing ai rewrite 写作 改写 润色' },
    { id: 'openHighlights', label: '打开「网页高亮与批注」管理页', keys: 'highlights notes 高亮 批注 摘录' },
    { id: 'openOptions', label: '打开扩展全屏设置中心', keys: 'options settings config 设置 备份' },
  ]

  const ui = mount(`
    .bg { position: fixed; inset: 0; background: rgba(0,0,0,0.35); display: flex; align-items: flex-start; justify-content: center; padding-top: 14vh; z-index: 2147483647; }
    .box { width: min(520px, calc(100vw - 24px)); background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 18px 48px rgba(0,0,0,0.35); overflow: hidden; font: 13.5px/1.4 system-ui, sans-serif; }
    .in { width: 100%; box-sizing: border-box; border: 0; border-bottom: 1px solid var(--line); padding: 12px 14px; font-size: 14.5px; background: var(--bg); color: var(--fg); outline: none; }
    .lst { max-height: 320px; overflow-y: auto; padding: 6px; }
    .it { padding: 8px 10px; border-radius: 8px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; }
    .it.on { background: var(--acc); color: var(--onacc); }
    .ft { padding: 6px 12px; font-size: 11.5px; color: var(--mute); border-top: 1px solid var(--line); display: flex; justify-content: space-between; }
  `)

  const inp = h('input', { class: 'in', type: 'text', placeholder: '输入关键词搜索清影功能（如：截图、字幕、拼图、稍后看）…' })
  const lst = h('div', { class: 'lst' })
  const ft = h('div', { class: 'ft' }, h('span', { text: '↑↓ 选择 · Enter 执行 · Esc 关闭' }), h('span', { text: 'ClearClip 命令面板' }))
  const box = h('div', { class: 'box' }, inp, lst, ft)
  const bg = h('div', { class: 'bg' }, box)
  ui.add(bg)

  let filtered = [...COMMANDS]
  let idx = 0

  const stop = () => {
    document.removeEventListener('keydown', onKey, true)
    ui.remove()
    globalThis.__ccCmdPaletteStop = null
  }
  globalThis.__ccCmdPaletteStop = stop

  async function runCmd(cmd) {
    document.removeEventListener('keydown', onKey, true)
    bg.remove()
    globalThis.__ccCmdPaletteStop = null
    const r = await send({ type: 'cc-cmd-exec', cmd: cmd.id })
    if (!r.ok && r.error) {
      toast(ui, r.error, true, 2200)
      setTimeout(() => ui.remove(), 2400)
    } else {
      ui.remove()
    }
  }

  function render() {
    const q = inp.value.trim().toLowerCase()
    filtered = q ? COMMANDS.filter((c) => `${c.label} ${c.keys}`.toLowerCase().includes(q)) : [...COMMANDS]
    if (idx >= filtered.length) idx = Math.max(0, filtered.length - 1)
    lst.replaceChildren()
    filtered.forEach((c, i) => {
      const row = h('div', { class: `it${i === idx ? ' on' : ''}`, text: c.label })
      row.onmouseenter = () => {
        idx = i
        render()
      }
      row.onclick = () => void runCmd(c)
      lst.append(row)
    })
  }

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      stop()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      idx = filtered.length ? (idx + 1) % filtered.length : 0
      render()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      idx = filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0
      render()
    } else if (e.key === 'Enter' && filtered[idx]) {
      e.preventDefault()
      void runCmd(filtered[idx])
    }
  }

  bg.addEventListener('mousedown', (e) => e.target === bg && stop())
  inp.addEventListener('input', () => {
    idx = 0
    render()
  })
  document.addEventListener('keydown', onKey, true)
  render()
  inp.focus()
})()
