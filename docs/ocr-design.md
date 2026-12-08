# 清影屏幕翻译与文档 OCR 升级设计方案

> 调研基准时间：截至 2026 年 12 月 8 日。  
> 目标：在不破坏现有零配置体验与轻量体积的前提下，大幅提升【屏幕翻译】（标准 / 字幕 / 漫画）和【PDF 排版翻译】的识字准确率、速度、多语种/竖排能力及云端/本地扩展性。

---

## 一、现状盘点

当前仓库的 OCR 能力分布在以下模块：
- [ocr.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/ocr.rs)：统一调度 `system` / `enhanced` / `api`，云端仅支持 **OCR.space、百度高精度、Google Cloud Vision** 3 家。
- [ocr_paddle.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/ocr_paddle.rs)：本地增强识字，使用 **PP-OCRv4**（RapidOCR v1.1.0，2023 年权重）+ 纯 Rust **`tract-onnx`** CPU 推理，支持 6 个可选语言包；尚无方向分类器（cls），竖排靠均匀切方块（`split_vertical`），且因 `tract` 静态形状限制需按 8 档宽度分别加载/缓存模型。
- [livewin.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/livewin.rs)：Windows WinRT `Windows.Media.Ocr`（依赖系统语言包，仅小图简单 2× 放大）。
- [livetr.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/livetr.rs) & [livecore.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/livecore.rs)：已有帧差稳定门限（`Gate`）、字幕去重续接、行列分组（横排/竖排）、图标过滤、视觉模型直出（`vision`）。
- [pdfx.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/pdfx.rs)：PDF 原处排版翻译（`pdfium-render` + `lopdf`），文字版提取 + 扫描版走视觉模型。

### 当前核心痛点
1. **本地引擎选择少且版本旧**：Windows 自带 WinRT OCR 对艺术字/竖排/未装语言包束手无策；PP-OCRv4 竖排准确率仅 ~54%，且 `tract-onnx` 纯 CPU 推理在多行长图上偏慢；macOS 缺少原生 Vision OCR。
2. **云端引擎覆盖不足**：国内主流高性价比云（腾讯云、阿里云、火山引擎）以及国际高质量文档/多语种/公式引擎（Azure AI Vision Read、Mistral OCR、SimpleTex）均缺失；也不支持连接用户本机已跑的 HTTP OCR 服务（如 Umi-OCR、RapidOCR-API、Ollama 本地视觉模型）。
3. **缺少前处理与智能路由**：游戏深色半透明 HUD、低分辨率像素字、高噪点漫画网点直接裸送 OCR 容易漏字/乱码；PDF 文字层损坏（ToUnicode 乱码）或图文混排页缺少毫秒级预检，容易误走或全页盲走昂贵 OCR。

---

## 二、总体架构：三层 OCR 管线

```mermaid
flowchart LR
    A["输入帧 / PDF页"] --> B["Stage 0: 智能预检与路由\n(帧差ROI / pdf-inspector)"]
    B -->|"原生文字完好"| Z["直接提取文本+坐标"]
    B -->|"需要OCR"| C["Stage 1: 图像预处理\n(暗黑反色 / 自适应放大 / 锐化 / 留白)"]
    C --> D["Stage 2: 统一 OCR 引擎层\n本地 / 云端 / 本地HTTP / VLM"]
    D --> E["Stage 3: 后处理与质量兜底\n(置信度门限 / VLM自动回退 / 阅读顺序 / 缓存)"]
    E --> F["翻译与贴字层"]
```

---

## 三、本地 OCR 引擎规划（离线、零隐私上传、低延迟）

| 引擎 | 平台 | 特点与优势 | 集成方式与体积 | 推荐优先级 |
|---|---|---|---|---|
| **Windows OneOCR**（Win11 截图工具内置引擎） | Windows 11 | 微软最新离线神经网络 OCR，速度极快（<100ms），中英日韩混排与游戏/UI 字幕准确率远超旧 WinRT `Windows.Media.Ocr`，且**无需装系统语言包** | 动态加载本机 `Microsoft.ScreenSketch` 目录中的 `oneocr.dll` + `oneocr.onemodel` + `onnxruntime.dll`（零安装包增量；找不到时自动回退 WinRT OCR） | **P0（强烈推荐）** |
| **PP-OCRv5（Mobile / Server 两档）** | 全平台 | 相比现有 v4 **单模型原生统一支持简中、繁中、拼音、英文、日文**，竖排识别准确率从 v4 的 ~54.5% 跃升至 **~93.1%**，手写体和生僻字大幅增强 | 升级现有 `ocr_paddle.rs`：Mobile 版约 16MB（默认），可选 Server 高精版约 81MB；补上文本方向分类器（cls）替代粗暴方块切分 | **P0（强烈推荐）** |
| **GOT-OCR 2.0（General OCR Theory 2.0）** | 全平台 | 端到端统一 OCR 2.0 模型（580M 参数），单模型通吃普通文本、复杂公式（LaTeX）、表格、多栏文档与格式化 Markdown 输出，适合学术文档、公式截图与复杂扫描 PDF | 纳入统一模型管理（支持一键下载/更新/手动加载本地权重目录/删除）；支持本机 HTTP 服务桥接（`got-ocr-server` / OpenAI 兼容端点）或内置 ONNX/Python 侧车调用 | **P0（用户指定）** |
| **Surya OCR（检测 + 版面 + 90+ 语种识别）** | 全平台 | 顶级开源文档 OCR 与版面分析套件：支持 90+ 语种行级识别、文档版面分析（标题/正文/表格/公式/图片）、多栏阅读顺序恢复与表格结构识别 | 纳入统一模型管理（支持一键下载/更新/手动加载本地模型目录/删除）；支持本机 Surya HTTP 桥接与“Surya 版面/检测 + 其他识别器”组合工作流 | **P0（用户指定）** |
| **macOS Vision OCR**（`VNRecognizeTextRequest`） | macOS | 苹果系统级 Neural Engine 加速，中英日韩准确率高、零体积、支持精确行/词框 | 通过 Objective-C / Swift FFI 或 `objc2-vision` 接入，让 macOS 也有“系统自带识字” | **P1** |
| **本地 HTTP OCR 桥接**（Umi-OCR / RapidOCR-API / Ollama 视觉模型） | 全平台 | 零安装包体积，直接复用用户本机已部署的 **Umi-OCR**（`POST /api/ocr`）、**RapidOCR** 或 **Ollama/vLLM** 里的 **PaddleOCR-VL / GLM-OCR / DeepSeek-OCR / LightOnOCR**（0.9B~3B 本地 VLM） | 归入独立“本地服务 / 自建 OCR”选项，内置 Umi-OCR、RapidOCR、GOT-OCR、Surya、Ollama 视觉预设模板 | **P1（高性价比）** |
| **ONNX Runtime（`ort`）按需加速后端**（可选） | Win / macOS / Linux | 相比纯 Rust `tract-onnx`，`ort` 支持动态输入尺寸（无需 8 档重复加载模型）和 **DirectML / CoreML / AVX-512** 硬件加速，推理速度提升 3–8 倍 | 可作为可选引擎或未来替换 `tract-onnx`（需评估动态库分发或按需下载 `onnxruntime.dll`，避免污染便携版体积） | **P2** |
| **漫画专用本地管线**（`comic-text-detector` + `manga-ocr`） | 全平台 | 针对日漫气泡框检测 + 竖排/振假名（Furigana）过滤，解决“漫画模式不想上传云端视觉模型”的痛点 | 作为漫画模式可选按需下载包（约 150–250MB），同样纳入统一模型管理 | **P2** |

---

## 三点五、统一模型生命周期管理与组合使用提示

### 1. 所有本地 OCR 模型的全生命周期管理（`ocr_models.rs`）
所有本地模型（PP-OCRv5 Mobile / Server、方向分类器 `cls`、6 个多语种语言包、GOT-OCR 2.0、Surya OCR、漫画专用模型、OneOCR 本机状态探测）统一由 `ocr_models.rs` + 本地 `models/ocr/manifest.json` 管理，界面提供一致的操作：
- **下载（Download）**：带实时进度条（`ocr://model-progress` 事件）、断点/校验与失败重试；支持自定义镜像/代理。
- **检查更新与更新（Check Update / Update）**：比对本地 `manifest.json` 中的版本号/校验值与内置最新版本清单，标出「有新版本」并支持一键原地覆盖升级（升级后自动热清内存推理缓存）。
- **加载 / 导入（Load / Import）**：支持用户从本地磁盘选择已下载好的模型文件或模型目录（支持单个 `.onnx` / `.txt` / `.safetensors` / 目录导入），校验必需文件后注册为“已加载”，离线内网环境也能零障碍使用。
- **删除（Delete）**：一键卸载指定模型或语言包，同时释放已加载的内存推理句柄并实时刷新磁盘占用统计。

### 2. 组合使用提示体系（Combination Hints）
当用户启用多引擎协同、预处理或特定场景模式时，界面在对应位置给出清晰、不打扰的**组合使用提示卡片**：
1. **极速本地 + 难图兜底组合**：`Windows OneOCR / PP-OCRv5` + `低置信度自动回退云端或视觉模型` → 提示“日常 95% 画面零费用毫秒级本地识别，仅复杂艺术字/模糊帧自动转云端兜底”。
2. **高精度文档 / 公式组合**：`pdf-inspector 预检` + `GOT-OCR 2.0 / Mistral OCR / SimpleTex` → 提示“纯文字页直接零损提取，仅扫描页与乱码字体页自动路由给 GOT-OCR / 文档 OCR”。
3. **多栏版面 + 多语种组合**：`Surya 版面/行检测` + `PP-OCRv5 / GOT-OCR 2.0` → 提示“适合双栏论文、杂志与 90+ 语种混排文档，保留阅读顺序与表格结构”。
4. **游戏 / 字幕高帧率组合**：`暗黑模式自动反色` + `对比度增强` + `分块局部 ROI Diff` + `dHash 缓存` → 提示“适合深色 HUD 游戏与视频字幕，避免光标/画面闪烁触发重复识字”。
5. **日漫竖排组合**：`PP-OCRv5 竖排 + 方向分类器` + `漫画模式振假名（Furigana）过滤` → 提示“自动忽略假名小字注音，保持从右到左竖排阅读顺序”。

---

## 四、云端 OCR 引擎规划（高精度、复杂版面、公式/文档）

现有：`OCR.space`、`百度智能云 OCR`、`Google Cloud Vision`、`视觉模型直出（AI 池）`。  
规划新增以下高价值服务，统一抽象为 `OcrProvider`（支持独立密钥、自定义代理端点、一键“测试识字”）：

| 云端引擎 | 核心优势与适用场景 | 鉴权与接口 | 推荐优先级 |
|---|---|---|---|
| **腾讯云 OCR（通用高精度含位置 `GeneralAccurateOCR`）** | 中文/中英混排/屏幕 UI/游戏界面极准，国内低延迟，每月有免费额度 | SecretId + SecretKey（TC3-HMAC-SHA256 签名） | **P0** |
| **阿里云 OCR（通用文字识别高精版 `RecognizeAdvanced`）** | 复杂背景、多语言、竖排与倾斜文字稳健，国内低延迟 | AccessKey ID + Secret 或 AppCode | **P0** |
| **Azure AI Vision Read（v4.0）** | 国际多语种（拉丁/日/韩/俄/阿等）与复杂文档版面第一梯队，返回精确多边形框，价格低（约 \$1.5/千页） | Endpoint + `Ocp-Apim-Subscription-Key` | **P0** |
| **火山引擎 OCR（豆包/通用多语种含位置）** | 字节系视觉识别，对现代 UI、短视频字幕、中英日混排表现优秀 | AccessKey + SecretKey（HMAC-SHA256） | **P1** |
| **Mistral OCR（`mistral-ocr-latest`）** | 新一代文档级多模态 OCR，直接输出结构化 Markdown + 表格 + 公式，极适合 **PDF 扫描件与复杂文档** | Bearer API Key | **P1** |
| **SimpleTex（公式与学术论文 OCR）** | 专为数学公式、矩阵、双栏论文设计，输出 Markdown + LaTeX，价格亲民（约 0.04 元/页） | UAT / App Token | **P2** |
| **自定义兼容 HTTP OCR** | 允许用户对接自建 PaddleOCR / RapidOCR / Umi-OCR / 企业内网 OCR 服务，支持 JSONPath 字段映射 | URL + 自定义 Header + 响应模板 | **P1** |

---

## 五、OCR 识别优化技术规划（含 `pdf-inspector`）

### 1. `pdf-inspector` 技术引入（用于【PDF 排版翻译】与文档管线）
Firecrawl 开源的 Rust 库 **`pdf-inspector`**（同样基于我们已引入的 `lopdf`！）专门解决“该不该走 OCR”的痛点：
- **10–50ms 逐页预检分类**：不渲染像素即可分析 PDF 操作符，把每一页精准分为 `TextBased`（纯文字）/ `Scanned`（纯扫描）/ `ImageBased`（图片页）/ `Mixed`（图文混排），并给出置信度。
- **损坏字体映射检测（Broken ToUnicode CMap）**：很多中文/学术 PDF 表面有文字层，但复制出来全是乱码方块；`pdf-inspector` 能自动识别损坏的字体编码，将**仅这些坏页**自动路由给 OCR/视觉模型，避免整份 PDF 盲跑 OCR 浪费时间与费用。
- **多栏阅读顺序与结构恢复**：改善双栏论文、页眉页脚、侧边栏的排序与标题/列表/表格识别。
- **落地方式**：直接引入 `pdf-inspector` crate（或吸收其操作符预检 + ToUnicode 损坏检测逻辑集成进 [pdfx.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/pdfx.rs)），在翻译 PDF 前逐页智能路由。

### 2. 屏幕翻译图像预处理管线（`ocr_pre.rs` 纯 Rust，零外部依赖）
在图像送入本地/云端 OCR 之前，提供可开关/自动的轻量预处理（总耗时 <5ms）：
1. **暗黑模式 / 深色 HUD 自动检测与反色**：采样区域平均亮度，若为深底浅字（如游戏对话框、深色 IDE、终端、暗色网页），可选自动反色为白底黑字（对 PP-OCR / WinRT OCR 准确率提升显著）。
2. **自适应智能放大 + 轻量锐化**：
   - 不再简单按 `max(w, h) < 1100` 一刀切 2×，而是结合文字/区域尺寸，采用 **Bicubic / Lanczos 缩放 + 轻度 Unsharp Mask 锐化**，并给四周加 **8–16px 背景色留白（Padding）**（解决贴边文字被检测框裁掉的问题）。
3. **局部对比度增强（CLAHE / 线性拉伸）**：针对游戏半透明字幕框、低对比度灰字，拉伸亮度动态范围。
4. **场景预设（Scene Profile）**：在屏幕翻译里按模式自动微调预处理策略：
   - **标准 / 文档**：自适应放大 + 留白；
   - **游戏 / 字幕**：暗黑检测 + 对比度增强 + 边缘锐化；
   - **漫画**：灰度化 + 轻度去网点平滑 + 竖排优先。

### 3. 智能后处理与混合路由（Hybrid OCR）
1. **置信度分级 + 自动回退（Local → Cloud / VLM Fallback）**：
   - 本地 OCR 返回每行的平均置信度（PP-OCR CTC 已有 `conf`，OneOCR 也有置信度）。
   - 当帧内平均置信度低于阈值（如 `< 0.65`）或识别结果异常碎片化（大量单字/乱码），且用户开启了“低置信度自动兜底”，自动用云端 OCR 或视觉模型重识该帧，兼顾**日常零费用/极速**与**难图高准确**。
2. **分块局部 ROI Diff（Tile-based Diff）**：
   - 当前帧差是整块区域计算均值差；当画面一角有动态光标/小地图/视频播放时，整屏被反复重识。
   - 升级为 **网格分块（如 4×4 或按上次检测到的文字框包围盒）差分**：仅当变化落在文字区或新出现高梯度区域时触发 OCR，极大降低 CPU 占用和云端 API 费用。
3. **OCR 结果短时缓存（感知哈希 dHash）**：
   - 对每个识别区域计算 64-bit `dHash`，翻页回看、菜单来回切换、游戏重复对话直接命中内存 LRU 缓存（<1ms），0 重复识别。
4. **竖排与多栏阅读顺序增强**：
   - 在 `ocr_paddle.rs` 中引入轻量文本方向分类器（`cls.onnx`）与 90° 旋转识别，替代当前的 `split_vertical` 均等方块切分，彻底解决日文/中文竖排长句和标点错位。
   - 在 `livecore.rs` 中增强漫画振假名（Furigana）小字过滤（紧贴主列右侧、字宽 < 主列 45% 的假名注音自动忽略）。

---

## 六、分阶段实施路线图

| 阶段 | 核心内容 | 收益 | 风险 / 改动范围 |
|---|---|---|---|
| **Phase 1：预处理 + 引擎层重构 + 云端扩容** | ① 抽出 `ocr_pre.rs`（暗黑反色、留白、对比度增强、dHash 缓存）；<br>② 重构 `ocr.rs` 为统一 Provider 注册表，新增 **腾讯云、阿里云、Azure Vision Read、火山引擎、自定义/本地 HTTP（Umi-OCR/RapidOCR）** + “测试连接”按钮；<br>③ 升级 `ScreenView.vue` 识字页签 UI | 立即可用，云端和本地自建生态补全，现有本地 OCR 准确率先提一档 | 低，纯 Rust + Vue，无新增重依赖 |
| **Phase 2：本地 OCR 跨越式升级** | ① Windows 接入 **OneOCR**（动态加载 Win11 截图工具引擎，零增量，找不到回退 WinRT）；<br>② `ocr_paddle.rs` 升级到 **PP-OCRv5**（单模型统一中英日 + 竖排，支持 Mobile/Server 两档 + 方向分类）；<br>③ macOS 接入原生 **Vision OCR** | 本地离线识字从“能用”跃升到“好用”，日文/竖排/游戏字幕体验质变 | 中，涉及 Windows FFI 与模型包兼容迁移 |
| **Phase 3：智能混合路由 + `pdf-inspector`** | ① [pdfx.rs](file:///c:/Users/13727/Downloads/ClearClip-Downloader-main/repo/desktop/src-tauri/src/pdfx.rs) 接入 **`pdf-inspector`** 逐页智能预检与坏字体自动转 OCR；<br>② 屏幕翻译加入 **Tile ROI Diff**、**置信度自动兜底（本地→云端/VLM）**、**Mistral OCR / SimpleTex** 文档/公式支持 | 省 50%+ 云端额度，PDF 乱码页自动修复，动态游戏画面大幅降耗 | 中，涉及 `pdfx.rs` 与 `livetr.rs` 管线 |
| **Phase 4（可选进阶）：硬件加速与漫画本地化** | ① 可选 `ort`（ONNX Runtime DirectML/CoreML）加速后端；<br>② 漫画模式可选本地 `comic-text-detector` + `manga-ocr` 模型包 | 极致离线速度与离线漫画翻译 | 中高，需评估运行库分发与模型体积 |
