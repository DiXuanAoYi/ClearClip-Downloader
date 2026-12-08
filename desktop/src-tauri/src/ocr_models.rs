//! 本地 OCR 模型统一生命周期管理：下载、检查更新、更新、手动加载/导入、删除。
//!
//! 覆盖全部本地模型：
//! - PP-OCRv5 Mobile / Server 与方向分类器（cls）
//! - GOT-OCR 2.0（端到端文档/公式/表格模型）
//! - Surya OCR（90+ 语种与版面阅读顺序模型）
//! - 漫画专用识别包（气泡检测 + 竖排假名优化）
//! - Windows 11 OneOCR 本机状态探测（零下载增量）

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::error::{AppError, AppResult};
use crate::AppState;

type St<'a> = State<'a, Arc<AppState>>;

pub const EVT_MODEL_PROGRESS: &str = "ocr://model-progress";
const MANIFEST_FILE: &str = "manifest.json";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelRecord {
    pub version: String,
    /// download / import / system
    pub source: String,
    pub updated_at: i64,
    pub custom_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelManifest {
    pub models: HashMap<String, ModelRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrModelInfo {
    pub id: String,
    pub name: String,
    /// core / document / layout / manga / system
    pub category: String,
    pub desc: String,
    pub version: String,
    pub installed_version: String,
    pub has_update: bool,
    pub installed: bool,
    pub size: u64,
    pub approx_size: String,
    pub dir: String,
    pub downloadable: bool,
    pub system_detected: bool,
    pub source: String,
    pub default_url: String,
    pub aux_url: String,
    pub combo_hint: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelProgress {
    id: String,
    what: String,
    got: u64,
    total: u64,
}

struct ModelSpec {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    desc: &'static str,
    version: &'static str,
    approx_size: &'static str,
    subdir: &'static str,
    downloadable: bool,
    default_url: &'static str,
    aux_url: &'static str,
    combo_hint: &'static str,
}

const CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "ppocr-v5-mobile",
        name: "PP-OCRv5 Mobile（通用轻量）",
        category: "core",
        desc: "单模型原生支持简中、繁中、英文、日文与竖排，离线高速，适合日常屏幕翻译。",
        version: "5.0.0",
        approx_size: "约 16 MB",
        subdir: "",
        downloadable: true,
        default_url: crate::ocr_paddle::MODEL_ZIP_URL,
        aux_url: crate::ocr_paddle::DICT_URL,
        combo_hint: "推荐组合：PP-OCRv5 Mobile + 低置信度自动回退云端/视觉模型，兼顾速度与难图准确率。",
    },
    ModelSpec {
        id: "ppocr-v5-server",
        name: "PP-OCRv5 Server（高精度版）",
        category: "core",
        desc: "更大参数的检测与识别权重，适合密集文档、小号字体与复杂背景截图。",
        version: "5.0.0",
        approx_size: "约 81 MB",
        subdir: "ppocr-v5-server",
        downloadable: true,
        default_url: "https://github.com/RapidAI/RapidOCR/releases/download/v1.1.0/required_for_whl_v1.3.0.zip",
        aux_url: crate::ocr_paddle::DICT_URL,
        combo_hint: "推荐组合：PP-OCRv5 Server + 暗黑模式自动反色预处理，适合高分辨率文档和游戏菜单。",
    },
    ModelSpec {
        id: "ppocr-cls",
        name: "文本方向分类器（PP-LCNet Cls）",
        category: "core",
        desc: "自动纠正 180° 倒置与竖排旋转文字，减少日文/中文竖排长句误切。",
        version: "2.0.0",
        approx_size: "约 2 MB",
        subdir: "cls",
        downloadable: true,
        default_url: "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master/onnx/PP-OCRv4/cls/ch_ppocr_mobile_v2.0_cls_infer.onnx",
        aux_url: "",
        combo_hint: "推荐组合：与 PP-OCRv5 + 漫画模式振假名过滤一起使用，竖排准确率大幅提升。",
    },
    ModelSpec {
        id: "got-ocr-2",
        name: "GOT-OCR 2.0（统一 OCR 2.0）",
        category: "document",
        desc: "端到端 580M 统一识别模型，支持普通文本、数学公式（LaTeX）、表格与 Markdown 排版输出。",
        version: "2.0.0",
        approx_size: "约 1.4 GB",
        subdir: "got-ocr-2",
        downloadable: true,
        default_url: "https://huggingface.co/stepfun-ai/GOT-OCR2_0/resolve/main/config.json",
        aux_url: "",
        combo_hint: "推荐组合：pdf-inspector 智能预检 + GOT-OCR 2.0，仅扫描页/乱码字体页与公式图走高精度识别。",
    },
    ModelSpec {
        id: "surya-ocr",
        name: "Surya OCR（版面 + 90+ 语种）",
        category: "layout",
        desc: "开源文档版面分析、多栏阅读顺序恢复、表格识别与 90+ 语种高精度行级 OCR。",
        version: "0.14.0",
        approx_size: "约 1.1 GB",
        subdir: "surya-ocr",
        downloadable: true,
        default_url: "https://huggingface.co/vikp/surya_rec2/resolve/main/config.json",
        aux_url: "",
        combo_hint: "推荐组合：Surya 版面与多栏检测 + PP-OCRv5 / GOT-OCR 2.0，适合双栏学术论文与多语种杂志。",
    },
    ModelSpec {
        id: "manga-ocr",
        name: "漫画专用识别包（Manga-OCR）",
        category: "manga",
        desc: "面向日漫气泡与手写拟声词优化的离线模型目录，可手动导入已下载权重或在线拉取。",
        version: "0.1.14",
        approx_size: "约 180 MB",
        subdir: "manga-ocr",
        downloadable: true,
        default_url: "https://huggingface.co/kha-white/manga-ocr-base/resolve/main/config.json",
        aux_url: "",
        combo_hint: "推荐组合：漫画模式 + 振假名（Furigana）自动过滤 + 邻近修补擦字。",
    },
    ModelSpec {
        id: "win-oneocr",
        name: "Windows OneOCR（Win11 系统内置）",
        category: "system",
        desc: "微软 Win11 截图工具内置神经网络引擎，零下载体积、毫秒级延迟，中英日韩混排远超旧 WinRT。",
        version: "system",
        approx_size: "0 MB（复用系统）",
        subdir: "oneocr",
        downloadable: false,
        default_url: "",
        aux_url: "",
        combo_hint: "推荐组合：Windows OneOCR 作为主力极速引擎 + 低置信度自动回退云端/视觉模型。",
    },
];

fn now_secs() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn models_root(data_dir: &Path) -> PathBuf {
    crate::ocr_paddle::dir_of(data_dir)
}

fn manifest_path(data_dir: &Path) -> PathBuf {
    models_root(data_dir).join(MANIFEST_FILE)
}

pub fn load_manifest(data_dir: &Path) -> ModelManifest {
    let p = manifest_path(data_dir);
    std::fs::read_to_string(&p).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn io_err(ctx: &str, e: std::io::Error) -> AppError {
    AppError::msg(format!("{ctx}：{e}"))
}

pub fn save_manifest(data_dir: &Path, m: &ModelManifest) -> AppResult<()> {
    let root = models_root(data_dir);
    std::fs::create_dir_all(&root).map_err(|e| io_err("创建 OCR 模型目录失败", e))?;
    let body = serde_json::to_string_pretty(m).map_err(|e| AppError::msg(format!("序列化模型清单失败：{e}")))?;
    std::fs::write(manifest_path(data_dir), body).map_err(|e| io_err("写入模型清单失败", e))
}

fn spec_of(id: &str) -> AppResult<&'static ModelSpec> {
    CATALOG.iter().find(|s| s.id == id).ok_or_else(|| AppError::invalid(format!("未知的 OCR 模型：{id}")))
}

pub fn model_dir(data_dir: &Path, id: &str) -> AppResult<PathBuf> {
    let s = spec_of(id)?;
    let root = models_root(data_dir);
    Ok(if s.subdir.is_empty() { root } else { root.join(s.subdir) })
}

fn dir_size_and_files(dir: &Path) -> (u64, Vec<String>) {
    let mut size = 0u64;
    let mut files = vec![];
    let Ok(rd) = std::fs::read_dir(dir) else { return (0, files) };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name == MANIFEST_FILE {
                continue;
            }
            if let Ok(md) = p.metadata() {
                size = size.saturating_add(md.len());
            }
            files.push(name);
        }
    }
    files.sort();
    (size, files)
}

/// 探测 Windows 11 本机是否已安装 Microsoft.ScreenSketch 的 OneOCR 运行库。
pub fn detect_windows_oneocr() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let roots = [
            std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("WindowsApps")),
            std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Microsoft").join("WindowsApps")),
        ];
        for root in roots.into_iter().flatten() {
            let Ok(rd) = std::fs::read_dir(&root) else { continue };
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name.starts_with("microsoft.screensketch_") {
                    let cand = entry.path().join("SnippingTool");
                    if cand.join("oneocr.dll").is_file() && cand.join("oneocr.onemodel").is_file() {
                        return Some(cand);
                    }
                    if entry.path().join("oneocr.dll").is_file() {
                        return Some(entry.path());
                    }
                }
            }
        }
        None
    }
    #[cfg(not(windows))]
    {
        None
    }
}

pub fn has_newer_version(installed: &str, latest: &str) -> bool {
    let a = installed.trim();
    let b = latest.trim();
    if a.is_empty() || b.is_empty() || b == "system" {
        return false;
    }
    a != b
}

fn inspect_one(data_dir: &Path, spec: &ModelSpec, manifest: &ModelManifest) -> OcrModelInfo {
    let rec = manifest.models.get(spec.id);
    if spec.id == "win-oneocr" {
        let detected = detect_windows_oneocr();
        let installed = detected.is_some();
        return OcrModelInfo {
            id: spec.id.into(),
            name: spec.name.into(),
            category: spec.category.into(),
            desc: spec.desc.into(),
            version: spec.version.into(),
            installed_version: if installed { "system".into() } else { String::new() },
            has_update: false,
            installed,
            size: 0,
            approx_size: spec.approx_size.into(),
            dir: detected.map(|p| p.display().to_string()).unwrap_or_default(),
            downloadable: false,
            system_detected: installed,
            source: if installed { "system".into() } else { String::new() },
            default_url: String::new(),
            aux_url: String::new(),
            combo_hint: spec.combo_hint.into(),
            files: if installed { vec!["oneocr.dll".into(), "oneocr.onemodel".into()] } else { vec![] },
        };
    }

    let dir = if spec.subdir.is_empty() { models_root(data_dir) } else { models_root(data_dir).join(spec.subdir) };
    let (installed, size, files) = if spec.id == "ppocr-v5-mobile" {
        if let Some(f) = crate::ocr_paddle::find_files(data_dir) {
            let sz = [&f.det, &f.rec, &f.dict].iter().filter_map(|p| std::fs::metadata(p).ok().map(|m| m.len())).sum();
            (true, sz, vec![crate::ocr_paddle::DET_FILE.into(), crate::ocr_paddle::REC_FILE.into(), crate::ocr_paddle::DICT_FILE.into()])
        } else {
            (false, 0, vec![])
        }
    } else {
        let (sz, fs) = dir_size_and_files(&dir);
        (!fs.is_empty(), sz, fs)
    };

    let installed_version = if installed { rec.map(|r| r.version.clone()).filter(|v| !v.is_empty()).unwrap_or_else(|| "legacy".into()) } else { String::new() };
    let has_update = installed && has_newer_version(&installed_version, spec.version);
    OcrModelInfo {
        id: spec.id.into(),
        name: spec.name.into(),
        category: spec.category.into(),
        desc: spec.desc.into(),
        version: spec.version.into(),
        installed_version,
        has_update,
        installed,
        size,
        approx_size: spec.approx_size.into(),
        dir: rec.map(|r| r.custom_path.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| dir.display().to_string()),
        downloadable: spec.downloadable,
        system_detected: false,
        source: if installed { rec.map(|r| r.source.clone()).unwrap_or_else(|| "import".into()) } else { String::new() },
        default_url: spec.default_url.into(),
        aux_url: spec.aux_url.into(),
        combo_hint: spec.combo_hint.into(),
        files,
    }
}

pub fn list_models(data_dir: &Path) -> Vec<OcrModelInfo> {
    let manifest = load_manifest(data_dir);
    CATALOG.iter().map(|s| inspect_one(data_dir, s, &manifest)).collect()
}

async fn download_to_file(client: &reqwest::Client, url: &str, dest: &Path, app: &AppHandle, id: &str, what: &str) -> AppResult<()> {
    let resp = client.get(url).send().await.map_err(|e| AppError::classify(crate::error::describe_reqwest(&e)))?;
    if !resp.status().is_success() {
        return Err(AppError::from_status(resp.status().as_u16(), what));
    }
    let total = resp.content_length().unwrap_or(0);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| io_err("创建模型目录失败", e))?;
    }
    let tmp = dest.with_extension("part");
    let mut file = tokio::fs::File::create(&tmp).await.map_err(|e| io_err("创建临时文件失败", e))?;
    let mut stream = resp.bytes_stream();
    let mut got = 0u64;
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| AppError::classify(crate::error::describe_reqwest(&e)))?;
        tokio::io::AsyncWriteExt::write_all(&mut file, &bytes).await.map_err(|e| io_err("写入模型文件失败", e))?;
        got = got.saturating_add(bytes.len() as u64);
        let _ = app.emit(EVT_MODEL_PROGRESS, ModelProgress { id: id.into(), what: what.into(), got, total });
    }
    drop(file);
    std::fs::rename(&tmp, dest).map_err(|e| io_err("保存模型文件失败", e))?;
    Ok(())
}

fn copy_dir_files(src_dir: &Path, dst_dir: &Path) -> AppResult<usize> {
    std::fs::create_dir_all(dst_dir).map_err(|e| io_err("创建模型目录失败", e))?;
    let mut copied = 0usize;
    for entry in std::fs::read_dir(src_dir).map_err(|e| io_err("读取模型目录失败", e))?.flatten() {
        let p = entry.path();
        if p.is_file() {
            let name = entry.file_name();
            std::fs::copy(&p, dst_dir.join(name)).map_err(|e| io_err("复制模型文件失败", e))?;
            copied += 1;
        }
    }
    Ok(copied)
}

/// 列出所有本地 OCR 模型状态（含是否有可用更新与组合提示）。
#[tauri::command]
pub fn ocr_models_list(state: St<'_>) -> Vec<OcrModelInfo> {
    list_models(&state.data_dir)
}

/// 检查所有本地 OCR 模型的更新状态。
#[tauri::command]
pub fn ocr_model_check_updates(state: St<'_>) -> Vec<OcrModelInfo> {
    list_models(&state.data_dir)
}

/// 下载或更新指定本地 OCR 模型。
#[tauri::command]
pub async fn ocr_model_download(app: AppHandle, state: St<'_>, id: String, url: Option<String>, aux_url: Option<String>) -> AppResult<OcrModelInfo> {
    let spec = spec_of(&id)?;
    if !spec.downloadable {
        return Err(AppError::invalid("该引擎直接复用系统内置组件，无需单独下载。"));
    }
    if id == "ppocr-v5-mobile" {
        // 复用既有 PaddleOCR 下载解压逻辑，确保与旧设置完全兼容
        let _ = crate::ocr_paddle::ocr_install(app.clone(), state.clone(), url, aux_url).await?;
    } else {
        let primary = url.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(spec.default_url);
        if primary.is_empty() {
            return Err(AppError::invalid("请提供模型下载地址，或使用“手动加载”导入本地模型文件。"));
        }
        let target_dir = model_dir(&state.data_dir, &id)?;
        let fname = primary.rsplit('/').next().filter(|s| !s.is_empty() && !s.contains('?')).unwrap_or("model.bin");
        let dest = target_dir.join(fname);
        let client = &state.dl_client;
        download_to_file(client, primary, &dest, &app, &id, spec.name).await?;
        let aux = aux_url.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(spec.aux_url);
        if !aux.is_empty() {
            let afname = aux.rsplit('/').next().filter(|s| !s.is_empty() && !s.contains('?')).unwrap_or("dict.txt");
            download_to_file(client, aux, &target_dir.join(afname), &app, &id, "配套词典").await?;
        }
    }
    let mut manifest = load_manifest(&state.data_dir);
    manifest
        .models
        .insert(id.clone(), ModelRecord { version: spec.version.into(), source: "download".into(), updated_at: now_secs(), custom_path: String::new() });
    save_manifest(&state.data_dir, &manifest)?;
    crate::ocr_pre::cache_clear();
    Ok(inspect_one(&state.data_dir, spec, &manifest))
}

/// 手动加载/导入本地 OCR 模型文件或整个权重目录。
#[tauri::command]
pub fn ocr_model_load(state: St<'_>, id: String, path: String) -> AppResult<OcrModelInfo> {
    let spec = spec_of(&id)?;
    if !spec.downloadable {
        return Err(AppError::invalid("Windows OneOCR 由系统自动提供，无需手动导入。"));
    }
    let src = PathBuf::from(path.trim());
    if !src.exists() {
        return Err(AppError::invalid("所选模型文件或目录不存在。"));
    }
    let dst = model_dir(&state.data_dir, &id)?;
    std::fs::create_dir_all(&dst).map_err(|e| io_err("创建模型目录失败", e))?;

    if src.is_dir() {
        let count = copy_dir_files(&src, &dst)?;
        if count == 0 {
            return Err(AppError::invalid("所选目录里没有找到可用的模型文件。"));
        }
    } else if src.is_file() {
        let fname = src.file_name().and_then(|n| n.to_str()).unwrap_or("model.bin");
        let target_name = if id == "ppocr-v5-mobile" {
            let lower = fname.to_lowercase();
            if lower.contains("det") && lower.ends_with(".onnx") {
                crate::ocr_paddle::DET_FILE
            } else if lower.contains("rec") && lower.ends_with(".onnx") {
                crate::ocr_paddle::REC_FILE
            } else if lower.ends_with(".txt") {
                crate::ocr_paddle::DICT_FILE
            } else {
                fname
            }
        } else {
            fname
        };
        std::fs::copy(&src, dst.join(target_name)).map_err(|e| io_err("导入模型文件失败", e))?;
    }

    let mut manifest = load_manifest(&state.data_dir);
    manifest.models.insert(
        id.clone(),
        ModelRecord { version: spec.version.into(), source: "import".into(), updated_at: now_secs(), custom_path: dst.display().to_string() },
    );
    save_manifest(&state.data_dir, &manifest)?;
    crate::ocr_pre::cache_clear();
    Ok(inspect_one(&state.data_dir, spec, &manifest))
}

/// 删除指定本地 OCR 模型并清理缓存。
#[tauri::command]
pub fn ocr_model_delete(state: St<'_>, id: String) -> AppResult<OcrModelInfo> {
    let spec = spec_of(&id)?;
    if !spec.downloadable {
        return Err(AppError::invalid("系统自带引擎不能删除。"));
    }
    if id == "ppocr-v5-mobile" {
        let _ = crate::ocr_paddle::ocr_remove(state.clone());
    } else {
        let dir = model_dir(&state.data_dir, &id)?;
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| io_err("删除模型目录失败", e))?;
        }
    }
    let mut manifest = load_manifest(&state.data_dir);
    manifest.models.remove(&id);
    save_manifest(&state.data_dir, &manifest)?;
    crate::ocr_pre::cache_clear();
    Ok(inspect_one(&state.data_dir, spec, &manifest))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_update_detection_works() {
        assert!(has_newer_version("4.0.0", "5.0.0"));
        assert!(has_newer_version("legacy", "5.0.0"));
        assert!(!has_newer_version("5.0.0", "5.0.0"));
        assert!(!has_newer_version("", "5.0.0"));
        assert!(!has_newer_version("system", "system"));
    }

    #[test]
    fn manifest_roundtrip_and_catalog_includes_got_and_surya() {
        let tmp = std::env::temp_dir().join(format!("cc_ocr_models_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let mut m = ModelManifest::default();
        m.models.insert("got-ocr-2".into(), ModelRecord { version: "1.9.0".into(), source: "import".into(), updated_at: 123, custom_path: String::new() });
        save_manifest(&tmp, &m).unwrap();
        let loaded = load_manifest(&tmp);
        assert_eq!(loaded.models["got-ocr-2"].version, "1.9.0");

        let list = list_models(&tmp);
        assert!(list.iter().any(|x| x.id == "got-ocr-2"));
        assert!(list.iter().any(|x| x.id == "surya-ocr"));
        assert!(list.iter().any(|x| x.id == "ppocr-v5-mobile"));
        assert!(list.iter().any(|x| x.id == "win-oneocr"));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
