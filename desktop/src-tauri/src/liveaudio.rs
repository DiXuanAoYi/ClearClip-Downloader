//! 系统声音实时字幕：抓取电脑正在播放的声音（WASAPI 环回），按说话停顿切成一句一句，
//! 识别（本机 SenseVoice 或云端）、翻译，放进悬浮字幕条。只支持 Windows。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use crate::error::{AppError, AppResult};

pub const RATE: u32 = 16_000;
const FRAME: usize = 320; // 20 毫秒

static RUNNING: AtomicBool = AtomicBool::new(false);
static SOURCE_SWITCH: AtomicBool = AtomicBool::new(false);
static STOP: Mutex<Option<std::sync::Arc<AtomicBool>>> = Mutex::new(None);

pub fn running() -> bool {
    RUNNING.load(Ordering::Relaxed)
}

/// 运行中切换音源（麦克风 ↔ 电脑声音）时通知采集线程热切换输入流，无需停止会话或清空记录。
pub fn notify_source_changed() {
    if running() {
        SOURCE_SWITCH.store(true, Ordering::Relaxed);
    }
}

// ---------- 纯逻辑：重采样 / 分句 / 封装 wav ----------

/// 多声道取平均、线性插值重采样到 16 kHz 单声道。
pub fn mono16k(samples: &[f32], channels: usize, rate: u32) -> Vec<f32> {
    let ch = channels.max(1);
    let mono: Vec<f32> = samples.chunks(ch).map(|f| f.iter().sum::<f32>() / f.len() as f32).collect();
    if rate == RATE || mono.is_empty() {
        return mono;
    }
    let ratio = f64::from(rate) / f64::from(RATE);
    let n = (mono.len() as f64 / ratio).floor() as usize;
    (0..n)
        .map(|i| {
            let p = i as f64 * ratio;
            let k = p as usize;
            let t = (p - k as f64) as f32;
            let a = mono[k];
            let b = mono.get(k + 1).copied().unwrap_or(a);
            a + (b - a) * t
        })
        .collect()
}

pub fn wav_bytes(samples: &[f32]) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut v = Vec::with_capacity(44 + samples.len() * 2);
    v.extend_from_slice(b"RIFF");
    v.extend_from_slice(&(36 + data_len).to_le_bytes());
    v.extend_from_slice(b"WAVEfmt ");
    v.extend_from_slice(&16u32.to_le_bytes());
    v.extend_from_slice(&1u16.to_le_bytes());
    v.extend_from_slice(&1u16.to_le_bytes());
    v.extend_from_slice(&RATE.to_le_bytes());
    v.extend_from_slice(&(RATE * 2).to_le_bytes());
    v.extend_from_slice(&2u16.to_le_bytes());
    v.extend_from_slice(&16u16.to_le_bytes());
    v.extend_from_slice(b"data");
    v.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        v.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    v
}

fn rms(f: &[f32]) -> f32 {
    if f.is_empty() {
        return 0.0;
    }
    (f.iter().map(|x| x * x).sum::<f32>() / f.len() as f32).sqrt()
}

/// 按能量切句：说话够久才算一句，安静够久就收尾，长句遇短停顿优先软切，太长强行切开。
pub struct Segmenter {
    buf: Vec<f32>,
    pre: std::collections::VecDeque<Vec<f32>>,
    cur: Vec<f32>,
    speaking: bool,
    quiet: usize,
    speech: usize,
    noise: f32,
    min_speaking_e: f32,
    pub min_speech: usize,
    pub end_quiet: usize,
    pub soft_frames: usize,
    pub soft_quiet: usize,
    pub max_frames: usize,
}

impl Default for Segmenter {
    fn default() -> Self {
        Segmenter {
            buf: vec![],
            pre: Default::default(),
            cur: vec![],
            speaking: false,
            quiet: 0,
            speech: 0,
            noise: 0.004,
            min_speaking_e: f32::MAX,
            min_speech: 15,
            end_quiet: 18,
            soft_frames: 180,
            soft_quiet: 6,
            max_frames: 350,
        }
    }
}

impl Segmenter {
    fn threshold(&self) -> f32 {
        (self.noise * 2.8).max(0.012)
    }

    /// 正在说的这一句到目前为止的声音（还没说完）；说话时间太短时返回 None。实时听写用它给出“边说边出字”的临时结果。
    pub fn current(&self) -> Option<&[f32]> {
        (self.speaking && self.speech >= self.min_speech / 2).then_some(self.cur.as_slice())
    }

    /// 结束时把还没收尾的那一句取出来（说话够久才算）。
    pub fn flush(&mut self) -> Option<Vec<f32>> {
        let out = (self.speaking && self.speech >= self.min_speech / 2).then(|| std::mem::take(&mut self.cur));
        self.cur.clear();
        self.speaking = false;
        self.quiet = 0;
        self.speech = 0;
        self.min_speaking_e = f32::MAX;
        out
    }

    /// 喂入 16 kHz 单声道样本，返回已经完整的句子。
    pub fn push(&mut self, samples: &[f32]) -> Vec<Vec<f32>> {
        self.buf.extend_from_slice(samples);
        let mut out = vec![];
        while self.buf.len() >= FRAME {
            let frame: Vec<f32> = self.buf.drain(..FRAME).collect();
            let e = rms(&frame);
            let loud = e > self.threshold();
            if !loud {
                // 安静或句间低谷时平滑跟踪底噪，兼顾背景音乐变化
                let alpha = if self.speaking { 0.015 } else { 0.02 };
                self.noise = (self.noise * (1.0 - alpha) + e * alpha).clamp(0.002, 0.06);
            }
            if self.speaking {
                self.cur.extend_from_slice(&frame);
                if e < self.min_speaking_e {
                    self.min_speaking_e = e;
                }
                if loud {
                    self.quiet = 0;
                    self.speech += 1;
                } else {
                    self.quiet += 1;
                }
                let frames = self.cur.len() / FRAME;
                let soft_cut = frames >= self.soft_frames && self.quiet >= self.soft_quiet;
                let hard_cut = frames >= self.max_frames;
                if self.quiet >= self.end_quiet || soft_cut || hard_cut {
                    if hard_cut && self.min_speaking_e.is_finite() {
                        // 持续 BGM 导致强切时，向本段最低能量轻度收敛底噪
                        self.noise = (self.noise * 0.9 + self.min_speaking_e * 0.1).clamp(0.002, 0.06);
                    }
                    if self.speech >= self.min_speech {
                        // 去掉尾部多余的安静，留一点余量
                        let keep = self.cur.len().saturating_sub(self.quiet.saturating_sub(5) * FRAME);
                        self.cur.truncate(keep.max(FRAME));
                        out.push(std::mem::take(&mut self.cur));
                    } else {
                        self.cur.clear();
                    }
                    self.speaking = false;
                    self.quiet = 0;
                    self.speech = 0;
                    self.min_speaking_e = f32::MAX;
                }
            } else {
                self.pre.push_back(frame.clone());
                while self.pre.len() > 10 {
                    self.pre.pop_front();
                }
                if loud {
                    self.speaking = true;
                    self.quiet = 0;
                    self.speech = 1;
                    self.min_speaking_e = e;
                    self.cur = self.pre.drain(..).flatten().collect();
                }
            }
        }
        out
    }
}

/// 识别结果去掉口头“嗯”之类的空内容。
pub fn clean(text: &str) -> String {
    let t = text.trim();
    if t.chars().filter(|c| c.is_alphanumeric()).count() < 2 {
        return String::new();
    }
    t.to_string()
}

// ---------- 命令 ----------

#[tauri::command]
pub fn sc_audio_stop(app: tauri::AppHandle) {
    stop(&app);
}

pub fn stop(app: &tauri::AppHandle) {
    if let Some(s) = STOP.lock().unwrap_or_else(|e| e.into_inner()).take() {
        s.store(true, Ordering::Relaxed);
    }
    RUNNING.store(false, Ordering::Relaxed);
    crate::livetr::emit_state(app, "");
}

#[tauri::command]
pub async fn sc_audio_start(app: tauri::AppHandle, state: tauri::State<'_, std::sync::Arc<crate::AppState>>) -> AppResult<crate::livetr::Status> {
    let st = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || start_audio(&app, &st)).await.map_err(|e| AppError::msg(format!("启动语音翻译失败：{e}")))?
}

/// 开始听（语音翻译）。已经在听就什么都不做。
pub fn start_audio(app: &tauri::AppHandle, state: &std::sync::Arc<crate::AppState>) -> AppResult<crate::livetr::Status> {
    if !cfg!(windows) {
        return Err(AppError::invalid("语音翻译目前只支持 Windows。"));
    }
    if running() {
        return Ok(crate::livetr::status());
    }
    let st = state.clone();
    let live = st.settings_raw().live;
    let pref = st.settings_raw().ai.stt_local_model;
    if live.audio_stt == "local" && !crate::ml::DATA_DIR.get().is_some_and(|d| crate::ml::asr_models::find_ready_model(d, &pref).is_some()) {
        return Err(AppError::invalid(
            "本机语音识别还没装好。请在“设置 → AI → 语音转文字”里下载 SenseVoice / Qwen3-ASR / Parakeet，或把语音识别改成云端引擎。",
        ));
    }
    #[cfg(windows)]
    {
        let stop = Arc::new(AtomicBool::new(false));
        *STOP.lock().unwrap_or_else(|e| e.into_inner()) = Some(stop.clone());
        RUNNING.store(true, Ordering::Relaxed);
        crate::livevoice::clear();
        crate::livevoice::emit_updated(app);
        crate::livetr::emit_state(app, if live.audio_translate { "语音翻译已开始" } else { "语音识别已开始" });
        let app2 = app.clone();
        std::thread::spawn(move || {
            // 字幕悬浮条必须在后台线程创建，避免 Tauri v2 Windows 主线程 WebView2 建窗死锁
            crate::livetr::ensure_subbar(&app2, &live);
            let err_msg = match win::run(&app2, &st, &stop) {
                Ok(()) => None,
                Err(e) => Some(format!("语音翻译出错：{}", e.message)),
            };
            // 只收拾自己的：停了又马上重新开始时，新的那次已经登记好了，不能把它标成“没在运行”
            let mine = {
                let mut g = STOP.lock().unwrap_or_else(|e| e.into_inner());
                let mine = g.as_ref().map_or(true, |s| std::sync::Arc::ptr_eq(s, &stop));
                if mine {
                    *g = None;
                }
                mine
            };
            if mine {
                RUNNING.store(false, Ordering::Relaxed);
                crate::livetr::close_subbar_if_idle(&app2);
                crate::livetr::emit_state(&app2, err_msg.as_deref().unwrap_or(""));
            }
        });
    }
    let _ = app;
    Ok(crate::livetr::status())
}

#[cfg_attr(not(windows), allow(dead_code))]
fn text_of(cues: &[crate::subtitle::Cue]) -> String {
    cues.iter().flat_map(|c| c.lines.iter()).map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ")
}

#[cfg_attr(not(windows), allow(dead_code))]
async fn recognize_samples(
    st: &Arc<crate::AppState>,
    samples: &[f32],
    tag: &str,
    lang: &str,
    engine: &str,
    stop: &Arc<AtomicBool>,
) -> AppResult<String> {
    let bytes = wav_bytes(samples);
    // 专用云端语音引擎：直接内存发往云端（复用连接池，零磁盘 IO）
    if matches!(engine, "volc" | "xfyun" | "aliyun" | "tencent" | "openai" | "groq" | "siliconflow") {
        return recognize_cloud(st, &bytes, lang, engine).await;
    }
    let wav = st.data_dir.join(format!("live_audio_{tag}.wav"));
    std::fs::write(&wav, &bytes)?;
    let res = if engine != "cloud" {
        let pref = st.settings_raw().ai.stt_local_model;
        let data = crate::ml::DATA_DIR.get().ok_or_else(|| AppError::invalid("本机语音识别还没装好。"))?;
        let model_id = crate::ml::asr_models::find_ready_model(data, &pref).ok_or_else(|| AppError::invalid("本机语音识别还没装好。"))?;
        let stop2 = stop.clone();
        crate::ml::asr_models::recognize_sherpa_utterance(data, model_id, &wav, lang, move || stop2.load(Ordering::Relaxed)).await
    } else {
        let settings = st.settings_raw();
        let (ep, model) = match crate::ai::stt_pool_endpoint(st, &settings) {
            Some(ep) => (ep, settings.ai.stt_model.clone()),
            None => {
                if settings.ai.stt_model.is_empty() {
                    let _ = std::fs::remove_file(&wav);
                    return Err(AppError::invalid("请先在“设置 → AI”里填写语音转文字的模型名称。"));
                }
                (crate::ai::stt_endpoint(st, &settings)?, settings.ai.stt_model.clone())
            }
        };
        crate::ai::transcribe_rotating(&ep, &model, lang, &wav).await.map(|srt| text_of(&crate::subtitle::parse_srt(&srt)))
    };
    let _ = std::fs::remove_file(&wav);
    res
}

/// 专用云端语音引擎识别单句 WAV（内存直传，复用 `st.net` 缓存的 keep-alive 客户端）。
#[cfg_attr(not(windows), allow(dead_code))]
async fn recognize_cloud(st: &Arc<crate::AppState>, bytes: &[u8], lang: &str, engine: &str) -> AppResult<String> {
    let settings = st.settings_raw();
    match engine {
        "volc" => {
            let key = st.vault.get(crate::stt_cloud::KEY_VOLC).ok_or_else(|| AppError::invalid("请先在“设置 → AI → 语音转文字”里填写豆包语音的密钥。"))?;
            let client = st.net.clients_for(&settings.network, crate::stt_cloud::VOLC_URL)?.download;
            let cues = crate::stt_cloud::volc_recognize(&client, &settings.ai.stt_volc_app_id, &key, bytes, 10_000, settings.ai.stt_cloud_smooth).await?;
            Ok(text_of(&cues))
        }
        "aliyun" => {
            let key =
                st.vault.get(crate::stt_cloud::KEY_ALIYUN).ok_or_else(|| AppError::invalid("请先在“设置 → AI → 语音转文字”里填写阿里云百炼的 API Key。"))?;
            let client = st.net.clients_for(&settings.network, crate::stt_cloud::ALIYUN_ASR_URL)?.download;
            let cues = crate::stt_cloud::aliyun_recognize(&client, &key, &settings.ai.stt_aliyun_model, bytes, 10_000, lang).await?;
            Ok(text_of(&cues))
        }
        "tencent" => {
            let key = st
                .vault
                .get(crate::stt_cloud::KEY_TENCENT)
                .ok_or_else(|| AppError::invalid("请先在“设置 → AI → 语音转文字”里填写腾讯云的 SecretId:SecretKey。"))?;
            let client = st.net.clients_for(&settings.network, crate::stt_cloud::TENCENT_ASR_URL)?.download;
            let cues =
                crate::stt_cloud::tencent_recognize(&client, &key, &settings.ai.stt_tencent_region, &settings.ai.stt_tencent_engine, bytes, 10_000).await?;
            Ok(text_of(&cues))
        }
        "openai" | "groq" | "siliconflow" => {
            let (url, key_name, model, vendor) = match engine {
                "openai" => (crate::stt_cloud::OPENAI_STT_URL, crate::stt_cloud::KEY_OPENAI, settings.ai.stt_openai_model.as_str(), "OpenAI 语音识别"),
                "groq" => (crate::stt_cloud::GROQ_STT_URL, crate::stt_cloud::KEY_GROQ, settings.ai.stt_groq_model.as_str(), "Groq 语音识别"),
                _ => (crate::stt_cloud::SILICONFLOW_STT_URL, crate::stt_cloud::KEY_SILICONFLOW, settings.ai.stt_siliconflow_model.as_str(), "硅基流动语音识别"),
            };
            let key = st.vault.get(key_name).ok_or_else(|| AppError::invalid(format!("请先在“设置 → AI → 语音转文字”里填写{vendor}的 API Key。")))?;
            let client = st.net.clients_for(&settings.network, url)?.download;
            let cues = crate::stt_cloud::openai_compat_recognize(&client, url, &key, model, lang, bytes, 10_000, vendor).await?;
            Ok(text_of(&cues))
        }
        _ => {
            let key = st
                .vault
                .get(crate::stt_cloud::KEY_XFYUN_RT)
                .ok_or_else(|| AppError::invalid("请先在“设置 → AI → 语音转文字”里填写讯飞“实时语音转写”的 APIKey。"))?;
            let pcm = bytes.get(44..).unwrap_or(&[]);
            crate::stt_cloud::xfyun_rt_text(&settings.ai.stt_xfyun_app_id, &key, pcm, settings.ai.stt_cloud_smooth).await
        }
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn emit_sub(app: &tauri::AppHandle, p: crate::livetr::SubPayload) {
    use tauri::Emitter;
    let _ = app.emit_to(crate::livetr::SUBBAR, crate::livetr::EVT_SUB, p);
}

#[cfg_attr(not(windows), allow(dead_code))]
fn autosave_session(st: &crate::AppState, save_dir: &str, bilingual: bool) {
    let settings = st.settings_raw();
    let dir = if save_dir.trim().is_empty() {
        settings.download_root().join("语音字幕")
    } else {
        std::path::PathBuf::from(save_dir.trim())
    };
    let pre = crate::subclean::Opts {
        hearing: settings.ai.sub_clean_hearing,
        filler: crate::subclean::parse_level(&settings.ai.sub_clean_filler),
    };
    let _ = crate::livevoice::autosave(&dir, if settings.ai.sub_clean_output { Some(&pre) } else { None }, bilingual);
}

#[cfg_attr(not(windows), allow(dead_code))]
struct FinalJob {
    seq: u64,
    samples: Vec<f32>,
    end_ms: u64,
}

#[cfg_attr(not(windows), allow(dead_code))]
struct DraftJob {
    seq: u64,
    after_final_seq: u64,
    samples: Vec<f32>,
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Default)]
struct AsrQueue {
    finals: std::collections::VecDeque<FinalJob>,
    draft: Option<DraftJob>,
    closed: bool,
}

#[cfg_attr(not(windows), allow(dead_code))]
struct TranslateJob {
    seq: u64,
    entry_id: u64,
    text: String,
    lang: String,
    font: u8,
    bilingual: bool,
    context_n: usize,
    autosave: bool,
    save_dir: String,
    history: bool,
}

/// 听 + 识别 +（可选）异步翻译的主循环（和平台无关）：
/// - 本线程只负责音频收包 + VAD 分句，绝不阻塞在 ASR 或翻译上；
/// - ASR 专用工作线程按优先级处理定稿与最新草稿（自动跳过过期草稿）；
/// - 开启“同时翻译”时，先立刻展示原文，再交给独立翻译线程异步回填译文。
#[cfg_attr(not(windows), allow(dead_code))]
fn run_loop(
    app: &tauri::AppHandle,
    st: &Arc<crate::AppState>,
    stop: &Arc<AtomicBool>,
    rx: &std::sync::mpsc::Receiver<Vec<f32>>,
) -> AppResult<()> {
    use crate::livetr::SubPayload;
    use crate::livevoice::{DraftGate, SilenceWatch};
    use std::sync::mpsc::RecvTimeoutError;
    use std::time::{Duration, Instant};

    let t0 = Instant::now();
    let mut seg = Segmenter::default();
    let mut gate = DraftGate::default();
    let mut silence = SilenceWatch::default();

    let queue = Arc::new((Mutex::new(AsrQueue::default()), Condvar::new()));
    let shown_at = Arc::new(Mutex::new(None::<Instant>));
    let latest_final_seq = Arc::new(AtomicU64::new(0));
    let draft_cost_ms = Arc::new(AtomicU64::new(0));
    let (tx_tr, rx_tr) = std::sync::mpsc::sync_channel::<TranslateJob>(8);

    // 阶段 3：异步翻译线程（仅在 audio_translate 开启时接收任务，永不阻塞音频采集与 ASR）
    let tr_handle = {
        let app = app.clone();
        let st = st.clone();
        let stop = stop.clone();
        let shown_at = shown_at.clone();
        let latest_final_seq = latest_final_seq.clone();
        std::thread::spawn(move || {
            while let Ok(job) = rx_tr.recv() {
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                let ctx = crate::livevoice::context(job.context_n);
                let tr = crate::livetx::translate_with(&app, std::slice::from_ref(&job.text), &job.lang, "", "", &stop, &ctx)
                    .ok()
                    .and_then(|v| v.into_iter().next())
                    .map(|s| s.trim().to_string())
                    .unwrap_or_default();
                if !tr.is_empty() {
                    crate::livevoice::update_translation(job.entry_id, &tr);
                    crate::livevoice::emit_updated(&app);
                    if job.seq >= latest_final_seq.load(Ordering::Relaxed) {
                        emit_sub(
                            &app,
                            SubPayload {
                                seq: job.seq,
                                text: tr.clone(),
                                orig: job.text.clone(),
                                bilingual: job.bilingual,
                                font: job.font,
                                source: "audio".into(),
                                draft: false,
                            },
                        );
                        *shown_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
                    }
                    if job.autosave {
                        autosave_session(&st, &job.save_dir, job.bilingual);
                    }
                    if job.history {
                        crate::livetx::history_push(
                            &st.data_dir,
                            &crate::livetx::Entry { at: crate::db::now(), mode: "audio".into(), exe: String::new(), src: job.text, text: tr },
                        );
                    }
                } else {
                    // 翻译失败或返回空时，保留已展示和已入库的原文，不丢内容
                    if job.autosave {
                        autosave_session(&st, &job.save_dir, false);
                    }
                    if job.history {
                        crate::livetx::history_push(
                            &st.data_dir,
                            &crate::livetx::Entry { at: crate::db::now(), mode: "audio".into(), exe: String::new(), src: job.text.clone(), text: job.text },
                        );
                    }
                }
            }
        })
    };

    // 阶段 2：ASR 识别线程（定稿优先于草稿，识别完成立刻直出或推送异步翻译）
    let asr_handle = {
        let app = app.clone();
        let st = st.clone();
        let stop = stop.clone();
        let queue = queue.clone();
        let shown_at = shown_at.clone();
        let latest_final_seq = latest_final_seq.clone();
        let draft_cost_ms = draft_cost_ms.clone();
        std::thread::spawn(move || {
            let tx_tr = tx_tr;
            loop {
                let (final_job, draft_job) = {
                    let mut q = queue.0.lock().unwrap_or_else(|e| e.into_inner());
                    while q.finals.is_empty() && q.draft.is_none() && !q.closed && !stop.load(Ordering::Relaxed) {
                        q = queue.1.wait(q).unwrap_or_else(|e| e.into_inner());
                    }
                    if stop.load(Ordering::Relaxed) || (q.closed && q.finals.is_empty()) {
                        break;
                    }
                    if let Some(f) = q.finals.pop_front() {
                        (Some(f), None)
                    } else {
                        (None, q.draft.take())
                    }
                };
                if let Some(job) = final_job {
                    let live = st.settings_raw().live;
                    let heard = tauri::async_runtime::block_on(recognize_samples(
                        &st,
                        &job.samples,
                        &format!("f{}", job.seq % 4),
                        &live.audio_lang,
                        &live.audio_stt,
                        &stop,
                    ));
                    let text = match heard {
                        Ok(t) => clean(&t),
                        Err(e) => {
                            if !stop.load(Ordering::Relaxed) {
                                crate::livetr::emit_state(&app, &format!("识别失败：{}", e.message));
                            }
                            continue;
                        }
                    };
                    if text.is_empty() {
                        continue;
                    }
                    latest_final_seq.store(job.seq, Ordering::Relaxed);
                    let start_ms = job.end_ms.saturating_sub((job.samples.len() as u64 * 1000) / u64::from(RATE));
                    let entry_id = crate::livevoice::push(start_ms, job.end_ms, &text, "");
                    crate::livevoice::emit_updated(&app);

                    if !live.audio_translate {
                        // 默认模式：不翻译，直接输出识别原文
                        emit_sub(
                            &app,
                            SubPayload {
                                seq: job.seq,
                                text: text.clone(),
                                orig: String::new(),
                                bilingual: false,
                                font: live.sub_font,
                                source: "audio".into(),
                                draft: false,
                            },
                        );
                        *shown_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
                        if live.audio_autosave {
                            autosave_session(&st, &live.audio_save_dir, false);
                        }
                        if live.history {
                            crate::livetx::history_push(
                                &st.data_dir,
                                &crate::livetx::Entry { at: crate::db::now(), mode: "audio".into(), exe: String::new(), src: text.clone(), text },
                            );
                        }
                    } else {
                        // 翻译模式：立刻展示原文，再异步翻译回填
                        emit_sub(
                            &app,
                            SubPayload {
                                seq: job.seq,
                                text: String::new(),
                                orig: text.clone(),
                                bilingual: true,
                                font: live.sub_font,
                                source: "audio".into(),
                                draft: false,
                            },
                        );
                        *shown_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
                        let ai_target = st.settings_raw().ai.target_lang.clone();
                        let lang = crate::livetx::target_lang(&live, &ai_target);
                        let _ = tx_tr.try_send(TranslateJob {
                            seq: job.seq,
                            entry_id,
                            text,
                            lang,
                            font: live.sub_font,
                            bilingual: live.audio_bilingual,
                            context_n: usize::from(live.audio_context),
                            autosave: live.audio_autosave,
                            save_dir: live.audio_save_dir.clone(),
                            history: live.history,
                        });
                    }
                } else if let Some(draft) = draft_job {
                    let live = st.settings_raw().live;
                    let began = Instant::now();
                    let heard = tauri::async_runtime::block_on(recognize_samples(&st, &draft.samples, "draft", &live.audio_lang, "local", &stop));
                    draft_cost_ms.store(began.elapsed().as_millis() as u64, Ordering::Relaxed);
                    if let Ok(t) = heard {
                        let t = clean(&t);
                        let still_fresh = latest_final_seq.load(Ordering::Relaxed) <= draft.after_final_seq
                            && queue.0.lock().unwrap_or_else(|e| e.into_inner()).finals.is_empty();
                        if !t.is_empty() && still_fresh {
                            emit_sub(
                                &app,
                                SubPayload {
                                    seq: draft.seq,
                                    text: String::new(),
                                    orig: t,
                                    bilingual: true,
                                    font: live.sub_font,
                                    source: "audio".into(),
                                    draft: true,
                                },
                            );
                            *shown_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
                        }
                    }
                }
            }
            drop(tx_tr);
        })
    };

    // 阶段 1：非阻塞采集 + VAD 分句主循环
    let mut seq = 0u64;
    let mut handle = |chunk: Vec<f32>, seg: &mut Segmenter| -> Vec<Vec<f32>> {
        let ms = (chunk.len() as u64 * 1000) / u64::from(RATE);
        let live = st.settings_raw().live;
        if silence.feed(ms, rms(&chunk), 8_000) {
            crate::livetr::emit_state(
                app,
                if live.audio_source == "mic" {
                    "好像一直没有声音：请检查麦克风有没有被静音、是不是选对了设备。"
                } else {
                    "好像一直没有声音：请确认视频正在播放，并且它用的是系统默认的输出设备。"
                },
            );
        }
        seg.push(&chunk)
    };

    while !stop.load(Ordering::Relaxed) && !SOURCE_SWITCH.load(Ordering::Relaxed) {
        match rx.recv_timeout(Duration::from_millis(120)) {
            Ok(chunk) => {
                let mut ready = handle(chunk, &mut seg);
                while let Ok(c) = rx.try_recv() {
                    ready.extend(handle(c, &mut seg));
                }
                while ready.len() > 3 {
                    ready.remove(0);
                }
                let live = st.settings_raw().live;
                let cloud = live.audio_stt != "local";
                let now_ms = t0.elapsed().as_millis() as u64;

                if !ready.is_empty() {
                    let mut q = queue.0.lock().unwrap_or_else(|e| e.into_inner());
                    // 有新定稿句入队时清掉过期草稿
                    q.draft = None;
                    for s in ready {
                        seq += 1;
                        gate.reset();
                        q.finals.push_back(FinalJob { seq, samples: s, end_ms: now_ms });
                        while q.finals.len() > 3 {
                            q.finals.pop_front();
                        }
                    }
                    drop(q);
                    queue.1.notify_one();
                } else if live.audio_draft && !cloud {
                    if let Some(cur) = seg.current() {
                        gate.cost_ms = draft_cost_ms.load(Ordering::Relaxed);
                        let audio_ms = (cur.len() as u64 * 1000) / u64::from(RATE);
                        if gate.should(now_ms, audio_ms) {
                            let mut q = queue.0.lock().unwrap_or_else(|e| e.into_inner());
                            // 仅在没有待处理定稿时覆盖最新草稿，自动跳过过期切片
                            if q.finals.is_empty() {
                                q.draft = Some(DraftJob { seq: seq + 1, after_final_seq: seq, samples: cur.to_vec() });
                                drop(q);
                                queue.1.notify_one();
                            }
                        }
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }

        // 一阵没有新句子就把字幕撤掉
        let expired = shown_at.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| t.elapsed() > Duration::from_secs(7));
        if expired {
            *shown_at.lock().unwrap_or_else(|e| e.into_inner()) = None;
            emit_sub(
                app,
                SubPayload {
                    seq: seq + 2,
                    text: String::new(),
                    orig: String::new(),
                    bilingual: false,
                    font: 24,
                    source: "audio".into(),
                    draft: false,
                },
            );
        }
    }

    {
        let mut q = queue.0.lock().unwrap_or_else(|e| e.into_inner());
        q.closed = true;
        q.draft = None;
    }
    queue.1.notify_all();
    let _ = asr_handle.join();
    let _ = tr_handle.join();
    Ok(())
}

#[cfg(windows)]
mod win {
    use super::*;
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::mpsc;

    /// 采集：`system` 抓电脑正在播放的声音（输出设备的环回），`mic` 抓默认麦克风；声音块转成 16 kHz 单声道送进主循环。
    /// 运行中若收到 `SOURCE_SWITCH` 信号，则自动释放旧采集流并按最新设置重建新流。
    pub fn run(app: &tauri::AppHandle, st: &Arc<crate::AppState>, stop: &Arc<AtomicBool>) -> AppResult<()> {
        let mut switched = false;
        loop {
            SOURCE_SWITCH.store(false, Ordering::Relaxed);
            let host = cpal::default_host();
            let mic = st.settings_raw().live.audio_source == "mic";
            let (dev, cfg) = if mic {
                let dev = host.default_input_device().ok_or_else(|| AppError::msg("找不到麦克风。"))?;
                let cfg = dev.default_input_config().map_err(|e| AppError::msg(format!("读取麦克风失败：{e}")))?;
                (dev, cfg)
            } else {
                let dev = host.default_output_device().ok_or_else(|| AppError::msg("找不到正在播放声音的设备。"))?;
                let cfg = dev.default_output_config().map_err(|e| AppError::msg(format!("读取声音设备失败：{e}")))?;
                (dev, cfg)
            };
            let (ch, rate) = (cfg.channels() as usize, cfg.sample_rate().0);
            let (tx, rx) = mpsc::channel::<Vec<f32>>();
            let err = |e| log::warn!("声音采集出错：{e}");
            let stream = match cfg.sample_format() {
                cpal::SampleFormat::F32 => dev.build_input_stream(&cfg.clone().into(), move |d: &[f32], _| drop(tx.send(mono16k(d, ch, rate))), err, None),
                cpal::SampleFormat::I16 => dev.build_input_stream(
                    &cfg.clone().into(),
                    move |d: &[i16], _| {
                        let f: Vec<f32> = d.iter().map(|x| f32::from(*x) / 32768.0).collect();
                        drop(tx.send(mono16k(&f, ch, rate)))
                    },
                    err,
                    None,
                ),
                cpal::SampleFormat::I32 => dev.build_input_stream(
                    &cfg.clone().into(),
                    move |d: &[i32], _| {
                        let f: Vec<f32> = d.iter().map(|x| (*x as f64 / 2_147_483_648.0) as f32).collect();
                        drop(tx.send(mono16k(&f, ch, rate)))
                    },
                    err,
                    None,
                ),
                cpal::SampleFormat::U16 => dev.build_input_stream(
                    &cfg.clone().into(),
                    move |d: &[u16], _| {
                        let f: Vec<f32> = d.iter().map(|x| (f32::from(*x) - 32768.0) / 32768.0).collect();
                        drop(tx.send(mono16k(&f, ch, rate)))
                    },
                    err,
                    None,
                ),
                other => return Err(AppError::msg(format!("不支持的声音格式：{other:?}"))),
            }
            .map_err(|e| AppError::msg(format!("无法抓取声音：{e}")))?;
            stream.play().map_err(|e| AppError::msg(format!("无法开始抓取声音：{e}")))?;
            if switched {
                crate::livetr::emit_state(app, if mic { "已切换到麦克风" } else { "已切换到电脑正在播放的声音" });
            }
            let out = run_loop(app, st, stop, &rx);
            drop(stream);
            if out.is_ok() && !stop.load(Ordering::Relaxed) && SOURCE_SWITCH.swap(false, Ordering::Relaxed) {
                switched = true;
                continue;
            }
            return out;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(secs: f32, amp: f32) -> Vec<f32> {
        (0..(secs * RATE as f32) as usize).map(|i| (i as f32 * 0.3).sin() * amp).collect()
    }

    #[test]
    fn resample_halves_and_downmixes() {
        let st: Vec<f32> = (0..96_000).map(|i| if i % 2 == 0 { 1.0 } else { 0.0 }).collect(); // 48k 双声道，1 秒
        let m = mono16k(&st, 2, 48_000);
        assert!((m.len() as i32 - 16_000).abs() <= 1);
        assert!(m.iter().all(|x| (*x - 0.5).abs() < 1e-5));
    }

    #[test]
    fn segments_a_sentence_between_silences() {
        let mut s = Segmenter::default();
        let mut audio = vec![0.0; RATE as usize];
        audio.extend(tone(1.5, 0.3));
        audio.extend(vec![0.0; RATE as usize]);
        let out = s.push(&audio);
        assert_eq!(out.len(), 1);
        let secs = out[0].len() as f32 / RATE as f32;
        assert!((1.4..2.4).contains(&secs), "len {secs}");
    }

    #[test]
    fn ignores_short_blips_and_cuts_long_speech() {
        let mut s = Segmenter::default();
        let mut a = tone(0.12, 0.3);
        a.extend(vec![0.0; RATE as usize]);
        assert!(s.push(&a).is_empty());
        let mut s = Segmenter::default();
        let long = tone(30.0, 0.3);
        let out = s.push(&long);
        assert!(out.len() >= 2, "{}", out.len());
        assert!(out.iter().all(|x| x.len() <= 12 * RATE as usize + FRAME));
    }

    #[test]
    fn wav_has_a_valid_header() {
        let w = wav_bytes(&[0.0, 1.0, -1.0]);
        assert_eq!(&w[..4], b"RIFF");
        assert_eq!(w.len(), 44 + 6);
        assert_eq!(i16::from_le_bytes([w[46], w[47]]), 32767);
    }

    #[test]
    fn clean_drops_noise_words() {
        assert_eq!(clean(" ， "), "");
        assert_eq!(clean("嗯"), "");
        assert_eq!(clean(" Hello there "), "Hello there");
    }

    #[test]
    fn soft_cuts_long_speech_at_brief_pause() {
        let mut s = Segmenter::default();
        let mut audio = tone(4.0, 0.3);
        audio.extend(vec![0.0; (0.16 * RATE as f32) as usize]); // 160ms 短停顿（< end_quiet 但 >= soft_quiet）
        audio.extend(tone(1.0, 0.3));
        let out = s.push(&audio);
        assert_eq!(out.len(), 1, "应在 3.6s 后的短停顿处软切出一句");
        let secs = out[0].len() as f32 / RATE as f32;
        assert!((3.5..4.5).contains(&secs), "soft cut len {secs}");
    }
}
