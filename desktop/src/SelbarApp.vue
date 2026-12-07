<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { api, errorText } from './api'
import type { SelbarPayload } from './types'
import { useLanguage } from './i18n/useLanguage'
import { useAppStore } from './stores/app'

const app = useAppStore()
useLanguage()

const payload = ref<SelbarPayload | null>(null)
const msg = ref('')
const copied = ref(false)
const cardTitle = ref('')
const cardBody = ref('')
const cardErr = ref(false)
const busy = ref(false)
const speaking = ref(false)
const wrapEl = ref<HTMLElement | null>(null)
let jobId = 0
let unlistenShow: UnlistenFn | undefined
let unlistenHide: UnlistenFn | undefined
let msgTimer: number | undefined
let hideTimer: number | undefined
let closing = false

function say(t: string) {
  msg.value = t
  window.clearTimeout(msgTimer)
  msgTimer = window.setTimeout(() => (msg.value = ''), 1800)
}

function fit() {
  void nextTick(() => {
    const el = wrapEl.value
    if (!el) return
    const r = el.getBoundingClientRect()
    void api.selbarFit(Math.ceil(r.width) + 12, Math.ceil(r.height) + 12).catch(() => {})
  })
}

function resetCard() {
  if (jobId) void api.writeCancel(jobId).catch(() => {})
  jobId = 0
  cardTitle.value = ''
  cardBody.value = ''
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
  try {
    const ok = await api.selbarExcerpt()
    if (!ok) say('未取到选中文字')
  } catch (e) {
    say(errorText(e))
  }
}

async function doWrite() {
  try {
    const ok = await api.selbarWrite()
    if (!ok) say('未取到选中文字')
  } catch (e) {
    say(errorText(e))
  }
}

async function doSpeak() {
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

async function doAi(mode: 'translate' | 'explain') {
  resetCard()
  cardTitle.value = mode === 'translate' ? '翻译' : '释义'
  cardBody.value = '正在处理…'
  busy.value = true
  fit()
  try {
    const text = await api.selbarResolve()
    if (!text) {
      cardErr.value = true
      cardBody.value = '没有取到选中的文字'
      busy.value = false
      fit()
      return
    }
    const req =
      mode === 'translate'
        ? { kind: 'write', text, write: { action: 'translate', target: /[\u4e00-\u9fff]/.test(text) ? 'English' : '简体中文', candidates: 1 } }
        : { kind: 'explain', text }
    const id = await api.writeRun(req)
    jobId = id
    while (jobId === id) {
      await new Promise((r) => setTimeout(r, 450))
      if (jobId !== id) return
      const j = await api.writeJob(id)
      if (!j) break
      if (j.state === 'done') {
        const first = j.result?.candidates?.[0]
        const candText = typeof first === 'string' ? first : first?.text
        cardBody.value = j.result?.text || candText || '（无结果）'
        busy.value = false
        jobId = 0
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
    cardErr.value = true
    cardBody.value = errorText(e)
    busy.value = false
    fit()
  }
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

onMounted(async () => {
  document.documentElement.style.background = 'transparent'
  document.body.style.background = 'transparent'
  window.addEventListener('keydown', onKey)
  await app.load().catch(() => {})
  payload.value = await api.selbarState().catch(() => null)
  unlistenShow = await api.onSelbarShow((p) => {
    closing = false
    window.clearTimeout(hideTimer)
    copied.value = false
    msg.value = ''
    payload.value = p
    resetCard()
  })
  unlistenHide = await api.onSelbarHide(() => {
    window.clearTimeout(hideTimer)
    copied.value = false
    msg.value = ''
    if (speaking.value || window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel()
      speaking.value = false
    }
    if (jobId) void api.writeCancel(jobId).catch(() => {})
    jobId = 0
    cardTitle.value = ''
    cardBody.value = ''
    cardErr.value = false
    busy.value = false
  })
  fit()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.clearTimeout(msgTimer)
  window.clearTimeout(hideTimer)
  unlistenShow?.()
  unlistenHide?.()
  if (jobId) void api.writeCancel(jobId).catch(() => {})
})
</script>

<template>
  <div class="stage">
    <div ref="wrapEl" class="wrap">
      <div class="bar">
        <button type="button" class="copy" :class="{ ok: copied }" title="复制选中的文字（保留原有换行）" @mousedown.prevent @click="doCopy">{{ copied ? '✓ 已复制' : '复制' }}</button>
        <span class="sep" />
        <button type="button" title="翻译选中文字" @mousedown.prevent @click="doAi('translate')">翻译</button>
        <button type="button" title="解释选中内容" @mousedown.prevent @click="doAi('explain')">释义</button>
        <button type="button" title="朗读选中文字（再点停止）" @mousedown.prevent @click="doSpeak">{{ speaking ? '停止' : '朗读' }}</button>
        <button type="button" title="存入清影摘录" @mousedown.prevent @click="doExcerpt">摘录</button>
        <button type="button" title="在写作浮窗中改写或回复" @mousedown.prevent @click="doWrite">写作</button>
        <span class="sep" />
        <button v-if="payload?.app" type="button" class="mute" :title="`不再在 ${payload.app} 中自动弹出`" @mousedown.prevent @click="offThisApp">禁</button>
        <button type="button" class="mute" title="关闭（Esc）" aria-label="关闭" @mousedown.prevent="closeBar" @click.prevent="closeBar">✕</button>
      </div>
      <div v-if="msg" class="toast">{{ msg }}</div>
      <div v-if="cardTitle" class="card">
        <div class="hd">
          <b>{{ cardTitle }}</b>
          <span class="grow" />
          <button v-if="!busy && !cardErr" type="button" class="mini" @click="copyCard">复制结果</button>
          <button type="button" class="mini" @click="resetCard">收起</button>
        </div>
        <div class="body" :class="{ err: cardErr }">{{ cardBody }}</div>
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
.bar button.copy:hover { background: var(--cc-acc-soft); }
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
.card {
  width: 360px;
  max-width: 92vw;
  background: var(--cc-card);
  color: var(--cc-fg);
  border: 1px solid var(--cc-line-strong);
  border-radius: 12px;
  box-shadow: var(--cc-sh-2);
  padding: 10px 12px;
  font-size: 13px;
}
.card .hd { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.card .hd .grow { flex: 1; }
.card .mini {
  border: 1px solid var(--cc-line-strong);
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11.5px;
  cursor: pointer;
}
.card .body { white-space: pre-wrap; line-height: 1.65; max-height: 280px; overflow: auto; user-select: text; }
.card .body.err { color: var(--cc-err); }
</style>
