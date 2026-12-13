//! 统一本地开源语音识别（ASR）模型生命周期管理与推理路由。
//!
//! 基于 `sherpa-onnx` 统一运行库 + 共享 `silero_vad.onnx` 驱动：
//! - FunASR SenseVoice-Small（中/英/日/韩/粤极速自带标点）
//! - Qwen3-ASR 0.6B INT8（阿里千问语音大模型轻量版，中英混说与方言强项）
//! - Qwen3-ASR 1.7B INT8（阿里千问语音大模型高精度版）
//! - NVIDIA Parakeet TDT 0.6B v3 INT8（非自回归 TDT，英/欧 25 语种速度与精度王者）
//!
//! 全部模型支持：下载 / 检查更新 / 更新 / 手动加载本地文件或目录 / 删除。

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;

use crate::error::{AppError, AppResult};
use crate::subtitle::Cue;
use crate::AppState;

type St<'a> = State<'a, Arc<AppState>>;

const RUNTIME_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.20/sherpa-onnx-v1.12.20-win-x64-shared.tar.bz2";
const VAD_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx";
const VER_FILE: &str = ".version";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arch {
    SenseVoice,
    Qwen3Asr,
    ParakeetTdt,
}

pub struct AsrModelDef {
    pub id: &'static str,
    pub name: &'static str,
    pub arch: Arch,
    pub version: &'static str,
    pub approx_size: &'static str,
    pub url: &'static str,
    pub desc: &'static str,
    pub combo_hint: &'static str,
}

pub const ASR_MODELS: &[AsrModelDef] = &[
    AsrModelDef {
        id: "sensevoice",
        name: "FunASR SenseVoice-Small (INT8)",
        arch: Arch::SenseVoice,
        version: "2024.07",
        approx_size: "约 170 MB",
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2",
        desc: "阿里 FunASR 开源，支持中 / 英 / 日 / 韩 / 粤，CPU 速度远超 Whisper 且自带标点。",
        combo_hint: "组合建议：Silero VAD + SenseVoice-Small 是中文视频与实时屏幕语音翻译的首选。",
    },
    AsrModelDef {
        id: "qwen3_asr_0_6b",
        name: "Qwen3-ASR 0.6B (INT8)",
        arch: Arch::Qwen3Asr,
        version: "2026.03",
        approx_size: "约 680 MB",
        url: "https://huggingface.co/thieunv-asilla/sherpa-onnx-qwen3-asr-0.6B-int8/resolve/main/sherpa-onnx-qwen3-asr-0.6B-int8.tar.bz2",
        desc: "阿里千问新一代语音大模型轻量版，中英混说、口音与方言识别能力显著优于传统模型。",
        combo_hint: "组合建议：Silero VAD + Qwen3-ASR 0.6B，适合日常高精度中英听写与播客转写；支持手动加载本地目录。",
    },
    AsrModelDef {
        id: "qwen3_asr_1_7b",
        name: "Qwen3-ASR 1.7B (INT8)",
        arch: Arch::Qwen3Asr,
        version: "2026.03",
        approx_size: "约 1.7 GB",
        url: "https://huggingface.co/chinayin/sherpa-onnx-qwen3-asr-1.7B-int8/resolve/main/sherpa-onnx-qwen3-asr-1.7B-int8.tar.bz2",
        desc: "千问语音大模型旗舰高精度版，专攻复杂口音、专业术语、多语种与高噪声场景。",
        combo_hint: "组合建议：内存 ≥8 GB 或独显环境优先选用；离线下载后可直接点“加载目录”导入。",
    },
    AsrModelDef {
        id: "parakeet_tdt_0_6b_v3",
        name: "NVIDIA Parakeet TDT 0.6B v3 (INT8)",
        arch: Arch::ParakeetTdt,
        version: "3.0",
        approx_size: "约 640 MB",
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
        desc: "NVIDIA 非自回归 TDT 架构，支持英语及 25 种欧洲语言，极低延迟与业界顶尖准确率。",
        combo_hint: "组合建议：英文课程、欧美播客与多语种欧洲视频的最佳本地搭档（搭配 Silero VAD）。",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrModelInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub installed_version: String,
    pub installed: bool,
    pub runtime_ready: bool,
    pub has_update: bool,
    pub size: u64,
    pub approx_size: String,
    pub desc: String,
    pub combo_hint: String,
    pub path: String,
}

pub fn is_sherpa_model_id(id: &str) -> bool {
    ASR_MODELS.iter().any(|m| m.id == id)
}

pub fn def_of(id: &str) -> Option<&'static AsrModelDef> {
    ASR_MODELS.iter().find(|m| m.id == id)
}

pub fn model_dir(data_dir: &Path, id: &str) -> PathBuf {
    if id == "sensevoice" {
        crate::ml::sensevoice::dir_of(data_dir)
    } else {
        data_dir.join("asr_models").join(id)
    }
}

fn vad_path(data_dir: &Path) -> PathBuf {
    crate::ml::sensevoice::dir_of(data_dir).join("silero_vad.onnx")
}

fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(p) else { return 0 };
    let mut sum = 0u64;
    for e in rd.flatten() {
        let path = e.path();
        if path.is_dir() {
            // sensevoice 目录下的 runtime 子目录不重复计入模型体积
            if path.file_name().and_then(|s| s.to_str()) == Some("runtime") {
                continue;
            }
            sum += dir_size(&path);
        } else if let Ok(m) = e.metadata() {
            sum += m.len();
        }
    }
    sum
}

fn find_file_in(dir: &Path, names: &[&str]) -> Option<PathBuf> {
    for n in names {
        let p = dir.join(n);
        if p.is_file() {
            return Some(p);
        }
    }
    // 兼容解压带一层子目录的情况
    let rd = std::fs::read_dir(dir).ok()?;
    for e in rd.flatten() {
        let sub = e.path();
        if sub.is_dir() && sub.file_name().and_then(|s| s.to_str()) != Some("runtime") {
            for n in names {
                let p = sub.join(n);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn find_tokenizer_dir(dir: &Path) -> Option<PathBuf> {
    if dir.join("tokenizer").is_dir() {
        return Some(dir.join("tokenizer"));
    }
    if dir.join("vocab.json").is_file() || dir.join("tokenizer.json").is_file() {
        return Some(dir.to_path_buf());
    }
    let rd = std::fs::read_dir(dir).ok()?;
    for e in rd.flatten() {
        let sub = e.path();
        if sub.is_dir() && sub.join("tokenizer").is_dir() {
            return Some(sub.join("tokenizer"));
        }
    }
    None
}

/// 检查指定模型文件是否齐全（不含运行库）。
pub fn model_files_ready(data_dir: &Path, id: &str) -> bool {
    let Some(def) = def_of(id) else { return false };
    let dir = model_dir(data_dir, id);
    if !dir.is_dir() {
        return false;
    }
    match def.arch {
        Arch::SenseVoice => find_file_in(&dir, &["model.int8.onnx", "model.onnx"]).is_some() && find_file_in(&dir, &["tokens.txt"]).is_some(),
        Arch::Qwen3Asr => {
            find_file_in(&dir, &["conv_frontend.onnx"]).is_some()
                && find_file_in(&dir, &["encoder.int8.onnx", "encoder.onnx"]).is_some()
                && find_file_in(&dir, &["decoder.int8.onnx", "decoder.onnx"]).is_some()
                && find_tokenizer_dir(&dir).is_some()
        }
        Arch::ParakeetTdt => {
            find_file_in(&dir, &["encoder.int8.onnx", "encoder.onnx"]).is_some()
                && find_file_in(&dir, &["decoder.int8.onnx", "decoder.onnx"]).is_some()
                && find_file_in(&dir, &["joiner.int8.onnx", "joiner.onnx"]).is_some()
                && find_file_in(&dir, &["tokens.txt"]).is_some()
        }
    }
}

/// 返回指定模型（或自动挑选已装好的第一个 sherpa-onnx 模型）的 ID。
pub fn find_ready_model(data_dir: &Path, preferred: &str) -> Option<&'static str> {
    let bin_ok = crate::ml::sensevoice::find_bin(data_dir).is_some();
    let vad_ok = vad_path(data_dir).is_file();
    if !bin_ok || !vad_ok {
        return None;
    }
    if let Some(def) = def_of(preferred) {
        if model_files_ready(data_dir, def.id) {
            return Some(def.id);
        }
    }
    for def in ASR_MODELS {
        if model_files_ready(data_dir, def.id) {
            return Some(def.id);
        }
    }
    None
}

fn append_model_args(data_dir: &Path, id: &str, lang: &str, args: &mut Vec<String>) -> AppResult<()> {
    let def = def_of(id).ok_or_else(|| AppError::invalid(format!("未知本地 ASR 模型：{id}")))?;
    let dir = model_dir(data_dir, id);
    match def.arch {
        Arch::SenseVoice => {
            let m = find_file_in(&dir, &["model.int8.onnx", "model.onnx"]).ok_or_else(|| AppError::invalid("缺少 SenseVoice 模型文件"))?;
            let t = find_file_in(&dir, &["tokens.txt"]).ok_or_else(|| AppError::invalid("缺少 SenseVoice tokens.txt"))?;
            args.push(format!("--sense-voice-model={}", m.display()));
            args.push(format!("--tokens={}", t.display()));
            args.push("--sense-voice-use-itn=true".into());
            args.push(format!("--sense-voice-language={}", crate::ml::sensevoice::lang_arg(lang)));
        }
        Arch::Qwen3Asr => {
            let conv = find_file_in(&dir, &["conv_frontend.onnx"]).ok_or_else(|| AppError::invalid("缺少 Qwen3-ASR conv_frontend.onnx"))?;
            let enc = find_file_in(&dir, &["encoder.int8.onnx", "encoder.onnx"]).ok_or_else(|| AppError::invalid("缺少 Qwen3-ASR encoder.onnx"))?;
            let dec = find_file_in(&dir, &["decoder.int8.onnx", "decoder.onnx"]).ok_or_else(|| AppError::invalid("缺少 Qwen3-ASR decoder.onnx"))?;
            let tok = find_tokenizer_dir(&dir).ok_or_else(|| AppError::invalid("缺少 Qwen3-ASR tokenizer 目录"))?;
            args.push(format!("--qwen3-asr-conv-frontend={}", conv.display()));
            args.push(format!("--qwen3-asr-encoder={}", enc.display()));
            args.push(format!("--qwen3-asr-decoder={}", dec.display()));
            args.push(format!("--qwen3-asr-tokenizer={}", tok.display()));
            args.push("--qwen3-asr-max-total-len=1024".into());
        }
        Arch::ParakeetTdt => {
            let enc = find_file_in(&dir, &["encoder.int8.onnx", "encoder.onnx"]).ok_or_else(|| AppError::invalid("缺少 Parakeet encoder.onnx"))?;
            let dec = find_file_in(&dir, &["decoder.int8.onnx", "decoder.onnx"]).ok_or_else(|| AppError::invalid("缺少 Parakeet decoder.onnx"))?;
            let join = find_file_in(&dir, &["joiner.int8.onnx", "joiner.onnx"]).ok_or_else(|| AppError::invalid("缺少 Parakeet joiner.onnx"))?;
            let tok = find_file_in(&dir, &["tokens.txt"]).ok_or_else(|| AppError::invalid("缺少 Parakeet tokens.txt"))?;
            args.push("--model-type=nemo_transducer".into());
            args.push(format!("--encoder={}", enc.display()));
            args.push(format!("--decoder={}", dec.display()));
            args.push(format!("--joiner={}", join.display()));
            args.push(format!("--tokens={}", tok.display()));
        }
    }
    Ok(())
}

pub fn build_cli_args(data_dir: &Path, id: &str, wav: &Path, lang: &str, threads: usize) -> AppResult<(PathBuf, Vec<String>)> {
    let _ = def_of(id).ok_or_else(|| AppError::invalid(format!("未知本地 ASR 模型：{id}")))?;
    let bin =
        crate::ml::sensevoice::find_bin(data_dir).ok_or_else(|| AppError::invalid("未找到 sherpa-onnx 运行库，请在「设置 → AI → 语音转文字」中下载安装。"))?;
    let vad = vad_path(data_dir);
    if !vad.is_file() {
        return Err(AppError::invalid("缺少 Silero VAD 模型，请在「设置 → AI → 语音转文字」中重新下载模型。"));
    }
    let mut args = vec![
        format!("--silero-vad-model={}", vad.display()),
        "--silero-vad-threshold=0.5".into(),
        "--silero-vad-min-silence-duration=0.35".into(),
        "--silero-vad-min-speech-duration=0.25".into(),
        "--silero-vad-max-speech-duration=10".into(),
        format!("--num-threads={}", threads.max(1)),
    ];
    append_model_args(data_dir, id, lang, &mut args)?;
    args.push(wav.to_string_lossy().into_owned());
    Ok((bin, args))
}

/// 构造不带 VAD 的 `sherpa-onnx-offline` 参数：用于已由实时分句切好的短语音，跳过二次加载与执行 Silero VAD。
pub fn build_offline_cli_args(data_dir: &Path, id: &str, wav: &Path, lang: &str, threads: usize) -> AppResult<Option<(PathBuf, Vec<String>)>> {
    let Some(bin) = crate::ml::sensevoice::find_offline_bin(data_dir) else {
        return Ok(None);
    };
    let mut args = vec![format!("--num-threads={}", threads.max(1))];
    append_model_args(data_dir, id, lang, &mut args)?;
    args.push(wav.to_string_lossy().into_owned());
    Ok(Some((bin, args)))
}

/// 解析 `sherpa-onnx-offline` 输出中的 JSON 行（`{"text": "...", ...}`）。
pub fn parse_offline_text(output: &str) -> String {
    let mut parts = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
            if let Some(t) = v.get("text").and_then(|x| x.as_str()) {
                let clean = crate::ml::sensevoice::strip_tags(t);
                if !clean.is_empty() {
                    parts.push(clean);
                }
            }
        }
    }
    parts.join(" ")
}

async fn run_sherpa_cmd<F: Fn() -> bool>(bin: &Path, args: &[String], canceled: F) -> AppResult<String> {
    let mut cmd = tokio::process::Command::new(bin);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if let Some(dir) = bin.parent() {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let child = cmd.spawn().map_err(|e| AppError::msg(format!("无法启动本地语音识别程序：{e}")))?;
    let waiting = child.wait_with_output();
    tokio::pin!(waiting);
    let out = loop {
        tokio::select! {
            r = &mut waiting => break r.map_err(|e| AppError::msg(format!("等待识别进程失败：{e}")))?,
            () = tokio::time::sleep(std::time::Duration::from_millis(50)) => {
                if canceled() {
                    return Err(AppError::msg("canceled"));
                }
            }
        }
    };
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    if !out.status.success() {
        let tail = stderr.lines().rev().take(3).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" ");
        return Err(AppError::msg(format!("本机语音识别失败（退出码 {:?}）：{tail}", out.status.code())));
    }
    Ok(format!("{stdout}\n{stderr}"))
}

/// 统一执行本机 `sherpa-onnx` 推理并解析带时间戳的句子。
pub async fn recognize_sherpa<F: Fn() -> bool>(data_dir: &Path, id: &str, wav: &Path, lang: &str, canceled: F) -> AppResult<Vec<Cue>> {
    let threads = std::thread::available_parallelism().map(|n| n.get().min(6)).unwrap_or(2);
    let (bin, args) = build_cli_args(data_dir, id, wav, lang, threads)?;
    let combined = run_sherpa_cmd(&bin, &args, canceled).await?;
    Ok(crate::ml::sensevoice::parse_segments(&combined))
}

/// 单句实时语音快速识别：优先调用不带 VAD 的 `sherpa-onnx-offline`（跳过二次 VAD 显著降延迟），
/// 不可用时回退到 `sherpa-onnx-vad-with-offline-asr`。
pub async fn recognize_sherpa_utterance<F: Fn() -> bool>(data_dir: &Path, id: &str, wav: &Path, lang: &str, canceled: F) -> AppResult<String> {
    let threads = std::thread::available_parallelism().map(|n| n.get().min(6)).unwrap_or(2);
    if let Some((bin, args)) = build_offline_cli_args(data_dir, id, wav, lang, threads)? {
        let combined = run_sherpa_cmd(&bin, &args, canceled).await?;
        return Ok(parse_offline_text(&combined));
    }
    let cues = recognize_sherpa(data_dir, id, wav, lang, canceled).await?;
    Ok(cues.iter().flat_map(|c| c.lines.iter()).map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" "))
}

fn read_ver(dir: &Path) -> String {
    std::fs::read_to_string(dir.join(VER_FILE)).map(|s| s.trim().to_string()).unwrap_or_default()
}

pub fn list_models(data_dir: &Path) -> Vec<AsrModelInfo> {
    let runtime_ready = crate::ml::sensevoice::find_bin(data_dir).is_some() && vad_path(data_dir).is_file();
    ASR_MODELS
        .iter()
        .map(|d| {
            let dir = model_dir(data_dir, d.id);
            let installed = model_files_ready(data_dir, d.id);
            let installed_version = if installed {
                let v = read_ver(&dir);
                if v.is_empty() {
                    d.version.to_string()
                } else {
                    v
                }
            } else {
                String::new()
            };
            let has_update = installed && installed_version != d.version;
            AsrModelInfo {
                id: d.id.into(),
                name: d.name.into(),
                version: d.version.into(),
                installed_version,
                installed,
                runtime_ready,
                has_update,
                size: if installed { dir_size(&dir) } else { 0 },
                approx_size: d.approx_size.into(),
                desc: d.desc.into(),
                combo_hint: d.combo_hint.into(),
                path: dir.to_string_lossy().into_owned(),
            }
        })
        .collect()
}

#[tauri::command]
pub fn asr_models_list(state: St<'_>) -> Vec<AsrModelInfo> {
    list_models(&state.data_dir)
}

#[tauri::command]
pub fn asr_model_check_updates(state: St<'_>) -> Vec<AsrModelInfo> {
    list_models(&state.data_dir)
}

async fn download_file(app: &AppHandle, client: &reqwest::Client, url: &str, dest: &Path, id: &str) -> AppResult<()> {
    if let Some(p) = dest.parent() {
        std::fs::create_dir_all(p).map_err(|e| AppError::msg(format!("创建目录失败：{e}")))?;
    }
    let tmp = dest.with_extension("part");
    let resp = client.get(url).send().await.map_err(|e| AppError::msg(format!("下载失败：{e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::msg(format!("下载返回 HTTP {}：{url}", resp.status())));
    }
    let total = resp.content_length().unwrap_or(0);
    let mut got = 0u64;
    let mut f = tokio::fs::File::create(&tmp).await.map_err(|e| AppError::msg(format!("写入临时文件失败：{e}")))?;
    let mut stream = resp.bytes_stream();
    let mut last = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        let c = chunk.map_err(|e| AppError::msg(format!("读取下载流失败：{e}")))?;
        f.write_all(&c).await.map_err(|e| AppError::msg(format!("写入磁盘失败：{e}")))?;
        got += c.len() as u64;
        if last.elapsed() >= std::time::Duration::from_millis(120) {
            last = std::time::Instant::now();
            let _ = app.emit(crate::ml::store::EVT_ML, serde_json::json!({ "id": id, "got": got, "total": total }));
        }
    }
    f.flush().await.map_err(|e| AppError::msg(format!("刷新文件失败：{e}")))?;
    drop(f);
    let _ = std::fs::rename(&tmp, dest).or_else(|_| {
        std::fs::copy(&tmp, dest)?;
        std::fs::remove_file(&tmp)
    });
    let _ = app.emit(crate::ml::store::EVT_ML, serde_json::json!({ "id": id, "got": total.max(got), "total": total.max(got) }));
    Ok(())
}

fn extract_tar_bz2(archive: &Path, dest: &Path) -> AppResult<()> {
    std::fs::create_dir_all(dest).map_err(|e| AppError::msg(format!("创建解压目录失败：{e}")))?;
    let file = std::fs::File::open(archive).map_err(|e| AppError::msg(format!("打开压缩包失败：{e}")))?;
    let dec = bzip2::read::BzDecoder::new(file);
    let mut ar = tar::Archive::new(dec);
    for entry in ar.entries().map_err(|e| AppError::msg(format!("读取压缩包失败：{e}")))? {
        let mut entry = entry.map_err(|e| AppError::msg(format!("读取条目失败：{e}")))?;
        let rel = entry.path().map_err(|e| AppError::msg(format!("无效路径：{e}")))?.into_owned();
        // 去掉最外层包裹目录，避免嵌套过深
        let stripped: PathBuf = rel.components().skip(1).collect();
        let target = if stripped.as_os_str().is_empty() { dest.join(&rel) } else { dest.join(&stripped) };
        if target.to_string_lossy().contains("..") {
            continue;
        }
        if entry.header().entry_type().is_dir() {
            let _ = std::fs::create_dir_all(&target);
            continue;
        }
        if let Some(p) = target.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        let mut buf = Vec::new();
        if entry.read_to_end(&mut buf).is_ok() {
            let _ = std::fs::write(&target, &buf);
        }
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> AppResult<()> {
    std::fs::create_dir_all(dst).map_err(|e| AppError::msg(format!("创建目录失败：{e}")))?;
    for entry in std::fs::read_dir(src).map_err(|e| AppError::msg(format!("读取目录失败：{e}")))? {
        let entry = entry.map_err(|e| AppError::msg(format!("读取条目失败：{e}")))?;
        let s = entry.path();
        let d = dst.join(entry.file_name());
        if s.is_dir() {
            copy_dir_recursive(&s, &d)?;
        } else {
            std::fs::copy(&s, &d).map_err(|e| AppError::msg(format!("复制文件失败：{e}")))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn asr_model_download(app: AppHandle, state: St<'_>, id: String) -> AppResult<Vec<AsrModelInfo>> {
    let def = def_of(&id).ok_or_else(|| AppError::invalid(format!("未知本地 ASR 模型：{id}")))?;
    let client = &state.dl_client;
    let sv_dir = crate::ml::sensevoice::dir_of(&state.data_dir);
    std::fs::create_dir_all(&sv_dir).map_err(|e| AppError::msg(format!("创建目录失败：{e}")))?;

    // 1. 补齐共享 sherpa-onnx 运行库（Windows x64 自动下载）
    if crate::ml::sensevoice::find_bin(&state.data_dir).is_none() && cfg!(all(windows, target_arch = "x86_64")) {
        let tmp_rt = sv_dir.join("runtime.tar.bz2");
        download_file(&app, client, RUNTIME_URL, &tmp_rt, &id).await?;
        let rt_dir = sv_dir.join("runtime");
        extract_tar_bz2(&tmp_rt, &rt_dir)?;
        // 把 bin/ 下的可执行文件和 DLL 提平到 runtime/
        let bin_sub = rt_dir.join("bin");
        if bin_sub.is_dir() {
            let _ = copy_dir_recursive(&bin_sub, &rt_dir);
        }
        let _ = std::fs::remove_file(&tmp_rt);
    }

    // 2. 补齐共享 Silero VAD 模型
    let vad = vad_path(&state.data_dir);
    if !vad.is_file() {
        download_file(&app, client, VAD_URL, &vad, &id).await?;
    }

    // 3. 下载并解压目标模型
    let dest = model_dir(&state.data_dir, def.id);
    std::fs::create_dir_all(&dest).map_err(|e| AppError::msg(format!("创建模型目录失败：{e}")))?;
    let archive = dest.join("model.tar.bz2");
    download_file(&app, client, def.url, &archive, &id).await?;
    extract_tar_bz2(&archive, &dest)?;
    let _ = std::fs::remove_file(&archive);
    let _ = std::fs::write(dest.join(VER_FILE), def.version);
    Ok(list_models(&state.data_dir))
}

#[tauri::command]
pub async fn asr_model_load(state: St<'_>, id: String, path: String) -> AppResult<Vec<AsrModelInfo>> {
    let def = def_of(&id).ok_or_else(|| AppError::invalid(format!("未知本地 ASR 模型：{id}")))?;
    let src = PathBuf::from(path.trim());
    if !src.exists() {
        return Err(AppError::invalid("选择的本地文件或目录不存在。"));
    }
    let dest = model_dir(&state.data_dir, def.id);
    std::fs::create_dir_all(&dest).map_err(|e| AppError::msg(format!("创建模型目录失败：{e}")))?;
    if src.is_dir() {
        copy_dir_recursive(&src, &dest)?;
    } else if src.extension().and_then(|s| s.to_str()) == Some("bz2") {
        extract_tar_bz2(&src, &dest)?;
    } else {
        let name = src.file_name().ok_or_else(|| AppError::invalid("无效的文件名"))?;
        std::fs::copy(&src, dest.join(name)).map_err(|e| AppError::msg(format!("复制模型文件失败：{e}")))?;
    }
    let _ = std::fs::write(dest.join(VER_FILE), def.version);
    Ok(list_models(&state.data_dir))
}

#[tauri::command]
pub fn asr_model_delete(state: St<'_>, id: String) -> AppResult<Vec<AsrModelInfo>> {
    let def = def_of(&id).ok_or_else(|| AppError::invalid(format!("未知本地 ASR 模型：{id}")))?;
    let dir = model_dir(&state.data_dir, def.id);
    if def.id == "sensevoice" {
        // 保留 runtime 和 silero_vad.onnx 给其他 sherpa-onnx 模型共用
        for f in ["model.int8.onnx", "model.onnx", "tokens.txt", VER_FILE] {
            let _ = std::fs::remove_file(dir.join(f));
        }
    } else if dir.is_dir() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    Ok(list_models(&state.data_dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_contains_expected_models() {
        assert!(is_sherpa_model_id("sensevoice"));
        assert!(is_sherpa_model_id("qwen3_asr_0_6b"));
        assert!(is_sherpa_model_id("qwen3_asr_1_7b"));
        assert!(is_sherpa_model_id("parakeet_tdt_0_6b_v3"));
        assert!(!is_sherpa_model_id("whisper_base"));
    }

    #[test]
    fn list_models_reports_all_four_models() {
        let tmp = std::env::temp_dir().join(format!("cc_asr_test_{}", std::process::id()));
        let list = list_models(&tmp);
        assert_eq!(list.len(), 4);
        assert!(list.iter().all(|m| !m.installed));
    }

    #[test]
    fn parses_offline_json_output_and_strips_tags() {
        let out = "Creating recognizer...\nlive_audio_1.wav\n{\"lang\":\"<|zh|>\",\"text\":\"<|zh|><|NEUTRAL|>你好，世界！\",\"timestamps\":[]}\n----\nElapsed seconds: 0.12\n";
        assert_eq!(parse_offline_text(out), "你好，世界！");
    }
}
