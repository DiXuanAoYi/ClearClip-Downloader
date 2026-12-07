//! 划词浮窗 × 清影写作：共用“操作（Action）”清单、智能排序、占位符拼装、敏感内容检测与导入导出。
//!
//! 设计原则：
//! - 内置清单在 Rust 端保留只读默认值，用户设置只保存“覆盖项 + 自定义项”；升级新增内置操作时自动出现；
//! - 提示词拼装集中在后端（[`render_prompt`] + [`build_vsum_req`]），前端只传 `actionId + text + extra`；
//! - 所有核心规则均为纯函数，Linux/Windows 均可跑单元测试。

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::error::{AppError, AppResult};
use crate::AppState;

pub const EVT_CHANGED: &str = "actions://changed";
const MAX_ACTIONS: usize = 100;

/// 单条操作定义（内置与自定义统一结构）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ActionDef {
    /// 内置用固定 id；自定义用 `u_` 前缀
    pub id: String,
    /// 显示名
    pub name: String,
    /// 一个字符或 emoji（可空）
    pub icon: String,
    /// 提示词模板；支持 `{text}` / `{app}` / `{lang}` / `{clipboard}` 及中文别名；内置项为空时沿用默认提示词
    pub prompt: String,
    /// 默认输出方式：`view`（只看）/ `replace`（替换原文）/ `continue`（转入写作窗继续）
    pub output: String,
    /// 内置操作不可删除，只能隐藏；可复制为自定义后修改
    pub builtin: bool,
    /// 是否在划词浮窗一级条常驻
    pub pinned: bool,
    /// 是否隐藏
    pub hidden: bool,
    /// 排序值（越小越靠前）
    pub order: i32,
    /// 仅在这些程序显示（进程名小写，如 `code.exe`）；空表示全部程序
    pub apps: Vec<String>,
    /// 适用的内容类型，用于智能排序：`code` / `question` / `foreign` / `longzh` / `any`
    pub kinds: Vec<String>,
    /// 可选全局快捷键（选中文字后直接执行此操作）
    pub hotkey: String,
    /// 出现在哪些界面：`selbar` / `write`
    pub surfaces: Vec<String>,
}

impl Default for ActionDef {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            icon: String::new(),
            prompt: String::new(),
            output: "view".into(),
            builtin: false,
            pinned: false,
            hidden: false,
            order: 100,
            apps: vec![],
            kinds: vec!["any".into()],
            hotkey: String::new(),
            surfaces: vec!["selbar".into(), "write".into()],
        }
    }
}

/// 文本内容类型（用于划词浮窗智能排序）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextKind {
    Code,
    Question,
    Foreign,
    LongZh,
    Any,
}

impl TextKind {
    pub fn as_str(self) -> &'static str {
        match self {
            TextKind::Code => "code",
            TextKind::Question => "question",
            TextKind::Foreign => "foreign",
            TextKind::LongZh => "longzh",
            TextKind::Any => "any",
        }
    }
}

/// 提示词占位符上下文。
pub struct PromptCtx<'a> {
    pub text: &'a str,
    pub app: &'a str,
    pub lang: &'a str,
    pub clipboard: &'a str,
}

/// 前端调用统一执行接口 `action_run` 的参数。
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ActionRunReq {
    pub action_id: String,
    pub text: String,
    pub app: String,
    pub extra: String,
    pub lang: String,
    pub target: String,
    pub tone: String,
    pub format: String,
    pub custom_format: String,
    pub persona: String,
    pub candidates: u8,
    /// 卡片快捷二次调整：`retry`（再来一次）/ `shorter`（更短）/ `formal`（更正式）
    pub modifier: String,
    /// 操作管理页“试一下”临时传入的提示词（不依赖保存）
    pub prompt_override: String,
}

#[allow(clippy::too_many_arguments)]
fn builtin(id: &str, name: &str, icon: &str, prompt: &str, output: &str, pinned: bool, order: i32, kinds: &[&str], surfaces: &[&str]) -> ActionDef {
    ActionDef {
        id: id.into(),
        name: name.into(),
        icon: icon.into(),
        prompt: prompt.into(),
        output: output.into(),
        builtin: true,
        pinned,
        hidden: false,
        order,
        apps: vec![],
        kinds: kinds.iter().map(|s| (*s).into()).collect(),
        hotkey: String::new(),
        surfaces: surfaces.iter().map(|s| (*s).into()).collect(),
    }
}

/// 只读内置操作清单（包含原写作窗全部 12 个动作，保持 id 不变以兼容 `write_prefs.last_action`，以及划词新增动作）。
/// 一级条默认常驻：`translate`（翻译）、`explain`（解释）、`summarize`（摘要），搭配固定按钮“复制”和“写作”共 5 项。
pub fn builtin_actions() -> Vec<ActionDef> {
    vec![
        builtin(
            "translate",
            "翻译",
            "译",
            "将以下内容翻译为 {lang}，保留原意、语气和原有换行格式，只输出译文。",
            "view",
            true,
            10,
            &["foreign"],
            &["selbar", "write"],
        ),
        builtin(
            "explain",
            "解释",
            "解",
            "用清晰易懂的中文解释说明以下内容的核心含义、背景或要点；如有专业术语一并简明说明。",
            "view",
            true,
            20,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "summarize",
            "摘要",
            "摘",
            "提炼以下内容的核心要点，用简洁条理的要点形式输出摘要，保留关键结论和数字。",
            "view",
            true,
            30,
            &["longzh"],
            &["selbar", "write"],
        ),
        builtin(
            "rewrite",
            "改写",
            "改",
            "在不改变原意的前提下改写以下文字，使表达更自然流畅。只输出改写后的文字。",
            "replace",
            false,
            40,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "expand",
            "扩写",
            "扩",
            "在保持原意和语气一致的前提下对以下内容进行合理扩写，补充清晰的阐述或过渡，不要编造具体数据或事实。只输出扩写后的文字。",
            "replace",
            false,
            50,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "shorten",
            "缩短",
            "缩",
            "明显缩短以下文字的长度，只保留最关键的信息与核心意思。只输出缩短后的文字。",
            "replace",
            false,
            60,
            &["longzh"],
            &["selbar", "write"],
        ),
        builtin(
            "optimize",
            "润色",
            "润",
            "润色以下文字：修正错漏、理顺句式、提升表达清晰度与质感，不改变原意。只输出润色后的文字。",
            "replace",
            false,
            70,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "concise",
            "更简洁",
            "简",
            "去掉赘词和重复表达，让以下文字更精炼直接，保留每个要点。只输出改后的文字。",
            "replace",
            false,
            80,
            &["longzh"],
            &["selbar", "write"],
        ),
        builtin(
            "grammar",
            "语法检查",
            "检",
            "检查以下文字中的错别字、语法错误、标点问题和不通顺之处，并给出修正后的版本。",
            "replace",
            false,
            90,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "answer",
            "回答此问题",
            "答",
            "直接、清晰、准确地回答以下问题；先给结论，再补充必要的简短依据或步骤。",
            "view",
            false,
            100,
            &["question"],
            &["selbar", "write"],
        ),
        builtin(
            "explain_code",
            "解释代码",
            "码",
            "解释以下代码片段的功能、关键逻辑、输入输出以及潜在边界情况或风险，用中文分点说明。",
            "view",
            false,
            110,
            &["code"],
            &["selbar", "write"],
        ),
        builtin(
            "define",
            "释义",
            "词",
            "解释以下词语或短语的含义、词性、常见用法，并给出一两个简短例句。",
            "view",
            false,
            120,
            &["foreign"],
            &["selbar", "write"],
        ),
        builtin(
            "continue",
            "续写",
            "续",
            "沿着以下文字的思路与语气自然续写，只输出续写的新内容，不要重复原文。",
            "replace",
            false,
            130,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "reply",
            "回复",
            "回",
            "以下是一条收到的消息，请帮我拟一条得体、自然的回复（与原消息同语言），只输出回复内容。",
            "continue",
            false,
            140,
            &["question"],
            &["selbar", "write"],
        ),
        builtin(
            "polite",
            "更礼貌",
            "礼",
            "把以下文字改写得更礼貌、客气、得体，不改变原意。只输出改写后的文字。",
            "replace",
            false,
            150,
            &["any"],
            &["selbar", "write"],
        ),
        builtin(
            "persuasive",
            "更有说服力",
            "说",
            "增强以下文字的逻辑性与说服力，使论点更鲜明有力，不夸大或编造事实。只输出改写后的文字。",
            "replace",
            false,
            160,
            &["any"],
            &["selbar", "write"],
        ),
        builtin("persona", "人设", "设", "按照选定的人设语气处理以下内容。", "continue", false, 170, &["any"], &["write"]),
    ]
}

fn is_valid_output(s: &str) -> bool {
    matches!(s, "view" | "replace" | "continue")
}

fn is_valid_kind(s: &str) -> bool {
    matches!(s, "code" | "question" | "foreign" | "longzh" | "any")
}

fn is_valid_surface(s: &str) -> bool {
    matches!(s, "selbar" | "write")
}

/// 清理单条操作定义的非法字段和越界长度。
pub fn sanitize_action(a: &mut ActionDef) {
    a.id = a.id.trim().chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-')).take(40).collect();
    a.name = a.name.trim().chars().filter(|c| !c.is_control()).take(24).collect();
    a.icon = a.icon.trim().chars().filter(|c| !c.is_control()).take(4).collect();
    a.prompt = a.prompt.trim().chars().take(4000).collect();
    if !is_valid_output(a.output.as_str()) {
        a.output = "view".into();
    }
    a.order = a.order.clamp(-9999, 99999);
    let mut seen_apps = HashSet::new();
    a.apps = a.apps.iter().map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty() && s.len() <= 80 && seen_apps.insert(s.clone())).take(40).collect();
    let mut seen_kinds = HashSet::new();
    a.kinds = a.kinds.iter().map(|s| s.trim().to_lowercase()).filter(|s| is_valid_kind(s) && seen_kinds.insert(s.clone())).collect();
    if a.kinds.is_empty() {
        a.kinds = vec!["any".into()];
    }
    a.hotkey = a.hotkey.trim().chars().filter(|c| !c.is_control()).take(40).collect();
    let mut seen_surf = HashSet::new();
    a.surfaces = a.surfaces.iter().map(|s| s.trim().to_lowercase()).filter(|s| is_valid_surface(s) && seen_surf.insert(s.clone())).collect();
    if a.surfaces.is_empty() {
        a.surfaces = vec!["selbar".into(), "write".into()];
    }
}

/// 合并只读内置清单与用户保存的覆盖项 / 自定义项。
/// - 内置操作永不因用户数据缺失而消失（升级新增内置操作自动出现）；
/// - 内置操作强制 `builtin = true`，不可删除，只能隐藏或修改属性；
/// - 自定义操作强制 `builtin = false`，按 `order` 稳定排序。
pub fn merge_actions(overrides: &[ActionDef]) -> Vec<ActionDef> {
    let builtins = builtin_actions();
    let mut ov_map: HashMap<String, ActionDef> = HashMap::new();
    let mut customs: Vec<ActionDef> = Vec::new();
    let builtin_ids: HashSet<String> = builtins.iter().map(|b| b.id.clone()).collect();

    for raw in overrides.iter().take(MAX_ACTIONS) {
        let mut item = raw.clone();
        sanitize_action(&mut item);
        if item.id.is_empty() {
            continue;
        }
        if builtin_ids.contains(&item.id) {
            ov_map.insert(item.id.clone(), item);
        } else if !item.name.is_empty() {
            item.builtin = false;
            if !customs.iter().any(|c| c.id == item.id) {
                customs.push(item);
            }
        }
    }

    let mut out: Vec<(usize, ActionDef)> = Vec::new();
    for (idx, base) in builtins.into_iter().enumerate() {
        let merged = match ov_map.get(&base.id) {
            Some(ov) => {
                let mut m = base.clone();
                if !ov.name.is_empty() {
                    m.name = ov.name.clone();
                }
                if !ov.icon.is_empty() {
                    m.icon = ov.icon.clone();
                }
                if !ov.prompt.is_empty() {
                    m.prompt = ov.prompt.clone();
                }
                m.output = ov.output.clone();
                m.builtin = true;
                m.pinned = ov.pinned;
                m.hidden = ov.hidden;
                m.order = ov.order;
                m.apps = ov.apps.clone();
                m.kinds = ov.kinds.clone();
                m.hotkey = ov.hotkey.clone();
                m.surfaces = ov.surfaces.clone();
                sanitize_action(&mut m);
                m
            }
            None => base,
        };
        out.push((idx, merged));
    }

    let base_len = out.len();
    for (i, mut c) in customs.into_iter().enumerate() {
        c.builtin = false;
        sanitize_action(&mut c);
        out.push((base_len + i, c));
    }

    out.sort_by(|(ia, a), (ib, b)| a.order.cmp(&b.order).then_with(|| ia.cmp(ib)));
    out.into_iter().map(|(_, a)| a).take(MAX_ACTIONS).collect()
}

/// 精简为持久化覆盖项：只保留“被用户改过的内置项”与“全部自定义项”。
/// 未改动过的内置项不落盘，确保后续升级内置文案/默认提示词可平滑生效。
pub fn compact_overrides(list: &[ActionDef]) -> Vec<ActionDef> {
    let builtins: HashMap<String, ActionDef> = builtin_actions().into_iter().map(|a| (a.id.clone(), a)).collect();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut next_custom = 1usize;

    for raw in list.iter().take(MAX_ACTIONS) {
        let mut item = raw.clone();
        sanitize_action(&mut item);
        if item.id.is_empty() {
            if item.name.is_empty() {
                continue;
            }
            loop {
                let cand = format!("u_{next_custom}");
                next_custom += 1;
                if !builtins.contains_key(&cand) && !seen.contains(&cand) {
                    item.id = cand;
                    break;
                }
            }
        }
        if !seen.insert(item.id.clone()) {
            continue;
        }
        if let Some(base) = builtins.get(&item.id) {
            item.builtin = true;
            if &item != base {
                out.push(item);
            }
        } else if !item.name.is_empty() {
            item.builtin = false;
            out.push(item);
        }
    }
    out
}

/// 内置动作是否被用户修改过提示词（若改过，则走自定义提示词执行路径）。
pub fn has_custom_prompt(action: &ActionDef) -> bool {
    if !action.builtin {
        return true;
    }
    match builtin_actions().into_iter().find(|b| b.id == action.id) {
        Some(base) => action.prompt.trim() != base.prompt.trim() && !action.prompt.trim().is_empty(),
        None => true,
    }
}

/// 翻译目标语言自动取反：中文为主 → English，外语为主 → 简体中文。
pub fn auto_target_lang(text: &str) -> &'static str {
    let mut cjk = 0usize;
    let mut kana_or_hangul = 0usize;
    let mut latin = 0usize;
    for ch in text.chars() {
        let u = ch as u32;
        if (0x4E00..=0x9FFF).contains(&u) || (0x3400..=0x4DBF).contains(&u) {
            cjk += 1;
        } else if (0x3040..=0x30FF).contains(&u) || (0xAC00..=0xD7AF).contains(&u) {
            kana_or_hangul += 1;
        } else if ch.is_ascii_alphabetic() || (0x00C0..=0x024F).contains(&u) || (0x0400..=0x04FF).contains(&u) {
            latin += 1;
        }
    }
    // 含日文假名或韩文谚文时视为外语，译成简体中文
    if kana_or_hangul >= 2 {
        return "简体中文";
    }
    if cjk >= 2 && cjk * 3 >= latin {
        "English"
    } else if cjk > 0 && latin == 0 {
        "English"
    } else {
        "简体中文"
    }
}

/// 识别选中文本的类型，用于划词浮窗智能排序。
pub fn detect_text_kind(text: &str) -> TextKind {
    let t = text.trim();
    if t.is_empty() {
        return TextKind::Any;
    }
    if looks_like_code(t) {
        return TextKind::Code;
    }
    if looks_like_question(t) {
        return TextKind::Question;
    }
    let mut cjk = 0usize;
    let mut kana_or_hangul = 0usize;
    let mut foreign_alpha = 0usize;
    for ch in t.chars() {
        let u = ch as u32;
        if (0x4E00..=0x9FFF).contains(&u) || (0x3400..=0x4DBF).contains(&u) {
            cjk += 1;
        } else if (0x3040..=0x30FF).contains(&u) || (0xAC00..=0xD7AF).contains(&u) {
            kana_or_hangul += 1;
        } else if ch.is_ascii_alphabetic() || (0x00C0..=0x024F).contains(&u) || (0x0400..=0x04FF).contains(&u) {
            foreign_alpha += 1;
        }
    }
    if kana_or_hangul >= 2 || (foreign_alpha >= 4 && foreign_alpha > cjk * 2) {
        return TextKind::Foreign;
    }
    if cjk >= 60 {
        return TextKind::LongZh;
    }
    TextKind::Any
}

fn looks_like_code(t: &str) -> bool {
    if t.contains("```") {
        return true;
    }
    let mut score = 0usize;
    let kw_hits = [
        "fn ",
        "pub fn ",
        "let mut ",
        "impl ",
        "struct ",
        "function ",
        "const ",
        "import ",
        "export ",
        "return ",
        "async ",
        "await ",
        "def ",
        "class ",
        "SELECT ",
        "FROM ",
        "console.log(",
        "println!(",
        "#!/",
    ];
    for kw in kw_hits {
        if t.contains(kw) {
            score += 2;
        }
    }
    for sym in ["=>", "->", "::", "!=", "===", "&&", "||", "</", "/>"] {
        if t.contains(sym) {
            score += 1;
        }
    }
    if t.contains('{') && t.contains('}') {
        score += 2;
    }
    if t.lines().count() >= 2 && t.lines().filter(|l| l.trim_end().ends_with(';') || l.starts_with("  ") || l.starts_with('\t')).count() >= 2 {
        score += 2;
    }
    score >= 3
}

fn looks_like_question(t: &str) -> bool {
    let trimmed = t.trim();
    if trimmed.ends_with('?') || trimmed.ends_with('？') {
        return true;
    }
    let lower = trimmed.to_lowercase();
    let en_starts =
        ["what ", "why ", "how ", "when ", "where ", "who ", "which ", "is ", "are ", "can ", "could ", "would ", "should ", "do ", "does ", "did "];
    if en_starts.iter().any(|p| lower.starts_with(p)) && trimmed.chars().count() <= 240 {
        return true;
    }
    let zh_starts = ["为什么", "怎么", "如何", "什么是", "请问", "能否", "可否", "是否", "是不是", "有没有", "哪里", "哪个", "多少"];
    zh_starts.iter().any(|p| trimmed.starts_with(p)) && trimmed.chars().count() <= 160
}

const CODE_EDITOR_EXES: &[&str] = &[
    "code.exe",
    "code - insiders.exe",
    "cursor.exe",
    "windsurf.exe",
    "idea64.exe",
    "pycharm64.exe",
    "webstorm64.exe",
    "clion64.exe",
    "goland64.exe",
    "rustrover64.exe",
    "rider64.exe",
    "datagrip64.exe",
    "devenv.exe",
    "sublime_text.exe",
    "notepad++.exe",
    "zed.exe",
    "neovide.exe",
    "androidstudio64.exe",
    "studio64.exe",
];

const CHAT_APP_EXES: &[&str] = &[
    "weixin.exe",
    "wechat.exe",
    "wechatapp.exe",
    "qq.exe",
    "qqnt.exe",
    "tim.exe",
    "dingtalk.exe",
    "feishu.exe",
    "lark.exe",
    "wxwork.exe",
    "telegram.exe",
    "slack.exe",
    "teams.exe",
    "ms-teams.exe",
    "whatsapp.exe",
    "discord.exe",
    "outlook.exe",
    "olk.exe",
    "foxmail.exe",
    "thunderbird.exe",
    "hxoutlook.exe",
    "mailmaster.exe",
];

pub fn normalize_exe(app: &str) -> String {
    let k = app.trim().to_lowercase();
    k.rsplit(['\\', '/']).next().unwrap_or(&k).to_string()
}

pub fn is_code_editor(exe: &str) -> bool {
    let e = normalize_exe(exe);
    !e.is_empty() && CODE_EDITOR_EXES.contains(&e.as_str())
}

pub fn is_chat_app(exe: &str) -> bool {
    let e = normalize_exe(exe);
    !e.is_empty() && CHAT_APP_EXES.contains(&e.as_str())
}

/// 按目标界面、当前程序和选中内容过滤并智能排序。
pub fn filter_and_sort(actions: &[ActionDef], app: &str, text: &str, surface: &str) -> Vec<ActionDef> {
    let exe = normalize_exe(app);
    let kind = detect_text_kind(text);
    let kind_str = kind.as_str();
    let in_code_app = is_code_editor(&exe);
    let in_chat_app = is_chat_app(&exe);

    let mut scored: Vec<(i32, usize, ActionDef)> = actions
        .iter()
        .enumerate()
        .filter(|(_, a)| {
            if a.hidden {
                return false;
            }
            if !surface.is_empty() && !a.surfaces.iter().any(|s| s == surface) {
                return false;
            }
            if !a.apps.is_empty() && (exe.is_empty() || !a.apps.iter().any(|x| normalize_exe(x) == exe)) {
                return false;
            }
            true
        })
        .map(|(idx, a)| {
            let mut boost: i32 = 0;
            // 明确绑定了当前程序的操作优先
            if !a.apps.is_empty() && !exe.is_empty() {
                boost += 50;
            }
            // 按内容类型智能提升
            if kind != TextKind::Any && a.kinds.iter().any(|k| k == kind_str) {
                boost += 40;
            }
            // 按内容类型精准首推
            match (kind, a.id.as_str()) {
                (TextKind::Code, "explain_code") | (TextKind::Question, "answer") | (TextKind::Foreign, "translate") | (TextKind::LongZh, "summarize") => {
                    boost += 30
                }
                _ => {}
            }
            // 按程序推荐
            if in_code_app && (a.id == "explain_code" || a.kinds.iter().any(|k| k == "code")) {
                boost += 35;
            }
            if in_chat_app && a.id == "reply" {
                boost += 45;
            }
            (boost, idx, a.clone())
        })
        .collect();

    scored.sort_by(|(ba, ia, a), (bb, ib, b)| bb.cmp(ba).then_with(|| a.order.cmp(&b.order)).then_with(|| ia.cmp(ib)));
    scored.into_iter().map(|(_, _, a)| a).collect()
}

/// 提示词模板是否引用了剪贴板占位符。
pub fn template_uses_clipboard(template: &str) -> bool {
    template.contains("{clipboard}") || template.contains("{剪贴板}")
}

/// 单遍扫描替换占位符，避免 `{text}` 中的字面量 `{app}` 等被二次替换。
/// 返回 `(渲染后的字符串, 模板是否显式包含了 text 占位符)`。
pub fn render_prompt(template: &str, ctx: &PromptCtx<'_>) -> (String, bool) {
    let mut out = String::with_capacity(template.len() + 64);
    let mut has_text_placeholder = false;
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open..];
        let matched = if let Some(rem) = after.strip_prefix("{text}") {
            has_text_placeholder = true;
            out.push_str(ctx.text);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{选中文字}") {
            has_text_placeholder = true;
            out.push_str(ctx.text);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{app}") {
            out.push_str(ctx.app);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{程序名}") {
            out.push_str(ctx.app);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{lang}") {
            out.push_str(ctx.lang);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{语言}") {
            out.push_str(ctx.lang);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{clipboard}") {
            out.push_str(ctx.clipboard);
            Some(rem)
        } else if let Some(rem) = after.strip_prefix("{剪贴板}") {
            out.push_str(ctx.clipboard);
            Some(rem)
        } else {
            None
        };
        if let Some(rem) = matched {
            rest = rem;
        } else {
            out.push('{');
            rest = &after[1..];
        }
    }
    out.push_str(rest);
    (out, has_text_placeholder)
}

/// 敏感内容检测（复用 `writebadge::sensitive_name`，并检测常见卡号、密钥、私钥、身份证号、口令赋值）。
pub fn check_sensitive_text(text: &str, control_name: &str) -> Option<&'static str> {
    if !control_name.trim().is_empty() && crate::writebadge::sensitive_name(control_name) {
        return Some("当前输入框可能是密码、验证码或敏感表单");
    }
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    if t.contains("-----BEGIN ") && t.contains("PRIVATE KEY-----") {
        return Some("选中内容疑似包含私钥（Private Key）");
    }
    let key_prefixes = ["sk-", "sk_live_", "sk_test_", "ghp_", "gho_", "ghu_", "ghs_", "AKIA", "AIzaSy", "xoxb-", "xoxp-"];
    for token in t.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '=' | ':' | ',' | ';' | '(' | ')')) {
        if token.len() >= 20 && key_prefixes.iter().any(|p| token.starts_with(p)) {
            return Some("选中内容疑似包含 API 密钥或访问令牌");
        }
    }
    let lower = t.to_lowercase();
    for kw in ["password=", "password:", "passwd=", "secret=", "api_key=", "apikey=", "access_token=", "密码：", "密码:"] {
        if let Some(pos) = lower.find(kw) {
            let after = lower[pos + kw.len()..].trim();
            if after.len() >= 4 {
                return Some("选中内容疑似包含明文密码或密钥");
            }
        }
    }
    if contains_bank_card(t) {
        return Some("选中内容疑似包含银行卡号");
    }
    if contains_cn_id_card(t) {
        return Some("选中内容疑似包含身份证号");
    }
    None
}

fn luhn_ok(digits: &[u8]) -> bool {
    let mut sum = 0u32;
    let mut double = false;
    for &d in digits.iter().rev() {
        let mut v = u32::from(d);
        if double {
            v *= 2;
            if v > 9 {
                v -= 9;
            }
        }
        sum += v;
        double = !double;
    }
    sum % 10 == 0
}

fn contains_bank_card(t: &str) -> bool {
    let mut run: Vec<u8> = Vec::new();
    let check = |digits: &[u8]| -> bool { (16..=19).contains(&digits.len()) && matches!(digits[0], 3 | 4 | 5 | 6) && luhn_ok(digits) };
    for ch in t.chars() {
        if let Some(d) = ch.to_digit(10) {
            run.push(d as u8);
        } else if matches!(ch, ' ' | '-') && !run.is_empty() && run.len() < 19 {
            continue;
        } else {
            if check(&run) {
                return true;
            }
            run.clear();
        }
    }
    check(&run)
}

fn contains_cn_id_card(t: &str) -> bool {
    const WEIGHTS: [u32; 17] = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
    const CODES: [char; 11] = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
    for tok in t.split(|c: char| !c.is_ascii_alphanumeric()) {
        if tok.len() != 18 {
            continue;
        }
        let bytes = tok.as_bytes();
        if !bytes[..17].iter().all(u8::is_ascii_digit) {
            continue;
        }
        let year: u32 = tok[6..10].parse().unwrap_or(0);
        let month: u32 = tok[10..12].parse().unwrap_or(0);
        let day: u32 = tok[12..14].parse().unwrap_or(0);
        if !(1900..=2099).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
            continue;
        }
        let sum: u32 = bytes[..17].iter().zip(WEIGHTS.iter()).map(|(b, w)| u32::from(b - b'0') * w).sum();
        let expect = CODES[(sum % 11) as usize];
        let actual = (bytes[17] as char).to_ascii_uppercase();
        if actual == expect {
            return true;
        }
    }
    false
}

/// 导出用的包装格式。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionsExport {
    pub version: u32,
    pub actions: Vec<ActionDef>,
}

/// 校验并解析导入的 JSON（支持直接数组 `[...]` 或 `{ version, actions: [...] }`）。
pub fn validate_import_actions(raw: &str) -> Result<Vec<ActionDef>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("导入内容为空".into());
    }
    if trimmed.len() > 512 * 1024 {
        return Err("导入文件过大（上限 512 KB）".into());
    }
    let items: Vec<ActionDef> = if let Ok(wrap) = serde_json::from_str::<ActionsExport>(trimmed) {
        wrap.actions
    } else if let Ok(arr) = serde_json::from_str::<Vec<ActionDef>>(trimmed) {
        arr
    } else {
        return Err("JSON 格式不正确，需要操作数组或包含 actions 字段的对象".into());
    };
    if items.is_empty() {
        return Err("导入列表为空".into());
    }
    if items.len() > MAX_ACTIONS {
        return Err(format!("最多导入 {MAX_ACTIONS} 条操作"));
    }
    let builtin_ids: HashSet<String> = builtin_actions().into_iter().map(|b| b.id).collect();
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut seq = 1usize;
    for mut item in items {
        sanitize_action(&mut item);
        if item.name.is_empty() && !builtin_ids.contains(&item.id) {
            return Err("存在缺少名称的自定义操作".into());
        }
        if item.id.is_empty() {
            loop {
                let cand = format!("u_imp_{seq}");
                seq += 1;
                if !builtin_ids.contains(&cand) && !seen.contains(&cand) {
                    item.id = cand;
                    break;
                }
            }
        }
        if !seen.insert(item.id.clone()) {
            continue;
        }
        item.builtin = builtin_ids.contains(&item.id);
        out.push(item);
    }
    if out.is_empty() {
        return Err("没有可导入的有效操作".into());
    }
    Ok(out)
}

/// 把 `ActionDef + ActionRunReq` 统一拼装为 `vsum::Req`（集中管理，前后端共用）。
pub fn build_vsum_req(action: &ActionDef, req: &ActionRunReq, clipboard: &str) -> crate::vsum::Req {
    let target_lang = if !req.target.trim().is_empty() {
        req.target.trim().to_string()
    } else if !req.lang.trim().is_empty() {
        req.lang.trim().to_string()
    } else {
        auto_target_lang(&req.text).to_string()
    };

    let modifier_extra = match req.modifier.trim() {
        "shorter" => "请明显更简短精炼，只保留最核心信息。",
        "formal" => "请改用更正式、专业、得体的书面表达。",
        "retry" => "请换一种更自然清晰的表达方式重新生成，不要照搬常见套话。",
        _ => "",
    };
    let merged_extra = [req.extra.trim(), modifier_extra].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");

    let override_prompt = req.prompt_override.trim();
    let use_custom_prompt =
        !override_prompt.is_empty() || has_custom_prompt(action) || matches!(action.id.as_str(), "expand" | "explain" | "answer" | "explain_code");

    // 1. 未改写提示词的 grammar 走结构化语法检查
    if action.id == "grammar" && override_prompt.is_empty() && !has_custom_prompt(action) && modifier_extra.is_empty() {
        return crate::vsum::Req {
            kind: "grammar".into(),
            text: req.text.clone(),
            write: crate::writing::Opts {
                action: "rewrite".into(),
                page: req.app.clone(),
                extra: merged_extra,
                candidates: req.candidates.max(1),
                ..Default::default()
            },
            ..Default::default()
        };
    }

    // 2. 未改写提示词的 define：单词走 lookup，句子走 explain
    if action.id == "define" && override_prompt.is_empty() && !has_custom_prompt(action) && modifier_extra.is_empty() {
        let trimmed = req.text.trim();
        let is_single_word = !trimmed.is_empty() && trimmed.chars().count() <= 40 && !trimmed.contains('\n') && trimmed.split_whitespace().count() <= 3;
        if is_single_word {
            return crate::vsum::Req { kind: "lookup".into(), text: trimmed.to_string(), title: req.app.clone(), lang: target_lang, ..Default::default() };
        }
        return crate::vsum::Req { kind: "explain".into(), text: req.text.clone(), title: req.app.clone(), lang: target_lang, ..Default::default() };
    }

    // 3. 使用自定义提示词或新增内置提示词（支持占位符替换）
    if use_custom_prompt {
        let tpl = if !override_prompt.is_empty() { override_prompt } else { action.prompt.as_str() };
        let ctx = PromptCtx { text: req.text.trim(), app: req.app.trim(), lang: &target_lang, clipboard: clipboard.trim() };
        let (rendered, has_text) = render_prompt(tpl, &ctx);
        let mut opts = crate::writing::Opts {
            action: "custom".into(),
            custom_prompt: rendered,
            custom_prompt_has_text: has_text,
            extra: merged_extra,
            target: if action.id == "translate" { target_lang } else { String::new() },
            tone: if req.tone.is_empty() { "auto".into() } else { req.tone.clone() },
            format: if req.format.is_empty() { "auto".into() } else { req.format.clone() },
            custom_format: req.custom_format.clone(),
            page: req.app.clone(),
            candidates: req.candidates.max(1),
            ..Default::default()
        };
        if req.modifier == "shorter" {
            opts.length = "short".into();
        } else if req.modifier == "formal" {
            opts.formality = "formal".into();
        }
        return crate::vsum::Req { kind: "write".into(), text: req.text.clone(), write: opts, ..Default::default() };
    }

    // 4. 其余原生内置写作动作（translate / summarize / rewrite / optimize / concise / shorten / continue / reply / polite / persuasive / persona）
    let mut opts = crate::writing::Opts {
        action: action.id.clone(),
        extra: merged_extra,
        target: if action.id == "translate" { target_lang } else { String::new() },
        tone: if req.tone.is_empty() { "auto".into() } else { req.tone.clone() },
        format: if req.format.is_empty() { "auto".into() } else { req.format.clone() },
        custom_format: req.custom_format.clone(),
        page: req.app.clone(),
        persona: if action.id == "persona" { req.persona.clone() } else { String::new() },
        candidates: req.candidates.max(1),
        ..Default::default()
    };
    if req.modifier == "shorter" {
        opts.length = "short".into();
    } else if req.modifier == "formal" {
        opts.formality = "formal".into();
    }
    crate::vsum::Req { kind: "write".into(), text: req.text.clone(), write: opts, ..Default::default() }
}

/// 收集当前所有启用的操作级全局快捷键（用于注册与冲突检测）。
pub fn action_hotkeys(overrides: &[ActionDef]) -> Vec<(String, String, String)> {
    merge_actions(overrides).into_iter().filter(|a| !a.hidden && !a.hotkey.trim().is_empty()).map(|a| (a.id, a.name, a.hotkey)).collect()
}

// ---------- Tauri 命令 ----------

#[tauri::command]
pub fn actions_list(state: tauri::State<'_, Arc<AppState>>) -> Vec<ActionDef> {
    let cfg = state.settings_raw();
    merge_actions(&cfg.selbar.actions)
}

#[tauri::command]
pub fn actions_save(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, actions: Vec<ActionDef>) -> AppResult<Vec<ActionDef>> {
    let compacted = compact_overrides(&actions);
    let shortcut = state.settings_raw().shortcut;
    state.update_settings(|s| {
        s.selbar.actions = compacted;
        s.selbar.sanitize();
    })?;
    crate::commands::apply_shortcut(&app, &shortcut);
    let merged = merge_actions(&state.settings_raw().selbar.actions);
    let _ = app.emit(EVT_CHANGED, ());
    Ok(merged)
}

#[tauri::command]
pub fn actions_reset(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, keep_custom: bool) -> AppResult<Vec<ActionDef>> {
    let shortcut = state.settings_raw().shortcut;
    state.update_settings(|s| {
        if keep_custom {
            let builtin_ids: HashSet<String> = builtin_actions().into_iter().map(|b| b.id).collect();
            s.selbar.actions.retain(|a| !builtin_ids.contains(&a.id));
        } else {
            s.selbar.actions.clear();
        }
        s.selbar.sanitize();
    })?;
    crate::commands::apply_shortcut(&app, &shortcut);
    let merged = merge_actions(&state.settings_raw().selbar.actions);
    let _ = app.emit(EVT_CHANGED, ());
    Ok(merged)
}

#[tauri::command]
pub fn actions_export(state: tauri::State<'_, Arc<AppState>>) -> AppResult<String> {
    let merged = merge_actions(&state.settings_raw().selbar.actions);
    let payload = ActionsExport { version: 1, actions: merged };
    serde_json::to_string_pretty(&payload).map_err(|e| AppError::msg(format!("导出失败：{e}")))
}

#[tauri::command]
pub fn actions_import(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, raw: String, mode: String) -> AppResult<Vec<ActionDef>> {
    let incoming = validate_import_actions(&raw).map_err(AppError::invalid)?;
    let shortcut = state.settings_raw().shortcut;
    state.update_settings(|s| {
        let next = if mode == "replace" {
            incoming
        } else {
            let mut cur = merge_actions(&s.selbar.actions);
            for inc in incoming {
                if let Some(pos) = cur.iter().position(|x| x.id == inc.id) {
                    cur[pos] = inc;
                } else {
                    cur.push(inc);
                }
            }
            cur
        };
        s.selbar.actions = compact_overrides(&next);
        s.selbar.sanitize();
    })?;
    crate::commands::apply_shortcut(&app, &shortcut);
    let merged = merge_actions(&state.settings_raw().selbar.actions);
    let _ = app.emit(EVT_CHANGED, ());
    Ok(merged)
}

#[tauri::command]
pub fn action_run(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, req: ActionRunReq) -> Result<u64, String> {
    if req.text.trim().is_empty() {
        return Err("没有可处理的文字。".into());
    }
    let settings = state.settings_raw();
    let list = merge_actions(&settings.selbar.actions);
    let action = list
        .into_iter()
        .find(|a| a.id == req.action_id)
        .or_else(|| {
            if !req.prompt_override.trim().is_empty() {
                Some(ActionDef { id: "u_preview".into(), name: "预览".into(), prompt: req.prompt_override.clone(), ..Default::default() })
            } else {
                None
            }
        })
        .ok_or_else(|| "找不到对应的操作。".to_string())?;

    let tpl = if !req.prompt_override.trim().is_empty() { req.prompt_override.as_str() } else { action.prompt.as_str() };
    let clipboard = if template_uses_clipboard(tpl) { app.clipboard().read_text().unwrap_or_default().chars().take(4000).collect() } else { String::new() };

    let mut vsum_req = build_vsum_req(&action, &req, &clipboard);
    if vsum_req.write.route.is_empty() {
        vsum_req.write.route = settings.writing.route.clone();
    }
    if vsum_req.write.candidates == 0 {
        vsum_req.write.candidates = settings.writing.candidates.max(1);
    }
    crate::vsum::start(&app, vsum_req).map_err(|e| e.message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_pinned_matches_owner_decision() {
        let pinned: Vec<String> = builtin_actions().into_iter().filter(|a| a.pinned).map(|a| a.name).collect();
        assert_eq!(pinned, vec!["翻译", "解释", "摘要"]);
    }

    #[test]
    fn merge_keeps_new_builtins_and_applies_overrides() {
        let overrides = vec![
            ActionDef { id: "translate".into(), name: "中英互译".into(), pinned: false, hidden: false, order: 99, ..Default::default() },
            ActionDef {
                id: "u_my".into(), name: "转要点".into(), prompt: "把 {text} 转成 3 条要点".into(), pinned: true, order: 5, ..Default::default()
            },
        ];
        let merged = merge_actions(&overrides);
        // 即使覆盖项里只有 1 个内置，其余所有内置都自动保留
        assert_eq!(merged.len(), builtin_actions().len() + 1);
        assert_eq!(merged[0].id, "u_my");
        assert!(!merged[0].builtin);
        let tr = merged.iter().find(|a| a.id == "translate").unwrap();
        assert!(tr.builtin);
        assert_eq!(tr.name, "中英互译");
        assert!(!tr.pinned);
        assert_eq!(tr.order, 99);
    }

    #[test]
    fn compact_overrides_only_stores_changed_or_custom() {
        let mut list = builtin_actions();
        list.push(ActionDef { id: "u_1".into(), name: "自定义".into(), prompt: "处理 {text}".into(), ..Default::default() });
        let compacted = compact_overrides(&list);
        assert_eq!(compacted.len(), 1);
        assert_eq!(compacted[0].id, "u_1");
    }

    #[test]
    fn detect_kind_covers_all_cases() {
        assert_eq!(detect_text_kind("pub fn main() { let x = 1 => println!(\"hi\"); }"), TextKind::Code);
        assert_eq!(detect_text_kind("为什么 Rust 不需要垃圾回收？"), TextKind::Question);
        assert_eq!(detect_text_kind("How does async/await work in JavaScript"), TextKind::Question);
        assert_eq!(detect_text_kind("The quick brown fox jumps over the lazy dog."), TextKind::Foreign);
        assert_eq!(detect_text_kind("今日はとても良い天気ですね。"), TextKind::Foreign);
        let long_zh = "这是一段比较长的中文内容用于测试自动摘要识别。".repeat(4);
        assert_eq!(detect_text_kind(&long_zh), TextKind::LongZh);
        assert_eq!(detect_text_kind("简短的一句话"), TextKind::Any);
    }

    #[test]
    fn auto_target_lang_flips_direction() {
        assert_eq!(auto_target_lang("你好世界，今天天气不错"), "English");
        assert_eq!(auto_target_lang("Hello world, how are you today?"), "简体中文");
        assert_eq!(auto_target_lang("こんにちは世界"), "简体中文");
        assert_eq!(auto_target_lang("안녕하세요"), "简体中文");
    }

    #[test]
    fn render_prompt_replaces_all_placeholders_without_reexpanding_text() {
        let ctx = PromptCtx { text: "原文里带着 {app} 和 {clipboard}", app: "code.exe", lang: "English", clipboard: "剪贴板内容" };
        let (out, has_text) = render_prompt("来自 {程序名}({app})，目标 {语言}({lang})，参考 {剪贴板}：\n{选中文字}", &ctx);
        assert!(has_text);
        assert!(out.contains("来自 code.exe(code.exe)"));
        assert!(out.contains("目标 English(English)"));
        assert!(out.contains("参考 剪贴板内容"));
        // 原文内部的 {app} 必须原样保留，不能被二次展开
        assert!(out.contains("原文里带着 {app} 和 {clipboard}"));
    }

    #[test]
    fn filter_and_sort_respects_apps_and_smart_ranking() {
        let mut list = builtin_actions();
        list.push(ActionDef {
            id: "u_code_only".into(),
            name: "写单测".into(),
            prompt: "为代码写测试".into(),
            apps: vec!["code.exe".into()],
            kinds: vec!["code".into()],
            surfaces: vec!["selbar".into()],
            order: 200,
            ..Default::default()
        });
        let in_vscode = filter_and_sort(&list, "Code.exe", "const fn = (a) => { return a + 1; }", "selbar");
        assert!(in_vscode.iter().any(|a| a.id == "u_code_only"));
        // explain_code 或绑定 code.exe 的代码类操作应排在最前
        let top2: Vec<&str> = in_vscode.iter().take(2).map(|a| a.id.as_str()).collect();
        assert!(top2.contains(&"explain_code"));
        assert!(top2.contains(&"u_code_only"));

        let in_notepad = filter_and_sort(&list, "notepad.exe", "今天天气不错", "selbar");
        assert!(!in_notepad.iter().any(|a| a.id == "u_code_only"));

        let in_wechat = filter_and_sort(&list, "WeChat.exe", "周六方便加个班吗？", "selbar");
        assert_eq!(in_wechat[0].id, "reply");
    }

    #[test]
    fn sensitive_detection_catches_secrets_without_false_positives() {
        assert!(check_sensitive_text("hello", "请输入银行卡密码").is_some());
        assert!(check_sensitive_text("sk-1234567890abcdefghij123456", "").is_some());
        assert!(check_sensitive_text("-----BEGIN RSA PRIVATE KEY-----\nabc", "").is_some());
        assert!(check_sensitive_text("卡号 4532 0151 1283 0366", "").is_some());
        assert!(check_sensitive_text("password=MySecret123", "").is_some());
        assert!(check_sensitive_text("这是一段普通的技术文档说明，版本号 20260412", "正文编辑器").is_none());
    }

    #[test]
    fn validate_import_handles_array_and_wrapper() {
        let arr = r#"[{"id":"u_demo","name":"提炼待办","prompt":"提取 {text} 的待办事项"}]"#;
        let parsed = validate_import_actions(arr).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].id, "u_demo");
        assert!(!parsed[0].builtin);

        let wrapped = r#"{"version":1,"actions":[{"id":"translate","name":"译成英文","pinned":true}]}"#;
        let parsed2 = validate_import_actions(wrapped).unwrap();
        assert_eq!(parsed2[0].id, "translate");
        assert!(parsed2[0].builtin);

        assert!(validate_import_actions("{bad json").is_err());
        assert!(validate_import_actions("[]").is_err());
    }
}
