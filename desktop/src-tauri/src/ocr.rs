//! 识字调度：Windows 自带（含 OneOCR 探测）/ 本地增强（PP-OCRv5）/ GOT-OCR 2.0 / Surya OCR /
//! 本地自建 HTTP（Umi-OCR、RapidOCR、Ollama）/ 云端识字服务（9 家）。
//! 视觉模型识字在 `livetr` 里单独走（它一次完成识字 + 翻译）。

use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::livecore::{self, OLine};
use crate::settings::{LiveSettings, OcrApi};
use crate::AppState;

fn f(v: &Value) -> Option<f32> {
    v.as_f64().map(|x| x as f32).or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
}

// ---------- 语言代码 ----------

/// 目标 / 来源语言的粗略类别 → OCR.space 的语言代码。
pub fn ocrspace_lang(tag: &str) -> &'static str {
    let t = tag.to_lowercase();
    match t.split(['-', '_']).next().unwrap_or("") {
        "ja" => "jpn",
        "ko" => "kor",
        "zh" => {
            if t.contains("hant") || t.contains("tw") || t.contains("hk") {
                "cht"
            } else {
                "chs"
            }
        }
        "ru" => "rus",
        "de" => "ger",
        "fr" => "fre",
        "es" => "spa",
        "it" => "ita",
        "pt" => "por",
        "ar" => "ara",
        "th" => "tha",
        "vi" => "vnm",
        "en" => "eng",
        _ => "eng",
    }
}

pub fn baidu_lang(tag: &str) -> &'static str {
    let t = tag.to_lowercase();
    match t.split(['-', '_']).next().unwrap_or("") {
        "ja" => "JAP",
        "ko" => "KOR",
        "zh" => "CHN_ENG",
        "ru" => "RUS",
        "de" => "GER",
        "fr" => "FRE",
        "es" => "SPA",
        "pt" => "POR",
        "it" => "ITA",
        "en" => "ENG",
        _ => "auto_detect",
    }
}

// ---------- 解析各家返回 ----------

/// OCR.space：`ParsedResults[].TextOverlay.Lines[]`。
pub fn parse_ocrspace(v: &Value) -> AppResult<Vec<OLine>> {
    if v.get("IsErroredOnProcessing").and_then(Value::as_bool).unwrap_or(false) {
        let m = v
            .get("ErrorMessage")
            .and_then(|m| m.as_array().map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("；")).or_else(|| m.as_str().map(str::to_string)))
            .unwrap_or_default();
        return Err(AppError::msg(format!("OCR.space：{}", if m.is_empty() { "识别失败".to_string() } else { m })));
    }
    let mut out = vec![];
    for r in v.get("ParsedResults").and_then(Value::as_array).into_iter().flatten() {
        for l in r.pointer("/TextOverlay/Lines").and_then(Value::as_array).into_iter().flatten() {
            let words: Vec<&Value> = l.get("Words").and_then(Value::as_array).into_iter().flatten().collect();
            let text = l.get("LineText").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if text.is_empty() || words.is_empty() {
                continue;
            }
            let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, 0f32, 0f32);
            for w in words {
                let (left, top, ww, hh) =
                    (f(&w["Left"]).unwrap_or(0.0), f(&w["Top"]).unwrap_or(0.0), f(&w["Width"]).unwrap_or(0.0), f(&w["Height"]).unwrap_or(0.0));
                x0 = x0.min(left);
                y0 = y0.min(top);
                x1 = x1.max(left + ww);
                y1 = y1.max(top + hh);
            }
            if x1 > x0 && y1 > y0 {
                out.push(OLine::new(&text, x0, y0, x1 - x0, y1 - y0));
            }
        }
    }
    Ok(out)
}

/// 百度高精度含位置版：`words_result[].{words, location{left,top,width,height}}`。
pub fn parse_baidu(v: &Value) -> AppResult<Vec<OLine>> {
    if let Some(code) = v.get("error_code") {
        let msg = v.get("error_msg").and_then(Value::as_str).unwrap_or("");
        return Err(AppError::msg(format!("百度识字出错（{code}）：{msg}")));
    }
    Ok(v.get("words_result")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|w| {
            let text = w.get("words").and_then(Value::as_str)?.trim();
            let l = w.get("location")?;
            let (x, y, ww, hh) = (f(&l["left"])?, f(&l["top"])?, f(&l["width"])?, f(&l["height"])?);
            (!text.is_empty() && ww > 0.0 && hh > 0.0).then(|| OLine::new(text, x, y, ww, hh))
        })
        .collect())
}

/// Google Cloud Vision：`responses[0].textAnnotations[1..]` 是一个个词，坐标在 `boundingPoly.vertices`。
pub fn parse_google(v: &Value) -> AppResult<Vec<OLine>> {
    let r = v.pointer("/responses/0").ok_or_else(|| AppError::msg("Google 识字没有返回结果"))?;
    if let Some(e) = r.get("error") {
        return Err(AppError::msg(format!("Google 识字出错：{}", e.get("message").and_then(Value::as_str).unwrap_or("未知错误"))));
    }
    let anns = r.get("textAnnotations").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(anns
        .iter()
        .skip(1)
        .filter_map(|a| {
            let text = a.get("description").and_then(Value::as_str)?.trim();
            let vs = a.pointer("/boundingPoly/vertices")?.as_array()?;
            let xs: Vec<f32> = vs.iter().map(|p| f(&p["x"]).unwrap_or(0.0)).collect();
            let ys: Vec<f32> = vs.iter().map(|p| f(&p["y"]).unwrap_or(0.0)).collect();
            let (x0, x1) = (xs.iter().copied().fold(f32::MAX, f32::min), xs.iter().copied().fold(0.0, f32::max));
            let (y0, y1) = (ys.iter().copied().fold(f32::MAX, f32::min), ys.iter().copied().fold(0.0, f32::max));
            (!text.is_empty() && x1 > x0 && y1 > y0).then(|| OLine::new(text, x0, y0, x1 - x0, y1 - y0))
        })
        .collect())
}

fn sha256_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    hex::encode(h.finalize())
}

/// 纯 Rust HMAC-SHA256（供腾讯云 TC3-HMAC-SHA256 等云端签名使用）。
fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        let mut h = Sha256::new();
        h.update(key);
        k[..32].copy_from_slice(&h.finalize());
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(msg);
    let inner_hash = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    let mut out = [0u8; 32];
    out.copy_from_slice(&outer.finalize());
    out
}

/// 构造腾讯云 TC3-HMAC-SHA256 Authorization 头。
pub fn tencent_tc3_auth(secret_id: &str, secret_key: &str, host: &str, service: &str, payload: &str, ts: i64, date: &str) -> String {
    let canonical_headers = format!("content-type:application/json; charset=utf-8\nhost:{host}\n");
    let signed_headers = "content-type;host";
    let hashed_payload = sha256_hex(payload.as_bytes());
    let canonical_req = format!("POST\n/\n\n{canonical_headers}\n{signed_headers}\n{hashed_payload}");
    let cred_scope = format!("{date}/{service}/tc3_request");
    let string_to_sign = format!("TC3-HMAC-SHA256\n{ts}\n{cred_scope}\n{}", sha256_hex(canonical_req.as_bytes()));
    let k_date = hmac_sha256(format!("TC3{secret_key}").as_bytes(), date.as_bytes());
    let k_service = hmac_sha256(&k_date, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"tc3_request");
    let sig = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));
    format!("TC3-HMAC-SHA256 Credential={secret_id}/{cred_scope}, SignedHeaders={signed_headers}, Signature={sig}")
}

/// 腾讯云 `GeneralAccurateOCR`：`Response.TextDetections[]`。
pub fn parse_tencent(v: &Value) -> AppResult<Vec<OLine>> {
    let resp = v.get("Response").unwrap_or(v);
    if let Some(err) = resp.get("Error") {
        let msg = err.get("Message").and_then(Value::as_str).unwrap_or("未知错误");
        let code = err.get("Code").and_then(Value::as_str).unwrap_or("");
        return Err(AppError::msg(format!("腾讯云识字出错（{code}）：{msg}")));
    }
    Ok(resp
        .get("TextDetections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let text = item.get("DetectedText").and_then(Value::as_str)?.trim();
            if text.is_empty() {
                return None;
            }
            if let Some(p) = item.get("ItemPolygon") {
                let (x, y, ww, hh) = (f(&p["X"])?, f(&p["Y"])?, f(&p["Width"])?, f(&p["Height"])?);
                return (ww > 0.0 && hh > 0.0).then(|| OLine::new(text, x, y, ww, hh));
            }
            Some(OLine::new(text, 0.0, 0.0, 200.0, 24.0))
        })
        .collect())
}

/// 阿里云 OCR（通用高精版 / AppCode）：兼容 `prism_wordsInfo[]` 与 `Data.prism_wordsInfo[]`。
pub fn parse_aliyun(v: &Value) -> AppResult<Vec<OLine>> {
    if let Some(msg) = v.get("Message").and_then(Value::as_str) {
        if !msg.is_empty() && v.get("prism_wordsInfo").is_none() && v.get("Data").is_none() {
            return Err(AppError::msg(format!("阿里云识字出错：{msg}")));
        }
    }
    let parsed_data: Option<Value> = v.get("Data").and_then(|d| d.as_str().and_then(|s| serde_json::from_str(s).ok()).or_else(|| Some(d.clone())));
    let root = parsed_data.as_ref().unwrap_or(v);
    let arr = root.get("prism_wordsInfo").and_then(Value::as_array);
    let mut out = vec![];
    for item in arr.into_iter().flatten() {
        let Some(text) = item.get("word").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else { continue };
        let (x, y, ww, hh) = if let Some(pos) = item.get("pos").and_then(Value::as_array) {
            let xs: Vec<f32> = pos.iter().filter_map(|p| f(&p["x"])).collect();
            let ys: Vec<f32> = pos.iter().filter_map(|p| f(&p["y"])).collect();
            if xs.is_empty() || ys.is_empty() {
                (0.0, 0.0, 200.0, 24.0)
            } else {
                let x0 = xs.iter().copied().fold(f32::MAX, f32::min);
                let x1 = xs.iter().copied().fold(0.0, f32::max);
                let y0 = ys.iter().copied().fold(f32::MAX, f32::min);
                let y1 = ys.iter().copied().fold(0.0, f32::max);
                (x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0))
            }
        } else {
            (0.0, 0.0, 200.0, 24.0)
        };
        out.push(OLine::new(text, x, y, ww, hh));
    }
    Ok(out)
}

/// Azure AI Vision Read v4.0：`readResult.blocks[].lines[]`。
pub fn parse_azure(v: &Value) -> AppResult<Vec<OLine>> {
    if let Some(err) = v.get("error") {
        let msg = err.get("message").and_then(Value::as_str).unwrap_or("未知错误");
        return Err(AppError::msg(format!("Azure Vision 出错：{msg}")));
    }
    let mut out = vec![];
    for blk in v.pointer("/readResult/blocks").and_then(Value::as_array).into_iter().flatten() {
        for line in blk.get("lines").and_then(Value::as_array).into_iter().flatten() {
            let Some(text) = line.get("text").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else { continue };
            let pts = line.get("boundingPolygon").and_then(Value::as_array);
            let (x, y, ww, hh) = if let Some(ps) = pts {
                let xs: Vec<f32> = ps.iter().filter_map(|p| f(&p["x"])).collect();
                let ys: Vec<f32> = ps.iter().filter_map(|p| f(&p["y"])).collect();
                if xs.is_empty() || ys.is_empty() {
                    (0.0, 0.0, 200.0, 24.0)
                } else {
                    let x0 = xs.iter().copied().fold(f32::MAX, f32::min);
                    let x1 = xs.iter().copied().fold(0.0, f32::max);
                    let y0 = ys.iter().copied().fold(f32::MAX, f32::min);
                    let y1 = ys.iter().copied().fold(0.0, f32::max);
                    (x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0))
                }
            } else {
                (0.0, 0.0, 200.0, 24.0)
            };
            out.push(OLine::new(text, x, y, ww, hh));
        }
    }
    Ok(out)
}

/// 火山引擎 OCR：`data.line_texts[]` + `data.line_rects[]`。
pub fn parse_volc(v: &Value) -> AppResult<Vec<OLine>> {
    if let Some(code) = v.get("code").and_then(Value::as_i64) {
        if code != 10000 && code != 0 {
            let msg = v.get("message").and_then(Value::as_str).unwrap_or("识别失败");
            return Err(AppError::msg(format!("火山引擎识字出错（{code}）：{msg}")));
        }
    }
    let data = v.get("data").unwrap_or(v);
    let texts = data.get("line_texts").and_then(Value::as_array);
    let rects = data.get("line_rects").and_then(Value::as_array);
    let mut out = vec![];
    for (i, t) in texts.into_iter().flatten().enumerate() {
        let Some(text) = t.as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
        let (x, y, ww, hh) = rects.and_then(|r| r.get(i)).and_then(|r| Some((f(&r["x"])?, f(&r["y"])?, f(&r["width"])?, f(&r["height"])?))).unwrap_or((
            0.0,
            i as f32 * 28.0,
            240.0,
            24.0,
        ));
        out.push(OLine::new(text, x, y, ww.max(1.0), hh.max(1.0)));
    }
    Ok(out)
}

/// Mistral OCR（`mistral-ocr-latest`）：`pages[].markdown`。
pub fn parse_mistral(v: &Value) -> AppResult<Vec<OLine>> {
    if let Some(msg) = v.get("message").and_then(Value::as_str) {
        if v.get("pages").is_none() {
            return Err(AppError::msg(format!("Mistral OCR 出错：{msg}")));
        }
    }
    let mut out = vec![];
    let mut row = 0usize;
    for page in v.get("pages").and_then(Value::as_array).into_iter().flatten() {
        if let Some(md) = page.get("markdown").and_then(Value::as_str) {
            for line in md.lines().map(str::trim).filter(|s| !s.is_empty()) {
                out.push(OLine::new(line, 0.0, row as f32 * 28.0, 600.0, 24.0));
                row += 1;
            }
        }
    }
    Ok(out)
}

/// SimpleTex（公式/论文 OCR）：`res.latex` / `res.info` / `res.text`。
pub fn parse_simpletex(v: &Value) -> AppResult<Vec<OLine>> {
    if v.get("status").and_then(Value::as_bool) == Some(false) {
        let msg = v.pointer("/res/err_msg").or_else(|| v.get("err_msg")).and_then(Value::as_str).unwrap_or("识别失败");
        return Err(AppError::msg(format!("SimpleTex 出错：{msg}")));
    }
    let text = v
        .pointer("/res/latex")
        .or_else(|| v.pointer("/res/info"))
        .or_else(|| v.pointer("/res/text"))
        .or_else(|| v.get("text"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if text.is_empty() {
        return Ok(vec![]);
    }
    Ok(text.lines().map(str::trim).filter(|s| !s.is_empty()).enumerate().map(|(i, s)| OLine::new(s, 0.0, i as f32 * 28.0, 600.0, 24.0)).collect())
}

/// 石榴智能 OCR（标准版 / 高精版）：兼容 `data.words_result`、`words_result`、`data.lines`、`results` 与纯文本。
pub fn parse_shiliu(v: &Value) -> AppResult<Vec<OLine>> {
    if v.get("success").and_then(Value::as_bool) == Some(false) {
        let msg = v.get("message").or_else(|| v.get("msg")).and_then(Value::as_str).unwrap_or("识别失败");
        return Err(AppError::msg(format!("石榴智能 OCR 出错：{msg}")));
    }
    if let Some(code) = v.get("code").and_then(Value::as_i64) {
        if code != 0 && code != 200 {
            let msg = v.get("message").or_else(|| v.get("msg")).and_then(Value::as_str).unwrap_or("识别失败");
            return Err(AppError::msg(format!("石榴智能 OCR 出错（{code}）：{msg}")));
        }
    }
    let arr = v
        .pointer("/data/words_result")
        .or_else(|| v.get("words_result"))
        .or_else(|| v.pointer("/data/lines"))
        .or_else(|| v.pointer("/data/results"))
        .or_else(|| v.get("results"))
        .and_then(Value::as_array);
    if let Some(items) = arr {
        let mut out = vec![];
        for (i, item) in items.iter().enumerate() {
            let text = item
                .get("words")
                .or_else(|| item.get("text"))
                .or_else(|| item.get("word"))
                .or_else(|| item.get("content"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if text.is_empty() {
                continue;
            }
            if let Some(loc) = item.get("location") {
                let x = loc.get("left").or_else(|| loc.get("x")).and_then(Value::as_f64).unwrap_or(0.0) as f32;
                let y = loc.get("top").or_else(|| loc.get("y")).and_then(Value::as_f64).unwrap_or(i as f64 * 28.0) as f32;
                let w = loc.get("width").or_else(|| loc.get("w")).and_then(Value::as_f64).unwrap_or(200.0) as f32;
                let h = loc.get("height").or_else(|| loc.get("h")).and_then(Value::as_f64).unwrap_or(24.0) as f32;
                out.push(OLine::new(text, x, y, w.max(1.0), h.max(1.0)));
            } else {
                out.push(OLine::new(text, 0.0, i as f32 * 28.0, 400.0, 24.0));
            }
        }
        return Ok(out);
    }
    let text = v.pointer("/data/text").or_else(|| v.get("text")).and_then(Value::as_str).unwrap_or("").trim();
    if text.is_empty() {
        return Ok(vec![]);
    }
    Ok(text.lines().map(str::trim).filter(|s| !s.is_empty()).enumerate().map(|(i, s)| OLine::new(s, 0.0, i as f32 * 28.0, 600.0, 24.0)).collect())
}

/// 解析通用本地 HTTP OCR 返回（兼容 Umi-OCR、RapidOCR-API、GOT-OCR Server、Surya Server 与 Ollama）。
pub fn parse_local_http(v: &Value, preset: &str) -> AppResult<Vec<OLine>> {
    // 1. Ollama / OpenAI 视觉模型返回格式
    if preset == "ollama" || v.pointer("/message/content").is_some() || v.pointer("/choices/0/message/content").is_some() {
        let content = v.pointer("/message/content").or_else(|| v.pointer("/choices/0/message/content")).and_then(Value::as_str).unwrap_or("").trim();
        return Ok(content
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .enumerate()
            .map(|(i, s)| OLine::new(s, 0.0, i as f32 * 28.0, 600.0, 24.0))
            .collect());
    }
    // 2. Surya OCR 返回格式：`text_lines[].{text, bbox:[x0,y0,x1,y1]}` 或 `pages[0].text_lines[]`
    let surya_lines = v.get("text_lines").or_else(|| v.pointer("/pages/0/text_lines")).and_then(Value::as_array);
    if let Some(arr) = surya_lines {
        let mut out = vec![];
        for (i, item) in arr.iter().enumerate() {
            let Some(text) = item.get("text").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else { continue };
            let (x, y, ww, hh) = if let Some(b) = item.get("bbox").and_then(Value::as_array).filter(|b| b.len() >= 4) {
                let (x0, y0, x1, y1) = (f(&b[0]).unwrap_or(0.0), f(&b[1]).unwrap_or(0.0), f(&b[2]).unwrap_or(200.0), f(&b[3]).unwrap_or(24.0));
                (x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0))
            } else {
                (0.0, i as f32 * 28.0, 400.0, 24.0)
            };
            out.push(OLine::new(text, x, y, ww, hh));
        }
        return Ok(out);
    }
    // 3. Umi-OCR / RapidOCR：`data[].{text, box:[[x,y],...]}`
    if let Some(arr) = v.get("data").and_then(Value::as_array) {
        let mut out = vec![];
        for (i, item) in arr.iter().enumerate() {
            let Some(text) = item.get("text").or_else(|| item.get("txt")).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let (x, y, ww, hh) = if let Some(pts) = item.get("box").and_then(Value::as_array) {
                let xs: Vec<f32> = pts.iter().filter_map(|p| p.as_array().and_then(|a| a.first()).and_then(f)).collect();
                let ys: Vec<f32> = pts.iter().filter_map(|p| p.as_array().and_then(|a| a.get(1)).and_then(f)).collect();
                if xs.is_empty() || ys.is_empty() {
                    (0.0, i as f32 * 28.0, 300.0, 24.0)
                } else {
                    let x0 = xs.iter().copied().fold(f32::MAX, f32::min);
                    let x1 = xs.iter().copied().fold(0.0, f32::max);
                    let y0 = ys.iter().copied().fold(f32::MAX, f32::min);
                    let y1 = ys.iter().copied().fold(0.0, f32::max);
                    (x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0))
                }
            } else {
                (0.0, i as f32 * 28.0, 300.0, 24.0)
            };
            out.push(OLine::new(text, x, y, ww, hh));
        }
        return Ok(out);
    }
    // 4. GOT-OCR 2.0 / 通用纯文本 JSON：`text` / `result` / `markdown` / `data` 字符串
    if let Some(s) = v.get("text").or_else(|| v.get("result")).or_else(|| v.get("markdown")).or_else(|| v.get("data")).and_then(Value::as_str) {
        return Ok(s.lines().map(str::trim).filter(|l| !l.is_empty()).enumerate().map(|(i, l)| OLine::new(l, 0.0, i as f32 * 28.0, 600.0, 24.0)).collect());
    }
    if let Some(err) = v.get("error").or_else(|| v.get("detail")).and_then(Value::as_str) {
        return Err(AppError::msg(format!("本地 OCR 服务出错：{err}")));
    }
    Ok(vec![])
}

// ---------- 调用云端 ----------

pub fn png_data(bgra: &[u8], w: usize, h: usize) -> AppResult<Vec<u8>> {
    crate::scrcap::encode_png(&crate::scrcap::bgra_to_rgb(bgra), w as u32, h as u32).map_err(AppError::msg)
}

fn net_err(e: reqwest::Error) -> AppError {
    AppError::classify(crate::error::describe_reqwest(&e))
}

async fn json_of(r: reqwest::Response, who: &str) -> AppResult<Value> {
    let status = r.status();
    let text = r.text().await.map_err(net_err)?;
    match serde_json::from_str::<Value>(&text) {
        Ok(v) => Ok(v),
        Err(_) if !status.is_success() => Err(AppError::from_status(status.as_u16(), who)),
        Err(_) => Err(AppError::msg(format!("{who}返回的内容不是 JSON"))),
    }
}

pub async fn api_recognize(client: &reqwest::Client, api: &OcrApi, lang: &str, png: &[u8]) -> AppResult<Vec<OLine>> {
    if api.key.is_empty() {
        return Err(AppError::invalid("还没有填写识字接口的密钥。到“屏幕翻译 → 识字”里填写。"));
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(png);
    match api.provider.as_str() {
        "baidu" => {
            if api.secret.is_empty() {
                return Err(AppError::invalid("百度识字需要同时填写 API Key 和 Secret Key。"));
            }
            let base = if api.endpoint.is_empty() { "https://aip.baidubce.com" } else { api.endpoint.trim_end_matches('/') };
            let tok = client
                .get(format!("{base}/oauth/2.0/token"))
                .query(&[("grant_type", "client_credentials"), ("client_id", api.key.as_str()), ("client_secret", api.secret.as_str())])
                .send()
                .await
                .map_err(net_err)?;
            let tok = json_of(tok, "百度").await?;
            let token = tok.get("access_token").and_then(Value::as_str).ok_or_else(|| {
                AppError::msg(format!("百度没有给出 access_token：{}", tok.get("error_description").and_then(Value::as_str).unwrap_or("请检查 Key")))
            })?;
            let r = client
                .post(format!("{base}/rest/2.0/ocr/v1/accurate"))
                .query(&[("access_token", token)])
                .form(&[("image", b64.as_str()), ("language_type", baidu_lang(lang)), ("vertexes_location", "false")])
                .send()
                .await
                .map_err(net_err)?;
            parse_baidu(&json_of(r, "百度").await?)
        }
        "google" => {
            let base = if api.endpoint.is_empty() { "https://vision.googleapis.com" } else { api.endpoint.trim_end_matches('/') };
            let body = serde_json::json!({"requests":[{"image":{"content": b64},"features":[{"type":"TEXT_DETECTION"}]}]});
            let r = client.post(format!("{base}/v1/images:annotate")).query(&[("key", api.key.as_str())]).json(&body).send().await.map_err(net_err)?;
            parse_google(&json_of(r, "Google").await?)
        }
        "tencent" => {
            if api.secret.is_empty() {
                return Err(AppError::invalid("腾讯云 OCR 需要同时填写 SecretId（密钥框）和 SecretKey。"));
            }
            let host = if api.endpoint.is_empty() {
                "ocr.tencentcloudapi.com"
            } else {
                api.endpoint.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/')
            };
            let url = if api.endpoint.starts_with("http") { api.endpoint.clone() } else { format!("https://{host}") };
            let region = if api.region.is_empty() { "ap-beijing" } else { api.region.as_str() };
            let payload = serde_json::json!({ "ImageBase64": b64 }).to_string();
            let now = chrono::Utc::now();
            let ts = now.timestamp();
            let date = now.format("%Y-%m-%d").to_string();
            let auth = tencent_tc3_auth(&api.key, &api.secret, host, "ocr", &payload, ts, &date);
            let r = client
                .post(&url)
                .header("Authorization", auth)
                .header("Content-Type", "application/json; charset=utf-8")
                .header("Host", host)
                .header("X-TC-Action", "GeneralAccurateOCR")
                .header("X-TC-Version", "2018-11-19")
                .header("X-TC-Timestamp", ts.to_string())
                .header("X-TC-Region", region)
                .body(payload)
                .send()
                .await
                .map_err(net_err)?;
            parse_tencent(&json_of(r, "腾讯云").await?)
        }
        "aliyun" => {
            let url = if api.endpoint.is_empty() { "https://gjbsb.market.alicloudapi.com/ocrservice/advanced".to_string() } else { api.endpoint.clone() };
            let auth_val = if api.key.starts_with("APPCODE ") || api.key.starts_with("Bearer ") { api.key.clone() } else { format!("APPCODE {}", api.key) };
            let body = serde_json::json!({ "img": b64, "prob": false, "charInfo": false, "rotate": true, "table": false });
            let r = client.post(&url).header("Authorization", auth_val).json(&body).send().await.map_err(net_err)?;
            parse_aliyun(&json_of(r, "阿里云").await?)
        }
        "azure" => {
            if api.endpoint.is_empty() {
                return Err(AppError::invalid("Azure AI Vision Read 需要填写资源地址（Endpoint，如 https://xxx.cognitiveservices.azure.com）。"));
            }
            let base = api.endpoint.trim_end_matches('/');
            let url = format!("{base}/computervision/imageanalysis:analyze?api-version=2024-02-01&features=read");
            let r = client
                .post(&url)
                .header("Ocp-Apim-Subscription-Key", api.key.as_str())
                .header("Content-Type", "application/octet-stream")
                .body(png.to_vec())
                .send()
                .await
                .map_err(net_err)?;
            parse_azure(&json_of(r, "Azure Vision").await?)
        }
        "volc" => {
            let url = if api.endpoint.is_empty() {
                "https://visual.volcengineapi.com/?Action=OCRNormal&Version=2020-08-26".to_string()
            } else {
                api.endpoint.clone()
            };
            let mut req = client.post(&url).form(&[("image_base64", b64.as_str())]);
            if !api.key.is_empty() {
                req = req.header("Authorization", format!("Bearer {}", api.key));
            }
            let r = req.send().await.map_err(net_err)?;
            parse_volc(&json_of(r, "火山引擎").await?)
        }
        "mistral" => {
            let url = if api.endpoint.is_empty() { "https://api.mistral.ai/v1/ocr".to_string() } else { api.endpoint.clone() };
            let body = serde_json::json!({
                "model": "mistral-ocr-latest",
                "document": { "type": "image_url", "image_url": format!("data:image/png;base64,{b64}") }
            });
            let r = client.post(&url).bearer_auth(&api.key).json(&body).send().await.map_err(net_err)?;
            parse_mistral(&json_of(r, "Mistral OCR").await?)
        }
        "simpletex" => {
            let url = if api.endpoint.is_empty() { "https://server.simpletex.cn/api/latex_ocr".to_string() } else { api.endpoint.clone() };
            const BOUNDARY: &str = "----ClearClipOcrBoundary7MA4YWxkTrZu0gW";
            let mut body = Vec::with_capacity(png.len() + 256);
            body.extend_from_slice(
                format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"shot.png\"\r\nContent-Type: image/png\r\n\r\n").as_bytes(),
            );
            body.extend_from_slice(png);
            body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
            let r = client
                .post(&url)
                .header("token", api.key.as_str())
                .header("Content-Type", format!("multipart/form-data; boundary={BOUNDARY}"))
                .body(body)
                .send()
                .await
                .map_err(net_err)?;
            parse_simpletex(&json_of(r, "SimpleTex").await?)
        }
        "shiliu" | "shiliu_high" => {
            let default_url = if api.provider == "shiliu_high" {
                "https://ocr-api.shiliuai.com/api/advanced_general_ocr/v1"
            } else {
                "https://ocr-api.shiliuai.com/api/general_ocr/v1"
            };
            let url = if api.endpoint.is_empty() { default_url.to_string() } else { api.endpoint.clone() };
            let raw_key = api.key.trim();
            let auth = if raw_key.to_ascii_uppercase().starts_with("APPCODE ") { raw_key.to_string() } else { format!("APPCODE {raw_key}") };
            let body = serde_json::json!({ "image_base64": b64 });
            let r = client.post(&url).header("Authorization", auth).json(&body).send().await.map_err(net_err)?;
            parse_shiliu(&json_of(r, "石榴智能 OCR").await?)
        }
        _ => {
            let url = if api.endpoint.is_empty() { "https://api.ocr.space/parse/image".to_string() } else { api.endpoint.clone() };
            let data = format!("data:image/png;base64,{b64}");
            let r = client
                .post(url)
                .header("apikey", api.key.as_str())
                .form(&[
                    ("base64Image", data.as_str()),
                    ("language", ocrspace_lang(lang)),
                    ("isOverlayRequired", "true"),
                    ("OCREngine", "2"),
                    ("scale", "true"),
                ])
                .send()
                .await
                .map_err(net_err)?;
            parse_ocrspace(&json_of(r, "OCR.space").await?)
        }
    }
}

// ---------- 调度 ----------

pub struct Ctx<'a> {
    pub data_dir: &'a Path,
    pub client: &'a reqwest::Client,
    pub live: &'a LiveSettings,
}

/// 识字用的语言：设置里选的，否则用“来源语言猜测”（空 = 自动）。
fn lang_hint(live: &LiveSettings) -> String {
    live.ocr_lang.trim().to_string()
}

/// Windows 自带识字对小字不友好：画面小就先放大。返回的坐标已换回原尺寸。
fn system_ocr(bgra: &[u8], w: usize, h: usize, lang: &str) -> AppResult<Vec<OLine>> {
    let k = if w.max(h) < 1100 { 2 } else { 1 };
    let (lines, _) = if k == 1 {
        crate::livewin::ocr(bgra, w, h, lang).map_err(AppError::msg)?
    } else {
        let (up, uw, uh) = livecore::upscale(bgra, w, h, k);
        crate::livewin::ocr(&up, uw, uh, lang).map_err(AppError::msg)?
    };
    let s = k as f32;
    Ok(lines.into_iter().map(|l| OLine::new(&l.text, l.x / s, l.y / s, l.w / s, l.h / s)).collect())
}

pub fn default_local_url(preset: &str) -> &'static str {
    match preset {
        "rapidocr" => "http://127.0.0.1:9003/ocr",
        "got_ocr" => "http://127.0.0.1:8000/ocr",
        "surya" => "http://127.0.0.1:8001/ocr",
        "ollama" => "http://127.0.0.1:11434/api/chat",
        _ => "http://127.0.0.1:1224/api/ocr",
    }
}

/// 调用本地自建 HTTP OCR 服务（支持 Umi-OCR、RapidOCR、GOT-OCR 2.0 Server、Surya Server、Ollama 视觉模型）。
pub async fn local_http_recognize(client: &reqwest::Client, live: &LiveSettings, preset: &str, lang: &str, png: &[u8]) -> AppResult<Vec<OLine>> {
    let url = if live.ocr_local_url.is_empty() { default_local_url(preset).to_string() } else { live.ocr_local_url.clone() };
    let b64 = base64::engine::general_purpose::STANDARD.encode(png);
    let body = match preset {
        "ollama" => {
            let model = if live.ocr_local_model.is_empty() { "glm-ocr" } else { live.ocr_local_model.as_str() };
            serde_json::json!({
                "model": model,
                "stream": false,
                "messages": [{
                    "role": "user",
                    "content": "请精确提取图片中的所有文字，按原阅读顺序逐行输出，不要添加多余解释。",
                    "images": [b64]
                }]
            })
        }
        "got_ocr" => {
            let ocr_type = if live.ocr_local_model.is_empty() { "format" } else { live.ocr_local_model.as_str() };
            serde_json::json!({ "image": b64, "base64": b64, "ocr_type": ocr_type, "lang": lang })
        }
        "surya" => {
            let langs: Vec<&str> = if lang.is_empty() { vec!["zh", "en", "ja"] } else { vec![lang] };
            serde_json::json!({ "image": b64, "base64": b64, "langs": langs, "layout": true })
        }
        _ => {
            // Umi-OCR & RapidOCR 标准 JSON 请求
            serde_json::json!({ "base64": b64, "image": b64, "options": { "data.format": "dict" } })
        }
    };
    let mut req = client.post(&url).json(&body);
    if !live.ocr_local_token.is_empty() {
        req = req.bearer_auth(&live.ocr_local_token);
    }
    let resp = req.send().await.map_err(|e| {
        AppError::msg(format!(
            "连接本地 OCR 服务失败（{url}）：{}。请确认对应的本地服务（如 Umi-OCR / GOT-OCR / Surya / Ollama）已启动。",
            crate::error::describe_reqwest(&e)
        ))
    })?;
    parse_local_http(&json_of(resp, "本地 OCR 服务").await?, preset)
}

fn dispatch_raw(cx: &Ctx<'_>, engine: &str, bgra: &[u8], w: usize, h: usize) -> AppResult<Vec<OLine>> {
    match engine {
        "enhanced" => crate::ocr_paddle::recognize(cx.data_dir, &lang_hint(cx.live), &cx.live.ocr_pack, bgra, w, h),
        "got_ocr" => {
            let png = png_data(bgra, w, h)?;
            let lang = lang_hint(cx.live);
            tauri::async_runtime::block_on(local_http_recognize(cx.client, cx.live, "got_ocr", &lang, &png))
        }
        "surya" => {
            let png = png_data(bgra, w, h)?;
            let lang = lang_hint(cx.live);
            tauri::async_runtime::block_on(local_http_recognize(cx.client, cx.live, "surya", &lang, &png))
        }
        "local_http" => {
            let png = png_data(bgra, w, h)?;
            let lang = lang_hint(cx.live);
            tauri::async_runtime::block_on(local_http_recognize(cx.client, cx.live, &cx.live.ocr_local_preset, &lang, &png))
        }
        "api" => {
            let png = png_data(bgra, w, h)?;
            let lang = lang_hint(cx.live);
            tauri::async_runtime::block_on(api_recognize(cx.client, &cx.live.ocr_api, &lang, &png))
        }
        _ => {
            if !crate::livewin::SUPPORTED {
                return Err(AppError::msg("Windows 自带识字只在 Windows 上可用。请换成增强识字、GOT-OCR、Surya、本地服务或云端识字接口。"));
            }
            system_ocr(bgra, w, h, &lang_hint(cx.live)).map_err(|e| {
                if e.message.contains("语言包") {
                    AppError::new(crate::error::ErrorKind::NeedUpdate, e.message)
                } else {
                    e
                }
            })
        }
    }
}

/// 识别一帧。`engine` 是 system / enhanced / got_ocr / surya / local_http / api。
/// 自动集成：dHash 短时缓存 + 预处理管线（暗黑反色/锐化/留白）+ 低置信度自动兜底。
pub fn recognize(cx: &Ctx<'_>, engine: &str, bgra: &[u8], w: usize, h: usize) -> AppResult<Vec<OLine>> {
    let hash = crate::ocr_pre::dhash64(bgra, w, h);
    let sig = format!("{}:{}:{}:{}", engine, cx.live.ocr_lang, cx.live.ocr_pack, cx.live.ocr_pre_profile);
    if hash != 0 {
        if let Some(hit) = crate::ocr_pre::cache_get(&sig, hash) {
            return Ok(hit);
        }
    }

    let opts = crate::ocr_pre::PreOpts::for_profile(&cx.live.ocr_pre_profile, &cx.live.mode);
    let use_pre = matches!(engine, "system" | "enhanced") && !opts.is_noop();
    let mut lines = if use_pre {
        let pre = crate::ocr_pre::preprocess(bgra, w, h, opts);
        let raw = dispatch_raw(cx, engine, &pre.bgra, pre.w, pre.h)?;
        raw.into_iter().map(|l| pre.map_back(l)).collect()
    } else {
        dispatch_raw(cx, engine, bgra, w, h)?
    };

    // 混合兜底：本地识字结果为空或明显乱码/碎裂时，按配置自动回退到云端或 GOT-OCR / Surya
    let fb = cx.live.ocr_fallback.as_str();
    if matches!(engine, "system" | "enhanced") && fb != "none" && fb != "vision" && fb != engine && crate::ocr_pre::is_low_quality(&lines) {
        if let Ok(alt) = dispatch_raw(cx, fb, bgra, w, h) {
            if !alt.is_empty() {
                lines = alt;
            }
        }
    }

    if hash != 0 && !lines.is_empty() {
        crate::ocr_pre::cache_put(sig, hash, lines.clone());
    }
    Ok(lines)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrTestResult {
    pub ok: bool,
    pub engine: String,
    pub ms: u64,
    pub message: String,
    pub sample_lines: usize,
}

/// 生成一张 160×48 轻量测试图（白底黑条纹），用于验证云端/本地 OCR 接口连通性。
fn test_png() -> AppResult<Vec<u8>> {
    let (w, h) = (160usize, 48usize);
    let mut bgra = vec![255u8; w * h * 4];
    for y in 14..34 {
        for x in 20..140 {
            if (x / 6) % 2 == 0 {
                let i = (y * w + x) * 4;
                bgra[i] = 20;
                bgra[i + 1] = 20;
                bgra[i + 2] = 20;
            }
        }
    }
    png_data(&bgra, w, h)
}

/// 一键测试当前选中的 OCR 引擎或云端/本地接口连通性。
#[tauri::command]
pub async fn ocr_test(state: State<'_, Arc<AppState>>, engine: Option<String>) -> AppResult<OcrTestResult> {
    let live = state.settings_raw().live;
    let eng = engine.unwrap_or_else(|| live.ocr.clone());
    let t0 = Instant::now();
    let client = &state.dl_client;
    let png = test_png()?;
    let lang = lang_hint(&live);
    let res: AppResult<Vec<OLine>> = match eng.as_str() {
        "api" => api_recognize(client, &live.ocr_api, &lang, &png).await,
        "got_ocr" => local_http_recognize(client, &live, "got_ocr", &lang, &png).await,
        "surya" => local_http_recognize(client, &live, "surya", &lang, &png).await,
        "local_http" => local_http_recognize(client, &live, &live.ocr_local_preset, &lang, &png).await,
        "enhanced" => {
            if crate::ocr_paddle::find_files(&state.data_dir).is_some() {
                Ok(vec![])
            } else {
                Err(AppError::invalid("尚未安装 PP-OCR 模型，请先在下方“本地 OCR 模型管理”中下载或导入。"))
            }
        }
        "system" => {
            if crate::livewin::SUPPORTED {
                Ok(vec![])
            } else {
                Err(AppError::invalid("当前系统不支持 Windows 自带识字，请改用 PP-OCR、GOT-OCR、Surya 或云端 OCR。"))
            }
        }
        _ => Ok(vec![]),
    };
    let ms = t0.elapsed().as_millis() as u64;
    match res {
        Ok(lines) => Ok(OcrTestResult { ok: true, engine: eng, ms, message: format!("连接与鉴权正常（耗时 {ms} ms）"), sample_lines: lines.len() }),
        Err(e) => Ok(OcrTestResult { ok: false, engine: eng, ms, message: e.message, sample_lines: 0 }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn language_codes() {
        assert_eq!(ocrspace_lang("ja-JP"), "jpn");
        assert_eq!(ocrspace_lang("zh-Hant-TW"), "cht");
        assert_eq!(ocrspace_lang("zh-CN"), "chs");
        assert_eq!(ocrspace_lang(""), "eng");
        assert_eq!(baidu_lang("ko"), "KOR");
        assert_eq!(baidu_lang("xx"), "auto_detect");
    }

    #[test]
    fn parses_ocrspace_lines() {
        let v = json!({"IsErroredOnProcessing": false, "ParsedResults":[{"TextOverlay":{"Lines":[
            {"LineText":"Start Game","MaxHeight":20,"MinTop":10,"Words":[
                {"WordText":"Start","Left":10,"Top":10,"Height":20,"Width":40},
                {"WordText":"Game","Left":55,"Top":11,"Height":19,"Width":45}]},
            {"LineText":"","Words":[]}]}}]});
        let l = parse_ocrspace(&v).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!((l[0].x, l[0].y, l[0].w, l[0].h), (10.0, 10.0, 90.0, 20.0));
        let e = json!({"IsErroredOnProcessing": true, "ErrorMessage": ["File size exceeds"]});
        assert!(parse_ocrspace(&e).unwrap_err().message.contains("File size"));
    }

    #[test]
    fn parses_baidu_lines() {
        let v = json!({"words_result":[{"words":"设置","location":{"left":5,"top":6,"width":40,"height":18}},{"words":"","location":{"left":0,"top":0,"width":1,"height":1}}]});
        let l = parse_baidu(&v).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].text, "设置");
        assert!(parse_baidu(&json!({"error_code": 110, "error_msg": "Access token invalid"})).is_err());
    }

    #[test]
    fn parses_google_words() {
        let v = json!({"responses":[{"textAnnotations":[
            {"description":"Hello World","boundingPoly":{"vertices":[]}},
            {"description":"Hello","boundingPoly":{"vertices":[{"x":10,"y":10},{"x":50,"y":10},{"x":50,"y":30},{"x":10,"y":30}]}},
            {"description":"World","boundingPoly":{"vertices":[{"x":56,"y":11},{"x":100,"y":11},{"x":100,"y":31},{"x":56,"y":31}]}}]}]});
        let l = parse_google(&v).unwrap();
        assert_eq!(l.len(), 2);
        // 同一行的词由 group_lines 接成一句
        let g = livecore::group_lines(&l);
        assert_eq!(g.len(), 1);
        assert_eq!(g[0].text, "Hello World");
        assert!(parse_google(&json!({"responses":[{"error":{"message":"API key not valid"}}]})).unwrap_err().message.contains("API key"));
    }

    #[test]
    fn parses_new_cloud_and_local_providers() {
        let tc = json!({"Response":{"TextDetections":[{"DetectedText":"你好世界","ItemPolygon":{"X":10,"Y":20,"Width":80,"Height":24}}]}});
        assert_eq!(parse_tencent(&tc).unwrap()[0].text, "你好世界");

        let ali = json!({"prism_wordsInfo":[{"word":"阿里云测试","pos":[{"x":5,"y":6},{"x":105,"y":6},{"x":105,"y":30},{"x":5,"y":30}]}]});
        assert_eq!(parse_aliyun(&ali).unwrap()[0].text, "阿里云测试");

        let az = json!({"readResult":{"blocks":[{"lines":[{"text":"Azure Read","boundingPolygon":[{"x":0,"y":0},{"x":90,"y":0},{"x":90,"y":20},{"x":0,"y":20}]}]}]}});
        assert_eq!(parse_azure(&az).unwrap()[0].text, "Azure Read");

        let volc = json!({"code":10000,"data":{"line_texts":["火山引擎"],"line_rects":[{"x":1,"y":2,"width":50,"height":18}]}});
        assert_eq!(parse_volc(&volc).unwrap()[0].text, "火山引擎");

        let mistral = json!({"pages":[{"markdown":"# Title\nSecond line"}]});
        assert_eq!(parse_mistral(&mistral).unwrap().len(), 2);

        let stex = json!({"status":true,"res":{"latex":"E = mc^2"}});
        assert_eq!(parse_simpletex(&stex).unwrap()[0].text, "E = mc^2");

        let sl = json!({"code":200,"data":{"words_result":[{"words":"石榴智能测试","location":{"left":10,"top":20,"width":120,"height":24}}]}});
        assert_eq!(parse_shiliu(&sl).unwrap()[0].text, "石榴智能测试");

        let surya = json!({"text_lines":[{"text":"Surya Line","bbox":[10,12,120,32]}]});
        assert_eq!(parse_local_http(&surya, "surya").unwrap()[0].text, "Surya Line");

        let got = json!({"text":"GOT-OCR 2.0 output"});
        assert_eq!(parse_local_http(&got, "got_ocr").unwrap()[0].text, "GOT-OCR 2.0 output");

        let umi = json!({"code":100,"data":[{"text":"Umi-OCR","box":[[0,0],[60,0],[60,20],[0,20]]}]});
        assert_eq!(parse_local_http(&umi, "umi").unwrap()[0].text, "Umi-OCR");

        let auth = tencent_tc3_auth("AKID", "SECRET", "ocr.tencentcloudapi.com", "ocr", "{}", 1700000000, "2023-11-14");
        assert!(auth.starts_with("TC3-HMAC-SHA256 Credential=AKID/2023-11-14/ocr/tc3_request"));
    }
}
