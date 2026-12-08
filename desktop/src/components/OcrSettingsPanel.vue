<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { open } from '@tauri-apps/plugin-dialog'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, errorText, events } from '../api'
import type { OcrModelInfo, OcrPack, OcrStatus, OcrTestResult, ScreenSettings } from '../types'
import { formatBytes } from '../utils/format'
import { useTauriEvents } from '../composables/useTauriEvent'

const live = defineModel<ScreenSettings>({ required: true })
const ev = useTauriEvents()

const CLOUD_PROVIDERS: { id: ScreenSettings['ocrApi']['provider']; name: string; needSecret?: boolean; needEndpoint?: boolean; needRegion?: boolean; keyHint: string }[] = [
  { id: 'shiliu', name: '石榴智能 OCR（通用标准版）', keyHint: 'AppCode（石榴智能控制台获取）' },
  { id: 'shiliu_high', name: '石榴智能 OCR（通用高精版）', keyHint: 'AppCode（石榴智能控制台获取）' },
  { id: 'tencent', name: '腾讯云 OCR（高精度含坐标，TC3 签名）', needSecret: true, needRegion: true, keyHint: 'SecretId' },
  { id: 'baidu', name: '百度智能云 OCR（高精度含位置）', needSecret: true, keyHint: 'API Key' },
  { id: 'aliyun', name: '阿里云通用文字识别（高精版）', keyHint: 'AppCode（云市场）或 Token' },
  { id: 'volc', name: '火山引擎 OCR（豆包/字节通用）', keyHint: 'Access Token / Bearer Token' },
  { id: 'ocrspace', name: 'OCR.space（有免费额度）', keyHint: 'API Key' },
  { id: 'google', name: 'Google Cloud Vision', keyHint: 'API Key' },
  { id: 'azure', name: 'Azure AI Vision Read v4.0', needEndpoint: true, keyHint: 'Subscription Key' },
  { id: 'mistral', name: 'Mistral OCR（多语种/复杂文档）', keyHint: 'Mistral API Key' },
  { id: 'simpletex', name: 'SimpleTex（数学公式/学术论文）', keyHint: 'UAT / API Token' },
]

const activeCloudMeta = computed(() => CLOUD_PROVIDERS.find((p) => p.id === live.value.ocrApi.provider) ?? CLOUD_PROVIDERS[0])

const comboHints = computed(() => {
  const hints: { title: string; desc: string }[] = []
  if (live.value.ocr === 'enhanced') {
    hints.push({ title: '推荐组合：PP-OCRv5 + 图像预处理', desc: '离线快速、低占用；游戏/黑底字幕建议开“游戏/字幕”预处理。' })
  } else if (live.value.ocr === 'got_ocr') {
    hints.push({ title: '推荐组合：GOT-OCR 2.0 + 文档/公式模式', desc: '适合 PDF 扫描页、数学公式、表格与多栏论文；配合 pdf-inspector 自动跳过纯文字页。' })
  } else if (live.value.ocr === 'surya') {
    hints.push({ title: '推荐组合：Surya OCR + 90+ 语种版面分析', desc: '自带阅读顺序与多栏检测，适合复杂学术 PDF 与小语种页面。' })
  } else if (live.value.ocr === 'api') {
    hints.push({ title: '推荐组合：云端 OCR + dHash 缓存', desc: '石榴智能 / 腾讯云 / 百度识别准确率高；静态画面自动命中帧缓存不重复计费。' })
  }
  if (live.value.ocrFallback === 'none' && (live.value.ocr === 'system' || live.value.ocr === 'enhanced')) {
    hints.push({ title: '组合建议：开启低置信度兜底', desc: '遇到艺术字、模糊像素或复杂公式时，自动回退到云端 OCR、GOT-OCR 2.0 或 Surya。' })
  }
  return hints
})

const ocrStatus = ref<OcrStatus | null>(null)
const ocrPacks = ref<OcrPack[]>([])
const ocrModels = ref<OcrModelInfo[]>([])
const langs = ref<{ tag: string; name: string }[]>([])
const modelBusy = ref<string | null>(null)
const modelDl = ref<{ id: string; got: number; total: number } | null>(null)
const testingOcr = ref(false)
const testResult = ref<OcrTestResult | null>(null)

async function reload() {
  const [st, packs, models, ls] = await Promise.all([
    api.ocrStatus().catch(() => null),
    api.ocrPacks().catch(() => [] as OcrPack[]),
    api.ocrModelsList().catch(() => [] as OcrModelInfo[]),
    api.scOcrLangs().catch(() => [] as { tag: string; name: string }[]),
  ])
  ocrStatus.value = st
  ocrPacks.value = packs
  ocrModels.value = models
  langs.value = ls
}

async function checkModelUpdates() {
  try {
    ocrModels.value = await api.ocrModelCheckUpdates()
    const n = ocrModels.value.filter((m) => m.hasUpdate).length
    ElMessage.success(n > 0 ? `发现 ${n} 个模型有新版本可更新` : '所有已安装 OCR 模型均为最新版本')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function downloadOrUpdateModel(m: OcrModelInfo) {
  modelBusy.value = m.id
  modelDl.value = { id: m.id, got: 0, total: 0 }
  try {
    await api.ocrModelDownload(m.id)
    ElMessage.success(`${m.name} 已${m.hasUpdate ? '更新' : '下载'}完成`)
    await reload()
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    modelBusy.value = null
    modelDl.value = null
  }
}

async function loadLocalModel(m: OcrModelInfo, directory: boolean) {
  const picked = await open({ title: `加载 ${m.name} 本地${directory ? '目录' : '文件'}`, directory, multiple: false })
  if (typeof picked !== 'string') return
  modelBusy.value = m.id
  try {
    await api.ocrModelLoad(m.id, picked)
    ElMessage.success(`${m.name} 已从本机加载`)
    await reload()
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    modelBusy.value = null
  }
}

async function deleteLocalModel(m: OcrModelInfo) {
  try {
    await ElMessageBox.confirm(`确认删除本地模型「${m.name}」并释放磁盘空间？`, '删除模型', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch {
    return
  }
  modelBusy.value = m.id
  try {
    await api.ocrModelDelete(m.id)
    ElMessage.success(`已删除 ${m.name}`)
    await reload()
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    modelBusy.value = null
  }
}

async function installPack(id: string) {
  try {
    const rec = await ElMessageBox.prompt('识别模型（.onnx）的下载地址：', '安装语言包', { inputPlaceholder: 'https://…/rec.onnx' })
    const dict = await ElMessageBox.prompt('对应字典文件（.txt）的下载地址：', '安装语言包', { inputPlaceholder: 'https://…/dict.txt' })
    await api.ocrPackInstall(id, rec.value.trim(), dict.value.trim())
    ElMessage.success('语言包已安装')
    await reload()
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(errorText(e))
  }
}

async function importPack(id: string, kind: 'rec' | 'dict') {
  const f = await open({
    title: kind === 'rec' ? '选择识别模型（.onnx）' : '选择字典文件（.txt）',
    filters: [{ name: kind === 'rec' ? 'ONNX' : '字典', extensions: [kind === 'rec' ? 'onnx' : 'txt'] }],
  })
  if (typeof f !== 'string') return
  try {
    await api.ocrPackImport(id, kind, f)
    ElMessage.success('已导入')
    await reload()
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function removePack(id: string) {
  try {
    await api.ocrPackRemove(id)
    ElMessage.success('已删除')
    await reload()
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function runOcrTest() {
  testingOcr.value = true
  testResult.value = null
  try {
    testResult.value = await api.ocrTest(live.value.ocr)
    if (testResult.value.ok) ElMessage.success(testResult.value.message)
    else ElMessage.warning(testResult.value.message)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    testingOcr.value = false
  }
}

let unModel: (() => void) | null = null
onMounted(async () => {
  await reload()
  unModel = await ev.on(
    events.onModelProgress((p) => {
      if (modelBusy.value && (p.id === modelBusy.value || p.id.startsWith('ocr:'))) {
        modelDl.value = { id: modelBusy.value, got: p.got, total: p.total }
      }
    }),
  )
})
onBeforeUnmount(() => unModel?.())
</script>

<template>
  <div class="ocr-hub">
    <section class="group card">
      <h3>文字识别（OCR）引擎与路由</h3>
      <small class="mute">屏幕翻译、图片翻译、扫描 PDF 翻译共用此配置；各功能页仅需快捷切换引擎。</small>

      <div class="field">
        <label>主识别引擎</label>
        <el-radio-group v-model="live.ocr" class="ocr-radios">
          <el-radio value="system">Windows 系统识字（Win11 OneOCR / WinRT，免费离线）</el-radio>
          <el-radio value="enhanced">本机 PP-OCRv5（离线高精度，游戏/竖排/多语种）</el-radio>
          <el-radio value="got_ocr">GOT-OCR 2.0（本地服务，公式/表格/Markdown 强项）</el-radio>
          <el-radio value="surya">Surya OCR（本地服务，90+ 语种与多栏版面分析）</el-radio>
          <el-radio value="local_http">本地自建 HTTP（Umi-OCR / RapidOCR / Ollama 视觉）</el-radio>
          <el-radio value="api">云端 OCR 服务（石榴智能 / 腾讯 / 百度 / 阿里等 11 家）</el-radio>
          <el-radio value="vision">直接让视觉大模型识字（共用“对话与翻译”里的模型）</el-radio>
        </el-radio-group>
      </div>

      <div v-if="comboHints.length" class="combo-box">
        <div v-for="(h, i) in comboHints" :key="i" class="combo-item">
          <b>{{ h.title }}：</b><span class="mute">{{ h.desc }}</span>
        </div>
      </div>

      <div class="grid2">
        <div class="field">
          <label>图像预处理预设</label>
          <el-select v-model="live.ocrPreProfile" size="small">
            <el-option value="auto" label="自动（按场景匹配）" />
            <el-option value="standard" label="标准 / 文档（自适应放大 + 留白 + 轻锐化）" />
            <el-option value="game" label="游戏 / 字幕（暗黑自动反色 + 对比度增强）" />
            <el-option value="manga" label="漫画（对比度优化 + 留白，保留原色）" />
            <el-option value="off" label="关闭预处理（原图直出）" />
          </el-select>
        </div>
        <div class="field">
          <label>低置信度自动兜底（混合路由）</label>
          <el-select v-model="live.ocrFallback" size="small">
            <el-option value="none" label="关闭（仅用主引擎）" />
            <el-option value="api" label="回退到云端 OCR 服务" />
            <el-option value="got_ocr" label="回退到 GOT-OCR 2.0" />
            <el-option value="surya" label="回退到 Surya OCR" />
            <el-option value="local_http" label="回退到本地自建 HTTP 服务" />
          </el-select>
        </div>
      </div>

      <div v-if="live.ocr === 'system'" class="field">
        <label>系统识字语言</label>
        <el-select v-model="live.ocrLang" size="small" style="max-width: 300px" clearable placeholder="自动（用已装语言里最合适的）">
          <el-option v-for="l in langs" :key="l.tag" :value="l.tag" :label="`${l.name}（${l.tag}）`" />
        </el-select>
      </div>

      <div v-if="live.ocr === 'got_ocr' || live.ocr === 'surya' || live.ocr === 'local_http'" class="field">
        <label>{{ live.ocr === 'got_ocr' ? 'GOT-OCR 2.0 服务配置' : live.ocr === 'surya' ? 'Surya OCR 服务配置' : '本地自建 HTTP OCR 服务' }}</label>
        <el-select v-if="live.ocr === 'local_http'" v-model="live.ocrLocalPreset" size="small" style="max-width: 280px">
          <el-option value="umi" label="Umi-OCR（默认 127.0.0.1:1224）" />
          <el-option value="rapidocr" label="RapidOCR-API（默认 127.0.0.1:9003）" />
          <el-option value="got_ocr" label="GOT-OCR 2.0 Server（默认 127.0.0.1:8000）" />
          <el-option value="surya" label="Surya Server（默认 127.0.0.1:8001）" />
          <el-option value="ollama" label="Ollama 本地视觉模型（127.0.0.1:11434）" />
          <el-option value="custom" label="自定义兼容 JSON 接口" />
        </el-select>
        <el-input v-model="live.ocrLocalUrl" size="small" :placeholder="live.ocr === 'got_ocr' ? '留空默认 http://127.0.0.1:8000/ocr' : live.ocr === 'surya' ? '留空默认 http://127.0.0.1:8001/ocr' : '留空按预设使用本机默认端口'" />
        <el-input v-model="live.ocrLocalModel" size="small" :placeholder="live.ocr === 'got_ocr' ? '模式：format（默认 Markdown/公式）或 plain' : '可选模型名（Ollama 必填，如 glm-ocr / minicpm-v）'" />
        <el-input v-model="live.ocrLocalToken" size="small" type="password" show-password placeholder="可选 Bearer Token（无鉴权留空）" />
        <div class="row">
          <el-button size="small" type="primary" :loading="testingOcr" @click="runOcrTest">测试服务连通性</el-button>
          <span v-if="testResult" :class="testResult.ok ? 'ok' : 'bad'">{{ testResult.message }}</span>
        </div>
      </div>

      <div class="field cloud-card">
        <label>云端 OCR 服务配置（选“云端 OCR”或开启“回退到云端 OCR”时生效）</label>
        <el-select v-model="live.ocrApi.provider" size="small" style="max-width: 320px">
          <el-option v-for="p in CLOUD_PROVIDERS" :key="p.id" :value="p.id" :label="p.name" />
        </el-select>
        <el-input v-model="live.ocrApi.key" size="small" type="password" show-password :placeholder="activeCloudMeta.keyHint" />
        <el-input v-if="activeCloudMeta.needSecret" v-model="live.ocrApi.secret" size="small" type="password" show-password placeholder="Secret Key" />
        <el-input v-if="activeCloudMeta.needRegion" v-model="live.ocrApi.region" size="small" placeholder="区域（可留空，默认 ap-beijing）" />
        <el-input
          v-model="live.ocrApi.endpoint"
          size="small"
          :placeholder="activeCloudMeta.needEndpoint ? '必填：Azure 资源地址（如 https://xxx.cognitiveservices.azure.com）' : '自建或代理地址（留空使用官方地址）'"
        />
        <div class="row">
          <el-button size="small" type="primary" :loading="testingOcr" @click="runOcrTest">测试当前 OCR 引擎</el-button>
          <span v-if="testResult" :class="testResult.ok ? 'ok' : 'bad'">{{ testResult.message }}</span>
        </div>
      </div>
    </section>

    <section class="group card">
      <div class="row head-row">
        <h3>本地 OCR 模型管理</h3>
        <el-button size="small" text @click="checkModelUpdates">检查全部更新</el-button>
      </div>
      <div v-for="m in ocrModels" :key="m.id" class="mrow">
        <div class="mhead">
          <b>{{ m.name }}</b>
          <span v-if="m.installed" class="ok">
            {{ m.systemDetected ? '本机已就绪' : `已安装 · ${formatBytes(m.size)}` }}
            <template v-if="m.installedVersion && m.installedVersion !== 'system'">（v{{ m.installedVersion }}）</template>
          </span>
          <span v-else class="mute">未安装 · {{ m.approxSize }}</span>
          <span v-if="m.hasUpdate" class="mupd">有新版本 v{{ m.version }}</span>
        </div>
        <small class="mute">{{ m.desc }}</small>
        <small class="mute">{{ m.comboHint }}</small>
        <el-progress v-if="modelDl && modelDl.id === m.id" :percentage="modelDl.total > 0 ? Math.min(100, Math.round((modelDl.got * 100) / modelDl.total)) : 50" style="max-width: 240px" />
        <div v-if="m.downloadable" class="row">
          <el-button size="small" :type="m.hasUpdate || !m.installed ? 'primary' : 'default'" :loading="modelBusy === m.id" @click="downloadOrUpdateModel(m)">
            {{ m.hasUpdate ? '更新' : m.installed ? '重新下载' : '下载' }}
          </el-button>
          <el-button size="small" text :disabled="modelBusy === m.id" @click="loadLocalModel(m, false)">加载文件</el-button>
          <el-button size="small" text :disabled="modelBusy === m.id" @click="loadLocalModel(m, true)">加载目录</el-button>
          <el-button v-if="m.installed" size="small" text type="danger" :disabled="modelBusy === m.id" @click="deleteLocalModel(m)">删除</el-button>
        </div>
      </div>

      <div v-if="live.ocr === 'enhanced' || ocrStatus?.installed" class="field pack-sec">
        <label>PP-OCR 多语种扩展包</label>
        <el-select v-model="live.ocrPack" size="small" style="max-width: 280px">
          <el-option value="auto" label="自动（按识字语言选，没装就用默认）" />
          <el-option value="default" label="一律用默认的中英文模型" />
          <el-option v-for="p in ocrPacks.filter((x) => x.installed)" :key="p.id" :value="p.id" :label="`固定用：${p.name}`" />
        </el-select>
        <div v-for="p in ocrPacks" :key="p.id" class="row pack">
          <span class="pname">{{ p.name }}</span>
          <span v-if="p.installed" class="ok">已安装 · {{ formatBytes(p.size) }}</span>
          <span v-else class="mute">未安装</span>
          <el-button size="small" text :disabled="!ocrStatus?.installed" @click="importPack(p.id, 'rec')">导入识别模型</el-button>
          <el-button size="small" text :disabled="!ocrStatus?.installed" @click="importPack(p.id, 'dict')">导入字典</el-button>
          <el-button size="small" text :disabled="!ocrStatus?.installed" @click="installPack(p.id)">从地址安装</el-button>
          <el-button v-if="p.installed" size="small" text type="danger" @click="removePack(p.id)">删除</el-button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ocr-hub { display: flex; flex-direction: column; gap: 12px; }
.group { padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
h3 { margin: 0; font-size: var(--cc-fs-lg); color: var(--cc-fg); font-weight: 700; }
.head-row { justify-content: space-between; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field label { font-size: var(--cc-fs-sm); color: var(--cc-mute); }
.ocr-radios { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.combo-box { padding: 8px 10px; border-radius: 6px; background: var(--cc-bg-soft); display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.cloud-card { padding-top: 8px; border-top: 1px solid var(--cc-line-soft); }
.mrow { padding: 8px 10px; border: 1px solid var(--cc-line-soft); border-radius: 6px; display: flex; flex-direction: column; gap: 4px; }
.mhead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.mupd { color: var(--cc-accent); font-size: 12px; font-weight: 600; }
.pack-sec { padding-top: 8px; border-top: 1px solid var(--cc-line-soft); }
.pack { font-size: 12px; }
.pname { min-width: 110px; font-weight: 600; }
.ok { color: var(--cc-ok-text); font-size: 12px; }
.bad { color: var(--cc-err-text); font-size: 12px; }
.mute { color: var(--cc-mute); font-size: 12px; }
</style>
