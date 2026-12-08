<script setup lang="ts">
import CcButton from './ui/CcButton.vue'
import CcField from './ui/CcField.vue'
import CcSelect from './ui/CcSelect.vue'
import CcSegmented from './ui/CcSegmented.vue'
import CcLink from './ui/CcLink.vue'
import { TARGET_LANGS } from '../utils/langs'
import SttLocal from './SttLocal.vue'
import { onMounted, ref } from 'vue'
import { open } from '@tauri-apps/plugin-dialog'
import { ElMessage } from 'element-plus'
import { api, errorText } from '../api'
import type { AiSettings, AiStatus, ScreenSettings } from '../types'
import { useAppStore } from '../stores/app'
import AiPool from './AiPool.vue'
import GlossaryPanel from './GlossaryPanel.vue'
import ExpertsPanel from './ExpertsPanel.vue'
import OcrSettingsPanel from './OcrSettingsPanel.vue'
import LocalModelsPanel from './LocalModelsPanel.vue'

const app = useAppStore()
const ai = defineModel<AiSettings>({ required: true })
const live = defineModel<ScreenSettings>('live')
const AI_SUBTABS = [
  { id: 'chat', label: '对话与翻译' },
  { id: 'stt', label: '语音转文字 (ASR)' },
  { id: 'ocr', label: '文字识别 (OCR)' },
  { id: 'models', label: '本地模型总览' },
] as const
const status = ref<AiStatus | null>(null)
const sttKey = ref('')
const volcKey = ref('')
const xfKey = ref('')
const xfRtKey = ref('')
const aliyunKey = ref('')
const tencentKey = ref('')
const openaiSttKey = ref('')
const groqSttKey = ref('')
const sfSttKey = ref('')
const has = ref({ volc: false, xfyun: false, xfyunRt: false, aliyun: false, tencent: false, openai: false, groq: false, siliconflow: false })
const testing = ref('')
const testMsg = ref<Record<string, { ok: boolean; text: string }>>({})
type CloudSttEngine = 'volc' | 'xfyun' | 'xfyun_rt' | 'aliyun' | 'tencent' | 'openai' | 'groq' | 'siliconflow'
async function testCloud(engine: CloudSttEngine) {
  testing.value = engine
  try {
    testMsg.value[engine] = { ok: true, text: await api.sttCloudTest(engine) }
  } catch (e) {
    testMsg.value[engine] = { ok: false, text: errorText(e) }
  } finally {
    testing.value = ''
  }
}

const STT_PRESETS = [
  { name: 'OpenAI', url: '', model: 'whisper-1' },
  { name: 'Groq', url: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  { name: '硅基流动', url: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall' },
]
const LANGS = TARGET_LANGS

async function refresh() {
  status.value = await api.aiStatus().catch(() => null) // 忽略：可选数据，取不到就按空处理
}
async function refreshHas() {
  has.value = {
    volc: await api.secretHas('stt.volc_key').catch(() => false),
    xfyun: await api.secretHas('stt.xfyun_secret').catch(() => false),
    xfyunRt: await api.secretHas('stt.xfyun_rt_key').catch(() => false),
    aliyun: await api.secretHas('stt.aliyun_key').catch(() => false),
    tencent: await api.secretHas('stt.tencent_key').catch(() => false),
    openai: await api.secretHas('stt.openai_key').catch(() => false),
    groq: await api.secretHas('stt.groq_key').catch(() => false),
    siliconflow: await api.secretHas('stt.siliconflow_key').catch(() => false),
  }
}
onMounted(() => {
  void refresh()
  void refreshHas()
})

type SttSecretName =
  | 'stt.api_key'
  | 'stt.volc_key'
  | 'stt.xfyun_secret'
  | 'stt.xfyun_rt_key'
  | 'stt.aliyun_key'
  | 'stt.tencent_key'
  | 'stt.openai_key'
  | 'stt.groq_key'
  | 'stt.siliconflow_key'
async function saveKey(name: SttSecretName, value: string) {
  try {
    await api.secretSet(name, value.trim())
    ElMessage.success(value ? '密钥已加密保存' : '密钥已清除')
    sttKey.value = ''
    volcKey.value = ''
    xfKey.value = ''
    xfRtKey.value = ''
    aliyunKey.value = ''
    tencentKey.value = ''
    openaiSttKey.value = ''
    groqSttKey.value = ''
    sfSttKey.value = ''
    await Promise.all([refresh(), refreshHas()])
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}

async function pickFile(field: 'whisperBin' | 'whisperModel' | 'whisperVadModel') {
  const f = await open({ multiple: false, title: field === 'whisperBin' ? '选择 whisper-cli 可执行文件' : field === 'whisperVadModel' ? '选择 VAD 模型文件' : '选择 ggml 模型文件', filters: field !== 'whisperBin' ? [{ name: 'ggml 模型', extensions: ['bin'] }] : undefined })
  if (typeof f === 'string') {
    ai.value[field] = f
    refresh()
  }
}
const STT_PH = 'https://api.groq.com/openai/v1'
const FILLER_OPTS = [{ value: 'off', label: '不去' }, { value: 'conservative', label: '保守（推荐）' }, { value: 'standard', label: '标准' }, { value: 'aggressive', label: '激进' }]
const STT_ENGINE_OPTS = [
  { value: 'local', label: '本机离线开源模型' },
  { value: 'volc', label: '豆包语音（火山）' },
  { value: 'aliyun', label: '阿里云百炼' },
  { value: 'tencent', label: '腾讯云 ASR' },
  { value: 'siliconflow', label: '硅基流动' },
  { value: 'groq', label: 'Groq' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'xfyun', label: '讯飞' },
  { value: 'api', label: '自定义兼容接口' },
]
const CUE_OPTS = [{ value: 'short', label: '短（视频字幕层）' }, { value: 'standard', label: '标准（推荐）' }, { value: 'long', label: '长（只看文稿）' }]
const PUNCT_OPTS = [{ value: 'conservative', label: '保守' }, { value: 'aggressive', label: '积极' }, { value: 'rules', label: '只用规则' }]
</script>

<template>
  <div class="ai-hub">
    <nav class="subtabs" aria-label="AI 能力分区">
      <button
        v-for="t in AI_SUBTABS"
        :key="t.id"
        type="button"
        class="subtab"
        :aria-current="app.aiSubTab === t.id ? 'true' : 'false'"
        @click="app.aiSubTab = t.id"
      >
        {{ t.label }}
      </button>
    </nav>

    <div v-if="app.aiSubTab === 'chat'" class="groups">
      <AiPool v-model="ai" />
      <GlossaryPanel v-model="ai" />
      <ExpertsPanel v-model="ai" />
      <section class="group card">
        <h3>翻译</h3>
        <CcField label="翻译成"><el-select v-model="ai.targetLang" size="small" filterable allow-create default-first-option class="sel"><el-option v-for="l in LANGS" :key="l" :value="l" :label="l" /></el-select></CcField>
        <CcField label="保留原文" desc="原文在上、译文在下，做成双语字幕">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.bilingual" /></template>
        </CcField>
        <CcField label="每次翻译的条数" desc="越大越省请求，但模型更容易漏条；漏条时会自动拆小重试">
          <template #default="{ id }"><el-input-number :id="id" v-model="ai.batchSize" size="small" :min="5" :max="100" :step="5" controls-position="right" /></template>
        </CcField>
        <CcField label="送给 AI 前去掉非语音说明" desc="[Music]、♪、(laughs)、&gt;&gt; 换人标记、说话人前缀。只影响送给模型的文字（摘要、导图、翻译等），文稿的显示和导出不变">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.subCleanHearing" /></template>
        </CcField>
        <CcField label="送给 AI 前去掉口水词" desc="保守：嗯、呃、um、uh、结巴和叠词；标准：再加成串的口头禅（you know、那个那个）；激进：再加被逗号隔开的单个口头禅（like、就是）。只影响送给模型的文字，文稿的显示和导出不变">
          <template #default="{ id }"><CcSelect :id="id" v-model="ai.subCleanFiller" :options="FILLER_OPTS" width="m" data-testid="sub-clean-filler" /></template>
        </CcField>
        <CcField label="预处理后自动补标点" desc="自动识别出来的字幕通常没有标点：读到文稿、做完上面的清理后，如果大部分句子没有标点，就自动用 AI 补标点并改同音错字（多一次模型调用，结果缓存）。可以在文稿栏点“还原顺句前”撤销">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.subCleanPunct" /></template>
        </CcField>
        <CcField label="语音转文字的结果也做预处理" desc="本机 / 在线 / 火山引擎 / 讯飞识别出来的字幕，同样去掉非语音说明和口水词再保存；清理前的原文另存为 .raw.srt">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.subCleanOutput" /></template>
        </CcField>
        <CcField label="下载到外语字幕时自动翻译" desc="作品里已经有目标语言的字幕就不再翻译；弹幕不翻译">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.autoTranslate" /></template>
        </CcField>
      </section>
    </div>

    <div v-else-if="app.aiSubTab === 'stt'" class="groups single">
      <section class="group card">
      <h3>语音转文字（视频字幕转写、屏幕语音翻译、写作听写共用）</h3>
      <CcField label="识别引擎">
        <el-select v-model="ai.sttEngine" size="small" style="width: 280px">
          <el-option v-for="o in STT_ENGINE_OPTS" :key="o.value" :value="o.value" :label="o.label" />
        </el-select>
      </CcField>
      <template v-if="ai.sttEngine === 'volc'">
        <small class="mute">豆包语音“大模型录音文件极速版识别”：整段上传、接近说话速度出结果，中文很准。音频会先在本机转成 16 kHz 单声道 WAV，每 10 分钟一段上传到火山引擎。<b>接口已对照官方文档，但还没有用真实密钥验证过</b>，第一次用请先点“测试连接”。</small>
        <CcField label="需要哪些凭据" desc="在火山引擎控制台开通“大模型录音文件极速版识别”：旧版控制台填 AppId + Access Token；新版控制台只填 API Key（AppId 留空）。资源 ID（volc.bigasr.auc_turbo）已内置。" layout="col" />
        <CcField label="AppId（用新版控制台的 API Key 时留空）" layout="col">
          <template #default="{ id }"><el-input :id="id" v-model="ai.sttVolcAppId" size="small" class="mono" placeholder="旧版控制台的 AppId，没有就留空" /></template>
        </CcField>
        <div class="field">
          <label>密钥（Access Token / API Key） <span v-if="has.volc" class="ok">已保存</span> · <CcLink href="https://console.volcengine.com/speech/app" external>打开火山引擎控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="volcKey" size="small" type="password" show-password placeholder="Access Token 或 API Key" />
            <CcButton kind="secondary" size="s" :disabled="!volcKey.trim()" @click="saveKey('stt.volc_key', volcKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.volc_key', '')">清除</CcButton>
          </div>
        </div>
        <CcField label="用火山自带的“语义顺滑”去口水词" desc="默认关：口水词统一交给“字幕预处理”，几种引擎行为一致。打开后由火山在识别时就去掉">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.sttCloudSmooth" /></template>
        </CcField>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'volc'" :disabled="!has.volc" @click="testCloud('volc')">测试连接</CcButton>
          <span v-if="testMsg.volc" :class="testMsg.volc.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.volc.text }}</span>
        </div>
      </template>
      <template v-else-if="ai.sttEngine === 'xfyun'">
        <small class="mute">讯飞开放平台“录音文件转写”：整个文件上传到讯飞，转写完成后取回带时间的句子。<b>接口已对照官方文档，但还没有用真实密钥验证过</b>，第一次用请先点“测试连接”。</small>
        <CcField label="需要哪些凭据" desc="在讯飞开放平台控制台“我的应用”里开通“录音文件转写”，拿到 AppID 和 SecretKey；“实时语音转写”是另一个服务，用另一个 APIKey（同一个 AppID）。两个服务各有额度，用完要到控制台购买或领取。" layout="col" />
        <CcField label="AppID" layout="col">
          <template #default="{ id }"><el-input :id="id" v-model="ai.sttXfyunAppId" size="small" class="mono" placeholder="例如 595f23df" /></template>
        </CcField>
        <div class="field">
          <label>SecretKey <span v-if="has.xfyun" class="ok">已保存</span> · <CcLink href="https://console.xfyun.cn/services/lfasr" external>打开讯飞控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="xfKey" size="small" type="password" show-password placeholder="录音文件转写的 SecretKey" />
            <CcButton kind="secondary" size="s" :disabled="!xfKey.trim()" @click="saveKey('stt.xfyun_secret', xfKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.xfyun_secret', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'xfyun'" :disabled="!has.xfyun || !ai.sttXfyunAppId" @click="testCloud('xfyun')">测试连接</CcButton>
          <span v-if="testMsg.xfyun" :class="testMsg.xfyun.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.xfyun.text }}</span>
        </div>
        <div class="field">
          <label>实时转写 APIKey（“屏幕翻译 → 语音翻译”用讯飞时需要，和上面的 SecretKey 不是同一个） <span v-if="has.xfyunRt" class="ok">已保存</span> · <CcLink href="https://console.xfyun.cn/services/rta" external>打开讯飞控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="xfRtKey" size="small" type="password" show-password placeholder="实时语音转写的 APIKey" />
            <CcButton kind="secondary" size="s" :disabled="!xfRtKey.trim()" @click="saveKey('stt.xfyun_rt_key', xfRtKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.xfyun_rt_key', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'xfyun_rt'" :disabled="!has.xfyunRt || !ai.sttXfyunAppId" @click="testCloud('xfyun_rt')">测试实时转写连接</CcButton>
          <span v-if="testMsg.xfyun_rt" :class="testMsg.xfyun_rt.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.xfyun_rt.text }}</span>
        </div>
        <CcField label="用讯飞的“顺滑词”标记去口水词" desc="默认关：口水词统一交给“字幕预处理”。打开后识别结果里讯飞标成顺滑词的字直接不要">
          <template #default="{ id }"><el-switch :id="id" v-model="ai.sttCloudSmooth" /></template>
        </CcField>
      </template>
      <template v-else-if="ai.sttEngine === 'aliyun'">
        <small class="mute">阿里云百炼（DashScope）语音识别：支持 Qwen3-ASR-Flash（多语种/方言/标点极准）、Paraformer 与 SenseVoice，直接通过 Base64 同步传音频，无需自建 OSS。</small>
        <CcField label="模型" layout="col">
          <el-select v-model="ai.sttAliyunModel" size="small" filterable allow-create default-first-option style="max-width: 300px">
            <el-option value="qwen3-asr-flash" label="qwen3-asr-flash（千问语音大模型，推荐）" />
            <el-option value="qwen-audio-asr-latest" label="qwen-audio-asr-latest" />
            <el-option value="paraformer-v2" label="paraformer-v2" />
            <el-option value="sensevoice-v1" label="sensevoice-v1" />
          </el-select>
        </CcField>
        <div class="field">
          <label>阿里云百炼 API Key <span v-if="has.aliyun" class="ok">已保存</span> · <CcLink href="https://bailian.console.aliyun.com/?apiKey=1" external>打开百炼控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="aliyunKey" size="small" type="password" show-password placeholder="sk-..." />
            <CcButton kind="secondary" size="s" :disabled="!aliyunKey.trim()" @click="saveKey('stt.aliyun_key', aliyunKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.aliyun_key', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'aliyun'" :disabled="!has.aliyun" @click="testCloud('aliyun')">测试连接</CcButton>
          <span v-if="testMsg.aliyun" :class="testMsg.aliyun.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.aliyun.text }}</span>
        </div>
      </template>
      <template v-else-if="ai.sttEngine === 'tencent'">
        <small class="mute">腾讯云语音识别（API 3.0 TC3-HMAC-SHA256）：短句与屏幕语音实时直传，长音频自动按 45 秒分片，无需 COS 存储桶。</small>
        <CcField label="引擎模型" layout="col">
          <el-select v-model="ai.sttTencentEngine" size="small" filterable allow-create default-first-option style="max-width: 300px">
            <el-option value="16k_zh_large" label="16k_zh_large（大模型普英粤/方言，推荐）" />
            <el-option value="16k_zh" label="16k_zh（中文通用）" />
            <el-option value="16k_en" label="16k_en（英语）" />
            <el-option value="16k_ja" label="16k_ja（日语）" />
            <el-option value="16k_ko" label="16k_ko（韩语）" />
          </el-select>
        </CcField>
        <CcField label="地域（Region）" layout="col">
          <el-input v-model="ai.sttTencentRegion" size="small" class="short mono" placeholder="ap-beijing" />
        </CcField>
        <div class="field">
          <label>密钥（格式：SecretId:SecretKey） <span v-if="has.tencent" class="ok">已保存</span> · <CcLink href="https://console.cloud.tencent.com/cam/capi" external>打开腾讯云控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="tencentKey" size="small" type="password" show-password placeholder="AKIDxxxx:SecretKeyxxxx" />
            <CcButton kind="secondary" size="s" :disabled="!tencentKey.trim()" @click="saveKey('stt.tencent_key', tencentKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.tencent_key', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'tencent'" :disabled="!has.tencent" @click="testCloud('tencent')">测试连接</CcButton>
          <span v-if="testMsg.tencent" :class="testMsg.tencent.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.tencent.text }}</span>
        </div>
      </template>
      <template v-else-if="ai.sttEngine === 'openai'">
        <small class="mute">OpenAI 官方语音识别（<code>api.openai.com/v1/audio/transcriptions</code>）：支持最新 GPT-4o Transcribe 与 Whisper-1。</small>
        <CcField label="模型" layout="col">
          <el-select v-model="ai.sttOpenaiModel" size="small" filterable allow-create default-first-option style="max-width: 300px">
            <el-option value="gpt-4o-mini-transcribe" label="gpt-4o-mini-transcribe（高性价比推荐）" />
            <el-option value="gpt-4o-transcribe" label="gpt-4o-transcribe（高精度）" />
            <el-option value="whisper-1" label="whisper-1（经典带分段时间戳）" />
          </el-select>
        </CcField>
        <div class="field">
          <label>OpenAI API Key <span v-if="has.openai" class="ok">已保存</span></label>
          <div class="keyrow">
            <el-input v-model="openaiSttKey" size="small" type="password" show-password placeholder="sk-..." />
            <CcButton kind="secondary" size="s" :disabled="!openaiSttKey.trim()" @click="saveKey('stt.openai_key', openaiSttKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.openai_key', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'openai'" :disabled="!has.openai" @click="testCloud('openai')">测试连接</CcButton>
          <span v-if="testMsg.openai" :class="testMsg.openai.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.openai.text }}</span>
        </div>
      </template>
      <template v-else-if="ai.sttEngine === 'groq'">
        <small class="mute">Groq 极速语音识别：LPU 硬件加速，转写速度可达实时百倍，提供慷慨免费额度。</small>
        <CcField label="模型" layout="col">
          <el-select v-model="ai.sttGroqModel" size="small" filterable allow-create default-first-option style="max-width: 300px">
            <el-option value="whisper-large-v3-turbo" label="whisper-large-v3-turbo（极速推荐）" />
            <el-option value="whisper-large-v3" label="whisper-large-v3（最高精度）" />
          </el-select>
        </CcField>
        <div class="field">
          <label>Groq API Key <span v-if="has.groq" class="ok">已保存</span> · <CcLink href="https://console.groq.com/keys" external>打开 Groq 控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="groqSttKey" size="small" type="password" show-password placeholder="gsk_..." />
            <CcButton kind="secondary" size="s" :disabled="!groqSttKey.trim()" @click="saveKey('stt.groq_key', groqSttKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.groq_key', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'groq'" :disabled="!has.groq" @click="testCloud('groq')">测试连接</CcButton>
          <span v-if="testMsg.groq" :class="testMsg.groq.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.groq.text }}</span>
        </div>
      </template>
      <template v-else-if="ai.sttEngine === 'siliconflow'">
        <small class="mute">硅基流动（SiliconFlow）国内直连免梯子，内置开源 SenseVoiceSmall 与 TeleSpeechASR，速度极快且性价比高。</small>
        <CcField label="模型" layout="col">
          <el-select v-model="ai.sttSiliconflowModel" size="small" filterable allow-create default-first-option style="max-width: 300px">
            <el-option value="FunAudioLLM/SenseVoiceSmall" label="FunAudioLLM/SenseVoiceSmall（中英日韩粤，推荐）" />
            <el-option value="TeleAI/TeleSpeechASR" label="TeleAI/TeleSpeechASR（中文方言增强）" />
          </el-select>
        </CcField>
        <div class="field">
          <label>硅基流动 API Key <span v-if="has.siliconflow" class="ok">已保存</span> · <CcLink href="https://cloud.siliconflow.cn/account/ak" external>打开硅基流动控制台</CcLink></label>
          <div class="keyrow">
            <el-input v-model="sfSttKey" size="small" type="password" show-password placeholder="sk-..." />
            <CcButton kind="secondary" size="s" :disabled="!sfSttKey.trim()" @click="saveKey('stt.siliconflow_key', sfSttKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.siliconflow_key', '')">清除</CcButton>
          </div>
        </div>
        <div class="keyrow">
          <CcButton kind="secondary" size="s" :loading="testing === 'siliconflow'" :disabled="!has.siliconflow" @click="testCloud('siliconflow')">测试连接</CcButton>
          <span v-if="testMsg.siliconflow" :class="testMsg.siliconflow.ok ? 'ok' : 'bad'" class="mute">{{ testMsg.siliconflow.text }}</span>
        </div>
      </template>
      <template v-else-if="ai.sttEngine === 'api'">
        <small class="mute">使用兼容 OpenAI 的 <span class="mono">/audio/transcriptions</span> 接口。音频会先在本机转成小体积的单声道再分段上传。</small>
        <div class="presets">
          <CcButton kind="text" v-for="p in STT_PRESETS" :key="p.name" size="s" @click="ai.sttBaseUrl = p.url; ai.sttModel = p.model">{{ p.name }}</CcButton>
        </div>
        <CcField label="接口地址" layout="col">
          <template #default="{ id }"><el-input :id="id" v-model="ai.sttBaseUrl" size="small" class="mono" :placeholder="STT_PH" /></template>
        </CcField>
        <CcField label="模型" layout="col">
          <template #default="{ id }"><el-input :id="id" v-model="ai.sttModel" size="small" class="mono" placeholder="whisper-1" /></template>
        </CcField>
        <div class="field">
          <label>API 密钥 <span v-if="status?.sttKey" class="ok">已保存</span></label>
          <div class="keyrow">
            <el-input v-model="sttKey" size="small" type="password" show-password placeholder="单独的语音接口密钥" />
            <CcButton kind="secondary" size="s" :disabled="!sttKey.trim()" @click="saveKey('stt.api_key', sttKey)">保存</CcButton>
            <CcButton kind="secondary" size="s" @click="saveKey('stt.api_key', '')">清除</CcButton>
          </div>
        </div>
      </template>
      <template v-else>
        <small class="mute">全程不联网。模型和“设置 → 组件 → 语音识别”是同一个选择，在哪边改都一样。中文建议用 SenseVoice（快、准）；Whisper 适合多语种和要逐词时间的场景。</small>
        <SttLocal v-model="ai.sttLocalModel" />
        <div class="field">
          <label>字幕句长（SenseVoice 一段声音一条字幕，太长时按标点和长度拆开）</label>
          <CcSegmented v-model="ai.cueLength" :options="CUE_OPTS" size="s" />
          <small class="mute">短：中文 16 字 / 英文 36 字符以内；标准：22 / 48；长：32 / 72。已经转写好的视频不会自动改，在视频摘要的文稿页点“重新断句”即可。</small>
          <el-switch v-model="ai.cueSemantic" size="small" active-text="AI 语义断句（高质量）：只处理仍然超长的句子，多一次模型调用" />
        </div>
        <el-collapse class="adv">
          <el-collapse-item title="高级：手动指定程序 / 模型文件（Whisper）" name="adv">
        <div class="field">
          <label>whisper-cli 位置 <span :class="status?.whisperFound ? 'ok' : 'bad'">{{ status?.whisperFound ? '已找到' : '未找到' }}</span></label>
          <small v-if="status?.whisperPath && status.whisperPath !== ai.whisperBin" class="mute">自动检测到：<span class="mono">{{ status.whisperPath }}</span></small>
          <div class="keyrow"><el-input v-model="ai.whisperBin" size="small" class="mono" placeholder="留空则自动查找（清影安装的、系统 PATH 里的 whisper-cli）" @change="refresh" /><CcButton kind="secondary" size="s" @click="pickFile('whisperBin')">选择…</CcButton></div>
        </div>
        <div class="field">
          <label>模型文件 <span :class="status?.whisperModelPath ? 'ok' : 'bad'">{{ status?.whisperModelPath ? '已找到' : '未找到' }}</span></label>
          <small v-if="status?.whisperModelPath && status.whisperModelPath !== ai.whisperModel" class="mute">自动检测到：<span class="mono">{{ status.whisperModelPath }}</span></small>
          <div class="keyrow"><el-input v-model="ai.whisperModel" size="small" class="mono" placeholder="留空则自动使用“设置 → 组件”里下载的模型" @change="refresh" /><CcButton kind="secondary" size="s" @click="pickFile('whisperModel')">选择…</CcButton></div>
        </div>
          </el-collapse-item>
        </el-collapse>
      </template>
      <CcField label="音频语言" layout="col">
        <template #default="{ id }"><el-input :id="id" v-model="ai.sttLanguage" size="small" class="short mono" placeholder="留空自动识别，或 zh / en / ja" /></template>
      </CcField>
      <div v-if="ai.sttEngine === 'local'" class="field">
        <label>VAD 模型（可选，ggml-silero-*.bin）</label>
        <div class="keyrow"><el-input v-model="ai.whisperVadModel" size="small" class="mono" placeholder="填了且 whisper-cli 支持时，只识别有人声的部分，减少静音处的胡乱识别" /><CcButton kind="secondary" size="s" @click="pickFile('whisperVadModel')">选择…</CcButton></div>
      </div>
      <CcField label="AI 纠错力度（补标点、改同音错字）" layout="col">
        <CcSegmented v-model="ai.correctMode" :options="PUNCT_OPTS" size="s" />
      </CcField>
      <CcField label="自动转写的字幕几乎没有标点时，自动 AI 纠错" desc="会多用一次对话模型；改动过大的行会被拒绝，原文保留">
        <template #default="{ id }"><el-switch :id="id" v-model="ai.correctAuto" /></template>
      </CcField>
      <CcField label="下载的视频没有字幕时自动转写" desc="在线接口会按音频时长计费，请确认额度；导入的文件不会自动转写">
        <template #default="{ id }"><el-switch :id="id" v-model="ai.autoTranscribe" /></template>
      </CcField>
      </section>
    </div>

    <OcrSettingsPanel v-else-if="app.aiSubTab === 'ocr' && live" v-model="live" />
    <LocalModelsPanel v-else-if="app.aiSubTab === 'models'" />
  </div>
</template>

<style scoped>
.ai-hub {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.subtabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding: 4px;
  border-radius: 8px;
  background: var(--cc-bg-soft);
  border: 1px solid var(--cc-line-soft);
}
.subtab {
  border: 0;
  background: transparent;
  color: var(--cc-mute);
  font-size: var(--cc-fs-sm);
  font-weight: 600;
  padding: 6px 12px;
  border-radius: 6px;
  cursor: pointer;
}
.subtab[aria-current='true'] {
  background: var(--cc-bg-elev);
  color: var(--cc-fg);
  border: 1px solid var(--cc-line-soft);
}
.groups.single {
  grid-template-columns: minmax(0, 1fr);
}
.groups {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
  gap: 12px;
  align-items: start;
}
.group {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
h3 {
  margin: 0;
  font-size: var(--cc-fs-lg);
  color: var(--cc-fg);
  font-weight: 700;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field label {
  font-size: var(--cc-fs-sm);
  color: var(--cc-mute);
}
.kv {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.block {
  display: block;
}
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.presets :deep(.el-button) {
  margin-left: 0;
}
.keyrow {
  display: flex;
  gap: 8px;
}
.ok {
  color: var(--cc-ok-text);
  margin-left: 6px;
}
.bad {
  color: var(--cc-err-text);
  margin-left: 6px;
}
.sel {
  width: 160px;
}
.short {
  width: 220px;
}
</style>
