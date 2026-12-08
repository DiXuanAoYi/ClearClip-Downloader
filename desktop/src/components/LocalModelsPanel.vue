<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { api, errorText } from '../api'
import { useAppStore } from '../stores/app'
import type { AsrModelInfo, ModelStatus, OcrModelInfo } from '../types'
import { formatBytes } from '../utils/format'

const app = useAppStore()
const asrModels = ref<AsrModelInfo[]>([])
const ocrModels = ref<OcrModelInfo[]>([])
const mlModels = ref<ModelStatus[]>([])
const checking = ref(false)

async function reload() {
  const [am, om, mm] = await Promise.all([
    api.asrModelsList().catch(() => [] as AsrModelInfo[]),
    api.ocrModelsList().catch(() => [] as OcrModelInfo[]),
    api.mlModels().catch(() => [] as ModelStatus[]),
  ])
  asrModels.value = am
  ocrModels.value = om
  mlModels.value = mm
}

const installedAsr = computed(() => asrModels.value.filter((m) => m.installed))
const installedOcr = computed(() => ocrModels.value.filter((m) => m.installed))
const installedMl = computed(() => mlModels.value.filter((m) => m.installed))
const totalBytes = computed(() => {
  const a = installedAsr.value.reduce((s, m) => s + m.size, 0)
  const o = installedOcr.value.reduce((s, m) => s + (m.systemDetected ? 0 : m.size), 0)
  const m = installedMl.value.reduce((s, x) => s + x.sizeBytes, 0)
  return a + o + m
})

async function checkAll() {
  checking.value = true
  try {
    const [am, om] = await Promise.all([api.asrModelCheckUpdates(), api.ocrModelCheckUpdates()])
    asrModels.value = am
    ocrModels.value = om
    const n = am.filter((m) => m.hasUpdate).length + om.filter((m) => m.hasUpdate).length
    ElMessage.success(n > 0 ? `检测到 ${n} 个本地模型有新版本` : '所有本地模型均已是最新版本')
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    checking.value = false
  }
}

onMounted(reload)
</script>

<template>
  <section class="group card">
    <div class="row head">
      <div>
        <h3>本机 AI 模型总览</h3>
        <small class="mute">所有本地模型统一存放在数据目录，便携版可随文件夹搬家。</small>
      </div>
      <div class="row">
        <el-button size="small" :loading="checking" @click="checkAll">检查全部更新</el-button>
        <el-button size="small" text @click="app.goSettings('components')">组件与镜像源 ↗</el-button>
      </div>
    </div>

    <div class="stats">
      <div class="stat">
        <span class="mute">已装语音模型</span>
        <b>{{ installedAsr.length + installedMl.filter((m) => m.kind === 'whisper').length }} 个</b>
      </div>
      <div class="stat">
        <span class="mute">已装 OCR 模型</span>
        <b>{{ installedOcr.length }} 个</b>
      </div>
      <div class="stat">
        <span class="mute">已装媒体模型（抠图/人声）</span>
        <b>{{ installedMl.filter((m) => m.kind !== 'whisper').length }} 个</b>
      </div>
      <div class="stat">
        <span class="mute">模型磁盘占用</span>
        <b>{{ formatBytes(totalBytes) }}</b>
      </div>
    </div>

    <div class="block">
      <div class="row head">
        <b>语音转文字（ASR）本地模型</b>
        <el-button size="small" link type="primary" @click="app.aiSubTab = 'stt'">前往管理 →</el-button>
      </div>
      <div v-for="m in installedAsr" :key="m.id" class="item">
        <span>{{ m.name }}</span>
        <span class="ok">已安装 · {{ formatBytes(m.size) }}</span>
      </div>
      <div v-for="m in installedMl.filter((x) => x.kind === 'whisper')" :key="m.id" class="item">
        <span>{{ m.label }}</span>
        <span class="ok">已安装 · {{ formatBytes(m.sizeBytes) }}</span>
      </div>
      <small v-if="!installedAsr.length && !installedMl.some((x) => x.kind === 'whisper')" class="mute">尚未安装本地语音模型，可在“语音转文字”页一键下载 SenseVoice / Qwen3-ASR / Parakeet / Whisper。</small>
    </div>

    <div class="block">
      <div class="row head">
        <b>文字识别（OCR）本地模型</b>
        <el-button size="small" link type="primary" @click="app.aiSubTab = 'ocr'">前往管理 →</el-button>
      </div>
      <div v-for="m in installedOcr" :key="m.id" class="item">
        <span>{{ m.name }}</span>
        <span class="ok">{{ m.systemDetected ? '系统内置已就绪' : `已安装 · ${formatBytes(m.size)}` }}</span>
      </div>
      <small v-if="!installedOcr.length" class="mute">尚未安装额外本地 OCR 模型。</small>
    </div>
  </section>
</template>

<style scoped>
.group { padding: 14px 16px; display: flex; flex-direction: column; gap: 14px; }
h3 { margin: 0; font-size: var(--cc-fs-lg); color: var(--cc-fg); font-weight: 700; }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.head { justify-content: space-between; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.stat { padding: 10px 12px; border: 1px solid var(--cc-line-soft); border-radius: 6px; display: flex; flex-direction: column; gap: 4px; }
.stat b { font-size: 16px; color: var(--cc-fg); }
.block { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--cc-line-soft); }
.item { display: flex; justify-content: space-between; font-size: 13px; padding: 4px 0; }
.ok { color: var(--cc-ok-text); font-size: 12px; }
.mute { color: var(--cc-mute); font-size: 12px; }
</style>
