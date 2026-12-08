<script setup lang="ts">
// 本机开源语音识别统一管理：SenseVoice-Small / Qwen3-ASR-0.6B / Qwen3-ASR-1.7B / Parakeet TDT 0.6B v3 / Whisper 系列
// 支持下载 / 检查更新 / 更新 / 加载本地文件或目录 / 删除 + 组合推荐提示。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, errorText, events } from '../api'
import type { AsrModelInfo, ModelStatus } from '../types'
import { formatBytes } from '../utils/format'
import { useTauriEvents } from '../composables/useTauriEvent'

const ev = useTauriEvents()
const props = defineProps<{ modelValue: string; persist?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [id: string] }>()

const asrModels = ref<AsrModelInfo[]>([])
const whisper = ref<ModelStatus[]>([])
const busy = ref<string | null>(null)
const pct = ref(0)
let un: UnlistenFn | null = null

const options = computed(() => [
  ...asrModels.value.map((m) => ({ id: m.id, label: m.name, installed: m.installed && m.runtimeReady })),
  ...whisper.value.map((m) => ({ id: m.id, label: m.label, installed: m.installed })),
])

async function choose(id: string) {
  emit('update:modelValue', id)
  if (!props.persist) return
  try {
    const s = await api.getSettings()
    await api.saveSettings({ ...s, ai: { ...s.ai, sttLocalModel: id, sttEngine: 'local' } }, s)
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function reload() {
  const [a, m] = await Promise.all([
    api.asrModelsList().catch(() => [] as AsrModelInfo[]),
    api.mlModels().catch(() => [] as ModelStatus[]),
  ])
  asrModels.value = a
  whisper.value = m.filter((x) => x.kind === 'whisper')
}

async function checkUpdates() {
  try {
    asrModels.value = await api.asrModelCheckUpdates()
    const n = asrModels.value.filter((m) => m.hasUpdate).length
    ElMessage.success(n > 0 ? `发现 ${n} 个本地语音模型有可用更新` : '所有已安装本地语音模型均为最新版本')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function runJob(id: string, job: () => Promise<unknown>, autoPick = true) {
  busy.value = id
  pct.value = 0
  try {
    await job()
    await reload()
    if (autoPick) await choose(id)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    busy.value = null
  }
}

const downloadAsr = (m: AsrModelInfo) =>
  runJob(m.id, async () => {
    await api.asrModelDownload(m.id)
    ElMessage.success(`${m.name}${m.hasUpdate ? '已更新' : '下载完成'}`)
  })

async function loadAsrLocal(m: AsrModelInfo, directory: boolean) {
  const picked = await open({ title: `加载 ${m.name} 本地${directory ? '目录' : '文件'}`, directory, multiple: false })
  if (typeof picked !== 'string') return
  await runJob(m.id, async () => {
    await api.asrModelLoad(m.id, picked)
    ElMessage.success(`${m.name} 已从本机加载`)
  })
}

async function deleteAsr(m: AsrModelInfo) {
  try {
    await ElMessageBox.confirm(`确认删除「${m.name}」并释放空间吗？共享运行库和 VAD 会保留。`, '删除本地语音模型', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  await runJob(
    m.id,
    async () => {
      await api.asrModelDelete(m.id)
      if (props.modelValue === m.id) await choose('')
      ElMessage.success(`已删除 ${m.name}`)
    },
    false,
  )
}

const downloadWhisper = (id: string) => runJob(id, () => api.mlModelDownload(id))
const deleteWhisper = (id: string) =>
  runJob(
    id,
    async () => {
      await api.mlModelRemove(id)
      if (props.modelValue === id) await choose('')
    },
    false,
  )

onMounted(async () => {
  un = await ev.on(
    events.onModelProgress((p) => {
      if (busy.value && p.id === busy.value && p.total > 0) pct.value = Math.round((p.got / p.total) * 100)
    }),
  )
  await reload()
})
onBeforeUnmount(() => un?.())
</script>

<template>
  <div class="stt" data-testid="stt-local">
    <div class="row head">
      <el-select :model-value="modelValue" size="small" class="pick" placeholder="自动选择已安装的模型" data-testid="stt-pick" @update:model-value="(v: string) => choose(v)">
        <el-option value="" label="自动（优先已装好的开源语音模型）" />
        <el-option v-for="o in options" :key="o.id" :value="o.id" :label="o.installed ? `${o.label} ✓` : o.label" />
      </el-select>
      <el-button size="small" text @click="checkUpdates">检查更新</el-button>
    </div>

    <div class="combo">
      <b>场景组合建议：</b>
      <span>中文/日韩实时字幕选 <b>SenseVoice-Small</b>；中英混说与方言高精度选 <b>Qwen3-ASR 0.6B / 1.7B</b>；纯英文/欧洲 25 语种极速选 <b>NVIDIA Parakeet TDT 0.6B v3</b>；需逐词时间戳剪辑选 <b>Whisper Large-v3-Turbo</b>。</span>
    </div>

    <div v-for="m in asrModels" :key="m.id" class="model" :class="{ active: modelValue === m.id }">
      <div class="row head">
        <b>{{ m.name }}</b>
        <span v-if="m.installed" class="ok">
          已安装 · {{ formatBytes(m.size) }}（v{{ m.installedVersion }}）
          <template v-if="!m.runtimeReady"> · 缺运行库</template>
        </span>
        <span v-else class="muted">未安装 · {{ m.approxSize }}</span>
        <span v-if="m.hasUpdate" class="upd">可更新至 v{{ m.version }}</span>
      </div>
      <div class="muted note">{{ m.desc }}</div>
      <div class="muted note">{{ m.comboHint }}</div>
      <el-progress v-if="busy === m.id && pct > 0" :percentage="pct" style="max-width: 220px" />
      <div class="row">
        <el-button size="small" :type="m.hasUpdate || !m.installed ? 'primary' : 'default'" :loading="busy === m.id" @click="downloadAsr(m)">
          {{ busy === m.id && pct ? `下载中 ${pct}%` : m.hasUpdate ? '更新' : m.installed ? '重新下载' : '下载' }}
        </el-button>
        <el-button size="small" text :disabled="busy === m.id" @click="loadAsrLocal(m, false)">加载文件</el-button>
        <el-button size="small" text :disabled="busy === m.id" @click="loadAsrLocal(m, true)">加载目录</el-button>
        <el-button v-if="m.installed && modelValue !== m.id" size="small" text type="primary" @click="choose(m.id)">设为当前</el-button>
        <el-button v-if="m.installed" size="small" text type="danger" :disabled="busy === m.id" @click="deleteAsr(m)">删除</el-button>
      </div>
    </div>

    <div v-if="whisper.length" class="wsec">
      <div class="muted"><b>Whisper.cpp 模型（支持逐词时间戳 / 文稿剪辑）</b></div>
      <div v-for="w in whisper" :key="w.id" class="model" :class="{ active: modelValue === w.id }">
        <div class="row head">
          <b>{{ w.label }}</b>
          <span :class="w.installed ? 'ok' : 'muted'">{{ w.installed ? `已安装 · ${formatBytes(w.sizeBytes)}` : `未安装 · ${w.sizeHint}` }}</span>
        </div>
        <div class="muted note">{{ w.note }}</div>
        <div class="row">
          <el-button v-if="!w.installed" size="small" type="primary" :loading="busy === w.id" @click="downloadWhisper(w.id)">
            {{ busy === w.id && pct ? `下载中 ${pct}%` : '下载' }}
          </el-button>
          <el-button v-if="w.installed && modelValue !== w.id" size="small" text type="primary" @click="choose(w.id)">设为当前</el-button>
          <el-button v-if="w.installed" size="small" text type="danger" :loading="busy === w.id" @click="deleteWhisper(w.id)">删除</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.stt { display: flex; flex-direction: column; gap: 8px; width: 100%; }
.pick { max-width: 380px; flex: 1; }
.head { justify-content: space-between; }
.combo { padding: 8px 10px; border-radius: 6px; background: var(--cc-bg-soft); font-size: 12px; color: var(--cc-mute); line-height: 1.5; }
.combo b { color: var(--cc-fg); }
.model { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px solid var(--cc-line-soft); border-radius: 6px; }
.model.active { border-color: var(--cc-accent); }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wsec { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; border-top: 1px solid var(--cc-line-soft); }
.ok { color: var(--cc-ok-text); font-size: 12px; }
.upd { color: var(--cc-accent); font-size: 12px; font-weight: 600; }
.muted { color: var(--cc-mute); font-size: 12px; }
.note { line-height: 1.4; }
</style>
