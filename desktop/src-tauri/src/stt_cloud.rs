//! 云端语音识别：火山引擎（豆包语音，大模型录音文件极速版）和讯飞（录音文件转写）。
//! 两个都是“上传整段音频 → 返回带时间的句子”，比 Whisper 一类接口快得多、中文更准。
//!
//! **核对状态（2026-11-14）**：
//! - 讯飞部分已对照官方文档（www.xfyun.cn/doc）：「录音文件转写（标准版）」`/doc/asr/ifasr_new/API.html`、
//!   「实时语音转写(标准版)」`/doc/asr/rtasr/API.html`。两页都没有标更新日期。
//! - 火山部分已对照官方文档（docs.volcengine.com/docs/6561/1631584 等，见 `volc_hint` 上方注释）。
//! - 两家都**没有用真实密钥跑通过**。
//! - 讯飞另有“录音文件转写大模型”（`/doc/spark/asr_llm/Ifasr_llm.html`，域名 office-api-ist-dx.iflyaisol.com）和
//!   “实时语音转写大模型”（`/doc/spark/asr_llm/rtasr_llm.html`，wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1）：
//!   鉴权是 appId + accessKeyId + accessKeySecret 的参数排序签名，和这里用的标准版（appid + secretkey/apiKey）不是一套，
//!   本模块没有实现。
//!
//! 解析函数对返回格式做了尽量宽松的处理，并有单元测试；第一次用请先在“设置 → AI → 语音转文字”里点“测试连接”。

use std::time::Duration;

use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::subtitle::Cue;

pub const VOLC_URL: &str = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash";
pub const VOLC_RESOURCE: &str = "volc.bigasr.auc_turbo";
pub const XFYUN_BASE: &str = "https://raasr.xfyun.cn/v2/api";
pub const ALIYUN_ASR_URL: &str = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
pub const TENCENT_ASR_HOST: &str = "asr.tencentcloudapi.com";
pub const TENCENT_ASR_URL: &str = "https://asr.tencentcloudapi.com";
pub const OPENAI_STT_URL: &str = "https://api.openai.com/v1/audio/transcriptions";
pub const GROQ_STT_URL: &str = "https://api.groq.com/openai/v1/audio/transcriptions";
pub const SILICONFLOW_STT_URL: &str = "https://api.siliconflow.cn/v1/audio/transcriptions";
pub const KEY_VOLC: &str = "stt.volc_key";
pub const KEY_XFYUN: &str = "stt.xfyun_secret";
/// 讯飞“实时语音转写”（语音翻译用）的 APIKey，和录音文件转写的 SecretKey 不是同一个
pub const KEY_XFYUN_RT: &str = "stt.xfyun_rt_key";
pub const KEY_ALIYUN: &str = "stt.aliyun_key";
/// 腾讯云 ASR：密钥栏填 `SecretId:SecretKey`
pub const KEY_TENCENT: &str = "stt.tencent_key";
pub const KEY_OPENAI: &str = "stt.openai_key";
pub const KEY_GROQ: &str = "stt.groq_key";
pub const KEY_SILICONFLOW: &str = "stt.siliconflow_key";

// ---------- 火山引擎（豆包语音） ----------

// 依据（2026-11-14 读取，www.volcengine.com/docs/6561/* 301 到 docs.volcengine.com/docs/6561/*；内容经摘要，未逐字核对）：
// - 1631584「录音文件极速版识别」：POST openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash，同步返回；
//   X-Api-Resource-Id=volc.bigasr.auc_turbo；旧版控制台 X-Api-App-Key+X-Api-Access-Key，新版 X-Api-Key；X-Api-Sequence=-1；
//   audio.url 与 audio.data(Base64) 二选一；WAV/MP3/OGG OPUS，≤2 小时、≤100 MB（二进制上传建议 ≈20 MB）。
//   状态码在响应头 X-Api-Status-Code：20000000 成功、20000003 静音、45000001 参数、45000002 空音频、45000151 格式、55000031 繁忙、550xxxx 内部错误。
// - 1354868「录音文件识别标准版」（submit/query，异步，资源 ID volc.bigasr.auc / volc.seedasr.auc，≤512 MB）、
//   1354869「大模型流式语音识别」（wss://…/api/v3/sauc/bigmodel*，二进制帧，本项目未接）：只记录，未使用。
// - 这些页面没有列出鉴权失败的错误码；`4500xxxx` 归为鉴权 / 未开通只是兜底推断。
// - 未读到：控制台 FAQ / 快速入门（App ID、Access Token、API Key 获取步骤）、错误码查询页、任务提交 / 结果查询子页。

/// 请求头：填了 AppId 用旧版控制台的 `X-Api-App-Key` + `X-Api-Access-Key`，没填用新版控制台的 `X-Api-Key`。
pub fn volc_headers(app_id: &str, key: &str, request_id: &str) -> Vec<(&'static str, String)> {
    let mut h = vec![("X-Api-Resource-Id", VOLC_RESOURCE.to_string()), ("X-Api-Request-Id", request_id.to_string()), ("X-Api-Sequence", "-1".to_string())];
    if app_id.trim().is_empty() {
        h.push(("X-Api-Key", key.trim().to_string()));
    } else {
        h.push(("X-Api-App-Key", app_id.trim().to_string()));
        h.push(("X-Api-Access-Key", key.trim().to_string()));
    }
    h
}

pub fn volc_body(audio_b64: &str, ddc: bool) -> Value {
    json!({
        "user": {"uid": "clearclip"},
        "audio": {"data": audio_b64},
        "request": {"model_name": "bigmodel", "enable_itn": true, "enable_punc": true, "enable_ddc": ddc, "show_utterances": true}
    })
}

/// 解析极速版返回：`result.utterances[]{start_time,end_time,text}`（毫秒）；没有分句时退回整段文字。
pub fn parse_volc(v: &Value, duration_ms: u64) -> Vec<Cue> {
    let res = &v["result"];
    let mut out: Vec<Cue> = vec![];
    if let Some(us) = res["utterances"].as_array() {
        for u in us {
            let text = u["text"].as_str().unwrap_or("").trim();
            if text.is_empty() {
                continue;
            }
            let (s, e) = (u["start_time"].as_u64().unwrap_or(0), u["end_time"].as_u64().unwrap_or(0));
            out.push(Cue { start: s, end: e.max(s + 300), lines: vec![text.to_string()] });
        }
    }
    if out.is_empty() {
        let text = res["text"].as_str().unwrap_or("").trim();
        if !text.is_empty() {
            out.push(Cue { start: 0, end: duration_ms.max(1000), lines: vec![text.to_string()] });
        }
    }
    out
}

/// `ddc`：用火山自带的“语义顺滑”去口水词（默认关，统一交给本地预处理）。
pub async fn volc_recognize(client: &reqwest::Client, app_id: &str, key: &str, audio: &[u8], duration_ms: u64, ddc: bool) -> AppResult<Vec<Cue>> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(audio);
    let rid = format!("{:x}-{:x}", crate::db::now(), audio.len());
    let mut req = client.post(VOLC_URL).timeout(Duration::from_secs(300)).json(&volc_body(&b64, ddc));
    for (k, v) in volc_headers(app_id, key, &rid) {
        req = req.header(k, v);
    }
    let resp = req.send().await.map_err(|e| AppError::msg(net_hint("火山引擎语音识别", &e)))?;
    let code = resp.headers().get("X-Api-Status-Code").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let msg = resp.headers().get("X-Api-Message").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    match code.as_str() {
        "" | "20000000" => {
            if !status.is_success() {
                return Err(AppError::msg(http_hint("火山引擎语音识别", VOLC_CONSOLE, status, &msg)));
            }
        }
        // 静音：没有识别出内容，不算失败
        "20000003" => return Ok(vec![]),
        c => return Err(AppError::msg(volc_hint(c, &msg))),
    }
    Ok(parse_volc(&body, duration_ms))
}

/// 请求没发出去（连不上、超时、证书）：和“服务端拒绝”分开说，提示先查网络 / 代理。
fn net_hint(who: &str, e: &reqwest::Error) -> String {
    let kind = if e.is_timeout() {
        "超时"
    } else if e.is_connect() {
        "连不上服务器"
    } else {
        "请求没有发出去"
    };
    format!("{who}网络不通（{kind}）：请检查网络、代理设置，以及防火墙是否放行该服务的域名。（{e}）")
}

/// 服务端按 HTTP 状态码拒绝（还没有业务错误码）：区分鉴权、额度 / 限流、服务端故障。
fn http_hint(who: &str, console: &str, status: reqwest::StatusCode, msg: &str) -> String {
    let why = match status.as_u16() {
        401 | 403 => format!("鉴权失败：检查 AppId / 密钥是否填对、有没有多余空格；并确认在{console}里已开通对应服务"),
        402 | 429 => format!("额度不足或请求太快：到{console}查看该服务的余额 / 免费额度 / 并发限制"),
        400 | 422 => "请求参数有误或音频格式不支持".to_string(),
        s if s >= 500 => "服务端故障，稍后重试".to_string(),
        _ => String::new(),
    };
    format!("{who}失败（HTTP {status}）{msg}{}", if why.is_empty() { String::new() } else { format!("：{why}") })
}

const VOLC_CONSOLE: &str = "火山引擎控制台（语音技术 → 应用管理 / 服务接口）";
const XFYUN_CONSOLE: &str = "讯飞开放平台控制台（我的应用 → 对应服务）";

fn volc_hint(code: &str, msg: &str) -> String {
    let why = match code {
        "45000001" => "请求参数有误（缺必填字段或请求重复）",
        "45000002" => "音频是空的：没有取到有效音频数据",
        "45000151" => "音频格式不正确（支持 WAV / MP3 / OGG OPUS，≤2 小时、≤100 MB）",
        "55000031" => "服务器繁忙，稍后重试",
        c if c.starts_with("550") => "火山引擎服务端内部错误，稍后重试",
        c if c.starts_with("4500") => {
            "多半是鉴权失败、资源未开通或额度用完：请检查 AppId / 密钥，并在火山引擎控制台确认已开通“大模型录音文件极速版识别”（资源 ID volc.bigasr.auc_turbo）且有可用额度"
        }
        _ => "",
    };
    format!("火山引擎语音识别失败（{code}）{msg}{}", if why.is_empty() { String::new() } else { format!("：{why}") })
}

// ---------- 讯飞（录音文件转写） ----------

fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    use sha1::{Digest, Sha1};
    let mut k = key.to_vec();
    if k.len() > 64 {
        k = Sha1::digest(&k).to_vec();
    }
    k.resize(64, 0);
    let mut ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let mut opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    ipad.extend_from_slice(msg);
    let inner = Sha1::digest(&ipad);
    opad.extend_from_slice(&inner);
    Sha1::digest(&opad).into()
}

/// 讯飞签名：`signa = base64( HmacSHA1( md5(appId + ts), secretKey ) )`，`ts` 是秒级时间戳。
pub fn xfyun_signa(app_id: &str, secret: &str, ts: &str) -> String {
    use base64::Engine;
    use md5::{Digest, Md5};
    let md5_hex: String = Md5::digest(format!("{app_id}{ts}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    base64::engine::general_purpose::STANDARD.encode(hmac_sha1(secret.as_bytes(), md5_hex.as_bytes()))
}

fn pct(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/// 解析讯飞的 `orderResult`（一个 JSON 字符串）：`lattice[].json_1best`（又是一个 JSON 字符串）里 `st.bg/ed`（毫秒，字符串）和 `rt[].ws[].cw[].w`。
/// `drop_smooth`：丢掉讯飞标成“顺滑词”（`wp = s`，口水词）的词。
pub fn parse_xfyun_order_result(order_result: &str, drop_smooth: bool) -> Vec<Cue> {
    let Ok(v) = serde_json::from_str::<Value>(order_result) else { return vec![] };
    let mut out = vec![];
    for item in v["lattice"].as_array().cloned().unwrap_or_default() {
        let Some(one) = item["json_1best"].as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()) else { continue };
        let st = &one["st"];
        let num = |x: &Value| x.as_str().and_then(|s| s.parse::<u64>().ok()).or_else(|| x.as_u64()).unwrap_or(0);
        let (bg, ed) = (num(&st["bg"]), num(&st["ed"]));
        let mut text = String::new();
        for rt in st["rt"].as_array().cloned().unwrap_or_default() {
            for ws in rt["ws"].as_array().cloned().unwrap_or_default() {
                for cw in ws["cw"].as_array().cloned().unwrap_or_default() {
                    // wp：n 普通词、p 标点、s 顺滑（口水词）、g 分段标记
                    if cw["wp"].as_str() == Some("g") || (drop_smooth && cw["wp"].as_str() == Some("s")) {
                        continue;
                    }
                    text.push_str(cw["w"].as_str().unwrap_or(""));
                }
            }
        }
        let text = text.trim().to_string();
        if !text.is_empty() {
            out.push(Cue { start: bg, end: ed.max(bg + 300), lines: vec![text] });
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
pub async fn xfyun_recognize(
    client: &reqwest::Client,
    app_id: &str,
    secret: &str,
    audio: Vec<u8>,
    file_name: &str,
    duration_ms: u64,
    drop_smooth: bool,
    stop: &(dyn Fn() -> bool + Sync),
) -> AppResult<Vec<Cue>> {
    let ts = crate::db::now().to_string();
    let signa = xfyun_signa(app_id, secret, &ts);
    let url = format!(
        "{XFYUN_BASE}/upload?appId={}&signa={}&ts={}&fileSize={}&fileName={}&duration={}",
        pct(app_id),
        pct(&signa),
        ts,
        audio.len(),
        pct(file_name),
        duration_ms
    );
    let up: Value = client
        .post(&url)
        .header("Content-Type", "application/octet-stream")
        .timeout(Duration::from_secs(600))
        .body(audio)
        .send()
        .await
        .map_err(|e| AppError::msg(net_hint("讯飞", &e)))?
        .json()
        .await
        .map_err(|e| AppError::msg(format!("讯飞返回的不是预期的格式：{e}")))?;
    if up["code"].as_str() != Some("000000") {
        return Err(AppError::msg(xfyun_hint(&up)));
    }
    let order = up["content"]["orderId"].as_str().ok_or_else(|| AppError::msg("讯飞没有返回订单号"))?.to_string();
    for n in 0..XFYUN_MAX_POLLS {
        if stop() {
            return Err(AppError::msg("canceled"));
        }
        tokio::time::sleep(xfyun_poll_delay(n)).await;
        let ts = crate::db::now().to_string();
        let signa = xfyun_signa(app_id, secret, &ts);
        let url = format!("{XFYUN_BASE}/getResult?appId={}&signa={}&ts={}&orderId={}&resultType=transfer", pct(app_id), pct(&signa), ts, pct(&order));
        let r: Value = client
            .get(&url)
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|e| AppError::msg(net_hint("讯飞", &e)))?
            .json()
            .await
            .map_err(|e| AppError::msg(format!("讯飞返回的不是预期的格式：{e}")))?;
        if r["code"].as_str() != Some("000000") {
            return Err(AppError::msg(xfyun_hint(&r)));
        }
        match r["content"]["orderInfo"]["status"].as_i64().unwrap_or(0) {
            4 => return Ok(parse_xfyun_order_result(r["content"]["orderResult"].as_str().unwrap_or(""), drop_smooth)),
            -1 => {
                let ft = r["content"]["orderInfo"]["failType"].as_i64().unwrap_or(99);
                // failType 6 = 静音：没有内容可转写，不算失败
                if ft == 6 {
                    return Ok(vec![]);
                }
                return Err(AppError::msg(xfyun_fail_text(ft)));
            }
            _ => {}
        }
    }
    Err(AppError::msg(format!("讯飞转写等待超时（订单 {order}；官方限制每个订单最多查询 100 次，72 小时内结果还在，可稍后重试）")))
}

/// 官方文档：“获取结果次数不得超过 100 次”，超过报 26604。
const XFYUN_MAX_POLLS: usize = 100;

/// 前 30 次每 3 秒（约 1.5 分钟），之后每 10 秒，100 次一共约 13 分钟。
fn xfyun_poll_delay(n: usize) -> Duration {
    Duration::from_secs(if n < 30 { 3 } else { 10 })
}

/// `orderInfo.failType`（文档“录音文件转写（标准版）”）
fn xfyun_fail_text(ft: i64) -> String {
    let why = match ft {
        1 => "音频上传失败",
        2 => "音频转码失败，请检查音频格式",
        3 => "识别失败",
        4 => "音频时长超过 5 小时",
        5 => "音频校验失败",
        7..=11 => "翻译 / 质检相关失败",
        _ => "其他原因",
    };
    format!("讯飞转写失败（failType {ft}）：{why}")
}

fn xfyun_hint(v: &Value) -> String {
    let code = v["code"].as_str().unwrap_or("");
    let desc = v["descInfo"].as_str().unwrap_or("");
    let why = match code {
        // 官方错误码表（录音文件转写标准版）
        "26601" => "非法应用信息：检查 AppID 是否填对",
        "26602" => "任务 ID 不存在",
        "26603" => "请求太频繁，稍后重试",
        "26604" => "这个订单查询结果的次数超过了官方限制（100 次）",
        "26605" => "任务还在处理中",
        "26606" => "音频是空的",
        "26607" => "转写语种没有授权或已过期，请在讯飞控制台检查“录音文件转写”的开通状态",
        "26610" => "请求参数有误（检查 AppID、文件名、大小、时长）",
        "26631" => "音频文件太大（上限 500 MB）",
        "26632" => "音频太长（上限 5 小时）",
        "26633" => "音频服务时长不足，请在讯飞控制台充值或领取额度",
        "26640" | "26650" => "文件上传或音频格式转换失败",
        "26680" | "26689" => "讯飞引擎出错，稍后重试",
        // 以下三个是旧代码里的猜测，官方页面里没有，保留以免丢掉原有的签名提示
        "26200" | "26201" | "26202" => "签名或时间戳错误：检查密钥，并确认电脑时间准确",
        _ => "",
    };
    format!("讯飞语音识别失败（{code}）{desc}{}", if why.is_empty() { String::new() } else { format!("：{why}") })
}

// ---------- 讯飞实时语音转写（WebSocket，语音翻译用） ----------

pub const XFYUN_RT_URL: &str = "wss://rtasr.xfyun.cn/v1/ws";
/// 每帧 1280 字节（16 kHz 16 bit 单声道的 40 毫秒）；发送间隔比实时快，整句说完再发，要尽快拿到结果
const RT_FRAME: usize = 1280;
const RT_PACE_MS: u64 = 8;

pub fn xfyun_rt_url(base: &str, app_id: &str, api_key: &str, ts: &str) -> String {
    format!("{base}?appid={}&ts={}&signa={}", pct(app_id), ts, pct(&xfyun_signa(app_id, api_key, ts)))
}

/// 解析一条实时转写返回的 `data`：返回（是不是定稿, 文字）。`type` 为 `0` 是整句定稿，`1` 是中间结果。
pub fn parse_rt_result(data: &str, drop_smooth: bool) -> Option<(bool, String)> {
    let v: Value = serde_json::from_str(data).ok()?;
    let st = &v["cn"]["st"];
    let fin = st["type"].as_str() == Some("0") || st["type"].as_u64() == Some(0);
    let mut text = String::new();
    for rt in st["rt"].as_array()? {
        for ws in rt["ws"].as_array().cloned().unwrap_or_default() {
            for cw in ws["cw"].as_array().cloned().unwrap_or_default() {
                if cw["wp"].as_str() == Some("g") || (drop_smooth && cw["wp"].as_str() == Some("s")) {
                    continue;
                }
                text.push_str(cw["w"].as_str().unwrap_or(""));
            }
        }
    }
    Some((fin, text))
}

/// 连 wss 用 ring 提供的加密实现和系统根证书（程序里同时有别的加密后端，不能依赖“进程默认”）。
fn rt_connector() -> AppResult<tokio_tungstenite::Connector> {
    use std::sync::Arc;
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut roots = rustls::RootCertStore::empty();
    for c in rustls_native_certs::load_native_certs().certs {
        let _ = roots.add(c);
    }
    let cfg = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| AppError::msg(format!("TLS 初始化失败：{e}")))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(tokio_tungstenite::Connector::Rustls(Arc::new(cfg)))
}

/// 一句话（16 kHz 16 bit 单声道 PCM）→ 文字：连上、等 `started`、发音频、发结束、收完所有定稿。
pub async fn xfyun_rt_text(app_id: &str, api_key: &str, pcm: &[u8], drop_smooth: bool) -> AppResult<String> {
    let url = xfyun_rt_url(XFYUN_RT_URL, app_id, api_key, &crate::db::now().to_string());
    xfyun_rt_text_at(&url, Some(rt_connector()?), pcm, drop_smooth).await
}

pub async fn xfyun_rt_text_at(url: &str, connector: Option<tokio_tungstenite::Connector>, pcm: &[u8], drop_smooth: bool) -> AppResult<String> {
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::Message;
    let (mut ws, _) = tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::connect_async_tls_with_config(url, None, false, connector))
        .await
        .map_err(|_| AppError::msg("连接讯飞实时转写超时"))?
        .map_err(|e| match e {
            // 握手被拒（签名错、AppID / APIKey 不对、没开通）：服务端给了 HTTP 状态
            tokio_tungstenite::tungstenite::Error::Http(r) => AppError::msg(http_hint("讯飞实时转写", XFYUN_CONSOLE, r.status(), "")),
            e => AppError::msg(format!("讯飞实时转写网络不通：请检查网络、代理设置，以及防火墙是否放行 rtasr.xfyun.cn。（{e}）")),
        })?;
    // 1) 等握手成功
    loop {
        let m = tokio::time::timeout(Duration::from_secs(10), ws.next()).await.map_err(|_| AppError::msg("讯飞实时转写没有回应"))?;
        let Some(Ok(Message::Text(t))) = m else { return Err(AppError::msg("讯飞实时转写连接被关闭")) };
        let v: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
        match v["action"].as_str() {
            Some("started") => break,
            Some("error") => return Err(AppError::msg(xfyun_rt_hint(&v))),
            _ => {}
        }
    }
    // 2) 发音频，再发结束
    for frame in pcm.chunks(RT_FRAME) {
        ws.send(Message::Binary(frame.to_vec().into())).await.map_err(|e| AppError::msg(format!("发送音频失败：{e}")))?;
        tokio::time::sleep(Duration::from_millis(RT_PACE_MS)).await;
    }
    // 官方文档：结束标识是一条二进制消息，内容 {"end": true}
    ws.send(Message::Binary(b"{\"end\": true}".to_vec().into())).await.map_err(|e| AppError::msg(format!("发送结束标记失败：{e}")))?;
    // 3) 收结果，直到服务器关闭
    let mut out = String::new();
    while let Ok(Some(m)) = tokio::time::timeout(Duration::from_secs(10), ws.next()).await {
        match m {
            Ok(Message::Text(t)) => {
                let v: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
                match v["action"].as_str() {
                    Some("result") => {
                        if let Some((true, text)) = v["data"].as_str().and_then(|d| parse_rt_result(d, drop_smooth)) {
                            out.push_str(&text);
                        }
                    }
                    Some("error") => return Err(AppError::msg(xfyun_rt_hint(&v))),
                    _ => {}
                }
            }
            Ok(Message::Close(_)) | Err(_) => break,
            _ => {}
        }
    }
    Ok(out.trim().to_string())
}

fn xfyun_rt_hint(v: &Value) -> String {
    let code = v["code"].as_str().unwrap_or("");
    let why = match code {
        // 官方错误码表（实时语音转写标准版）
        "10105" => "访问被拒绝：AppID / APIKey 不对，没有开通“实时语音转写”，或本机的外网 IP 不在控制台的 IP 白名单里",
        "10106" | "10107" => "请求参数有误（检查 AppID、时间戳）",
        "10110" => "没有授权：AppID / APIKey 不对（签名没通过），或没有开通“实时语音转写”",
        "10700" | "10800" => "讯飞引擎出错或同时连接数超过授权，稍后重试",
        "10202" | "10204" | "10205" => "网络连接问题，稍后重试",
        "37005" => "超过 15 秒没有收到音频数据",
        _ => "",
    };
    format!("讯飞实时转写失败（{code}）{}{}", v["desc"].as_str().unwrap_or(""), if why.is_empty() { String::new() } else { format!("：{why}") })
}

// ---------- 测试连接 ----------

/// 一秒钟的静音 WAV（16 kHz 16 bit 单声道）：测试连接用，几乎不花钱。
pub fn silent_wav(ms: u32) -> Vec<u8> {
    let samples = 16 * ms;
    let data_len = samples * 2;
    let mut v = Vec::with_capacity(44 + data_len as usize);
    v.extend_from_slice(b"RIFF");
    v.extend_from_slice(&(36 + data_len).to_le_bytes());
    v.extend_from_slice(b"WAVEfmt ");
    v.extend_from_slice(&16u32.to_le_bytes());
    v.extend_from_slice(&1u16.to_le_bytes());
    v.extend_from_slice(&1u16.to_le_bytes());
    v.extend_from_slice(&16_000u32.to_le_bytes());
    v.extend_from_slice(&32_000u32.to_le_bytes());
    v.extend_from_slice(&2u16.to_le_bytes());
    v.extend_from_slice(&16u16.to_le_bytes());
    v.extend_from_slice(b"data");
    v.extend_from_slice(&data_len.to_le_bytes());
    v.resize(44 + data_len as usize, 0);
    v
}

/// 火山：发一秒静音。返回“静音 / 识别成功”都算连通；鉴权失败、没开通资源会报出原因。
pub async fn test_volc(client: &reqwest::Client, app_id: &str, key: &str) -> AppResult<String> {
    volc_recognize(client, app_id, key, &silent_wav(1000), 1000, false).await?;
    Ok("连通：密钥有效，可以使用“大模型录音文件极速版识别”。".into())
}

/// 讯飞录音文件转写：只做“上传”这一步（鉴权和开通都在这一步检查），不等结果。
pub async fn test_xfyun(client: &reqwest::Client, app_id: &str, secret: &str) -> AppResult<String> {
    let wav = silent_wav(1000);
    let ts = crate::db::now().to_string();
    let url = format!(
        "{XFYUN_BASE}/upload?appId={}&signa={}&ts={}&fileSize={}&fileName=test.wav&duration=1000",
        pct(app_id),
        pct(&xfyun_signa(app_id, secret, &ts)),
        ts,
        wav.len()
    );
    let up: Value = client
        .post(&url)
        .header("Content-Type", "application/octet-stream")
        .timeout(Duration::from_secs(30))
        .body(wav)
        .send()
        .await
        .map_err(|e| AppError::msg(net_hint("讯飞", &e)))?
        .json()
        .await
        .map_err(|e| AppError::msg(format!("讯飞返回的不是预期的格式：{e}")))?;
    if up["code"].as_str() != Some("000000") {
        return Err(AppError::msg(xfyun_hint(&up)));
    }
    Ok("连通：AppID 和 SecretKey 有效，“录音文件转写”可以使用。".into())
}

/// 讯飞实时转写：连上并收到 `started` 就算通过。
pub async fn test_xfyun_rt(app_id: &str, api_key: &str) -> AppResult<String> {
    xfyun_rt_text(app_id, api_key, &silent_wav(300)[44..], false).await?;
    Ok("连通：AppID 和 APIKey 有效，“实时语音转写”可以使用。".into())
}

// ---------- 阿里云百炼语音识别（DashScope） ----------

pub fn parse_aliyun_asr(v: &Value, duration_ms: u64) -> AppResult<Vec<Cue>> {
    if let Some(err) = v.get("error") {
        let msg = err.get("message").and_then(Value::as_str).unwrap_or("识别失败");
        return Err(AppError::msg(format!("阿里云百炼语音识别出错：{msg}")));
    }
    let text = v
        .pointer("/choices/0/message/content")
        .or_else(|| v.pointer("/output/choices/0/message/content/0/text"))
        .or_else(|| v.get("text"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if text.is_empty() {
        return Ok(vec![]);
    }
    Ok(vec![Cue { start: 0, end: duration_ms.max(1000), lines: vec![text.to_string()] }])
}

pub async fn aliyun_recognize(client: &reqwest::Client, key: &str, model: &str, wav_bytes: &[u8], duration_ms: u64, lang: &str) -> AppResult<Vec<Cue>> {
    use base64::Engine;
    let model = if model.trim().is_empty() { "qwen3-asr-flash" } else { model.trim() };
    let b64 = base64::engine::general_purpose::STANDARD.encode(wav_bytes);
    let data_uri = format!("data:audio/wav;base64,{b64}");
    let mut asr_opts = json!({ "enable_itn": true });
    if !lang.trim().is_empty() {
        asr_opts["language"] = json!(lang.trim());
    }
    let body = json!({
        "model": model,
        "messages": [{
            "role": "user",
            "content": [{
                "type": "input_audio",
                "input_audio": { "data": data_uri, "format": "wav" }
            }]
        }],
        "extra_body": { "asr_options": asr_opts }
    });
    let resp = client
        .post(ALIYUN_ASR_URL)
        .bearer_auth(key.trim())
        .timeout(Duration::from_secs(180))
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::msg(net_hint("阿里云百炼语音识别", &e)))?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = v.pointer("/error/message").or_else(|| v.get("message")).and_then(Value::as_str).unwrap_or("");
        return Err(AppError::msg(http_hint("阿里云百炼语音识别", "阿里云百炼控制台（API-KEY 管理）", status, msg)));
    }
    parse_aliyun_asr(&v, duration_ms)
}

pub async fn test_aliyun(client: &reqwest::Client, key: &str, model: &str) -> AppResult<String> {
    let _ = aliyun_recognize(client, key, model, &silent_wav(1000), 1000, "").await?;
    Ok("连接成功：阿里云百炼语音识别可用。".into())
}

// ---------- 腾讯云语音识别（API 3.0 SentenceRecognition） ----------

pub fn parse_tencent_asr(v: &Value, duration_ms: u64) -> AppResult<Vec<Cue>> {
    let resp = v.get("Response").unwrap_or(v);
    if let Some(err) = resp.get("Error") {
        let code = err.get("Code").and_then(Value::as_str).unwrap_or("");
        let msg = err.get("Message").and_then(Value::as_str).unwrap_or("识别失败");
        return Err(AppError::msg(format!("腾讯云语音识别出错（{code}）：{msg}")));
    }
    let text = resp.get("Result").and_then(Value::as_str).unwrap_or("").trim();
    if text.is_empty() {
        return Ok(vec![]);
    }
    let end = resp.get("AudioDuration").and_then(Value::as_u64).unwrap_or(duration_ms).max(1000);
    Ok(vec![Cue { start: 0, end, lines: vec![text.to_string()] }])
}

pub async fn tencent_recognize(
    client: &reqwest::Client,
    secret_pair: &str,
    region: &str,
    engine_type: &str,
    wav_bytes: &[u8],
    duration_ms: u64,
) -> AppResult<Vec<Cue>> {
    use base64::Engine;
    let (sid, skey) = secret_pair.trim().split_once(':').ok_or_else(|| AppError::invalid("腾讯云密钥格式应为 SecretId:SecretKey（英文冒号隔开）。"))?;
    let region = if region.trim().is_empty() { "ap-beijing" } else { region.trim() };
    let eng = if engine_type.trim().is_empty() { "16k_zh_large" } else { engine_type.trim() };
    let b64 = base64::engine::general_purpose::STANDARD.encode(wav_bytes);
    let payload = json!({
        "EngSerViceType": eng,
        "SourceType": 1,
        "VoiceFormat": "wav",
        "Data": b64,
        "DataLen": wav_bytes.len()
    })
    .to_string();
    let ts = crate::db::now().max(0) as u64;
    let headers = crate::mt_cloud::tencent_headers(sid.trim(), skey.trim(), ts, TENCENT_ASR_HOST, "asr", "SentenceRecognition", "2019-06-14", region, &payload);
    let mut req = client.post(TENCENT_ASR_URL).timeout(Duration::from_secs(60)).body(payload);
    for (k, v) in headers {
        req = req.header(k, v);
    }
    let resp = req.send().await.map_err(|e| AppError::msg(net_hint("腾讯云语音识别", &e)))?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(AppError::msg(http_hint("腾讯云语音识别", "腾讯云控制台（访问管理 / 语音识别）", status, "")));
    }
    parse_tencent_asr(&v, duration_ms)
}

pub async fn test_tencent(client: &reqwest::Client, secret_pair: &str, region: &str, engine_type: &str) -> AppResult<String> {
    let _ = tencent_recognize(client, secret_pair, region, engine_type, &silent_wav(1000), 1000).await?;
    Ok("连接成功：腾讯云语音识别可用。".into())
}

// ---------- OpenAI / Groq / 硅基流动（兼容 /audio/transcriptions） ----------

pub fn parse_openai_asr(v: &Value, duration_ms: u64) -> AppResult<Vec<Cue>> {
    if let Some(err) = v.get("error") {
        let msg = err.get("message").and_then(Value::as_str).unwrap_or("识别失败");
        return Err(AppError::msg(format!("云端语音识别出错：{msg}")));
    }
    if let Some(segs) = v.get("segments").and_then(Value::as_array) {
        let mut out = vec![];
        for s in segs {
            let text = s.get("text").and_then(Value::as_str).unwrap_or("").trim();
            if text.is_empty() {
                continue;
            }
            let st = (s.get("start").and_then(Value::as_f64).unwrap_or(0.0) * 1000.0) as u64;
            let ed = (s.get("end").and_then(Value::as_f64).unwrap_or(0.0) * 1000.0) as u64;
            out.push(Cue { start: st, end: ed.max(st + 300), lines: vec![text.to_string()] });
        }
        if !out.is_empty() {
            return Ok(out);
        }
    }
    let text = v.get("text").and_then(Value::as_str).unwrap_or("").trim();
    if text.is_empty() {
        return Ok(vec![]);
    }
    Ok(vec![Cue { start: 0, end: duration_ms.max(1000), lines: vec![text.to_string()] }])
}

#[allow(clippy::too_many_arguments)]
pub async fn openai_compat_recognize(
    client: &reqwest::Client,
    url: &str,
    key: &str,
    model: &str,
    lang: &str,
    wav_bytes: &[u8],
    duration_ms: u64,
    vendor_name: &str,
) -> AppResult<Vec<Cue>> {
    const BOUNDARY: &str = "----ClearClipSttBoundary9xK2mN8pQ";
    let mut body = Vec::with_capacity(wav_bytes.len() + 512);
    let mut push_field = |name: &str, val: &str| {
        body.extend_from_slice(format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{val}\r\n").as_bytes());
    };
    push_field("model", model.trim());
    push_field("response_format", "verbose_json");
    if !lang.trim().is_empty() {
        push_field("language", lang.trim());
    }
    body.extend_from_slice(
        format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(wav_bytes);
    body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());

    let resp = client
        .post(url)
        .bearer_auth(key.trim())
        .header("Content-Type", format!("multipart/form-data; boundary={BOUNDARY}"))
        .timeout(Duration::from_secs(180))
        .body(body)
        .send()
        .await
        .map_err(|e| AppError::msg(net_hint(vendor_name, &e)))?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = v.pointer("/error/message").or_else(|| v.get("message")).and_then(Value::as_str).unwrap_or("");
        return Err(AppError::msg(http_hint(vendor_name, vendor_name, status, msg)));
    }
    parse_openai_asr(&v, duration_ms)
}

pub async fn test_openai_compat(client: &reqwest::Client, url: &str, key: &str, model: &str, vendor_name: &str) -> AppResult<String> {
    let _ = openai_compat_recognize(client, url, key, model, "", &silent_wav(1000), 1000, vendor_name).await?;
    Ok(format!("连接成功：{vendor_name}可用。"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_hint_separates_auth_quota_and_server() {
        use reqwest::StatusCode as S;
        assert!(http_hint("X", "控制台", S::UNAUTHORIZED, "").contains("鉴权失败"));
        assert!(http_hint("X", "控制台", S::FORBIDDEN, "m").contains("鉴权失败"));
        assert!(http_hint("X", "控制台", S::TOO_MANY_REQUESTS, "").contains("额度"));
        assert!(http_hint("X", "控制台", S::BAD_GATEWAY, "").contains("服务端故障"));
        assert!(http_hint("X", "控制台", S::BAD_REQUEST, "").contains("参数"));
    }

    #[test]
    fn volc_auth_code_mentions_resource_and_quota() {
        let h = volc_hint("45000010", "bad");
        assert!(h.contains("鉴权") && h.contains("额度") && h.contains("开通"));
    }

    #[test]
    fn volc_documented_codes_have_specific_hints() {
        assert!(volc_hint("45000002", "").contains("空"));
        assert!(volc_hint("45000001", "").contains("参数"));
        assert!(volc_hint("45000151", "").contains("OGG"));
        assert!(volc_hint("55000031", "").contains("繁忙"));
        assert!(volc_hint("55030001", "").contains("内部错误"));
        assert!(!volc_hint("45000002", "").contains("鉴权"));
    }

    #[test]
    fn hmac_sha1_matches_rfc2202() {
        // RFC 2202 测试向量 2：key = "Jefe"，msg = "what do ya want for nothing?"
        let mac: String = hmac_sha1(b"Jefe", b"what do ya want for nothing?").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(mac, "effcdf6ae5eb2fa2d27416d5f184df9c259a7c79");
    }

    #[test]
    fn volc_headers_follow_the_console_generation() {
        let new = volc_headers("", "k", "r");
        assert!(new.iter().any(|(k, v)| *k == "X-Api-Key" && v == "k") && !new.iter().any(|(k, _)| *k == "X-Api-App-Key"));
        let old = volc_headers("123", "tok", "r");
        assert!(old.iter().any(|(k, v)| *k == "X-Api-App-Key" && v == "123") && old.iter().any(|(k, v)| *k == "X-Api-Access-Key" && v == "tok"));
        assert!(old.iter().any(|(k, v)| *k == "X-Api-Resource-Id" && v == VOLC_RESOURCE));
    }

    #[test]
    fn volc_response_is_parsed_into_cues() {
        let v = json!({"audio_info": {"duration": 5000}, "result": {"text": "你好世界。再见。", "utterances": [
            {"start_time": 100, "end_time": 1800, "text": "你好世界。"}, {"start_time": 2000, "end_time": 3000, "text": "再见。"}, {"start_time": 3000, "end_time": 3500, "text": "  "}]}});
        let c = parse_volc(&v, 5000);
        assert_eq!(c.len(), 2);
        assert_eq!((c[0].start, c[0].end, c[0].lines[0].as_str()), (100, 1800, "你好世界。"));
        // 没有分句：整段文字一条
        let only = parse_volc(&json!({"result": {"text": "hello"}}), 4000);
        assert_eq!((only.len(), only[0].end), (1, 4000));
        assert!(parse_volc(&json!({"result": {}}), 100).is_empty());
    }

    #[test]
    fn xfyun_signature_has_the_documented_shape() {
        // signa = base64(HmacSHA1(md5(appId+ts), secret))：20 字节摘要 → 28 个字符的 base64
        let s = xfyun_signa("595f23df", "d9f4aa7ea6d94faca62cd88a28fd5234", "1512041814");
        assert_eq!(s.len(), 28);
        assert!(s.ends_with('='));
        assert_eq!(s, xfyun_signa("595f23df", "d9f4aa7ea6d94faca62cd88a28fd5234", "1512041814"));
        assert_ne!(s, xfyun_signa("595f23df", "d9f4aa7ea6d94faca62cd88a28fd5234", "1512041815"));
    }

    #[test]
    fn xfyun_order_result_is_parsed() {
        let one = json!({"st": {"bg": "1200", "ed": "4810", "rt": [{"ws": [
            {"cw": [{"w": "今天", "wp": "n"}]}, {"cw": [{"w": "嗯", "wp": "s"}]}, {"cw": [{"w": "天气", "wp": "n"}]}, {"cw": [{"w": "。", "wp": "p"}]}]}]}});
        let order = json!({"lattice": [{"json_1best": one.to_string()}, {"json_1best": "not json"}]}).to_string();
        let c = parse_xfyun_order_result(&order, false);
        assert_eq!(c.len(), 1);
        assert_eq!((c[0].start, c[0].end), (1200, 4810));
        assert_eq!(c[0].lines[0], "今天嗯天气。", "顺滑词先保留，交给预处理决定去不去");
        assert_eq!(parse_xfyun_order_result(&order, true)[0].lines[0], "今天天气。", "开顺滑过滤后“嗯”被去掉");
        assert!(parse_xfyun_order_result("garbage", false).is_empty());
    }

    #[test]
    fn realtime_results_are_parsed() {
        let fin = json!({"cn": {"st": {"bg": "0", "ed": "0", "type": "0", "rt": [{"ws": [{"cw": [{"w": "你好", "wp": "n"}]}, {"cw": [{"w": "呃", "wp": "s"}]}, {"cw": [{"w": "。", "wp": "p"}]}]}]}}}).to_string();
        assert_eq!(parse_rt_result(&fin, false), Some((true, "你好呃。".into())));
        assert_eq!(parse_rt_result(&fin, true), Some((true, "你好。".into())));
        let interim = json!({"cn": {"st": {"type": "1", "rt": [{"ws": [{"cw": [{"w": "你", "wp": "n"}]}]}]}}}).to_string();
        assert_eq!(parse_rt_result(&interim, false), Some((false, "你".into())));
        assert_eq!(parse_rt_result("nope", false), None);
        assert!(xfyun_rt_url("wss://h/v1/ws", "app", "key", "1700000000").contains("appid=app&ts=1700000000&signa="));
    }

    #[test]
    fn xfyun_polling_stays_within_the_documented_limit() {
        // 官方：获取结果不得超过 100 次；总等待要比 10 分钟长，转写长音频才来得及
        let total: u64 = (0..XFYUN_MAX_POLLS).map(|n| xfyun_poll_delay(n).as_secs()).sum();
        assert_eq!(XFYUN_MAX_POLLS, 100);
        assert!(total >= 600, "{total}");
    }

    #[test]
    fn xfyun_error_codes_follow_the_docs() {
        let h = |c: &str| xfyun_hint(&json!({"code": c, "descInfo": "d"}));
        assert!(h("26604").contains("100 次"));
        assert!(h("26632").contains("5 小时"));
        assert!(h("26610").contains("参数"));
        assert!(xfyun_fail_text(2).contains("转码"));
        let rt = |c: &str| xfyun_rt_hint(&json!({"code": c, "desc": "x"}));
        assert!(rt("37005").contains("15 秒"));
        assert!(rt("10105").contains("白名单"));
        assert!(rt("10110").contains("授权"));
    }

    #[test]
    fn silent_wav_has_a_valid_header() {
        let w = silent_wav(1000);
        assert_eq!(w.len(), 44 + 32_000);
        assert_eq!(&w[..4], b"RIFF");
        assert_eq!(u32::from_le_bytes([w[40], w[41], w[42], w[43]]), 32_000);
    }

    /// 本地起一个假的讯飞实时转写服务器，走完整的“握手 → 发音频 → 发结束 → 收定稿”流程。
    #[tokio::test]
    async fn realtime_client_runs_the_whole_flow_against_a_local_server() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (sock, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(sock).await.unwrap();
            ws.send(Message::Text(json!({"action": "started", "code": "0"}).to_string().into())).await.unwrap();
            let mut bytes = 0usize;
            let mut ended = false;
            while let Some(Ok(m)) = ws.next().await {
                match m {
                    // 官方文档：结束标识是二进制消息 {"end": true}
                    Message::Binary(b) if b.as_ref() == br#"{"end": true}"# => {
                        ended = true;
                        break;
                    }
                    Message::Binary(b) => bytes += b.len(),
                    _ => {}
                }
            }
            let part = |t: &str, ty: &str| {
                json!({"action": "result", "code": "0", "data": json!({"cn": {"st": {"type": ty, "rt": [{"ws": [{"cw": [{"w": t, "wp": "n"}]}]}]}}}).to_string()}).to_string()
            };
            assert!(ended, "结束帧必须是二进制消息");
            ws.send(Message::Text(part("你", "1").into())).await.unwrap();
            ws.send(Message::Text(part("你好", "0").into())).await.unwrap();
            ws.send(Message::Text(part("世界。", "0").into())).await.unwrap();
            ws.send(Message::Close(None)).await.unwrap();
            bytes
        });
        let pcm = vec![0u8; RT_FRAME * 3 + 100];
        let text = xfyun_rt_text_at(&format!("ws://{addr}/v1/ws"), None, &pcm, false).await.unwrap();
        assert_eq!(text, "你好世界。", "中间结果不算，定稿按顺序拼起来");
        assert_eq!(server.await.unwrap(), pcm.len(), "服务器收到了全部音频");
    }

    #[test]
    fn aliyun_and_tencent_asr_responses_are_parsed() {
        let ali = json!({"choices": [{"message": {"content": "阿里云百炼语音测试。"}}]});
        let c = parse_aliyun_asr(&ali, 2000).unwrap();
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].lines[0], "阿里云百炼语音测试。");

        let tc = json!({"Response": {"Result": "腾讯云语音识别成功。", "AudioDuration": 1800}});
        let c2 = parse_tencent_asr(&tc, 2000).unwrap();
        assert_eq!(c2.len(), 1);
        assert_eq!(c2[0].lines[0], "腾讯云语音识别成功。");
        assert_eq!(c2[0].end, 1800);

        let tc_err = json!({"Response": {"Error": {"Code": "AuthFailure", "Message": "invalid key"}}});
        assert!(parse_tencent_asr(&tc_err, 1000).is_err());

        let oai = json!({"text": "Hello from Groq"});
        assert_eq!(parse_openai_asr(&oai, 1500).unwrap()[0].lines[0], "Hello from Groq");
    }
}
