# AI 能力中心与语音转文字（ASR）/ OCR / 翻译统一架构设计

> 分支：`feat/ai-hub-asr`  
> 目标版本：`v2.0.0`

## 1. 架构决策：集中管理凭据与模型 + 功能页轻量切换

### 1.1 二层职责划分
- **配置中心层（`设置 → AI`，唯一真相源）**
  将原单页堆叠的 `AiPanel.vue` 升级为 4 个清晰子标签，统一管理所有 AI / ASR / OCR / 翻译的凭据、端点、测试连接和本地模型生命周期：
  1. **对话与翻译**：LLM 模型池（OpenAI Chat / Responses / Anthropic / Gemini）、机器翻译服务（小牛翻译、DeepL、百度、有道、彩云、腾讯、阿里、火山、Google、微软）、默认翻译参数、术语库、专家。
  2. **语音转文字 (ASR)**：本地开源 ASR 模型库 + 云端 ASR 服务全家桶 + 语音转文字公共预处理（音频语言、断句、标点纠错、去口水词、自动转写）。
  3. **文字识别 (OCR)**：本地 OCR 模型库（PP-OCRv5 Mobile/Server、方向分类、GOT-OCR 2.0、Surya OCR、Manga-OCR、Windows OneOCR）+ 本地自建 HTTP 预设 + 云端 OCR API（新增 **石榴智能 OCR** + 现有腾讯云、百度、阿里云、火山引擎、Azure Vision、Mistral OCR、SimpleTex、通用接口）+ 预处理与兜底策略 + 一键测试。
  4. **本地模型总览**：汇总展示所有本机已安装的 ASR + OCR 模型占用空间、版本状态、一键检查更新、手动加载和清理。
- **业务使用层（各功能页保持精简）**
  - `ScreenView.vue`（屏幕翻译 OCR / 语音模式）不再内嵌冗长的 OCR/ASR 密钥表单与下载器，只保留当前任务所需的**轻量引擎选择器**（展示已就绪状态与组合提示）和一键跳转「设置 → AI 对应子标签」按钮。
  - 所有页面共享 `settings.ai`、`settings.live` 与系统保险箱密钥，彻底消除重复配置。

---

## 2. 阶段 1：AI 中心分栏与石榴智能 OCR

### 2.1 石榴智能 OCR（Shiliu AI OCR）
- **端点**：
  - 标准版通用 OCR：`POST https://ocr-api.shiliuai.com/api/general_ocr/v1`
  - 高精度通用 OCR：`POST https://ocr-api.shiliuai.com/api/advanced_general_ocr/v1`
  - 支持用户自定义覆盖接口地址。
- **鉴权**：`Authorization: APPCODE <AppCode>`，密钥加密保存在保险箱（沿用 `ocr_api_key`）。
- **请求体**：JSON `{"image_base64": "<base64>"}`。
- **响应解析**：兼容 `data.words_result` / `words_result` / `data.lines` / `results` / `text` 多种常见返回结构，支持坐标框还原或纯文本降级，并接入 `ocr_test` 连接测试。

### 2.2 前端收口
- 新增 `OcrSettingsPanel.vue`（独立组件，承载 OCR 引擎、预处理、低置信度兜底、本地模型管理、云端 OCR 凭据与测试）。
- 新增 `LocalModelsPanel.vue`（统一总览本地 ASR + OCR 模型、支持一键检查更新与清理）。
- `AiPanel.vue` 增加子标签栏：`chat`（对话与翻译）/ `stt`（语音转文字）/ `ocr`（文字识别）/ `models`（本地模型总览），支持外部通过 `app.aiSubTab` 直接定位到任意子标签。
- `AiPool.vue` 中把「机器翻译（含小牛翻译等 11 家）」与「对话模型」的添加入口做更清晰的分组提示。
- `ScreenView.vue` 精简为轻量选择器 + 快捷跳转到 `设置 → AI → 文字识别 / 语音转文字`。

---

## 3. 阶段 2：云端 ASR 全家桶与屏幕语音模式打通

### 3.1 统一云端 ASR 引擎矩阵
全部支持在「设置 → AI → 语音转文字」独立配置、加密保存密钥、一键测试连接，并在**视频字幕转写**与**屏幕翻译语音模式**中共用：

| 引擎 ID | 服务商 | 协议与模型 | 保险箱密钥 |
|---|---|---|---|
| `openai` | OpenAI 语音识别 | `/v1/audio/transcriptions`（`gpt-4o-transcribe` / `gpt-4o-mini-transcribe` / `whisper-1`） | `stt.openai_key` |
| `groq` | Groq 语音识别 | `https://api.groq.com/openai/v1/audio/transcriptions`（`whisper-large-v3-turbo` / `whisper-large-v3`） | `stt.groq_key` |
| `siliconflow` | 硅基流动语音识别 | `https://api.siliconflow.cn/v1/audio/transcriptions`（`FunAudioLLM/SenseVoiceSmall` / `TeleAI/TeleSpeechASR`） | `stt.siliconflow_key` |
| `volc` | 豆包语音（火山引擎） | `openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash`（`volc.bigasr.auc_turbo`） | `stt.volc_key` |
| `aliyun` | 阿里云百炼语音识别 | DashScope 兼容/原生 REST（`qwen3-asr-flash` / `paraformer-v2` / `sensevoice-v1`，Bearer Auth，短音频同步 Base64/Data URL，兼容 OpenAI 端点） | `stt.aliyun_key` |
| `tencent` | 腾讯云语音识别 | `asr.tencentcloudapi.com` API 3.0（复用 `mt_cloud::tencent_headers` TC3-HMAC-SHA256 签名；`SentenceRecognition` 同步识别 60s 内音频，长音频自动分段） | `stt.tencent_key` (`SecretId:SecretKey`) |
| `xfyun` | 讯飞开放平台 | 录音文件转写 + 实时语音转写 | `stt.xfyun_secret` / `stt.xfyun_rt_key` |
| `api` | 自定义 OpenAI 兼容 | 自定义 Base URL + Model（支持 Faster-Whisper / Speaches / One-API） | `stt.api_key` |

### 3.2 屏幕语音模式打通
- `liveaudio.rs` 的 `recognize()` 与 `start_audio()` 升级为支持全部本地 ASR 模型 + 上述全部云端 ASR 引擎（`local` / `volc` / `aliyun` / `tencent` / `openai` / `groq` / `siliconflow` / `xfyun` / `api`）。

---

## 4. 阶段 3：统一本地 ASR 管理器（`sherpa-onnx` + `whisper.cpp`）

### 4.1 统一运行库与模型注册表（`ml/asr_models.rs`）
将原 `ml/sensevoice.rs` 升级扩展为统一本地 ASR 模型注册表，所有基于 `sherpa-onnx` 的模型共享 1 份运行库（`sherpa-onnx` 最新稳定版）与 1 份 `silero_vad.onnx`：

| 模型 ID | 名称 | 架构 / 后端 | 体积参考 | 核心特点 |
|---|---|---|---|---|
| `sensevoice` | FunASR SenseVoice-Small | `sherpa-onnx` (`--sense-voice-model`) | ~170 MB | 中/英/日/韩/粤极速、自带标点，实时屏幕语音首选 |
| `qwen3-asr-0.6b` | Qwen3-ASR 0.6B (INT8) | `sherpa-onnx` (`--qwen3-asr-conv-frontend/encoder/decoder/tokenizer`) | ~680 MB | 阿里新一代千问语音大模型轻量版，中英混说与方言能力强 |
| `qwen3-asr-1.7b` | Qwen3-ASR 1.7B (INT8) | `sherpa-onnx` (`--qwen3-asr-*`) | ~1.7 GB | 千问语音大模型高精度版，复杂口音/专业术语更准 |
| `parakeet-tdt-0.6b-v3` | NVIDIA Parakeet TDT 0.6B v3 (INT8) | `sherpa-onnx` (`--model-type=nemo_transducer` + encoder/decoder/joiner) | ~640 MB | 非自回归 TDT 架构，英文与 25 种欧洲语言速度与精度王者 |
| `whisper-large-v3-turbo` | Whisper Large-v3-Turbo (q5_0) | `whisper.cpp` (`ggml`) | ~547 MB | 99 语种、支持逐词时间戳与文稿剪辑 |
| 现有 Whisper 系列 | tiny / base / small / medium / large-v3 | `whisper.cpp` (`ggml`) | 75 MB ~ 1.5 GB | 兼容保留 |

### 4.2 全生命周期管理 + 组合推荐提示
- **每个模型统一支持**：下载（带进度条）、检查更新、一键更新、手动加载本地文件或目录（支持离线搬运/自定义量化权重）、删除释放空间。
- **场景组合提示**：在 UI 中按场景自动提示最佳搭配（中文实时字幕 / 中英方言高精度 / 欧美多语种极速 / 逐词文稿剪辑 / 低配零占用云端）。

---

## 5. 验证与发布
- 本地：`npm run build`、`npm run check:commands`、`npm run lint:colors`、`node scripts/i18n.mjs --strict --max-missing=0`、`npm run test:component`、`rustfmt --check`。
- 远程：GitHub Actions `desktop-ci` 10/10 全绿。
- 合并 `feat/ai-hub-asr` 到 `main`，更新版本号为 `2.0.0`、`CHANGELOG.md` 写入 2.0 大版本更新日志，打 `v2.0.0` Tag 并推送发布 Release。
