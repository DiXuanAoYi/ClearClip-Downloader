// Markdown 预览页：左右分栏编辑与安全实时预览、YAML Frontmatter、字数统计、图片处理及打包图文 ZIP。
;(() => {
  const $ = (id) => document.getElementById(id)
  const msg = (t, cls = '') => {
    $('msg').textContent = t
    $('msg').className = cls
  }
  let data = { title: '', url: '', markdown: '', selection: false, chars: 0 }
  let rawBody = ''

  const escH = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

  /** 轻量安全的 Markdown 渲染（转义 HTML，只允许 http/https/data 链接和图片）。 */
  function renderMdSafe(src) {
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n')
    const out = []
    let inCode = false
    let codeBuf = []
    const inline = (t) =>
      escH(t)
        .replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '<img alt="$1" src="$2" referrerpolicy="no-referrer" />')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')

    for (const ln of lines) {
      if (/^```/.test(ln)) {
        if (inCode) {
          out.push(`<pre><code>${escH(codeBuf.join('\n'))}</code></pre>`)
          codeBuf = []
          inCode = false
        } else {
          inCode = true
        }
        continue
      }
      if (inCode) {
        codeBuf.push(ln)
        continue
      }
      const hm = ln.match(/^(#{1,4})\s+(.+)$/)
      if (hm) out.push(`<h${hm[1].length}>${inline(hm[2])}</h${hm[1].length}>`)
      else if (/^>\s?/.test(ln)) out.push(`<blockquote>${inline(ln.replace(/^>\s?/, ''))}</blockquote>`)
      else if (/^[-*+]\s+/.test(ln)) out.push(`<div>• ${inline(ln.replace(/^[-*+]\s+/, ''))}</div>`)
      else if (!ln.trim()) out.push('<div style="height:8px"></div>')
      else out.push(`<p style="margin:6px 0">${inline(ln)}</p>`)
    }
    if (inCode && codeBuf.length) out.push(`<pre><code>${escH(codeBuf.join('\n'))}</code></pre>`)
    return out.join('\n')
  }

  function composeMarkdown() {
    let body = rawBody
    if ($('imgMode').value === 'strip') body = body.replace(/!\[[^\]]*\]\([^)]+\)\n?/g, '')
    if ($('fmOn').checked) {
      const tags = $('fmTags')
        .value.split(/[,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const fm = [
        '---',
        `title: "${String(data.title || '').replace(/"/g, '\\"')}"`,
        `source: "${String(data.url || '').replace(/"/g, '\\"')}"`,
        `saved: "${new Date().toISOString()}"`,
        ...(tags.length ? [`tags: [${tags.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ')}]`] : []),
        '---',
        '',
      ].join('\n')
      return fm + body
    }
    return body
  }

  function refreshPreview() {
    const val = $('md').value
    const imgCount = (val.match(/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/g) || []).length
    $('stats').textContent = ` · ${val.length} 字 · ${imgCount} 张图`
    $('preview').innerHTML = renderMdSafe(val)
  }

  function rebuildFromOptions() {
    $('md').value = composeMarkdown()
    refreshPreview()
  }

  async function init() {
    const key = new URLSearchParams(location.search).get('k')
    const got = key ? (await sessionStore.get(key))[key] : null
    if (!got) {
      $('md').disabled = true
      return msg('预览已过期，请回到原页面重新保存。', 'err')
    }
    data = got
    rawBody = data.markdown || ''
    $('md').value = rawBody
    document.title = `Markdown · ${data.title || data.url}`
    $('info').textContent = data.selection ? '来自选中文字' : '自动识别正文'
    refreshPreview()
  }

  $('md').addEventListener('input', () => {
    if (!$('fmOn').checked && $('imgMode').value === 'keep') rawBody = $('md').value
    refreshPreview()
  })
  $('fmOn').onchange = rebuildFromOptions
  $('fmTags').oninput = () => $('fmOn').checked && rebuildFromOptions()
  $('imgMode').onchange = rebuildFromOptions

  $('save').onclick = () => {
    const blob = new Blob([$('md').value], { type: 'text/markdown;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = captureName(data.title, new Date(), 'md')
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    msg('已保存到下载文件夹', 'ok')
  }

  $('saveZip').onclick = async () => {
    const mdText = $('md').value
    const re = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g
    const urls = [...new Set([...mdText.matchAll(re)].map((m) => m[2]))]
    $('saveZip').disabled = true
    const entries = []
    let rewritten = mdText
    let okImgs = 0
    for (let i = 0; i < urls.length; i++) {
      const u = urls[i]
      msg(`正在下载文中图片（${i + 1} / ${urls.length}）…`)
      try {
        const r = await api.runtime.sendMessage({ type: 'cc-fetch-image', url: u, referrer: data.url || '' })
        if (!r?.ok || !r.dataUrl) continue
        const blob = await (await fetch(r.dataUrl)).blob()
        const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'png'
        const rel = `assets/img_${String(i + 1).padStart(2, '0')}.${ext}`
        entries.push({ name: rel, data: new Uint8Array(await blob.arrayBuffer()) })
        rewritten = rewritten.split(u).join(rel)
        okImgs++
      } catch {
        /* 跳过抓不到的图片，保留原链接 */
      }
    }
    const mdName = captureName(data.title, new Date(), 'md')
    entries.unshift({ name: mdName, data: rewritten })
    const zipBytes = ccZip.buildZip(entries)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([zipBytes], { type: 'application/zip' }))
    a.download = mdName.replace(/\.md$/i, '.zip')
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 8000)
    $('saveZip').disabled = false
    msg(`已打包 ZIP（含 ${okImgs} 张本地图片）`, 'ok')
  }

  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('md').value)
      msg('已复制', 'ok')
    } catch {
      msg('复制失败，请手动选中文字复制', 'err')
    }
  }
  $('toApp').onclick = async () => {
    try {
      const c = await getConfig()
      const r = await call('/api/send', { text: $('md').value.slice(0, 20000), device: c.device, name: browserName(), note: true })
      msg(r.state === 'pending_pair' ? '第一次使用：请在电脑上点“允许”完成配对' : '已存进清影的摘录（生词与摘录 → 摘录）', 'ok')
    } catch (e) {
      msg(e.message, 'err')
    }
  }
  init()
})()
