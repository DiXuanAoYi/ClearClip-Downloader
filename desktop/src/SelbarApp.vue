<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { api, errorText } from './api'
import type { ActionDef, SelbarPayload } from './types'
import { checkSensitiveText, filterAndSortActions, mergeActions, pickSelbarSlots } from './actions'
import { useLanguage } from './i18n/useLanguage'
import { useAppStore } from './stores/app'

const app = useAppStore()
useLanguage()

interface HistoryEntry {
  id: number
  actionName: string
  result: string
  at: number
}

const HISTORY_KEY = 'cc.selbar.history'

const payload = ref<SelbarPayload | null>(null)
const allActions = ref<ActionDef[]>(mergeActions())
const msg = ref('')
const copied = ref(false)
const moreOpen = ref(false)
const histOpen = ref(false)
const search = ref('')
const cardTitle = ref('')
const cardBody = ref('')
const cardIssues = ref<{ from: string; to: string; reason: string }[]>([])
const cardErr = ref(false)
const busy = ref(false)
const speaking = ref(false)
const activeAction = ref<ActionDef | null>(null)
const activeSourceText = ref('')
const canUndo = ref(false)
const sensitivePending = ref<{ action: ActionDef; modifier: '' | 'retry' | 'shorter' | 'formal'; reason: string; text: string } | null>(null)
const history = ref<HistoryEntry[]>([])
const wrapEl = ref<HTMLElement | null>(null)

let jobId = 0
let unlistenShow: UnlistenFn | undefined
let unlistenHide: UnlistenFn | undefined
let unlistenActions: UnlistenFn | undefined
let msgTimer: number | undefined
let hideTimer: number | undefined
let undoTimer: number | undefined
let closing = false

const replaceEnabled = computed(() => Boolean(app.settings?.selbar?.replaceEnabled))
const sensitiveGuard = computed(() => app.settings?.selbar?.sensitiveGuard !== false)

const sortedActions = computed(() =>
  filterAndSortActions(allActions.value, {
    app: payload.value?.app ?? '',
    text: payload.value?.rawText || payload.value?.text || '',
    surface: 'selbar',
  }),
)

const slots = computed(() =>
  pickSelbarSlots(sortedActions.value, {
    app: payload.value?.app ?? '',
    text: payload.value?.rawText || payload.value?.text || '',
    maxAi: 4,
  }),
)

const primaryActions = computed(() => slots.value.primary)
const smartActionId = computed(() => slots.value.smartId)

const filteredMoreActions = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return sortedActions.value
  return sortedActions.value.filter(
    (a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q) || a.prompt.toLowerCase().includes(q),
  )
})

const showReplaceBtn = computed(() => {
  if (busy.value || cardErr.value || !cardBody.value) return false
  if (!replaceEnabled.value || !payload.value?.canReplace) return false
  return true
})

function loadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
    if (Array.isArray(raw)) history.value = raw.slice(0, 20)
  } catch {
    history.value = []
  }
}

function pushHistory(actionName: string, result: string) {
  const entry: HistoryEntry = { id: Date.now(), actionName, result: result.slice(0, 2000), at: Date.now() }
  history.value = [entry, ...history.value.filter((x) => x.result !== entry.result)].slice(0, 20)
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.value))
  } catch {
    /* 存不了就算了 */
  }
}

function say(t: string) {
  msg.value = t
  window.clearTimeout(msgTimer)
  msgTimer = window.setTimeout(() => (msg.value = ''), 2000)
}

function fit() {
  void nextTick(() => {
    const el = wrapEl.value
    if (!el) return
    const r = el.getBoundingClientRect()
    void api.selbarFit(Math.ceil(r.width) + 12, Math.ceil(r.height) + 12).catch(() => {})
  })
}

async function refreshActions() {
  try {
    const list = await api.actionsList()
    if (Array.isArray(list) && list.length) {
      allActions.value = list
      fit()
      return
    }
  } catch {
    /* 回退到设置里的覆盖项合并 */
  }
  allActions.value = mergeActions(app.settings?.selbar?.actions)
  fit()
}

function resetCard() {
  if (jobId) void api.writeCancel(jobId).catch(() => {})
  jobId = 0
  cardTitle.value = ''
  cardBody.value = ''
  cardIssues.value = []
  cardErr.value = false
  busy.value = false
  canUndo.value = false
  sensitivePending.value = null
  window.clearTimeout(undoTimer)
  fit()
}

function toggleMore() {
  moreOpen.value = !moreOpen.value
  histOpen.value = false
  if (moreOpen.value) search.value = ''
  fit()
}

function toggleHistory() {
  histOpen.value = !histOpen.value
  fit()
}

function openHistoryItem(h: HistoryEntry) {
  moreOpen.value = false
  histOpen.value = false
  cardTitle.value = `${h.actionName}（历史）`
  cardBody.value = h.result
  cardIssues.value = []
  cardErr.value = false
  busy.value = false
  fit()
}

async function doCopy() {
  try {
    const ok = await api.selbarCopy()
    if (!ok) {
      say('未取到选中文字')
      return
    }
    copied.value = true
    fit()
    window.clearTimeout(hideTimer)
    hideTimer = window.setTimeout(() => {
      copied.value = false
      void api.selbarHide().catch(() => {})
    }, 550)
  } catch (e) {
    say(errorText(e))
  }
}

async function doExcerpt() {
  moreOpen.value = false
  try {
    const ok = await api.selbarExcerpt()
    if (!ok) say('未取到选中文字')
  } catch (e) {
    say(errorText(e))
  }
}

async function doWrite() {
  moreOpen.value = false
  try {
    const ok = await api.selbarWrite()
    if (!ok) say('未取到选中文字')
  } catch (e) {
    say(errorText(e))
  }
}

async function doSpeak() {
  moreOpen.value = false
  try {
    if (speaking.value || window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel()
      speaking.value = false
      say('已停止朗读')
      return
    }
    const text = await api.selbarResolve()
    if (!text) return say('未取到选中文字')
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text.slice(0, 2000))
    u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US'
    u.onend = () => (speaking.value = false)
    u.onerror = () => (speaking.value = false)
    speaking.value = true
    window.speechSynthesis.speak(u)
    say('朗读中…')
  } catch {
    speaking.value = false
    say('无法朗读')
  }
}

function formatResult(res: Record<string, unknown> | undefined, fallbackText: string): { text: string; issues: { from: string; to: string; reason: string }[] } {
  if (!res) return { text: '（无结果）', issues: [] }
  if (typeof res.corrected === 'string') {
    const issues = Array.isArray(res.issues) ? (res.issues as { from: string; to: string; reason: string }[]) : []
    return { text: res.corrected || fallbackText, issues }
  }
  if (res.offline && typeof res.level === 'string') {
    return { text: `暂无可用 AI 模型，仅显示词汇等级：${res.level}`, issues: [] }
  }
  if (typeof res.meaning === 'string' || typeof res.lemma === 'string') {
    const lines = [
      `${String(res.lemma || fallbackText)} ${String(res.phonetic || '')}`.trim(),
      [res.pos, res.meaning].filter(Boolean).join(' '),
      res.context_meaning ? `语境释义：${String(res.context_meaning)}` : '',
      res.note ? String(res.note) : '',
    ].filter(Boolean)
    return { text: lines.join('\n') || '（无结果）', issues: [] }
  }
  if (Array.isArray(res.candidates) && res.candidates.length > 0) {
    const first = res.candidates[0] as string | { text?: string }
    const txt = typeof first === 'string' ? first : (first?.text ?? '')
    if (txt) return { text: txt, issues: [] }
  }
  if (typeof res.text === 'string' && res.text) {
    return { text: res.text, issues: [] }
  }
  return { text: '（无结果）', issues: [] }
}

async function runAction(action: ActionDef, modifier: '' | 'retry' | 'shorter' | 'formal' = '', bypassSensitive = false) {
  moreOpen.value = false
  histOpen.value = false
  resetCard()
  activeAction.value = action

  // 转写作窗继续类且为首次点击回复/人设时，可先出结果也可直接对话；若明确是人设则直接去写作窗
  if (action.id === 'persona') {
    await doWrite()
    return
  }

  try {
    const resolved = modifier && activeSourceText.value ? activeSourceText.value : await api.selbarResolve()
    const text = (resolved || payload.value?.rawText || payload.value?.text || '').trim()
    if (!text) {
      cardTitle.value = action.name
      cardErr.value = true
      cardBody.value = '没有取到选中的文字'
      fit()
      return
    }
    activeSourceText.value = text

    if (!bypassSensitive && sensitiveGuard.value) {
      const reason = payload.value?.sensitiveHint || checkSensitiveText(text)
      if (reason) {
        sensitivePending.value = { action, modifier, reason, text }
        fit()
        return
      }
    }

    const modLabel = modifier === 'shorter' ? ' · 更短' : modifier === 'formal' ? ' · 更正式' : modifier === 'retry' ? ' · 重试' : ''
    cardTitle.value = `${action.name}${modLabel}`
    cardBody.value = '正在处理…'
    busy.value = true
    fit()

    const id = await api.actionRun({
      actionId: action.id,
      text,
      app: payload.value?.app ?? '',
      candidates: 1,
      modifier,
    })
    jobId = id
    while (jobId === id) {
      await new Promise((r) => setTimeout(r, 420))
      if (jobId !== id) return
      const j = await api.writeJob(id)
      if (!j) break
      if (j.state === 'done') {
        const parsed = formatResult(j.result as Record<string, unknown> | undefined, text)
        cardBody.value = parsed.text
        cardIssues.value = parsed.issues
        busy.value = false
        jobId = 0
        pushHistory(action.name, parsed.text)
        fit()
        return
      }
      if (j.state === 'error') {
        cardErr.value = true
        cardBody.value = j.error || '处理失败'
        busy.value = false
        jobId = 0
        fit()
        return
      }
    }
  } catch (e) {
    cardTitle.value = action.name
    cardErr.value = true
    cardBody.value = errorText(e)
    busy.value = false
    fit()
  }
}

function confirmSensitiveSend() {
  const p = sensitivePending.value
  if (!p) return
  sensitivePending.value = null
  void runAction(p.action, p.modifier, true)
}

function cancelSensitiveSend() {
  sensitivePending.value = null
  fit()
}

async function copyCard() {
  if (!cardBody.value) return
  try {
    await navigator.clipboard.writeText(cardBody.value)
    say('已复制结果')
  } catch {
    say('复制失败')
  }
}

async function saveCardExcerpt() {
  if (!cardBody.value) return
  try {
    const ok = await api.selbarExcerptText(cardBody.value)
    say(ok ? '结果已存入摘录' : '无法存入摘录')
  } catch (e) {
    say(errorText(e))
  }
}

async function replaceOriginal() {
  if (!cardBody.value) return
  try {
    const res = await api.selbarReplace(cardBody.value)
    say(res)
    if (res === '已替换') {
      canUndo.value = true
      fit()
      window.clearTimeout(undoTimer)
      undoTimer = window.setTimeout(() => {
        canUndo.value = false
        fit()
      }, 6000)
    }
  } catch (e) {
    say(errorText(e))
  }
}

async function undoReplace() {
  window.clearTimeout(undoTimer)
  canUndo.value = false
  const ok = await api.selbarUndo().catch(() => false)
  say(ok ? '已撤销替换' : '无法撤销，请在原程序按 Ctrl+Z')
  fit()
}

async function continueInWrite() {
  const sendText = !cardErr.value && cardBody.value ? cardBody.value : activeSourceText.value
  try {
    const ok = await api.selbarContinue(sendText)
    if (!ok) say('未取到文字')
  } catch (e) {
    say(errorText(e))
  }
}

function openActionsManager() {
  moreOpen.value = false
  void api.selbarOpenActions().catch(() => {})
}

async function offThisApp() {
  try {
    await api.selbarOffApp()
  } catch {
    /* ignore */
  }
}

function closeBar() {
  if (closing) return
  closing = true
  window.clearTimeout(hideTimer)
  window.clearTimeout(undoTimer)
  moreOpen.value = false
  histOpen.value = false
  sensitivePending.value = null
  if (jobId) void api.writeCancel(jobId).catch(() => {})
  jobId = 0
  if (speaking.value || window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel()
    speaking.value = false
  }
  void api.selbarHide().catch(() => {})
  window.setTimeout(() => {
    closing = false
  }, 150)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') closeBar()
}

function maybeRunAutoAction(p: SelbarPayload | null) {
  if (!p?.autoAction) return
  const target = allActions.value.find((a) => a.id === p.autoAction && !a.hidden)
  if (target) void runAction(target)
}

onMounted(async () => {
  document.documentElement.style.background = 'transparent'
  document.body.style.background = 'transparent'
  window.addEventListener('keydown', onKey)
  loadHistory()
  await app.load().catch(() => {})
  await refreshActions()
  payload.value = await api.selbarState().catch(() => null)
  maybeRunAutoAction(payload.value)

  unlistenShow = await api.onSelbarShow((p) => {
    closing = false
    window.clearTimeout(hideTimer)
    copied.value = false
    msg.value = ''
    moreOpen.value = false
    histOpen.value = false
    payload.value = p
    resetCard()
    maybeRunAutoAction(p)
  })
  unlistenHide = await api.onSelbarHide(() => {
    window.clearTimeout(hideTimer)
    window.clearTimeout(undoTimer)
    copied.value = false
    msg.value = ''
    moreOpen.value = false
    histOpen.value = false
    sensitivePending.value = null
    canUndo.value = false
    if (speaking.value || window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel()
      speaking.value = false
    }
    if (jobId) void api.writeCancel(jobId).catch(() => {})
    jobId = 0
    cardTitle.value = ''
    cardBody.value = ''
    cardIssues.value = []
    cardErr.value = false
    busy.value = false
  })
  unlistenActions = await api.onActionsChanged(() => {
    void app.load().catch(() => {})
    void refreshActions()
  })
  fit()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.clearTimeout(msgTimer)
  window.clearTimeout(hideTimer)
  window.clearTimeout(undoTimer)
  unlistenShow?.()
  unlistenHide?.()
  unlistenActions?.()
  if (jobId) void api.writeCancel(jobId).catch(() => {})
})
</script>

<template>
  <div class="stage">
    <div ref="wrapEl" class="wrap">
      <div class="bar">
        <button type="button" class="copy" :class="{ ok: copied }" title="复制选中的文字（保留原有换行）" @mousedown.prevent @click="doCopy">{{ copied ? '✓ 已复制' : '复制' }}</button>
        <span class="sep" />
        <button
          v-for="a in primaryActions"
          :key="a.id"
          type="button"
          class="act"
          :class="{ smart: a.id === smartActionId }"
          :title="a.hotkey ? `${a.name}（${a.hotkey}）` : a.name"
          @mousedown.prevent
          @click="runAction(a)"
        >
          <span v-if="a.id === smartActionId" class="spark" aria-hidden="true">✦</span>{{ a.name }}
        </button>
        <button type="button" title="在写作浮窗中改写或回复" @mousedown.prevent @click="doWrite">写作</button>
        <button type="button" class="morebtn" :class="{ on: moreOpen }" title="展开全部操作与搜索" @mousedown.prevent @click="toggleMore">更多 ▾</button>
        <span class="sep" />
        <button v-if="payload?.app" type="button" class="mute" :title="`不再在 ${payload.app} 中自动弹出`" @mousedown.prevent @click="offThisApp">禁</button>
        <button type="button" class="mute" title="关闭（Esc）" aria-label="关闭" @mousedown.prevent="closeBar" @click.prevent="closeBar">✕</button>
      </div>

      <div v-if="msg" class="toast">{{ msg }}</div>

      <!-- 更多操作下拉面板 -->
      <div v-if="moreOpen" class="menu">
        <input v-model="search" class="search" type="search" placeholder="搜索操作…" aria-label="搜索操作" @input="fit" />
        <div class="menulist">
          <button v-for="a in filteredMoreActions" :key="a.id" type="button" class="mitem" @click="runAction(a)">
            <span class="micon">{{ a.icon || '·' }}</span>
            <span class="mname">{{ a.name }}</span>
            <span v-if="a.hotkey" class="mhk">{{ a.hotkey }}</span>
          </button>
          <div v-if="!filteredMoreActions.length" class="mempty">没有匹配的操作</div>
        </div>
        <div class="mfoot">
          <button type="button" class="mtool" @click="doSpeak">{{ speaking ? '■ 停止朗读' : '朗读' }}</button>
          <button type="button" class="mtool" @click="doExcerpt">摘录</button>
          <button type="button" class="mtool" :class="{ on: histOpen }" @click="toggleHistory">历史 ({{ history.length }})</button>
          <span class="grow" />
          <button type="button" class="mtool manage" @click="openActionsManager">操作管理</button>
        </div>
        <div v-if="histOpen" class="hlist">
          <div v-if="!history.length" class="mempty">暂无操作历史</div>
          <button v-for="h in history.slice(0, 8)" :key="h.id" type="button" class="hitem" @click="openHistoryItem(h)">
            <b>{{ h.actionName }}</b>
            <span>{{ h.result.slice(0, 48) }}</span>
          </button>
        </div>
      </div>

      <!-- 敏感内容发送前拦截确认 -->
      <div v-if="sensitivePending" class="card warn-card" role="alert">
        <div class="hd">
          <b>敏感内容提醒</b>
          <span class="grow" />
          <button type="button" class="mini" @click="cancelSensitiveSend">取消</button>
        </div>
        <div class="body warn-body">
          {{ sensitivePending.reason }}。为保护隐私，已默认拦截本次发往 AI 的请求，确定要继续执行「{{ sensitivePending.action.name }}」吗？
        </div>
        <div class="foot">
          <button type="button" class="mini primary" @click="confirmSensitiveSend">仍然发送</button>
          <button type="button" class="mini" @click="cancelSensitiveSend">取消</button>
        </div>
      </div>

      <!-- AI 结果卡片 -->
      <div v-if="cardTitle" class="card">
        <div class="hd">
          <b>{{ cardTitle }}</b>
          <span class="grow" />
          <button v-if="!busy && !cardErr" type="button" class="mini" @click="copyCard">复制结果</button>
          <button v-if="!busy && !cardErr" type="button" class="mini" @click="saveCardExcerpt">存摘录</button>
          <button type="button" class="mini" @click="resetCard">收起</button>
        </div>
        <div v-if="cardIssues.length" class="issues">
          <div v-for="(it, idx) in cardIssues.slice(0, 6)" :key="idx" class="issue">
            <span class="del">{{ it.from }}</span> → <span class="add">{{ it.to }}</span>
            <small v-if="it.reason">（{{ it.reason }}）</small>
          </div>
        </div>
        <div class="body" :class="{ err: cardErr }">{{ cardBody }}</div>
        <div v-if="!busy && !cardErr && cardBody" class="foot">
          <button v-if="activeAction" type="button" class="mini" @click="runAction(activeAction, 'retry', true)">再来一次</button>
          <button v-if="activeAction" type="button" class="mini" @click="runAction(activeAction, 'shorter', true)">更短</button>
          <button v-if="activeAction" type="button" class="mini" @click="runAction(activeAction, 'formal', true)">更正式</button>
          <span class="grow" />
          <button v-if="canUndo" type="button" class="mini warn-btn" @click="undoReplace">撤销替换</button>
          <button v-if="showReplaceBtn" type="button" class="mini" :class="{ primary: activeAction?.output === 'replace' }" @click="replaceOriginal">替换原文</button>
          <button type="button" class="mini" :class="{ primary: activeAction?.output === 'continue' }" @click="continueInWrite">在写作窗继续</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
html, body, #app { background: transparent !important; overflow: hidden; margin: 0; padding: 0; }
</style>

<style scoped>
.stage { padding: 4px; display: inline-block; }
.wrap { display: inline-flex; flex-direction: column; gap: 6px; width: max-content; }
.bar {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px 6px;
  border-radius: 10px;
  background: var(--cc-card);
  border: 1px solid var(--cc-line-strong);
  box-shadow: var(--cc-sh-2);
  color: var(--cc-fg);
  font-size: 12.5px;
}
.bar button {
  border: 0;
  background: transparent;
  color: inherit;
  padding: 4px 8px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
  font: inherit;
}
.bar button:hover { background: var(--cc-acc-soft); }
.bar button.copy { color: var(--cc-acc-text); font-weight: 700; }
.bar button.copy.ok { color: var(--cc-ok); }
.bar button.smart { color: var(--cc-acc-text); font-weight: 600; }
.bar .spark { margin-right: 2px; font-size: 10px; }
.bar button.morebtn.on { background: var(--cc-acc-soft); color: var(--cc-acc-text); }
.bar button.mute { color: var(--cc-mute); padding: 4px 6px; }
.bar .sep { width: 1px; height: 14px; background: var(--cc-line-strong); margin: 0 2px; }
.toast {
  align-self: flex-start;
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--cc-card);
  border: 1px solid var(--cc-line-strong);
  color: var(--cc-cyan);
}
.menu {
  width: 300px;
  max-width: 92vw;
  background: var(--cc-card);
  color: var(--cc-fg);
  border: 1px solid var(--cc-line-strong);
  border-radius: 12px;
  box-shadow: var(--cc-sh-2);
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
}
.search {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-inset);
  color: var(--cc-fg);
  border-radius: 7px;
  padding: 5px 8px;
  font: inherit;
  outline: none;
}
.search:focus { border-color: var(--cc-acc); }
.menulist {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  max-height: 220px;
  overflow: auto;
}
.mitem {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  border-radius: 7px;
  padding: 5px 7px;
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.mitem:hover { background: var(--cc-acc-soft); border-color: var(--cc-line-strong); }
.micon { width: 16px; text-align: center; color: var(--cc-acc-text); flex: none; }
.mname { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mhk { font-size: 10px; color: var(--cc-mute); }
.mempty { grid-column: 1 / -1; color: var(--cc-mute); text-align: center; padding: 10px 4px; font-size: 12px; }
.mfoot {
  display: flex;
  align-items: center;
  gap: 4px;
  border-top: 1px solid var(--cc-line);
  padding-top: 6px;
}
.mtool {
  border: 1px solid var(--cc-line-strong);
  background: transparent;
  color: var(--cc-fg);
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11.5px;
  cursor: pointer;
}
.mtool:hover, .mtool.on { background: var(--cc-acc-soft); color: var(--cc-acc-text); }
.mtool.manage { color: var(--cc-acc-text); }
.hlist {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 150px;
  overflow: auto;
  border-top: 1px solid var(--cc-line);
  padding-top: 6px;
}
.hitem {
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: 1px solid var(--cc-line);
  background: var(--cc-inset);
  color: inherit;
  border-radius: 6px;
  padding: 5px 7px;
  text-align: left;
  cursor: pointer;
  font-size: 11.5px;
}
.hitem:hover { border-color: var(--cc-acc); }
.hitem span { color: var(--cc-mute); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card {
  width: 420px;
  max-width: 94vw;
  background: var(--cc-card);
  color: var(--cc-fg);
  border: 1px solid var(--cc-line-strong);
  border-radius: 12px;
  box-shadow: var(--cc-sh-2);
  padding: 10px 12px;
  font-size: 13px;
}
.warn-card { border-color: var(--cc-warn); }
.warn-body { color: var(--cc-warn); }
.card .hd { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.grow { flex: 1; }
.card .mini {
  border: 1px solid var(--cc-line-strong);
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.card .mini:hover { background: var(--cc-acc-soft); }
.card .mini.primary {
  background: var(--cc-acc);
  border-color: var(--cc-acc);
  color: var(--cc-on-acc);
  font-weight: 600;
}
.card .mini.warn-btn { border-color: var(--cc-warn); color: var(--cc-warn); }
.card .body { white-space: pre-wrap; line-height: 1.65; max-height: 260px; overflow: auto; user-select: text; }
.card .body.err { color: var(--cc-err); }
.issues {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--cc-inset);
  font-size: 12px;
}
.issue .del { color: var(--cc-err); text-decoration: line-through; }
.issue .add { color: var(--cc-ok); font-weight: 600; }
.issue small { color: var(--cc-mute); }
.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--cc-line);
}
</style>
