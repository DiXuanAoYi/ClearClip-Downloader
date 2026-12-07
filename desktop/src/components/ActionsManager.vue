<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { api, errorText } from '../api'
import type { ActionDef, ActionKind, ActionOutput, ActionSurface } from '../types'
import {
  KIND_OPTIONS,
  OUTPUT_OPTIONS,
  PLACEHOLDERS,
  SURFACE_OPTIONS,
  cloneAction,
  createCustomAction,
  duplicateAsCustom,
  mergeActions,
  validateImportJson,
} from '../actions'
import HotkeyInput from './HotkeyInput.vue'

const SAMPLE_SNIPPETS: { label: string; text: string }[] = [
  { label: '英文段落', text: 'ClearClip unifies selection actions and writing assistance so every prompt works everywhere.' },
  { label: '中文长段', text: '随着团队协作工具增多，大家每天要在浏览器、聊天软件、代码编辑器和文档之间频繁切换。统一一套划词与写作操作清单，可以让常用提示词一次配置、处处复用，显著减少重复复制粘贴和上下文切换带来的损耗。' },
  { label: '代码片段', text: 'pub fn add(a: i32, b: i32) -> i32 {\n  a.saturating_add(b)\n}' },
  { label: '疑问句', text: '为什么 Rust 的所有权机制可以在不依赖垃圾回收的情况下保证内存安全？' },
]

const ICON_PRESETS = ['✨', '译', '解', '摘', '改', '扩', '缩', '润', '检', '答', '码', '词', '续', '回', '💡', '📝', '🔍']

const actions = ref<ActionDef[]>(mergeActions())
const search = ref('')
const filter = ref<'all' | 'pinned' | 'custom' | 'hidden'>('all')
const saving = ref(false)
const dragIndex = ref<number | null>(null)

// 编辑弹窗状态
const editOpen = ref(false)
const isNew = ref(false)
const draft = ref<ActionDef>(createCustomAction())
const appsText = ref('')
const promptEl = ref<HTMLTextAreaElement | null>(null)

// 试一下预览状态
const sampleText = ref(SAMPLE_SNIPPETS[0].text)
const testing = ref(false)
const testResult = ref('')
const testErr = ref('')
let testJobId = 0

// 导入导出弹窗状态
const ioOpen = ref(false)
const ioMode = ref<'import' | 'export'>('export')
const ioJson = ref('')
const importMode = ref<'merge' | 'replace'>('merge')
const ioErr = ref('')

let unlistenActions: UnlistenFn | undefined

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return actions.value.filter((a) => {
    if (filter.value === 'pinned' && !a.pinned) return false
    if (filter.value === 'custom' && a.builtin) return false
    if (filter.value === 'hidden' && !a.hidden) return false
    if (!q) return true
    return a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q) || a.prompt.toLowerCase().includes(q)
  })
})

const pinnedCount = computed(() => actions.value.filter((a) => a.pinned && !a.hidden && a.surfaces.includes('selbar')).length)

async function loadList() {
  try {
    const list = await api.actionsList()
    if (Array.isArray(list) && list.length) {
      actions.value = list
      return
    }
  } catch {
    /* 离线/测试环境兜底 */
  }
  actions.value = mergeActions()
}

async function persist(nextList: ActionDef[], toast?: string) {
  saving.value = true
  try {
    const normalized = nextList.map((item, idx) => ({ ...cloneAction(item), order: (idx + 1) * 10 }))
    const saved = await api.actionsSave(normalized)
    actions.value = Array.isArray(saved) && saved.length ? saved : normalized
    if (toast) ElMessage.success(toast)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    saving.value = false
  }
}

function togglePinned(a: ActionDef) {
  const next = actions.value.map((x) => (x.id === a.id ? { ...x, pinned: !x.pinned } : x))
  void persist(next)
}

function toggleHidden(a: ActionDef) {
  const next = actions.value.map((x) => (x.id === a.id ? { ...x, hidden: !x.hidden } : x))
  void persist(next)
}

function moveItem(id: string, delta: -1 | 1) {
  const idx = actions.value.findIndex((x) => x.id === id)
  const target = idx + delta
  if (idx < 0 || target < 0 || target >= actions.value.length) return
  const next = [...actions.value]
  const [moved] = next.splice(idx, 1)
  next.splice(target, 0, moved)
  void persist(next)
}

function onDragStart(id: string) {
  dragIndex.value = actions.value.findIndex((x) => x.id === id)
}

function onDropOn(id: string) {
  const from = dragIndex.value
  dragIndex.value = null
  const to = actions.value.findIndex((x) => x.id === id)
  if (from === null || from < 0 || to < 0 || from === to) return
  const next = [...actions.value]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  void persist(next)
}

function openCreate() {
  isNew.value = true
  draft.value = createCustomAction({ order: (actions.value.length + 1) * 10 })
  appsText.value = ''
  testResult.value = ''
  testErr.value = ''
  editOpen.value = true
}

function openEdit(a: ActionDef) {
  isNew.value = false
  draft.value = cloneAction(a)
  appsText.value = a.apps.join(', ')
  testResult.value = ''
  testErr.value = ''
  editOpen.value = true
}

function duplicateItem(a: ActionDef) {
  const copy = duplicateAsCustom(a)
  isNew.value = true
  draft.value = copy
  appsText.value = copy.apps.join(', ')
  testResult.value = ''
  testErr.value = ''
  editOpen.value = true
}

async function deleteItem(a: ActionDef) {
  if (a.builtin) return
  try {
    await ElMessageBox.confirm(`确定删除自定义操作「${a.name}」吗？`, '删除操作', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  const next = actions.value.filter((x) => x.id !== a.id)
  await persist(next, `已删除「${a.name}」`)
}

function insertToken(token: string) {
  const el = promptEl.value
  if (!el) {
    draft.value.prompt = `${draft.value.prompt}${token}`
    return
  }
  const s = el.selectionStart ?? draft.value.prompt.length
  const e = el.selectionEnd ?? s
  draft.value.prompt = draft.value.prompt.slice(0, s) + token + draft.value.prompt.slice(e)
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(s + token.length, s + token.length)
  })
}

function toggleDraftKind(k: ActionKind) {
  const has = draft.value.kinds.includes(k)
  const next = has ? draft.value.kinds.filter((x) => x !== k) : [...draft.value.kinds, k]
  draft.value.kinds = next.length ? next : ['any']
}

function toggleDraftSurface(s: ActionSurface) {
  const has = draft.value.surfaces.includes(s)
  const next = has ? draft.value.surfaces.filter((x) => x !== s) : [...draft.value.surfaces, s]
  if (next.length) draft.value.surfaces = next
}

function setDraftOutput(o: ActionOutput) {
  draft.value.output = o
}

async function saveDraft() {
  const name = draft.value.name.trim()
  if (!name) {
    ElMessage.warning('请填写操作名称')
    return
  }
  if (!draft.value.builtin && !draft.value.prompt.trim()) {
    ElMessage.warning('请填写自定义操作的提示词')
    return
  }
  const parsedApps = appsText.value
    .split(/[\n,，;；]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  const clean: ActionDef = {
    ...cloneAction(draft.value),
    name,
    apps: [...new Set(parsedApps)],
  }
  const next = isNew.value ? [...actions.value, clean] : actions.value.map((x) => (x.id === clean.id ? clean : x))
  await persist(next, isNew.value ? `已添加「${name}」` : `已保存「${name}」`)
  editOpen.value = false
}

async function runPreview() {
  if (testing.value) {
    if (testJobId) void api.writeCancel(testJobId).catch(() => {})
    testJobId = 0
    testing.value = false
    return
  }
  const txt = sampleText.value.trim()
  if (!txt) {
    testErr.value = '请先输入一段示例文字'
    return
  }
  testing.value = true
  testResult.value = ''
  testErr.value = ''
  try {
    const id = await api.actionRun({
      actionId: draft.value.id,
      text: txt,
      app: appsText.value.split(/[\n,，;；]+/)[0]?.trim() ?? '',
      promptOverride: draft.value.prompt,
      candidates: 1,
    })
    testJobId = id
    while (testJobId === id) {
      await new Promise((r) => setTimeout(r, 420))
      if (testJobId !== id) return
      const j = await api.writeJob(id)
      if (!j) break
      if (j.state === 'done') {
        const res = (j.result ?? {}) as Record<string, unknown>
        const cands = Array.isArray(res.candidates) ? res.candidates : []
        const first = cands[0] as string | { text?: string } | undefined
        const candText = typeof first === 'string' ? first : (first?.text ?? '')
        testResult.value = candText || (typeof res.corrected === 'string' ? res.corrected : '') || (typeof res.text === 'string' ? res.text : '') || '（无结果）'
        testJobId = 0
        testing.value = false
        return
      }
      if (j.state === 'error') {
        testErr.value = j.error || '预览失败'
        testJobId = 0
        testing.value = false
        return
      }
    }
  } catch (e) {
    testErr.value = errorText(e)
  } finally {
    testing.value = false
    testJobId = 0
  }
}

async function openExport() {
  ioMode.value = 'export'
  ioErr.value = ''
  try {
    ioJson.value = await api.actionsExport()
  } catch {
    ioJson.value = JSON.stringify({ version: 1, actions: actions.value }, null, 2)
  }
  ioOpen.value = true
}

function openImport() {
  ioMode.value = 'import'
  ioJson.value = ''
  ioErr.value = ''
  importMode.value = 'merge'
  ioOpen.value = true
}

async function copyExport() {
  try {
    await navigator.clipboard.writeText(ioJson.value)
    ElMessage.success('已复制 JSON')
  } catch {
    ElMessage.error('复制失败')
  }
}

function downloadExport() {
  const blob = new Blob([ioJson.value], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'clearclip-actions.json'
  a.click()
  URL.revokeObjectURL(url)
}

function onImportFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  void f.text().then((txt) => {
    ioJson.value = txt
    ioErr.value = ''
  })
}

async function submitImport() {
  const check = validateImportJson(ioJson.value)
  if (!check.ok) {
    ioErr.value = check.error
    return
  }
  ioErr.value = ''
  try {
    const saved = await api.actionsImport(ioJson.value, importMode.value)
    actions.value = Array.isArray(saved) && saved.length ? saved : mergeActions(check.actions)
    ioOpen.value = false
    ElMessage.success(`已导入 ${check.actions.length} 条操作`)
  } catch (e) {
    ioErr.value = errorText(e)
  }
}

async function resetDefaults() {
  try {
    await ElMessageBox.confirm('恢复全部内置操作为默认名称、提示词与排序？你的自定义操作会被保留。', '恢复默认', {
      confirmButtonText: '恢复默认',
      cancelButtonText: '取消',
      type: 'info',
    })
  } catch {
    return
  }
  try {
    const saved = await api.actionsReset(true)
    actions.value = Array.isArray(saved) && saved.length ? saved : mergeActions()
    ElMessage.success('已恢复内置操作默认设置')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

onMounted(async () => {
  await loadList()
  unlistenActions = await api.onActionsChanged(() => void loadList())
})

onBeforeUnmount(() => {
  unlistenActions?.()
  if (testJobId) void api.writeCancel(testJobId).catch(() => {})
})
</script>

<template>
  <section class="group card mgr">
    <div class="mgr-head">
      <div>
        <h3>划词浮窗 × 清影写作 · 共用操作管理</h3>
        <small class="mute block">一份清单两处共用：浮窗一级条显示“复制 + 常驻操作（当前 {{ pinnedCount }} 个）+ 写作 + 更多 ▾”。拖拽行或点上下箭头可调顺序，每个操作可绑全局快捷键。</small>
      </div>
      <div class="mgr-tools">
        <el-button size="small" type="primary" @click="openCreate">＋ 新建操作</el-button>
        <el-button size="small" @click="openImport">导入</el-button>
        <el-button size="small" @click="openExport">导出</el-button>
        <el-button size="small" @click="resetDefaults">恢复默认</el-button>
      </div>
    </div>

    <div class="mgr-bar">
      <el-input v-model="search" size="small" clearable placeholder="搜索操作名称、ID 或提示词…" class="mgr-search" />
      <div class="mgr-filters" role="tablist" aria-label="筛选操作">
        <button type="button" class="fchip" :class="{ on: filter === 'all' }" @click="filter = 'all'">全部 ({{ actions.length }})</button>
        <button type="button" class="fchip" :class="{ on: filter === 'pinned' }" @click="filter = 'pinned'">一级条常驻</button>
        <button type="button" class="fchip" :class="{ on: filter === 'custom' }" @click="filter = 'custom'">自定义</button>
        <button type="button" class="fchip" :class="{ on: filter === 'hidden' }" @click="filter = 'hidden'">已隐藏</button>
      </div>
    </div>

    <div class="alist" :class="{ saving }">
      <div
        v-for="a in filtered"
        :key="a.id"
        class="arow"
        :class="{ hidden: a.hidden }"
        draggable="true"
        @dragstart="onDragStart(a.id)"
        @dragover.prevent
        @drop.prevent="onDropOn(a.id)"
      >
        <span class="drag" title="拖拽排序" aria-hidden="true">⋮⋮</span>
        <span class="aicon">{{ a.icon || '·' }}</span>
        <div class="ainfo">
          <div class="atitle">
            <b>{{ a.name }}</b>
            <span class="badge" :class="a.builtin ? 'bi' : 'cu'">{{ a.builtin ? '内置' : '自定义' }}</span>
            <span v-if="a.surfaces.includes('selbar')" class="badge">浮窗</span>
            <span v-if="a.surfaces.includes('write')" class="badge">写作</span>
            <span v-if="a.hotkey" class="badge hk">{{ a.hotkey }}</span>
            <span v-if="a.apps.length" class="badge app">{{ a.apps.slice(0, 2).join(', ') }}{{ a.apps.length > 2 ? '…' : '' }}</span>
          </div>
          <small class="aprompt">{{ a.prompt }}</small>
        </div>
        <div class="aflags">
          <label class="fsw" title="在划词浮窗一级条常驻显示">
            <input type="checkbox" :checked="a.pinned" :disabled="a.hidden || !a.surfaces.includes('selbar')" @change="togglePinned(a)" />
            <span>常驻</span>
          </label>
          <label class="fsw" title="显示或隐藏此操作">
            <input type="checkbox" :checked="!a.hidden" @change="toggleHidden(a)" />
            <span>显示</span>
          </label>
        </div>
        <div class="aops">
          <button type="button" class="ibtn" title="上移" aria-label="上移" @click="moveItem(a.id, -1)">↑</button>
          <button type="button" class="ibtn" title="下移" aria-label="下移" @click="moveItem(a.id, 1)">↓</button>
          <button type="button" class="tbtn" @click="openEdit(a)">编辑</button>
          <button type="button" class="tbtn" @click="duplicateItem(a)">复制</button>
          <button v-if="!a.builtin" type="button" class="tbtn danger" @click="deleteItem(a)">删除</button>
        </div>
      </div>
      <div v-if="!filtered.length" class="aempty">没有符合条件的操作</div>
    </div>

    <!-- 新建 / 编辑对话框 -->
    <el-dialog v-model="editOpen" :title="isNew ? '新建操作' : `编辑操作：${draft.name}`" width="640px" destroy-on-close>
      <div class="form">
        <div class="row2">
          <label class="field">
            <span>操作名称</span>
            <el-input v-model="draft.name" size="small" maxlength="24" placeholder="例如：提炼行动项" />
          </label>
          <label class="field iconfld">
            <span>图标（单字或 Emoji）</span>
            <el-input v-model="draft.icon" size="small" maxlength="4" placeholder="✨" />
          </label>
        </div>
        <div class="ipicks">
          <button v-for="ic in ICON_PRESETS" :key="ic" type="button" class="ipick" :class="{ on: draft.icon === ic }" @click="draft.icon = ic">{{ ic }}</button>
        </div>

        <div class="field">
          <div class="fhead">
            <span>提示词模板</span>
            <div class="tokens">
              <button v-for="p in PLACEHOLDERS" :key="p.token" type="button" class="tok" :title="`插入 ${p.label}（也支持 ${p.alias}）`" @click="insertToken(p.token)">＋ {{ p.token }}</button>
            </div>
          </div>
          <textarea
            ref="promptEl"
            v-model="draft.prompt"
            class="ptxt"
            rows="4"
            maxlength="4000"
            placeholder="例如：把以下内容提炼为 3 条可执行待办，保留时间与责任人。\n支持占位符：{text} {app} {lang} {clipboard}"
          />
          <small class="mute">未写 {text} 时会自动把选中文字附在末尾；含 {clipboard} 时才读取剪贴板。</small>
        </div>

        <div class="row2">
          <div class="field">
            <span>默认输出方式</span>
            <div class="segrow">
              <button v-for="o in OUTPUT_OPTIONS" :key="o.value" type="button" class="fchip" :class="{ on: draft.output === o.value }" :title="o.desc" @click="setDraftOutput(o.value)">{{ o.label }}</button>
            </div>
          </div>
          <div class="field">
            <span>出现在哪里</span>
            <div class="segrow">
              <button v-for="s in SURFACE_OPTIONS" :key="s.value" type="button" class="fchip" :class="{ on: draft.surfaces.includes(s.value) }" @click="toggleDraftSurface(s.value)">{{ s.label }}</button>
            </div>
          </div>
        </div>

        <div class="field">
          <span>智能排序适用内容类型（选中对应内容时自动靠前推荐）</span>
          <div class="segrow">
            <button v-for="k in KIND_OPTIONS" :key="k.value" type="button" class="fchip" :class="{ on: draft.kinds.includes(k.value) }" @click="toggleDraftKind(k.value)">{{ k.label }}</button>
          </div>
        </div>

        <div class="row2">
          <label class="field">
            <span>仅在这些程序显示（可选）</span>
            <el-input v-model="appsText" size="small" class="mono" placeholder="留空表示全部；如 code.exe, weixin.exe" />
          </label>
          <div class="field">
            <span>全局快捷键（可选）</span>
            <HotkeyInput v-model="draft.hotkey" label="操作全局快捷键" placeholder="点击按快捷键，留空不启用" />
          </div>
        </div>

        <div class="swrow">
          <label class="fsw"><input v-model="draft.pinned" type="checkbox" /><span>常驻浮窗一级条</span></label>
          <label class="fsw"><input v-model="draft.hidden" type="checkbox" /><span>隐藏此操作</span></label>
        </div>

        <!-- 试一下预览 -->
        <div class="trybox">
          <div class="tryhd">
            <b>试一下（免保存直接预览效果）</b>
            <div class="samples">
              <button v-for="s in SAMPLE_SNIPPETS" :key="s.label" type="button" class="tok" @click="sampleText = s.text">{{ s.label }}</button>
            </div>
          </div>
          <textarea v-model="sampleText" class="ptxt sm" rows="2" placeholder="输入一段示例文字用于测试这个操作的效果" />
          <div class="tryact">
            <el-button size="small" type="primary" plain @click="runPreview">{{ testing ? '停止预览' : '试一下' }}</el-button>
            <small v-if="testing" class="mute">正在调用当前配置的模型…</small>
            <small v-if="testErr" class="err">{{ testErr }}</small>
          </div>
          <div v-if="testResult" class="tryout">{{ testResult }}</div>
        </div>
      </div>

      <template #footer>
        <el-button size="small" @click="editOpen = false">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveDraft">保存</el-button>
      </template>
    </el-dialog>

    <!-- 导入 / 导出对话框 -->
    <el-dialog v-model="ioOpen" :title="ioMode === 'export' ? '导出操作清单（JSON）' : '导入操作清单（JSON）'" width="560px" destroy-on-close>
      <div class="form">
        <div v-if="ioMode === 'import'" class="ioopts">
          <label class="fsw"><input v-model="importMode" type="radio" value="merge" /><span>合并到现有操作（同 ID 覆盖，其余保留）</span></label>
          <label class="fsw"><input v-model="importMode" type="radio" value="replace" /><span>覆盖全部自定义与修改项</span></label>
          <label class="filebtn">选择 JSON 文件<input type="file" accept=".json,application/json" hidden @change="onImportFile" /></label>
        </div>
        <textarea v-model="ioJson" class="ptxt mono" rows="10" :readonly="ioMode === 'export'" placeholder="粘贴操作清单 JSON（数组或包含 actions 字段的对象）" />
        <small v-if="ioErr" class="err">{{ ioErr }}</small>
      </div>
      <template #footer>
        <template v-if="ioMode === 'export'">
          <el-button size="small" @click="copyExport">复制 JSON</el-button>
          <el-button size="small" type="primary" @click="downloadExport">下载文件</el-button>
        </template>
        <template v-else>
          <el-button size="small" @click="ioOpen = false">取消</el-button>
          <el-button size="small" type="primary" @click="submitImport">确认导入</el-button>
        </template>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.mgr { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.mgr-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.mgr-head h3 { margin: 0; font-size: 13px; color: var(--cc-fg); font-weight: 600; }
.block { display: block; font-size: 11.5px; margin-top: 3px; }
.mgr-tools { display: flex; gap: 6px; flex-wrap: wrap; }
.mgr-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.mgr-search { max-width: 260px; }
.mgr-filters { display: flex; gap: 6px; flex-wrap: wrap; }
.fchip {
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-inset);
  color: var(--cc-mute);
  border-radius: 7px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}
.fchip:hover { color: var(--cc-fg); }
.fchip.on { background: var(--cc-acc-soft); border-color: var(--cc-acc); color: var(--cc-acc-text); font-weight: 600; }
.alist { display: flex; flex-direction: column; gap: 6px; }
.alist.saving { opacity: 0.7; }
.arow {
  display: grid;
  grid-template-columns: 18px 28px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid var(--cc-line);
  background: var(--cc-inset);
}
.arow.hidden { opacity: 0.55; }
.arow:hover { border-color: var(--cc-line-strong); }
.drag { cursor: grab; color: var(--cc-mute); user-select: none; text-align: center; }
.aicon {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  background: var(--cc-card);
  border: 1px solid var(--cc-line);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--cc-acc-text);
}
.ainfo { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.atitle { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13px; color: var(--cc-fg); }
.aprompt { color: var(--cc-mute); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badge {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 5px;
  border: 1px solid var(--cc-line);
  color: var(--cc-mute);
  background: var(--cc-card);
}
.badge.bi { color: var(--cc-cyan); }
.badge.cu { color: var(--cc-acc-text); border-color: var(--cc-acc); }
.badge.hk { font-family: var(--cc-mono); color: var(--cc-fg); }
.badge.app { font-family: var(--cc-mono); }
.aflags { display: flex; align-items: center; gap: 10px; }
.fsw { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--cc-fg); cursor: pointer; user-select: none; }
.aops { display: flex; align-items: center; gap: 4px; }
.ibtn, .tbtn {
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-card);
  color: var(--cc-fg);
  border-radius: 6px;
  padding: 3px 7px;
  font-size: 11.5px;
  cursor: pointer;
}
.ibtn:hover, .tbtn:hover { background: var(--cc-acc-soft); color: var(--cc-acc-text); }
.tbtn.danger { color: var(--cc-err); }
.aempty { padding: 18px; text-align: center; color: var(--cc-mute); font-size: 12.5px; }
.form { display: flex; flex-direction: column; gap: 12px; }
.row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--cc-fg); }
.fhead { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.tokens, .samples, .segrow, .ipicks, .swrow, .ioopts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.ipick {
  border: 1px solid var(--cc-line);
  background: var(--cc-inset);
  color: var(--cc-fg);
  border-radius: 6px;
  width: 26px;
  height: 26px;
  cursor: pointer;
  font-size: 12px;
}
.ipick.on { border-color: var(--cc-acc); background: var(--cc-acc-soft); color: var(--cc-acc-text); }
.tok {
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-inset);
  color: var(--cc-acc-text);
  border-radius: 5px;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}
.tok:hover { background: var(--cc-acc-soft); }
.ptxt {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-inset);
  color: var(--cc-fg);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12.5px;
  line-height: 1.5;
  resize: vertical;
  outline: none;
}
.ptxt:focus { border-color: var(--cc-acc); }
.trybox {
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-panel);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tryhd { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.tryact { display: flex; align-items: center; gap: 8px; }
.tryout {
  white-space: pre-wrap;
  background: var(--cc-card);
  border: 1px solid var(--cc-line);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12.5px;
  line-height: 1.6;
  max-height: 180px;
  overflow: auto;
}
.filebtn {
  margin-left: auto;
  border: 1px solid var(--cc-line-strong);
  background: var(--cc-inset);
  color: var(--cc-acc-text);
  border-radius: 6px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}
.err { color: var(--cc-err); font-size: 12px; }
</style>
