<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import PageHead from '../components/ui/PageHead.vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UnlistenFn } from '@tauri-apps/api/event'
import { open, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { api, errorText } from '../api'
import { useAppStore } from '../stores/app'
import type { AppGlossaryPack, OcrModelInfo, OcrPack, OcrStatus, OcrTestResult, ScreenEntry, ScreenSettings, ScreenStatus, ScreenTarget, ScreenTry, ScreenWindow, ShotEntry, VoiceEntry } from '../types'
import { formatBytes, formatDateTime } from '../utils/format'
import { clone, merge3 } from '../utils/merge3'
import { useTauriEvents } from '../composables/useTauriEvent'
import { toastErr } from '../utils/toastErr'
import { notifyError } from '../utils/notify'
import CcButton from '../components/ui/CcButton.vue'
import CcSelect from '../components/ui/CcSelect.vue'
const ev = useTauriEvents()

/** 实时屏幕翻译：翻译别的软件和游戏画面上的文字。控制在这里，也可以用悬浮窗里的“译”、托盘和快捷键。 */
const app = useAppStore()
const form = ref<ScreenSettings>(JSON.parse(JSON.stringify(app.settings!.live)) as ScreenSettings)
// 最近一次同步的整份设置：只把“屏幕翻译”这一块当作自己的修改交给后端合并（框选位置、程序配置等由后端写，不会被覆盖）
let baseAll = clone(app.settings!)
watch(
  () => app.settingsRev,
  () => {
    if (!app.settings) return
    const merged = merge3(baseAll.live, form.value, app.settings.live) as ScreenSettings
    baseAll = clone(app.settings)
    if (JSON.stringify(merged) !== JSON.stringify(form.value)) form.value = merged
  },
)
const st = ref<ScreenStatus>({ supported: true, running: false, mode: 'standard', target: null, hidden: false, paused: false, msg: '', audio: false })
const wins = ref<ScreenWindow[]>([])
const winPick = ref<number | ''>('')
const langs = ref<{ tag: string; name: string }[]>([])
const ocr = ref<OcrStatus | null>(null)
const dl = ref<{ got: number; total: number } | null>(null)
const tried = ref<ScreenTry | null>(null)
const trying = ref(false)
const hist = ref<ScreenEntry[]>([])
const tab = ref<'main' | 'ocr' | 'sub' | 'manga' | 'audio' | 'apps' | 'terms' | 'history'>('main')
let offs: UnlistenFn[] = []

const MODES: { id: ScreenSettings['mode']; name: string; short: string; desc: string }[] = [
  { id: 'standard', short: '译文盖在原文上', name: '标准', desc: '画面上的文字块被译文盖住，适合游戏界面、软件菜单、网页和文档。' },
  { id: 'subtitle', short: '只盯字幕区', name: '字幕', desc: '只盯字幕区，译文稳定后才显示；换句子时去重、跨屏合并，适合看视频。' },
  { id: 'manga', short: '整页识别竖排 / 横排', name: '漫画', desc: '用视觉模型整页识别、翻译，竖排原文译成竖排，横排译成横排；翻页自动清除。' },
  { id: 'voice', short: '听声音转文字再翻译', name: '语音', desc: '听电脑正在播放的声音或麦克风（视频、直播、会议），先转成文字再翻译，显示在字幕条里；可导出字幕、一键总结。' },
]
const OCRS: { id: ScreenSettings['ocr']; name: string }[] = [
  { id: 'system', name: 'Windows 自带（Win11 优先 OneOCR，快、不用下载）' },
  { id: 'enhanced', name: '本地增强识字（PP-OCRv5，离线支持中英日竖排）' },
  { id: 'got_ocr', name: 'GOT-OCR 2.0（统一 OCR 2.0：公式 / 表格 / Markdown）' },
  { id: 'surya', name: 'Surya OCR（多栏版面分析 + 90+ 语种阅读顺序）' },
  { id: 'local_http', name: '本地自建服务（Umi-OCR / RapidOCR / Ollama 视觉）' },
  { id: 'api', name: '云端识字服务（9 家可选，自带密钥）' },
  { id: 'vision', name: '视觉模型（直接看图，会上传图片）' },
]

const CLOUD_PROVIDERS: { id: ScreenSettings['ocrApi']['provider']; name: string; needSecret?: boolean; needEndpoint?: boolean; needRegion?: boolean; keyHint: string }[] = [
  { id: 'ocrspace', name: 'OCR.space（有免费额度）', keyHint: 'API Key' },
  { id: 'baidu', name: '百度智能云 OCR（高精度含位置）', needSecret: true, keyHint: 'API Key' },
  { id: 'tencent', name: '腾讯云 OCR（通用高精度 TC3）', needSecret: true, needRegion: true, keyHint: 'SecretId' },
  { id: 'aliyun', name: '阿里云 OCR（高精版 / AppCode）', keyHint: 'AppCode 或 Authorization' },
  { id: 'azure', name: 'Azure AI Vision Read v4.0（国际多语种）', needEndpoint: true, keyHint: 'Ocp-Apim-Subscription-Key' },
  { id: 'volc', name: '火山引擎 OCR（豆包/通用多语种）', keyHint: 'Bearer Token / Key' },
  { id: 'google', name: 'Google Cloud Vision', keyHint: 'API Key' },
  { id: 'mistral', name: 'Mistral OCR（文档 Markdown / 表格）', keyHint: 'Mistral API Key' },
  { id: 'simpletex', name: 'SimpleTex（数学公式 / 论文 LaTeX）', keyHint: 'UAT / App Token' },
]

const activeCloudMeta = computed(() => CLOUD_PROVIDERS.find((p) => p.id === form.value.ocrApi.provider) ?? CLOUD_PROVIDERS[0])

const comboHints = computed(() => {
  const hints: { title: string; desc: string }[] = []
  const f = form.value
  if ((f.ocr === 'system' || f.ocr === 'enhanced') && f.ocrFallback !== 'none') {
    hints.push({
      title: '已启用「极速本地 + 难图兜底」组合',
      desc: '日常画面零费用毫秒级本地识别；当识别结果为空、碎裂或乱码时自动切换至兜底引擎重识。',
    })
  } else if (f.ocr === 'system' || f.ocr === 'enhanced') {
    hints.push({
      title: '组合建议：搭配低置信度自动兜底',
      desc: '遇到艺术字、模糊像素或复杂公式时，可开启“低置信度自动兜底”指向云端 OCR、GOT-OCR 2.0 或 Surya。',
    })
  }
  if (f.ocr === 'got_ocr') {
    hints.push({
      title: 'GOT-OCR 2.0 推荐组合',
      desc: '搭配【PDF 排版翻译】的 pdf-inspector 预检，纯文字页直接零损提取，仅扫描页、公式与坏字体页交给 GOT-OCR 2.0。',
    })
  }
  if (f.ocr === 'surya') {
    hints.push({
      title: 'Surya OCR 推荐组合',
      desc: '适合双栏论文、多语种杂志与复杂版面；可与 PP-OCRv5 / GOT-OCR 2.0 搭配使用以兼顾速度与阅读顺序。',
    })
  }
  if (f.mode === 'subtitle' || f.ocrPreProfile === 'game') {
    hints.push({
      title: '游戏 / 字幕模式组合提示',
      desc: '已启用暗黑模式自动反色 + 对比度拉伸 + 留白预处理，配合 dHash 短时缓存避免重复识字。',
    })
  }
  if (f.mode === 'manga') {
    hints.push({
      title: '日漫竖排组合提示',
      desc: '建议配合 PP-OCRv5 + 方向分类器（cls）或视觉模型，并自动过滤主列旁振假名（Furigana）小字。',
    })
  }
  return hints
})

function applyComboPreset(kind: 'fast-fallback' | 'game-dark' | 'got-doc' | 'surya-layout') {
  if (kind === 'fast-fallback') {
    form.value.ocr = 'enhanced'
    form.value.ocrPreProfile = 'auto'
    form.value.ocrFallback = 'api'
    ElMessage.success('已套用「本地增强 + 云端自动兜底」组合（请确认云端密钥已填）')
  } else if (kind === 'game-dark') {
    form.value.ocr = 'system'
    form.value.ocrPreProfile = 'game'
    form.value.ocrFallback = 'none'
    ElMessage.success('已套用「游戏 / 深色字幕预处理」组合')
  } else if (kind === 'got-doc') {
    form.value.ocr = 'got_ocr'
    form.value.ocrPreProfile = 'standard'
    if (!form.value.ocrLocalModel) form.value.ocrLocalModel = 'format'
    ElMessage.success('已套用「GOT-OCR 2.0 文档/公式」组合')
  } else {
    form.value.ocr = 'surya'
    form.value.ocrPreProfile = 'standard'
    ElMessage.success('已套用「Surya 多栏版面 + 90+ 语种」组合')
  }
}

const optsOpen = ref(false)
const winOpts = computed(() => wins.value.map((w) => ({ value: w.hwnd, label: `${w.title || w.exe}（${w.exe}）` })))
const expertOpts = computed(() => [{ value: '__auto', label: '自动匹配' }, ...experts.value.map((e) => ({ value: e.id, label: e.name }))])
const optsSummary = computed(() => `${SPEEDS.find(([n]) => n === form.value.fps)?.[1] ?? `${form.value.fps} 帧/秒`} · ${glossaryOn.value ? '术语库：开' : '术语库：关'}`)
function onTargetCmd(c: string) {
  if (c === 'pick') void pick()
  else if (c === 'screen') void startScreen()
}
const targetText = computed(() => {
  const t = st.value.target
  if (!t) return '还没有选'
  const where = t.kind === 'window' ? `窗口：${t.title || t.exe || '未命名'}` : `区域 ${t.rect[2]}×${t.rect[3]}`
  return t.exe && t.kind !== 'window' ? `${where}（${t.exe}）` : where
})

let timer = 0
watch(
  form,
  () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(save, 400)
  },
  { deep: true },
)

async function save() {
  try {
    await app.save({ ...baseAll, live: form.value }, baseAll)
    baseAll = clone(app.settings!)
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function refresh() {
  try {
    st.value = await api.scStatus()
  } catch {
    /* 非桌面环境 */
  }
}
// 翻译历史：实时屏幕翻译和截图翻译放在一起（以前截图翻译的历史在“设置”里看）
const shotHist = ref<ShotEntry[]>([])
const histKind = ref<'all' | 'live' | 'shot'>('all')
type HistRow = { key: string; at: number; label: string; src: string; text: string; shot?: ShotEntry }
const histRows = computed<HistRow[]>(() => {
  const live: HistRow[] = histKind.value === 'shot' ? [] : hist.value.map((h, i) => ({ key: `l${i}`, at: h.at, label: `${modeName(h.mode)}${h.exe ? ' · ' + h.exe : ''}`, src: h.src, text: h.text }))
  const shot: HistRow[] = histKind.value === 'live' ? [] : shotHist.value.map((h) => ({ key: `s${h.at}`, at: Math.floor(h.at / 1000), label: `截图翻译${h.saved ? ' · ★ 已存摘录' : ''}`, src: h.src, text: h.text, shot: h }))
  return [...live, ...shot].sort((a, b) => b.at - a.at)
})
async function loadHist() {
  hist.value = await api.scHistory(200).catch(() => []) // 忽略：可选数据，取不到就按空处理
  shotHist.value = await api.shotHistList().catch(() => []) // 忽略：可选数据，取不到就按空处理
}
const shotRec = ref(app.settings?.shotHistory ?? true)
watch(() => app.settings?.shotHistory, (v) => v != null && (shotRec.value = v))
async function saveShotRec(v: string | number | boolean) {
  try {
    const s = await api.getSettings()
    await api.saveSettings({ ...s, shotHistory: !!v }, s)
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
/** 截图翻译的一条：存进摘录（并标记，清空历史时保留）。 */
async function shotToExcerpt(h: ShotEntry) {
  try {
    if (!h.saved) await api.excerptAdd(`${h.src}\n→ ${h.text}`, '截图翻译')
    await api.shotHistSave(h.at, !h.saved)
    await loadHist()
    ElMessage.success(h.saved ? '已取消标记（摘录里那条不受影响）' : '已存进摘录')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
async function loadWins() {
  wins.value = await api.scWindows().catch(() => []) // 忽略：可选数据，取不到就按空处理
}

onMounted(async () => {
  await refresh()
  void loadVoice()
  void loadPacks2()
  void loadOcrModels()
  voiceTimer = setInterval(() => {
    if (st.value.audio) void loadVoice()
  }, 2000)
  void loadWins()
  void loadHist()
  void loadPacks()
  langs.value = await api.scOcrLangs().catch(() => []) // 忽略：可选数据，取不到就按空处理
  experts.value = (await api.expertsState().catch(() => null))?.experts ?? [] // 忽略：可选数据，取不到就按空处理
  ocr.value = await api.ocrStatus().catch(() => null) // 忽略：可选数据，取不到就按空处理
  offs = [
    await ev.on(api.onScreenState((s) => (st.value = s))),
    await ev.on(api.onOcrDownload((p) => (dl.value = p.got >= p.total && p.total > 0 ? null : { got: p.got, total: p.total }))),
    await ev.on(api.onOcrModelProgress((p) => (modelDl.value = p.got >= p.total && p.total > 0 ? null : p))),
  ]
})
onBeforeUnmount(() => {
  offs.forEach((f) => f())
  clearInterval(voiceTimer)
})

async function ensureMangaAck(mode: string): Promise<boolean> {
  if (mode !== 'manga' || form.value.mangaEngine !== 'vision' || form.value.mangaAck) return true
  try {
    await ElMessageBox.confirm('漫画模式会把截到的画面上传给你在“设置 → AI”里选的视觉模型来识别和翻译，其他两种模式默认不上传图片。只对你选定的区域生效，可以随时停止。确认使用吗？', '漫画模式会上传图片', { confirmButtonText: '我知道了，继续', cancelButtonText: '取消', type: 'warning' })
  } catch {
    return false
  }
  form.value.mangaAck = true
  await api.scAckManga().catch(() => {}) // 忽略：确认标记写失败只会再问一次
  return true
}

async function setMode(m: ScreenSettings['mode']) {
  if (!(await ensureMangaAck(m))) return
  form.value.mode = m
  if (m === 'voice') tab.value = 'audio'
  try {
    st.value = await api.scSetMode(m)
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function start(target?: ScreenTarget) {
  if (!(await ensureMangaAck(form.value.mode))) return
  try {
    await save()
    st.value = await api.scStart(target, form.value.mode)
  } catch (e) {
    notifyError('没能开始屏幕翻译', { detail: errorText(e), onRetry: () => void start(target) })
  }
}
async function stop() {
  st.value = await api.scStop().catch(() => st.value)
}
async function pick() {
  try {
    await api.scPick()
  } catch (e) {
    notifyError('没能打开框选', { detail: errorText(e), onRetry: () => void pick() })
  }
}
async function startWindow() {
  const w = wins.value.find((x) => x.hwnd === winPick.value)
  if (!w) return ElMessage.info('先选一个窗口')
  await start({ kind: 'window', rect: [w.x, w.y, w.w, w.h], hwnd: w.hwnd, exe: w.exe, title: w.title })
}
/** 取景方式：整个屏幕（主显示器，物理像素） */
async function startScreen() {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(window.screen.width * dpr)
  const h = Math.round(window.screen.height * dpr)
  await start({ kind: 'region', rect: [0, 0, w, h], hwnd: 0, exe: '', title: '整个屏幕' })
}
const SPEEDS: [number, string][] = [
  [1, '省电 · 1 帧/秒'],
  [3, '均衡 · 3 帧/秒'],
  [6, '流畅 · 6 帧/秒'],
]
const experts = ref<{ id: string; name: string }[]>([])
const expertId = computed({
  get: () => (app.settings?.ai.expertAuto ? '__auto' : app.settings?.ai.expert || ''),
  set: (v: string) => {
    const ai = app.settings?.ai
    if (!ai) return
    void app.patch({ ai: { ...ai, expertAuto: v === '__auto', expert: v === '__auto' ? ai.expert : v } })
  },
})
const glossaryOn = computed({
  get: () => !!app.settings?.ai.glossaryOn,
  set: (v: boolean) => {
    const ai = app.settings?.ai
    if (ai) void app.patch({ ai: { ...ai, glossaryOn: v } })
  },
})

const packs = ref<AppGlossaryPack[]>([])
async function loadPacks() {
  packs.value = await api.glossaryAppPacks().catch(() => []) // 忽略：可选数据，取不到就按空处理
}
async function installPacks(ids: string[]) {
  try {
    const n = await api.glossaryAppInstall(ids)
    ElMessage.success(n ? `已装上 ${n} 个软件术语库，在“设置 → AI → 术语库”里可以改` : '这些已经装过了')
    await loadPacks()
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
/** 当前翻译的软件（或最近一次翻译的软件）。 */
const targetExe = computed(() => st.value.target?.exe || '')
async function openAppGlossary() {
  try {
    const g = await api.glossaryForApp(targetExe.value)
    ElMessage.success(`“${g.name}”已就绪，到“设置 → AI → 术语库”里往里加术语`)
    app.goSettings('ai')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function tryOnce() {
  trying.value = true
  tried.value = null
  try {
    tried.value = await api.scTry()
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    trying.value = false
  }
}

// ---------- 增强识字的语言包 ----------
const ocrPacks = ref<OcrPack[]>([])
async function loadPacks2() {
  ocrPacks.value = await api.ocrPacks().catch(() => ocrPacks.value)
}
async function importPack(id: string, kind: 'rec' | 'dict' | 'det') {
  const f = await open({ multiple: false, title: kind === 'dict' ? '选择这个语言的字典（.txt）' : '选择这个语言的识别模型（.onnx）' })
  if (typeof f !== 'string') return
  try {
    ocrPacks.value = await api.ocrPackImport(id, kind, f)
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
async function installPack(id: string) {
  try {
    const rec = await ElMessageBox.prompt('识别模型（.onnx）的下载地址', '安装语言包', { inputPlaceholder: 'https://…/xxx_rec.onnx' })
    const dict = await ElMessageBox.prompt('字典（.txt）的下载地址', '安装语言包', { inputPlaceholder: 'https://…/xxx_dict.txt' })
    dl.value = { got: 0, total: 0 }
    ocrPacks.value = await api.ocrPackInstall(id, rec.value, dict.value)
    ElMessage.success('语言包已装好')
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(errorText(e))
  } finally {
    dl.value = null
  }
}
async function removePack(id: string) {
  ocrPacks.value = await api.ocrPackRemove(id).catch(() => ocrPacks.value)
}

// ---------- 统一本地 OCR 模型生命周期管理（下载 / 更新 / 加载 / 删除） ----------
const ocrModels = ref<OcrModelInfo[]>([])
const modelBusy = ref('')
const modelDl = ref<{ id: string; what: string; got: number; total: number } | null>(null)
const testingOcr = ref(false)
const testResult = ref<OcrTestResult | null>(null)

async function loadOcrModels() {
  ocrModels.value = await api.ocrModelsList().catch(() => ocrModels.value)
}

async function checkModelUpdates() {
  try {
    ocrModels.value = await api.ocrModelCheckUpdates()
    const n = ocrModels.value.filter((m) => m.hasUpdate).length
    ElMessage.success(n > 0 ? `检测到 ${n} 个本地 OCR 模型有可用更新` : '所有已安装本地 OCR 模型均为最新')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function downloadOrUpdateModel(m: OcrModelInfo) {
  modelBusy.value = m.id
  try {
    await api.ocrModelDownload(m.id)
    await loadOcrModels()
    ocr.value = await api.ocrStatus().catch(() => ocr.value)
    ElMessage.success(`${m.name}${m.installed ? '已更新' : '已下载完成'}`)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    modelBusy.value = ''
    modelDl.value = null
  }
}

async function loadLocalModel(m: OcrModelInfo, directory: boolean) {
  const picked = await open({ multiple: false, directory, title: directory ? `选择 ${m.name} 模型目录` : `选择 ${m.name} 模型文件` })
  if (typeof picked !== 'string') return
  modelBusy.value = m.id
  try {
    await api.ocrModelLoad(m.id, picked)
    await loadOcrModels()
    ocr.value = await api.ocrStatus().catch(() => ocr.value)
    ElMessage.success(`${m.name} 已加载到本地模型库`)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    modelBusy.value = ''
  }
}

async function deleteLocalModel(m: OcrModelInfo) {
  try {
    await ElMessageBox.confirm(`确认删除「${m.name}」本地文件吗？删除后可随时重新下载或导入。`, '删除 OCR 模型', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  modelBusy.value = m.id
  try {
    await api.ocrModelDelete(m.id)
    await loadOcrModels()
    ocr.value = await api.ocrStatus().catch(() => ocr.value)
    ElMessage.success(`已删除 ${m.name}`)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    modelBusy.value = ''
  }
}

async function runOcrTest() {
  testingOcr.value = true
  testResult.value = null
  try {
    await save()
    testResult.value = await api.ocrTest(form.value.ocr)
    if (testResult.value.ok) ElMessage.success(testResult.value.message)
    else ElMessage.warning(testResult.value.message)
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    testingOcr.value = false
  }
}

function onWinOpen(v: boolean) {
  if (v) void loadWins()
}
function onBar(v: string | number | boolean) {
  void toggleBar(!!v)
}
async function audioOn() {
  try {
    st.value = await api.audioStart()
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
async function audioOff() {
  await api.audioStop().catch(toastErr('停止语音识别'))
  await refresh()
  await loadVoice()
}

// ---------- 语音翻译：本次会话的记录、导出、总结 ----------
const voice = ref<VoiceEntry[]>([])
const summary = ref('')
const summarizing = ref(false)
let voiceTimer: ReturnType<typeof setInterval> | undefined
async function loadVoice() {
  voice.value = await api.voiceTranscript().catch(() => voice.value)
}
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
async function exportVoice(kind: 'srt' | 'txt') {
  try {
    const dest = await saveDialog({ defaultPath: `语音翻译.${kind}`, filters: [{ name: kind.toUpperCase(), extensions: [kind] }] })
    if (!dest) return
    const n = await api.voiceExport(kind, form.value.audioBilingual, dest)
    ElMessage.success(`已导出 ${n} 句`)
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
async function summarize() {
  summarizing.value = true
  summary.value = ''
  try {
    summary.value = await api.voiceSummary()
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    summarizing.value = false
  }
}
async function clearVoice() {
  await api.voiceClear().catch(toastErr('清空语音记录'))
  voice.value = []
  summary.value = ''
}
async function clearCache() {
  await api.scCacheClear().catch(toastErr('清空缓存'))
  ElMessage.success('译文缓存已清')
}
async function toggleBar(on: boolean) {
  form.value.floatButton = on
  await api.scBar(on).catch(toastErr('切换工具条'))
}
function removeProfile(exe: string) {
  form.value.profiles = form.value.profiles.filter((p) => p.exe !== exe)
}
async function clearHist() {
  if (histKind.value !== 'shot') await api.scHistoryClear().catch(toastErr('清空历史'))
  if (histKind.value !== 'live') await api.shotHistClear(true).catch(toastErr('清空历史'))
  await loadHist()
}
async function copy(t: string) {
  try {
    await navigator.clipboard.writeText(t)
    ElMessage.success('已复制')
  } catch {
    ElMessage.info('复制失败，请手动选中')
  }
}
const modeName = (m: string) => MODES.find((x) => x.id === m)?.name ?? m
</script>

<template>
  <div class="scr dpage">
    <PageHead title="屏幕翻译">
      <p class="sub dnote dgrow one">翻译别的软件和游戏画面上的文字。译文贴在原位，不挡鼠标，也不会被自己再识别一遍。</p>
      <span class="chip" :class="{ cyan: st.running }"><i v-if="st.running" class="ddot" />{{ st.running ? `运行中 · ${modeName(st.mode)}` : '未运行' }}<template v-if="st.msg"> · {{ st.msg }}</template></span>
    </PageHead>

    <el-alert v-if="!st.supported" type="info" :closable="false" show-icon title="屏幕翻译目前只支持 Windows。其他系统暂时不能用。" />

    <section v-if="form.mode === 'voice'" class="card">
      <h3>1. 听什么</h3>
      <div class="row">
        <el-radio-group v-model="form.audioSource">
          <el-radio-button value="system">电脑正在播放的声音</el-radio-button>
          <el-radio-button value="mic">麦克风</el-radio-button>
        </el-radio-group>
        <el-button v-if="!st.audio" type="success" :disabled="!st.supported" @click="audioOn">开始听（{{ form.hotkey }}）</el-button>
        <el-button v-else type="danger" @click="audioOff">停止（{{ form.hotkey }}）</el-button>
        <span v-if="st.audio" class="ok">正在听</span>
        <span v-if="st.msg" class="mute">{{ st.msg }}</span>
      </div>
      <small class="mute">不用框选屏幕。译文显示在字幕条里（可拖动、缩放）。选“电脑正在播放的声音”时，要让视频用系统默认的输出设备播放。</small>
    </section>

    <section v-else class="card">
      <h3>1. 翻译哪里</h3>
      <div v-if="st.target" class="tgt"><b>{{ targetText }}</b></div>
      <div class="row">
        <el-dropdown trigger="click" :disabled="!st.supported" @command="onTargetCmd">
          <CcButton :kind="st.target ? 'secondary' : 'primary'" :size="st.target ? 'm' : 'l'" :disabled="!st.supported">{{ st.target ? '重新选择' : '选择目标' }} ▾</CcButton>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="pick">框选区域 / 点选窗口</el-dropdown-item>
              <el-dropdown-item command="screen">整个屏幕</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <small v-if="!st.target" class="mute">框选区域 · 点选窗口 · 整个屏幕</small>
      </div>
      <div class="row winrow">
        <span class="mute">或从窗口列表选</span>
        <CcSelect v-model="winPick" :options="winOpts" size="s" width="l" placeholder="选择窗口" filterable aria-label="从窗口列表选" @visible-change="onWinOpen" />
        <CcButton kind="secondary" size="s" :disabled="!winPick || !st.supported" @click="startWindow">跟随这个窗口</CcButton>
      </div>
      <div class="row go">
        <CcButton v-if="!st.running" :kind="st.target ? 'primary' : 'secondary'" :disabled="!st.supported || !st.target" disabled-reason="先选择一个目标" @click="start()">开始翻译（{{ form.hotkey }}）</CcButton>
        <CcButton v-else kind="danger" @click="stop">停止（{{ form.hotkey }}）</CcButton>
        <CcButton kind="secondary" :disabled="!st.supported || !st.target" :loading="trying" @click="tryOnce">试识别一次</CcButton>
        <span v-if="!st.target" class="mute why">先选择一个目标</span>
        <CcButton v-if="st.running" kind="secondary" @click="api.scPause()">{{ st.paused ? '继续' : '暂停' }}</CcButton>
        <CcButton v-if="st.running" kind="secondary" @click="api.scHide()">{{ st.hidden ? '显示译文' : '隐藏译文' }}（{{ form.hotkeyHide }}）</CcButton>
        <CcButton v-if="st.running" kind="secondary" @click="api.scShot()">保存译图（{{ form.hotkeyShot }}）</CcButton>
      </div>
      <div v-if="tried" class="try">
        <div class="mute">用“{{ tried.engine }}”识别 {{ tried.w }}×{{ tried.h }}，{{ tried.ms }} 毫秒，{{ tried.lines.length }} 段：</div>
        <div v-for="(l, i) in tried.lines" :key="i" class="tl">{{ l }}</div>
        <div v-if="!tried.lines.length" class="mute">没认出文字。可以换识字引擎，或检查识字语言是否装了（Windows 设置 → 时间和语言 → 语言和区域）。</div>
      </div>
    </section>

    <section class="card">
      <h3>{{ form.mode === 'voice' ? '2. 模式' : '2. 模式' }}</h3>
      <div class="modes">
        <button v-for="m in MODES" :key="m.id" type="button" class="mode" :class="{ sel: form.mode === m.id }" @click="setMode(m.id)">
          <b>{{ m.name }}</b>
          <small :title="m.desc">{{ m.short }}</small>
        </button>
      </div>
    </section>

    <section v-if="form.mode !== 'voice'" class="card optc">
      <div class="opthd">
        <h3>选项 <small class="mute">默认折叠</small></h3>
        <button type="button" class="optbtn" :aria-expanded="optsOpen" aria-controls="sc-opts" @click="optsOpen = !optsOpen">{{ optsOpen ? '收起' : '展开' }} {{ optsOpen ? '▴' : '▾' }}</button>
      </div>
      <div v-if="!optsOpen" class="mute">{{ optsSummary }}</div>
      <div v-show="optsOpen" id="sc-opts">
        <div class="drow">
          <div class="t"><b>刷新速度</b><small>越快越灵敏，也越费资源。</small></div>
          <div class="ctl">
            <el-radio-group v-model="form.fps">
              <el-radio-button v-for="[n, t] in SPEEDS" :key="n" :value="n">{{ t }}</el-radio-button>
            </el-radio-group>
          </div>
        </div>
        <div class="drow">
          <div class="t"><b>术语库</b><small>翻译时带上你的术语库，译法统一。</small></div>
          <div class="ctl"><el-switch v-model="glossaryOn" aria-label="术语库" /></div>
        </div>
        <div class="drow">
          <div class="t"><b>专家</b><small>按场景选翻译风格；默认自动匹配。</small></div>
          <div class="ctl"><CcSelect v-model="expertId" :options="expertOpts" size="s" width="m" aria-label="专家" /></div>
        </div>
      </div>
    </section>

    <el-tabs v-model="tab" class="tabs">
      <el-tab-pane label="翻译与显示" name="main">
        <div class="grid">
          <div class="field"><label>译成什么语言</label><el-input v-model="form.targetLang" size="small" placeholder="留空 = 用“设置 → AI”里的目标语言" /></div>
          <div class="field"><label>每秒看几次屏幕：{{ form.fps }}</label><el-slider v-model="form.fps" :min="1" :max="10" /></div>
          <div class="field"><label>画面稳定多久再翻：{{ form.stableMs }} 毫秒</label><el-slider v-model="form.stableMs" :min="100" :max="3000" :step="50" /></div>
          <div class="field"><label>画面变化多少才重新识别：{{ form.changePct }}%</label><el-slider v-model="form.changePct" :min="1" :max="50" /></div>
          <div class="field"><label>文字消失后译文再保留：{{ form.keepMs }} 毫秒</label><el-slider v-model="form.keepMs" :min="0" :max="5000" :step="100" /></div>
          <div class="field"><label>译文最小字号：{{ form.fontMin }}px</label><el-slider v-model="form.fontMin" :min="8" :max="32" /></div>
          <div class="field"><label>译文字号：{{ form.fontScale }}%</label><el-slider v-model="form.fontScale" :min="60" :max="200" :step="5" /></div>
          <div class="field"><label>译文不透明度：{{ form.opacity }}%</label><el-slider v-model="form.opacity" :min="30" :max="100" /></div>
        </div>
        <div class="kv"><span>同时显示原文（小字）</span><el-switch v-model="form.bilingual" /></div>
        <div class="kv"><span>数字、符号、已经是目标语言的文字不翻<small class="mute block">省请求，也避免把专有名词翻坏</small></span><el-switch v-model="form.skipSame" /></div>
        <div class="kv"><span>图标不识别、不翻译<small class="mute block">人像、齿轮、铃铛这类图标常被认成“8”“©”“Q”之类的字：单独的图标直接丢掉，文字前面的图标去掉</small></span><el-switch v-model="form.skipIcons" /></div>
        <div class="kv"><span>清影悬浮窗里放屏幕翻译控制<small class="mute block">桌面上的清影悬浮窗（也是拖链接下载的那个）里多一个“译”：点开能开始 / 停止、切模式、重新框选、隐藏译文；也可以只用托盘和快捷键</small></span><el-switch :model-value="form.floatButton" @change="onBar" /></div>
        <div class="grid">
          <div class="field"><label>开始 / 停止</label><el-input v-model="form.hotkey" size="small" class="mono" /></div>
          <div class="field"><label>重新框选</label><el-input v-model="form.hotkeyPick" size="small" class="mono" /></div>
          <div class="field"><label>显示 / 隐藏译文</label><el-input v-model="form.hotkeyHide" size="small" class="mono" /></div>
          <div class="field"><label>切换模式</label><el-input v-model="form.hotkeyMode" size="small" class="mono" /></div>
          <div class="field"><label>保存带译文的截图</label><el-input v-model="form.hotkeyShot" size="small" class="mono" /></div>
        </div>
        <small class="mute block">译文贴字层不会出现在系统截图或别的截图软件里（否则会被自己再识别一遍）。想留下带译文的图，用“保存译图”：它会取一帧干净的画面，把译文按现在的排版叠上去，存到“下载文件夹/屏幕翻译截图”，同时复制到剪贴板。</small>
        <small class="mute">快捷键留空表示不使用；与别的程序冲突时会在设置页提示。游戏如果是“独占全屏”，系统截不到画面，请改成“无边框窗口”或“窗口化”。</small>
      </el-tab-pane>

      <el-tab-pane label="识字" name="ocr">
        <div class="field">
          <label>识字方式</label>
          <el-radio-group v-model="form.ocr" class="vert">
            <el-radio v-for="o in OCRS" :key="o.id" :value="o.id">{{ o.name }}</el-radio>
          </el-radio-group>
        </div>

        <div class="combo-box">
          <div class="row" style="justify-content: space-between">
            <b>组合使用提示</b>
            <div class="row">
              <el-button size="small" text @click="applyComboPreset('fast-fallback')">本地 + 云端兜底</el-button>
              <el-button size="small" text @click="applyComboPreset('game-dark')">游戏暗黑抗噪</el-button>
              <el-button size="small" text @click="applyComboPreset('got-doc')">GOT-OCR 文档</el-button>
              <el-button size="small" text @click="applyComboPreset('surya-layout')">Surya 版面</el-button>
            </div>
          </div>
          <div v-for="(h, i) in comboHints" :key="i" class="combo-item">
            <span class="combo-t">{{ h.title }}：</span><span class="mute">{{ h.desc }}</span>
          </div>
        </div>

        <div class="grid">
          <div class="field">
            <label>图像预处理预设</label>
            <el-select v-model="form.ocrPreProfile" size="small" style="width: 100%">
              <el-option value="auto" label="自动（按当前翻译模式匹配）" />
              <el-option value="standard" label="标准 / 文档（自适应放大 + 留白 + 轻锐化）" />
              <el-option value="game" label="游戏 / 字幕（暗黑自动反色 + 对比度增强 + 锐化）" />
              <el-option value="manga" label="漫画（对比度优化 + 留白，保留原色）" />
              <el-option value="off" label="关闭预处理（原图直出）" />
            </el-select>
          </div>
          <div class="field">
            <label>低置信度自动兜底（混合路由）</label>
            <el-select v-model="form.ocrFallback" size="small" style="width: 100%">
              <el-option value="none" label="关闭（仅用主引擎）" />
              <el-option value="api" label="回退到云端 OCR 服务" />
              <el-option value="got_ocr" label="回退到 GOT-OCR 2.0" />
              <el-option value="surya" label="回退到 Surya OCR" />
              <el-option value="local_http" label="回退到本地自建 HTTP 服务" />
            </el-select>
          </div>
        </div>

        <div v-if="form.ocr === 'system'" class="field">
          <label>识字语言</label>
          <el-select v-model="form.ocrLang" size="small" style="width: 280px" clearable placeholder="自动（用已装语言里最合适的）">
            <el-option v-for="l in langs" :key="l.tag" :value="l.tag" :label="`${l.name}（${l.tag}）`" />
          </el-select>
          <small class="mute">Win11 优先探测系统内置 OneOCR，否则回退 WinRT OCR；缺少系统语言包时建议改用 PP-OCRv5、GOT-OCR 2.0 或 Surya。</small>
        </div>

        <div v-if="form.ocr === 'got_ocr' || form.ocr === 'surya' || form.ocr === 'local_http'" class="field">
          <label>{{ form.ocr === 'got_ocr' ? 'GOT-OCR 2.0 服务配置' : form.ocr === 'surya' ? 'Surya OCR 服务配置' : '本地自建 HTTP OCR 服务' }}</label>
          <el-select v-if="form.ocr === 'local_http'" v-model="form.ocrLocalPreset" size="small" style="width: 260px">
            <el-option value="umi" label="Umi-OCR（默认 127.0.0.1:1224）" />
            <el-option value="rapidocr" label="RapidOCR-API（默认 127.0.0.1:9003）" />
            <el-option value="got_ocr" label="GOT-OCR 2.0 Server（默认 127.0.0.1:8000）" />
            <el-option value="surya" label="Surya Server（默认 127.0.0.1:8001）" />
            <el-option value="ollama" label="Ollama 本地视觉模型（127.0.0.1:11434）" />
            <el-option value="custom" label="自定义兼容 JSON 接口" />
          </el-select>
          <el-input
            v-model="form.ocrLocalUrl"
            size="small"
            :placeholder="form.ocr === 'got_ocr' ? '留空默认 http://127.0.0.1:8000/ocr' : form.ocr === 'surya' ? '留空默认 http://127.0.0.1:8001/ocr' : '留空按预设使用本机默认端口'"
          />
          <el-input
            v-model="form.ocrLocalModel"
            size="small"
            :placeholder="form.ocr === 'got_ocr' ? '识别模式：format（默认 Markdown/公式）或 plain' : form.ocr === 'surya' ? '可选附加参数或模型名' : '可选模型名（Ollama 必填，如 glm-ocr / minicpm-v）'"
          />
          <el-input v-model="form.ocrLocalToken" size="small" type="password" show-password placeholder="可选 Bearer Token（无鉴权留空）" />
          <div class="row">
            <el-button size="small" type="primary" :loading="testingOcr" @click="runOcrTest">测试服务连通性</el-button>
            <span v-if="testResult" :class="testResult.ok ? 'ok' : 'mute'">{{ testResult.message }}</span>
          </div>
        </div>

        <div v-if="form.ocr === 'api'" class="field">
          <label>云端识字服务</label>
          <el-select v-model="form.ocrApi.provider" size="small" style="width: 280px">
            <el-option v-for="p in CLOUD_PROVIDERS" :key="p.id" :value="p.id" :label="p.name" />
          </el-select>
          <el-input v-model="form.ocrApi.key" size="small" type="password" show-password :placeholder="activeCloudMeta.keyHint" />
          <el-input v-if="activeCloudMeta.needSecret" v-model="form.ocrApi.secret" size="small" type="password" show-password placeholder="Secret Key" />
          <el-input v-if="activeCloudMeta.needRegion" v-model="form.ocrApi.region" size="small" placeholder="区域（可留空，默认 ap-beijing）" />
          <el-input
            v-model="form.ocrApi.endpoint"
            size="small"
            :placeholder="activeCloudMeta.needEndpoint ? '必填：Azure 资源地址（如 https://xxx.cognitiveservices.azure.com）' : '自建或代理地址（可留空，用官方地址）'"
          />
          <div class="row">
            <el-button size="small" type="primary" :loading="testingOcr" @click="runOcrTest">测试连接</el-button>
            <span v-if="testResult" :class="testResult.ok ? 'ok' : 'mute'">{{ testResult.message }}</span>
          </div>
          <small class="mute">选了云端识字，截下来的画面会发给这家服务。密钥只存在本机设置里。</small>
        </div>

        <div v-if="form.ocr === 'vision'" class="field"><small class="mute">用“设置 → AI”里选的视觉模型直接看图识字、翻译。准、能认游戏艺术字，但会上传图片，也更慢、更费额度。</small></div>

        <div class="field model-mgr">
          <div class="row" style="justify-content: space-between">
            <label>本地 OCR 模型管理（下载 / 更新 / 加载 / 删除）</label>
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
            <small class="mute block">{{ m.desc }}</small>
            <small class="mute block">{{ m.comboHint }}</small>
            <el-progress v-if="modelDl && modelDl.id === m.id" :percentage="modelDl.total > 0 ? Math.min(100, Math.round((modelDl.got * 100) / modelDl.total)) : 50" style="width: 220px" />
            <div v-if="m.downloadable" class="row">
              <el-button size="small" :type="m.hasUpdate || !m.installed ? 'primary' : 'default'" :loading="modelBusy === m.id" @click="downloadOrUpdateModel(m)">
                {{ m.hasUpdate ? '更新' : m.installed ? '重新下载' : '下载' }}
              </el-button>
              <el-button size="small" text :disabled="modelBusy === m.id" @click="loadLocalModel(m, false)">加载文件</el-button>
              <el-button size="small" text :disabled="modelBusy === m.id" @click="loadLocalModel(m, true)">加载目录</el-button>
              <el-button v-if="m.installed" size="small" text type="danger" :disabled="modelBusy === m.id" @click="deleteLocalModel(m)">删除</el-button>
            </div>
          </div>
        </div>

        <div v-if="form.ocr === 'enhanced' || ocr?.installed" class="field">
          <label>PP-OCR 多语种语言包</label><small class="mute block">针对韩文、俄文、阿拉伯文、带重音的拉丁字母与天城文可按需扩展</small>
          <div class="row">
            <el-select v-model="form.ocrPack" size="small" style="width: 260px">
              <el-option value="auto" label="自动（按识字语言选，没装就用默认）" />
              <el-option value="default" label="一律用默认的中英文模型" />
              <el-option v-for="p in ocrPacks.filter((x) => x.installed)" :key="p.id" :value="p.id" :label="`固定用：${p.name}`" />
            </el-select>
          </div>
          <div v-for="p in ocrPacks" :key="p.id" class="row pack">
            <span class="pname">{{ p.name }}</span>
            <span v-if="p.installed" class="ok">已安装 · {{ formatBytes(p.size) }}</span>
            <span v-else class="mute">未安装</span>
            <el-button size="small" text :disabled="!ocr?.installed" @click="importPack(p.id, 'rec')">导入识别模型</el-button>
            <el-button size="small" text :disabled="!ocr?.installed" @click="importPack(p.id, 'dict')">导入字典</el-button>
            <el-button size="small" text :disabled="!ocr?.installed" @click="installPack(p.id)">从地址安装</el-button>
            <el-button v-if="p.installed" size="small" text type="danger" @click="removePack(p.id)">删除</el-button>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="字幕模式" name="sub">
        <div class="field">
          <label>译文放哪里</label>
          <el-radio-group v-model="form.subPlace">
            <el-radio value="cover">盖在原字幕上</el-radio>
            <el-radio value="bar">放进悬浮字幕条（可拖动）</el-radio>
          </el-radio-group>
        </div>
        <div class="grid">
          <div class="field"><label>每秒看几次：{{ form.subFps }}</label><el-slider v-model="form.subFps" :min="1" :max="10" /></div>
          <div class="field"><label>字幕稳定多久再翻：{{ form.subStableMs }} 毫秒</label><el-slider v-model="form.subStableMs" :min="100" :max="1500" :step="50" /></div>
          <div class="field"><label>字幕消失后保留：{{ form.subKeepMs }} 毫秒</label><el-slider v-model="form.subKeepMs" :min="0" :max="3000" :step="100" /></div>
          <div class="field"><label>字幕条字号：{{ form.subFont }}px</label><el-slider v-model="form.subFont" :min="14" :max="64" /></div>
        </div>
        <div class="kv"><span>字幕条里同时显示原文</span><el-switch v-model="form.subBilingual" /></div>
        <div class="kv"><span>相似的句子不重复翻<small class="mute block">字幕逐字出现、略有改动时，只翻最终那句</small></span><el-switch v-model="form.subDedupe" /></div>
        <div class="kv"><span>跨屏合并<small class="mute block">一句话分两屏显示时，合成一句再翻</small></span><el-switch v-model="form.subMerge" /></div>
        <el-alert type="info" :closable="false" show-icon title="看的是本地视频文件时，用工具箱里的“生成字幕”更准：提前翻好，不会晚一拍。" />
      </el-tab-pane>

      <el-tab-pane label="漫画模式" name="manga">
        <div class="field">
          <label>识别方式</label>
          <el-radio-group v-model="form.mangaEngine">
            <el-radio value="vision">视觉模型（推荐，竖排准；会上传图片）</el-radio>
            <el-radio value="local">本机识字 + 文字翻译（不上传图片）</el-radio>
          </el-radio-group>
        </div>
        <div class="field">
          <label>阅读方向</label>
          <el-radio-group v-model="form.mangaRtl">
            <el-radio :value="true">右→左（日漫）</el-radio>
            <el-radio :value="false">左→右</el-radio>
          </el-radio-group>
        </div>
        <div class="field">
          <label>擦字方式</label>
          <el-radio-group v-model="form.mangaErase">
            <el-radio value="fill">取色填充</el-radio>
            <el-radio value="inpaint">邻近修补（渐变、网点底更自然）</el-radio>
            <el-radio value="none">只盖译文，不擦</el-radio>
          </el-radio-group>
        </div>
        <div class="field">
          <label>译文字体</label>
          <el-select v-model="form.mangaFont" style="width: 200px">
            <el-option value="hand" label="手写风黑体" />
            <el-option value="sans" label="黑体" />
            <el-option value="serif" label="宋体" />
          </el-select>
        </div>
        <div class="kv"><span>拟声词保留原样，旁边加小注</span><el-switch v-model="form.mangaSfx" /></div>
        <div class="kv"><span>翻页后自动重新翻译</span><el-switch v-model="form.mangaFollow" /></div>
        <div class="kv"><span>人名、称呼前后页保持一致<small class="mute block">本次会话里记住模型报的译名，下一页沿用</small></span><el-switch v-model="form.mangaNames" /></div>
        <el-alert type="warning" :closable="false" show-icon title="漫画模式会把当前这一页图片发给你配置的视觉模型。开启前会提示一次，并显示用的是哪个模型。" />
        <div class="field">
          <label>为什么默认走视觉模型</label>
          <small class="mute">本机文字识别对竖排日文、手写体、艺术字不稳；视觉模型一次给出文字、翻译和位置。代价是要上传图片、每页等 2–4 秒。</small>
        </div>
        <div class="field">
          <label>做不到的，提前说</label>
          <small class="mute">没有框的旁白、画面里的手写字、特效字识别率会低；目标是“能看懂”，不是专业汉化组的逐页打磨。拟声词按原样保留。</small>
        </div>
        <small class="mute">原文是竖排的，译文也竖排；原文横排的，译文也横排。翻页（画面大幅变化）时旧译文自动清除。{{ form.mangaAck ? '已确认过上传提示。' : '第一次使用会提示一次上传图片的说明。' }}</small>
      </el-tab-pane>

      <el-tab-pane label="语音翻译" name="audio">
        <p class="mute">把电脑正在播放的声音（视频、直播、会议）或麦克风实时转成文字并翻译，显示在字幕条里。需要本机语音识别组件，先在“设置 → AI”里装好 SenseVoice，或改用云端识别。</p>
        <div class="grid">
          <div class="field"><label>听的语言</label><el-input v-model="form.audioLang" size="small" placeholder="留空 = 自动判断" /></div>
          <div class="field">
            <label>语音识别</label>
            <el-radio-group v-model="form.audioStt">
              <el-radio value="local">本机（SenseVoice）</el-radio>
              <el-radio value="cloud">云端（OpenAI 兼容接口）</el-radio>
              <el-radio value="volc">火山引擎（豆包）</el-radio>
              <el-radio value="xfyun">讯飞</el-radio>
            </el-radio-group>
          </div>
        </div>
        <div class="kv"><span>字幕条里同时显示原文</span><el-switch v-model="form.audioBilingual" /></div>
        <div class="kv"><span>边说边出字<small class="mute block">先显示原文草稿，说完再换成译文；只在本机识别时</small></span><el-switch v-model="form.audioDraft" :disabled="form.audioStt === 'cloud'" /></div>
        <div class="field"><label>翻译时带上最近几句当上文：{{ form.audioContext || '不带' }}</label><el-slider v-model="form.audioContext" :min="0" :max="10" /></div>
        <small class="mute">带上文能让同一场对话里的人名、称呼、语气保持一致；会多发一点字给翻译模型。</small>
        <small v-if="form.audioStt === 'volc' || form.audioStt === 'xfyun'" class="mute">火山引擎 / 讯飞是说完一句就把这一句发到云端识别（不是逐字流式），密钥和“测试连接”在“设置 → AI → 语音转文字”里；“边说边出字”草稿只在本机识别时有。</small>
        <div class="kv"><span>语音字幕实时存到本地<small class="mute block">边听边把字幕写进一个 .srt 文件（每次“开始听”新建一个），停下来、关机、崩溃都不会丢。保存时同样做“设置 → AI”里的字幕预处理（去非语音说明和口水词），清理前的原文另存为 .srt.raw</small></span><el-switch v-model="form.audioAutosave" data-testid="audio-autosave" /></div>
        <div v-if="form.audioAutosave" class="field"><label>保存到</label><el-input v-model="form.audioSaveDir" size="small" class="mono" placeholder="留空 = 下载文件夹里的“语音字幕”" /></div>
        <div class="row">
          <el-button type="primary" :disabled="!st.supported || st.audio" @click="audioOn">开始听</el-button>
          <el-button :disabled="!st.audio" @click="audioOff">停止</el-button>
          <span v-if="st.audio" class="ok">运行中</span>
        </div>
        <div class="vbox">
          <div class="row">
            <b>本次记录（{{ voice.length }} 句）</b>
            <el-button size="small" :disabled="!voice.length" @click="exportVoice('srt')">导出 SRT 字幕</el-button>
            <el-button size="small" :disabled="!voice.length" @click="exportVoice('txt')">导出 TXT</el-button>
            <el-button size="small" type="primary" :loading="summarizing" :disabled="!voice.length" @click="summarize">一键总结</el-button>
            <el-button size="small" text :disabled="!voice.length" @click="clearVoice">清空</el-button>
          </div>
          <div v-if="!voice.length" class="mute">开始听之后，每一句都会记在这里；可以回看、导出，或让模型总结成会议纪要。</div>
          <div v-else class="vlist">
            <div v-for="(e, i) in voice" :key="i" class="vrow"><span class="vt">{{ clock(e.startMs) }}</span><span class="vs">{{ e.src }}</span><span class="vx">{{ e.text }}</span></div>
          </div>
          <div v-if="summary" class="vsum"><div class="row"><b>总结</b><el-button size="small" text @click="copy(summary)">复制</el-button></div><pre>{{ summary }}</pre></div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="按程序记住" name="apps">
        <p class="mute">框选过某个程序后，下次它在前台时会自动沿用上次的模式、识字方式和区域。下面可以删除。</p>
        <div v-if="!form.profiles.length" class="mute">还没有记住任何程序。</div>
        <div v-for="p in form.profiles" :key="p.exe" class="prof">
          <b>{{ p.exe }}</b>
          <span class="mute">{{ p.mode ? modeName(p.mode) : '沿用全局模式' }} · {{ p.target === 'window' ? '整个窗口' : `区域 ${p.region[2]}×${p.region[3]}` }}{{ p.ocr ? ' · ' + p.ocr : '' }}</span>
          <el-button size="small" text type="danger" @click="removeProfile(p.exe)">删除</el-button>
        </div>
      </el-tab-pane>

      <el-tab-pane label="软件术语库" name="terms" lazy>
        <p class="mute">每个软件有自己的叫法：同一个 “Layer” 在 Photoshop 里是“图层”，在别处可能是“层”。给软件配一个术语库，翻译这个软件的画面时只带上它用得到的术语，译法统一，提示词也更短、更省额度。术语库的“生效范围”写 <code>app:软件名</code>（比如 <code>app:photoshop</code>），只在翻译这个软件时用。需要在“设置 → AI”里打开术语库。</p>
        <div class="row">
          <el-button :disabled="!targetExe" @click="openAppGlossary">为{{ targetExe ? ` ${targetExe} ` : '当前软件' }}新建 / 打开术语库</el-button>
          <small v-if="!targetExe" class="mute">先框选或开始翻译一个软件，这里就知道它叫什么。</small>
        </div>
        <h4>内置起步包</h4>
        <small class="mute block">取自这些软件官方中文界面常见的叫法，只是起点；软件版本不同叫法会有出入，装好后可以随意改。已经装过的不会被覆盖。</small>
        <div v-for="p in packs" :key="p.id" class="prof">
          <b>{{ p.name }}</b>
          <span class="mute">{{ p.count }} 条 · 进程 {{ p.exes.join('、') }}</span>
          <el-tag v-if="p.installed" size="small" type="success">已装</el-tag>
          <el-button v-else size="small" @click="installPacks([p.id])">安装</el-button>
        </div>
        <div class="row"><el-button size="small" :disabled="packs.every((p) => p.installed)" @click="installPacks(packs.filter((p) => !p.installed).map((p) => p.id))">全部安装</el-button></div>
      </el-tab-pane>

      <el-tab-pane label="翻译历史" name="history" lazy>
        <div class="row">
          <div class="kv" style="flex: 1"><span>保存翻译历史（只存在本机）</span><el-switch v-model="form.history" /></div>
          <el-button size="small" @click="loadHist">刷新</el-button>
          <el-button size="small" @click="clearHist">清空</el-button>
          <el-button size="small" @click="clearCache">清译文缓存</el-button>
        </div>
        <div class="row">
          <el-radio-group v-model="histKind" size="small">
            <el-radio-button value="all">全部</el-radio-button>
            <el-radio-button value="live">实时翻译</el-radio-button>
            <el-radio-button value="shot">截图翻译</el-radio-button>
          </el-radio-group>
          <div class="kv" style="flex: 1"><span>记录截图翻译<small class="mute block">只存文字，不存图片；清空时保留存进摘录的</small></span><el-switch v-model="shotRec" @change="saveShotRec" /></div>
        </div>
        <div v-if="!histRows.length" class="mute">暂无记录。</div>
        <div v-for="h in histRows" :key="h.key" class="hrow" @click="copy(h.text)">
          <div class="ht">
            <span class="mute">{{ formatDateTime(h.at) }} · {{ h.label }}</span>
            <el-button v-if="h.shot" size="small" link @click.stop="shotToExcerpt(h.shot)">{{ h.shot.saved ? '取消标记' : '存进摘录' }}</el-button>
          </div>
          <div class="hs">{{ h.src }}</div>
          <div>{{ h.text }}</div>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<style scoped>
.sub { color: var(--cc-mute); font-size: 13px }
.scr { height: 100%; overflow-y: auto; box-sizing: border-box }
.state { margin-left: auto; display: flex; align-items: center; gap: 6px; font-size: 13px }
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--cc-faint) }
.dot.on { background: var(--cc-cyan) }
.mute { color: var(--cc-mute); font-size: 12.5px }
.block { display: block }
.card { padding: 18px 20px; display: flex; flex-direction: column; gap: 12px }
.card h3 { margin: 0; font-size: 15px; font-weight: 700 }
.row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap }
.modes { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--cc-sp-2) }
.tgt { padding: var(--cc-sp-2) var(--cc-sp-3); border-radius: var(--cc-r-md); background: var(--cc-fill) }
.winrow { padding-top: var(--cc-sp-2); border-top: 1px solid var(--cc-line-soft) }
.go .why { font-size: var(--cc-fs-sm) }
.optc { gap: var(--cc-sp-2) }
.opthd { display: flex; align-items: center; justify-content: space-between }
.opthd h3 small { font-weight: 400; margin-left: var(--cc-sp-2) }
.optbtn { all: unset; cursor: pointer; font-size: var(--cc-fs-sm); color: var(--cc-link) }
.optbtn:focus-visible, .mode:focus-visible { outline: var(--cc-focus-w) solid var(--cc-focus); outline-offset: var(--cc-focus-off) }
.mode { text-align: left; border: 1px solid var(--cc-line); background: var(--cc-panel2); border-radius: var(--cc-r-md); padding: var(--cc-sp-2) var(--cc-sp-3); cursor: pointer; display: flex; flex-direction: column; gap: 2px; color: var(--cc-fg) }
.mode b { font-size: var(--cc-fs-md) }
.mode small { color: var(--cc-mute); font-size: var(--cc-fs-sm); line-height: 1.4 }
.mode.sel { border-color: var(--cc-acc-line); background: var(--cc-acc-soft); box-shadow: inset 3px 0 0 var(--cc-acc-strong) }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 6px 24px }
.field { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 }
.field label { font-size: 13.5px; font-weight: 700 }
.field > small, .field .mute { line-height: 1.5 }
.vert { display: flex; flex-direction: column; align-items: flex-start }
.kv { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 11px 0; border-top: 1px solid var(--cc-line) }
.kv > span { min-width: 0; display: block; font-weight: 500 }
.kv small.block, .field small.block, .block { display: block; margin-top: 2px; font-weight: 400; line-height: 1.5 }
.drow { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 11px 0; border-top: 1px solid var(--cc-line) }
.drow .t { min-width: 0 }
.drow .t b { display: block; font-weight: 500 }
.drow .t small { display: block; color: var(--cc-mute); font-size: 12.5px; line-height: 1.5 }
.drow .ctl { flex: none; display: flex; align-items: center; gap: 10px }
.mono :deep(input) { font-family: ui-monospace, Consolas, monospace }
.ok { color: var(--cc-cyan); font-size: 13px }
.try { padding: 8px 10px; border-radius: var(--cc-r-md); background: var(--cc-hover); display: flex; flex-direction: column; gap: 4px; max-height: 220px; overflow-y: auto }
.tl { font-size: 13px }
.prof { display: flex; align-items: center; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--cc-line-soft) }
.hrow { padding: 8px 10px; border-radius: var(--cc-r-md); cursor: pointer; display: flex; flex-direction: column; gap: 2px; font-size: 13px }
.hrow:hover { background: var(--cc-hover) }
.hs { color: var(--cc-mute); font-size: 12px }
.pack { align-items: center }
.pname { width: 330px; flex: none; font-size: 13px }
.vbox { margin-top: 12px; display: flex; flex-direction: column; gap: 8px }
.vlist { max-height: 260px; overflow-y: auto; border: 1px solid var(--cc-line-soft); border-radius: var(--cc-r-md); padding: 6px 10px; display: flex; flex-direction: column; gap: 4px }
.vrow { display: grid; grid-template-columns: 52px 1fr 1fr; gap: 8px; font-size: 12.5px }
.vt { color: var(--cc-mute); font-variant-numeric: tabular-nums }
.vs { color: var(--cc-fg2) }
.vx { font-weight: 600 }
.vsum pre { white-space: pre-wrap; font: inherit; margin: 4px 0 0; padding: 8px 10px; background: var(--cc-fill); border-radius: var(--cc-r-md); max-height: 320px; overflow: auto }
.combo-box { padding: 10px 12px; border-radius: var(--cc-r-md); border: 1px solid var(--cc-acc-line); background: var(--cc-acc-soft); display: flex; flex-direction: column; gap: 6px; margin: 8px 0 }
.combo-item { font-size: 12.5px; line-height: 1.5 }
.combo-t { font-weight: 600; color: var(--cc-fg) }
.model-mgr { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--cc-line) }
.mrow { padding: 10px 12px; border: 1px solid var(--cc-line-soft); border-radius: var(--cc-r-md); background: var(--cc-panel2); display: flex; flex-direction: column; gap: 5px }
.mhead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px }
.mupd { font-size: 12px; padding: 1px 6px; border-radius: var(--cc-r-sm); background: var(--cc-acc-soft); color: var(--cc-acc-strong); border: 1px solid var(--cc-acc-line) }
</style>
