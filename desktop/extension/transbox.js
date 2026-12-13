// 独立翻译窗：输入或粘贴一段文字，用开着的翻译服务各翻一遍，并排给出结果；支持反译校对、历史记录与收藏、存进清影摘录。
const $ = (id) => document.getElementById(id)
const T = globalThis.ccTrans
let cfg = T.normalizeCfg(undefined)
let lastResults = []
let history = []
const HIST_MAX = 80

const esc = (s) => String(s)

function updateCharCount() {
  const txt = $('src').value
  const words = txt.trim() ? txt.trim().split(/\s+/).length : 0
  $('charCount').textContent = `${txt.length} 字符${words > 1 ? ` · ${words} 词` : ''}`
}

function renderEngines() {
  const on = T.activeEngines(cfg)
  const box = $('engines')
  box.replaceChildren()
  for (const e of on) {
    const l = document.createElement('label')
    const c = document.createElement('input')
    c.type = 'checkbox'
    c.checked = true
    c.value = e
    l.append(c, document.createTextNode(T.ENGINE_NAMES[e] || e))
    box.append(l)
  }
}

function fillTargets() {
  const sel = $('target')
  sel.replaceChildren()
  for (const l of T.LANGS) {
    const o = document.createElement('option')
    o.value = l.code
    o.textContent = `${l.name}（${l.code}）`
    sel.append(o)
  }
  sel.value = cfg.target
}

async function saveHistory() {
  try {
    await api.storage.local.set({ transHistory: history.slice(0, HIST_MAX) })
  } catch {
    /* ignore */
  }
}

function pushHistory(srcText, target, results) {
  const firstOk = results.find((x) => !x.error && x.text)
  if (!firstOk) return
  const key = `${target}::${srcText.trim().slice(0, 300)}`
  const existing = history.find((h) => h.key === key)
  const item = {
    id: existing?.id || `th_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    key,
    src: srcText.trim().slice(0, 2000),
    out: firstOk.text.slice(0, 2000),
    engine: firstOk.name,
    target,
    star: existing?.star || false,
    at: Date.now(),
  }
  history = [item, ...history.filter((h) => h.key !== key)].slice(0, HIST_MAX)
  void saveHistory()
  renderHistory()
}

function renderHistory() {
  const box = $('histList')
  if (!box) return
  const q = ($('histQ')?.value || '').trim().toLowerCase()
  const starOnly = !!$('histStarOnly')?.checked
  const list = history.filter((h) => (!starOnly || h.star) && (!q || h.src.toLowerCase().includes(q) || h.out.toLowerCase().includes(q)))
  box.replaceChildren()
  if (!list.length) {
    const empty = document.createElement('div')
    empty.className = 'mute'
    empty.textContent = history.length ? '没有匹配的历史记录' : '暂无翻译历史'
    box.append(empty)
    return
  }
  for (const h of list) {
    const row = document.createElement('div')
    row.className = 'tb-hitem'
    const body = document.createElement('div')
    body.className = 'tb-hbody'
    const s = document.createElement('div')
    s.className = 'tb-hsrc'
    s.textContent = h.src
    const sub = document.createElement('div')
    sub.className = 'tb-hsub'
    sub.textContent = `[${h.target} · ${h.engine}] ${h.out}`
    body.append(s, sub)
    body.onclick = () => {
      $('src').value = h.src
      $('target').value = h.target
      updateCharCount()
      void go()
    }
    const star = document.createElement('button')
    star.className = 'sec small'
    star.textContent = h.star ? '★' : '☆'
    star.title = h.star ? '取消收藏' : '收藏'
    star.onclick = (e) => {
      e.stopPropagation()
      h.star = !h.star
      void saveHistory()
      renderHistory()
    }
    const del = document.createElement('button')
    del.className = 'sec small'
    del.textContent = '删'
    del.onclick = (e) => {
      e.stopPropagation()
      history = history.filter((x) => x.id !== h.id)
      void saveHistory()
      renderHistory()
    }
    row.append(body, star, del)
    box.append(row)
  }
}

function card(r) {
  const el = document.createElement('div')
  el.className = `card${r.error ? ' err' : ''}`
  const head = document.createElement('div')
  head.className = 'eng'
  const name = document.createElement('span')
  name.textContent = r.name
  const grow = document.createElement('span')
  grow.className = 'grow'
  head.append(name, grow)
  const txt = document.createElement('div')
  txt.className = 'txt'
  txt.textContent = r.error || r.text || ''
  if (!r.error && r.text) {
    const swap = document.createElement('button')
    swap.className = 'sec'
    swap.textContent = '反译'
    swap.title = '把译文填回输入框并切换目标语言，方便回译校对'
    swap.onclick = () => {
      $('src').value = r.text
      const cur = $('target').value
      $('target').value = cur.startsWith('zh') ? 'en' : 'zh-CN'
      updateCharCount()
      void go()
    }
    const clip = document.createElement('button')
    clip.className = 'sec'
    clip.textContent = '存摘录'
    clip.onclick = async () => {
      const res = await api.runtime.sendMessage({ type: 'cc-note', text: `${$('src').value.trim()}\n→ ${r.text}` }).catch(() => null)
      clip.textContent = res?.ok ? '已存' : '失败'
      setTimeout(() => (clip.textContent = '存摘录'), 1400)
    }
    const copy = document.createElement('button')
    copy.className = 'sec'
    copy.textContent = '复制'
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(r.text)
        copy.textContent = '已复制'
      } catch {
        copy.textContent = '复制失败'
      }
      setTimeout(() => (copy.textContent = '复制'), 1200)
    }
    const say = document.createElement('button')
    say.className = 'sec'
    say.textContent = '朗读'
    say.onclick = () => {
      speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance(r.text)
      u.lang = $('target').value
      speechSynthesis.speak(u)
    }
    head.append(swap, clip, say, copy)
  }
  el.append(head, txt)
  return el
}

async function go() {
  const text = $('src').value
  if (!text.trim()) return
  const engines = [...$('engines').querySelectorAll('input:checked')].map((c) => c.value)
  $('go').disabled = true
  $('msg').textContent = '翻译中…'
  $('out').replaceChildren()
  lastResults = []
  $('copyAll').disabled = true
  try {
    const r = await api.runtime.sendMessage({ type: 'cc-trbox', text, target: $('target').value, engines })
    $('msg').textContent = ''
    if (!r || !r.results) {
      $('msg').textContent = '没有响应，刷新一下这个页面再试'
      return
    }
    lastResults = r.results
    $('copyAll').disabled = !lastResults.some((x) => !x.error && x.text)
    for (const x of r.results) $('out').append(card(x))
    pushHistory(text, $('target').value, r.results)
  } catch (e) {
    $('msg').textContent = `翻译失败：${esc(e?.message || e)}`
  } finally {
    $('go').disabled = false
  }
}

async function init() {
  const { transCfg, transboxText, transHistory } = await api.storage.local.get(['transCfg', 'transboxText', 'transHistory'])
  cfg = T.normalizeCfg(transCfg)
  history = Array.isArray(transHistory) ? transHistory : []
  fillTargets()
  renderEngines()
  renderHistory()
  if (transboxText) {
    $('src').value = String(transboxText).slice(0, 5000)
    await api.storage.local.remove('transboxText')
  }
  updateCharCount()
  $('src').focus()
  if ($('src').value.trim()) void go()
}

$('go').onclick = go
$('src').addEventListener('input', updateCharCount)
$('clearSrc').onclick = () => {
  $('src').value = ''
  $('out').replaceChildren()
  lastResults = []
  $('copyAll').disabled = true
  updateCharCount()
  $('src').focus()
}
$('copyAll').onclick = async () => {
  const ok = lastResults.filter((x) => !x.error && x.text)
  if (!ok.length) return
  const md = [`原文：\n${$('src').value.trim()}`, ...ok.map((x) => `【${x.name}】\n${x.text}`)].join('\n\n')
  try {
    await navigator.clipboard.writeText(md)
    $('msg').textContent = '已复制全部对照结果'
  } catch {
    $('msg').textContent = '复制失败'
  }
}
$('histQ')?.addEventListener('input', renderHistory)
$('histStarOnly')?.addEventListener('change', renderHistory)
$('histClear')?.addEventListener('click', () => {
  history = history.filter((h) => h.star)
  void saveHistory()
  renderHistory()
})
$('src').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
    e.preventDefault()
    void go()
  }
})
void init()
