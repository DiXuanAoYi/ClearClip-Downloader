//! 全局划词浮窗（桌面端，不限于浏览器）：
//!
//! 架构设计（Windows 生产级三层取词 + 严格防误触 + 确定性关闭状态机）：
//! 1. 低级鼠标钩子（`WH_MOUSE_LL`，纯非阻塞 `try_lock`）监听左键按下/抬起、右键/中键、滚轮；
//! 2. 严格手势与目标前置过滤（杜绝点文件、拖标题栏、拉边框、快捷键组合误弹）：
//!    - 自身窗口、锁屏状态、全屏应用、用户排除列表、扩展已开启划词工具条的浏览器；
//!    - 鼠标按下起点在浮窗内部时，抬起绝不视为新划词；
//!    - 按住 Ctrl / Alt / Win / 右键 / 中键时不触发；
//!    - 鼠标按下到抬起期间前景窗口位置或尺寸发生变化（拖动标题栏/缩放边框）直接跳过；
//!    - 非文本系统外壳/文件管理器（Explorer、TotalCmd、Everything 等）与非文本 Win32 控件类（`SysListView32`、`DirectUIHWND` 等）绝不触发剪贴板探测；
//! 3. 三层高成功率取词管线（**必须真实取到 ≥2 字符才弹出，绝不盲弹空浮窗**）：
//!    - 第一层（零副作用）：Windows UI Automation（`TextPattern` / `TextPattern2`），从光标处与焦点元素分别向上遍历父节点（最多 4 层），覆盖现代编辑器与多数桌面应用；
//!    - 第二层（零副作用）：Win32 经典 `Edit` / `RichEdit` 控件 `EM_GETSEL` + `WM_GETTEXT`；
//!    - 第三层（安全剪贴板探测并还原，默认开启）：对微信、QQ、Electron、WPS、PDF 等不支持 UIA 选区的安全程序，
//!      静默清影自身剪贴板下载监听 → 跳过含图片/文件的剪贴板 → 发一次 `Ctrl+C` 并轮询 `GetClipboardSequenceNumber()` →
//!      拒绝 `CF_HDROP` 文件列表 → 读取文本后立即还原原剪贴板；未选中任何文字时序号不变、零副作用、不弹窗；
//! 4. 确定性显示/关闭状态机：
//!    - 单调递增世代号 `GEN` 防止异步 `run_on_main_thread` 竞态重现；
//!    - 全部 6 条关闭路径：点 `✕`（前端事件 + 鼠标钩子右上角兜底）、点击浮窗外任意处、按 `Esc`、在浮窗外滚轮、切换前景窗口、悬停感知超时自动收起。
//!
//! 纯逻辑（触发过滤、应用/控件分类、剪贴板探测准入、坐标避让、文本清洗、命中检测）均在跨平台部分，Linux/Windows 均可跑单元测试。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::error::{AppError, AppResult};
use crate::settings::SelbarSettings;
use crate::writeassist::Copied;
use crate::AppState;

pub const LABEL: &str = "selbar";
pub const EVT_SHOW: &str = "selbar://show";
pub const EVT_HIDE: &str = "selbar://hide";

/// 内置终端程序名单：绝不向终端自动发 Ctrl+C（会发 SIGINT 中断命令）。
const TERMINAL_EXES: &[&str] = &[
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "windowsterminal.exe",
    "wezterm-gui.exe",
    "alacritty.exe",
    "mintty.exe",
    "conhost.exe",
    "hyper.exe",
    "tabby.exe",
    "wt.exe",
    "git-bash.exe",
];

/// 系统外壳与文件管理器名单：绝不对其使用剪贴板探测（在文件管理器里按 Ctrl+C 会复制文件），
/// 仅在 UIA TextPattern 或 Win32 Edit（如地址栏、重命名输入框）明确读到选中文字时弹出。
const SHELL_EXES: &[&str] = &[
    "explorer.exe",
    "searchhost.exe",
    "shellexperiencehost.exe",
    "startmenuexperiencehost.exe",
    "taskmgr.exe",
    "lockapp.exe",
    "files.exe",
    "totalcmd.exe",
    "totalcmd64.exe",
    "dopus.exe",
    "everything.exe",
    "xyplorer.exe",
    "q-dir.exe",
];

/// 明确属于文件列表、桌面、任务栏、按钮、滚动条等非正文区域的 Win32 窗口类名（小写比对）。
const NON_TEXT_WIN_CLASSES: &[&str] = &[
    "syslistview32",
    "directuihwnd",
    "systreeview32",
    "shell_traywnd",
    "traynotifywnd",
    "mstasklistwclass",
    "progman",
    "workerw",
    "rebarwindow32",
    "toolbarwindow32",
    "scrollbar",
    "msctls_trackbar32",
    "button",
    "sysheader32",
    "systabcontrol32",
    "combolbox",
];

pub fn is_terminal_exe(exe: &str) -> bool {
    let e = exe.trim().to_lowercase();
    !e.is_empty() && TERMINAL_EXES.iter().any(|t| *t == e)
}

pub fn is_shell_exe(exe: &str) -> bool {
    let e = exe.trim().to_lowercase();
    !e.is_empty() && SHELL_EXES.iter().any(|t| *t == e)
}

pub fn is_non_text_win_class(class: &str) -> bool {
    let c = class.trim().to_lowercase();
    !c.is_empty() && NON_TEXT_WIN_CLASSES.iter().any(|t| *t == c)
}

pub fn is_edit_win_class(class: &str) -> bool {
    let c = class.trim().to_lowercase();
    c == "edit" || c.starts_with("richedit")
}

/// 判断是否允许对该目标执行第三层“安全剪贴板探测并还原”。
pub fn can_use_clipboard_probe(exe: &str, win_class: &str, cfg: &SelbarSettings) -> bool {
    cfg.clipboard_fallback && !is_terminal_exe(exe) && !is_shell_exe(exe) && !is_non_text_win_class(win_class)
}

#[derive(Debug, Clone)]
pub struct TriggerCtx {
    pub exe: String,
    pub own: bool,
    pub fullscreen: bool,
    pub locked: bool,
    pub drag_dist_sq: i64,
    pub double_click: bool,
    pub modifier_held: bool,
    pub window_moved: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    Disabled,
    Locked,
    Own,
    Fullscreen,
    OffApp,
    Extension,
    ModifierHeld,
    WindowMoved,
    GestureTooSmall,
}

/// 判断这次鼠标抬起是否应该进入取词阶段。
pub fn should_trigger(ctx: &TriggerCtx, cfg: &SelbarSettings, now: i64) -> Result<(), Skip> {
    if !cfg.enabled {
        return Err(Skip::Disabled);
    }
    if ctx.locked {
        return Err(Skip::Locked);
    }
    if ctx.own {
        return Err(Skip::Own);
    }
    if ctx.fullscreen {
        return Err(Skip::Fullscreen);
    }
    if cfg.app_off(&ctx.exe) {
        return Err(Skip::OffApp);
    }
    if crate::writebadge::ext_covers_selbar(&ctx.exe, now) {
        return Err(Skip::Extension);
    }
    if ctx.modifier_held {
        return Err(Skip::ModifierHeld);
    }
    if ctx.window_moved {
        return Err(Skip::WindowMoved);
    }
    if !ctx.double_click && ctx.drag_dist_sq < 64 {
        return Err(Skip::GestureTooSmall);
    }
    Ok(())
}

/// 浮窗位置：优先放在光标上方 12px（物理像素），顶部放不下时改放下方 14px，始终限制在工作区内。
pub fn place_bar(cursor: (i32, i32), size: (i32, i32), area: (i32, i32, i32, i32)) -> (i32, i32) {
    let (ax, ay, aw, ah) = area;
    let x = (cursor.0 - size.0 / 2).min(ax + aw - size.0 - 8).max(ax + 8);
    let above = cursor.1 - size.1 - 12;
    let y = if above >= ay + 8 { above } else { (cursor.1 + 14).min(ay + ah - size.1 - 8).max(ay + 8) };
    (x, y)
}

/// 把任意矩形左上角限制在屏幕工作区内（用于 AI 卡片展开后尺寸变大时防止裁出屏幕）。
pub fn clamp_to_area(pos: (i32, i32), size: (i32, i32), area: (i32, i32, i32, i32)) -> (i32, i32) {
    let (ax, ay, aw, ah) = area;
    let max_x = (ax + aw - size.0 - 8).max(ax + 8);
    let max_y = (ay + ah - size.1 - 8).max(ay + 8);
    (pos.0.clamp(ax + 8, max_x), pos.1.clamp(ay + 8, max_y))
}

#[cfg(any(windows, test))]
fn in_rect(x: i32, y: i32, rect: (i32, i32, i32, i32)) -> bool {
    let (l, t, r, b) = rect;
    x >= l && x <= r && y >= t && y <= b
}

/// 紧凑条模式下右上角 `✕` 关闭热区判定（物理像素）。
#[cfg(any(windows, test))]
fn in_close_rect(x: i32, y: i32, rect: (i32, i32, i32, i32), scale: f64) -> bool {
    let (_l, t, r, b) = rect;
    let s = scale.clamp(1.0, 4.0);
    let w = (44.0 * s).round() as i32;
    let h = ((48.0 * s).round() as i32).min((b - t).max(0));
    x >= r - w && x <= r && y >= t && y <= t + h
}

/// 整理复制原文：统一换行符、保留内部换行和缩进，去掉首尾多余换行；纯空白返回空串。
pub fn clean_copy_text(raw: &str) -> String {
    let norm = raw.replace("\r\n", "\n").replace('\r', "\n");
    if norm.trim().is_empty() {
        return String::new();
    }
    norm.trim_matches('\n').to_string()
}

/// 折叠空白后的单行摘要文本（用于翻译/查词展示）。
pub fn collapse_text(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelbarPayload {
    pub text: String,
    pub raw_text: String,
    pub app: String,
    pub has_text: bool,
    pub seq: u64,
    /// 目标位置是否可写（输入框 / 编辑器），供“替换原文”判断是否展示
    pub can_replace: bool,
    /// 控件名或选区内容命中的敏感提示（空表示无敏感告警）
    pub sensitive_hint: String,
    /// 由某个操作的全局快捷键触发时，自动执行该操作 id
    pub auto_action: String,
}

#[derive(Debug, Clone, Default)]
struct ActiveState {
    payload: Option<SelbarPayload>,
    hwnd: isize,
}

static STATE: Mutex<ActiveState> = Mutex::new(ActiveState { payload: None, hwnd: 0 });
static SEQ: AtomicU64 = AtomicU64::new(1);
/// 每次显示或隐藏递增，用于取消队列里已经过期的 `show_no_activate_at`。
static GEN: AtomicU64 = AtomicU64::new(1);
static VISIBLE: AtomicBool = AtomicBool::new(false);
static CARD_OPEN: AtomicBool = AtomicBool::new(false);
static SELBAR_RECT: Mutex<Option<(i32, i32, i32, i32)>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn ignore_clipboard(app: &AppHandle, text: &str) {
    if let Some(st) = app.try_state::<Arc<AppState>>() {
        *lock(&st.clipboard_ignore) = Some(text.to_string());
    }
}

static CLOSED_AT_MS: AtomicU64 = AtomicU64::new(0);
static CLOSED_KEY: Mutex<String> = Mutex::new(String::new());

fn unix_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 同一段文字在同一程序里：用户主动关掉之后，在选区没变之前不再重复弹出。
fn close_key(app_exe: &str, raw: &str) -> String {
    format!("{app_exe}\u{1}{raw}")
}

/// 用户主动关闭（点 ✕ / Esc）：记下当前选区，避免随后原地点击或双击又把浮窗弹出来。
pub fn user_close(app: &AppHandle) {
    user_close_reason(app, "用户关闭");
}

fn user_close_reason(app: &AppHandle, reason: &str) {
    let key = lock(&STATE).payload.as_ref().map(|p| close_key(&p.app, &p.raw_text)).unwrap_or_default();
    *lock(&CLOSED_KEY) = key;
    CLOSED_AT_MS.store(unix_ms(), Ordering::Relaxed);
    hide_reason(app, reason);
}

/// 刚被用户关闭不久（650ms 内），或者是关闭时同一段文字：不要再弹。
#[cfg(any(windows, test))]
fn recently_closed(app_exe: &str, raw: &str) -> bool {
    if unix_ms().saturating_sub(CLOSED_AT_MS.load(Ordering::Relaxed)) < 650 {
        return true;
    }
    !raw.is_empty() && *lock(&CLOSED_KEY) == close_key(app_exe, raw)
}

/// 隐藏全局划词浮窗。
pub fn hide(app: &AppHandle) {
    hide_reason(app, "隐藏");
}

fn hide_reason(app: &AppHandle, reason: &str) {
    GEN.fetch_add(1, Ordering::SeqCst);
    let was_visible = VISIBLE.swap(false, Ordering::SeqCst);
    CARD_OPEN.store(false, Ordering::SeqCst);
    *lock(&SELBAR_RECT) = None;
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.emit(EVT_HIDE, ());
        crate::winframe::hide_win(&w);
    }
    if was_visible {
        log::info!("全局划词：已隐藏（{reason}）");
    }
}

/// 快捷键手动呼出（非 Windows 兜底，Windows 也可用于手动触发）。
pub fn hotkey(app: &AppHandle) {
    hotkey_with_action(app, "");
}

/// 某个操作绑定的全局快捷键触发：直接取选区并弹出划词浮窗自动执行该操作。
pub fn hotkey_action(app: &AppHandle, action_id: &str) {
    hotkey_with_action(app, action_id);
}

fn hotkey_with_action(app: &AppHandle, action_id: &str) {
    if app.try_state::<Arc<AppState>>().is_some_and(|st| crate::security::status(&st).locked) {
        return;
    }
    let app = app.clone();
    let action_id = action_id.trim().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let (hwnd, exe) = crate::writeassist::foreground();
        let _guard = crate::clipboard::suppress_watcher();
        let snap = crate::writeassist::ClipboardSnapshot::capture();
        let prev = snap.text_preview().map(str::to_string).or_else(|| app.clipboard().read_text().ok());
        let copied = if snap.can_probe() { crate::writeassist::copy_selection_now() } else { Copied::Skipped };
        let raw = match copied {
            Copied::Text(t) => {
                let cleaned = clean_copy_text(&t);
                if let Some(old) = snap.text_preview() {
                    ignore_clipboard(&app, old);
                }
                snap.restore();
                cleaned
            }
            _ => prev.map(|t| clean_copy_text(&t)).unwrap_or_default(),
        };
        if raw.is_empty() {
            return;
        }
        let sensitive_hint = crate::actions::check_sensitive_text(&raw, "").unwrap_or("").to_string();
        let payload = SelbarPayload {
            text: collapse_text(&raw),
            raw_text: raw,
            app: exe,
            has_text: true,
            seq: SEQ.fetch_add(1, Ordering::Relaxed),
            can_replace: false,
            sensitive_hint,
            auto_action: action_id,
        };
        {
            let mut s = lock(&STATE);
            s.payload = Some(payload.clone());
            s.hwnd = hwnd;
        }
        let pos = cursor_or_center(&app);
        show_window(&app, pos, &payload);
    });
}

fn cursor_or_center(app: &AppHandle) -> (i32, i32) {
    #[cfg(windows)]
    {
        if let Some(p) = win::cursor_pos() {
            return p;
        }
    }
    if let Ok(Some(m)) = app.primary_monitor() {
        let pos = m.work_area().position;
        let sz = m.work_area().size;
        return (pos.x + sz.width as i32 / 2, pos.y + sz.height as i32 / 3);
    }
    (400, 300)
}

fn show_window(app: &AppHandle, cursor: (i32, i32), payload: &SelbarPayload) {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let bar_w_logical = 356.0_f64;
    let bar_h_logical = 46.0_f64;
    let monitor = app.monitor_from_point(f64::from(cursor.0), f64::from(cursor.1)).ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let (area, scale) = monitor
        .map(|m| {
            (
                (m.work_area().position.x, m.work_area().position.y, m.work_area().size.width as i32, m.work_area().size.height as i32),
                m.scale_factor().clamp(1.0, 4.0),
            )
        })
        .unwrap_or(((0, 0, 1920, 1080), 1.0));
    let phys_w = (bar_w_logical * scale).round() as i32;
    let phys_h = (bar_h_logical * scale).round() as i32;
    let (x, y) = place_bar(cursor, (phys_w, phys_h), area);

    let my_gen = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    CARD_OPEN.store(false, Ordering::SeqCst);
    VISIBLE.store(true, Ordering::SeqCst);
    *lock(&SELBAR_RECT) = Some((x, y, x + phys_w, y + phys_h));

    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.emit(EVT_SHOW, payload);
        crate::winframe::show_no_activate_at(&w, x, y, move || GEN.load(Ordering::SeqCst) == my_gen);
        return;
    }
    if !crate::webhealth::should_try() {
        VISIBLE.store(false, Ordering::SeqCst);
        *lock(&SELBAR_RECT) = None;
        return;
    }
    let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#selbar".into()))
        .title("清影划词浮窗")
        .inner_size(bar_w_logical, bar_h_logical)
        .resizable(false)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build();
    match built {
        Ok(w) => {
            crate::webhealth::note_ok();
            crate::winframe::guard(&w);
            let _ = w.emit(EVT_SHOW, payload);
            crate::winframe::show_no_activate_at(&w, x, y, move || GEN.load(Ordering::SeqCst) == my_gen);
        }
        Err(e) => {
            VISIBLE.store(false, Ordering::SeqCst);
            *lock(&SELBAR_RECT) = None;
            if !crate::webhealth::note_failure(app, "划词浮窗", &e) {
                log::warn!("创建全局划词浮窗失败：{e}");
            }
        }
    }
}

/// 按需把目标窗口选中的文字取出来；`keep_in_clipboard` 为 true 时保留在剪贴板（用于「复制」动作）。
fn resolve_text(app: &AppHandle, keep_in_clipboard: bool) -> (String, isize, String) {
    let (cached, hwnd, exe) = {
        let s = lock(&STATE);
        let p = s.payload.clone().unwrap_or_default();
        (if p.has_text { p.raw_text } else { String::new() }, s.hwnd, p.app)
    };
    if !cached.is_empty() {
        if keep_in_clipboard {
            ignore_clipboard(app, &cached);
            let _ = app.clipboard().write_text(cached.clone());
        }
        return (cached, hwnd, exe);
    }
    let _guard = crate::clipboard::suppress_watcher();
    let snap = if keep_in_clipboard { None } else { Some(crate::writeassist::ClipboardSnapshot::capture()) };
    if hwnd != 0 {
        crate::writeassist::activate_window(hwnd);
    }
    let can_probe = snap.as_ref().is_none_or(|s| s.can_probe());
    let got = if can_probe {
        match crate::writeassist::copy_selection_now() {
            Copied::Text(t) => clean_copy_text(&t),
            _ => String::new(),
        }
    } else {
        String::new()
    };
    if keep_in_clipboard {
        if !got.is_empty() {
            ignore_clipboard(app, &got);
        }
    } else if let Some(s) = snap {
        if !got.is_empty() {
            if let Some(old) = s.text_preview() {
                ignore_clipboard(app, old);
            }
            s.restore();
        }
    }
    if !got.is_empty() {
        let mut s = lock(&STATE);
        if let Some(p) = s.payload.as_mut() {
            p.raw_text = got.clone();
            p.text = collapse_text(&got);
            p.has_text = true;
        }
    }
    (got, hwnd, exe)
}

#[tauri::command]
pub fn selbar_state() -> Option<SelbarPayload> {
    lock(&STATE).payload.clone()
}

#[tauri::command]
pub async fn selbar_copy(app: AppHandle) -> AppResult<bool> {
    let app2 = app.clone();
    let ok = tauri::async_runtime::spawn_blocking(move || {
        let (text, _, _) = resolve_text(&app2, true);
        !text.is_empty()
    })
    .await
    .map_err(|e| AppError::msg(format!("复制失败：{e}")))?;
    Ok(ok)
}

#[tauri::command]
pub async fn selbar_resolve(app: AppHandle) -> AppResult<String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || resolve_text(&app2, false).0).await.map_err(|e| AppError::msg(format!("取词失败：{e}")))
}

#[tauri::command]
pub async fn selbar_excerpt(app: AppHandle) -> AppResult<bool> {
    let app2 = app.clone();
    let (raw, _, exe) = tauri::async_runtime::spawn_blocking(move || resolve_text(&app2, false)).await.map_err(|e| AppError::msg(format!("取词失败：{e}")))?;
    if raw.is_empty() {
        return Ok(false);
    }
    let st = app.state::<Arc<AppState>>();
    let _ = crate::excerpts::add(&st.data_dir, &raw, &exe)?;
    let _ = app.emit(crate::excerpts::EVT_CHANGED, ());
    hide_reason(&app, "摘录完成");
    Ok(true)
}

#[tauri::command]
pub async fn selbar_write(app: AppHandle) -> AppResult<bool> {
    let app2 = app.clone();
    let (raw, hwnd, exe) =
        tauri::async_runtime::spawn_blocking(move || resolve_text(&app2, false)).await.map_err(|e| AppError::msg(format!("取词失败：{e}")))?;
    hide_reason(&app, "转入写作窗");
    if raw.is_empty() {
        return Ok(false);
    }
    crate::writeassist::open_with_text(&app, raw, hwnd, exe);
    Ok(true)
}

#[tauri::command]
pub fn selbar_hide(app: AppHandle) {
    user_close_reason(&app, "前端关闭");
}

#[tauri::command]
pub fn selbar_fit(app: AppHandle, w: f64, h: f64) {
    let Some(win) = app.get_webview_window(LABEL) else { return };
    let cw = w.clamp(120.0, 560.0);
    let ch = h.clamp(40.0, 560.0);
    CARD_OPEN.store(ch > 85.0, Ordering::SeqCst);
    let _ = win.set_size(tauri::LogicalSize::new(cw, ch));
    if !VISIBLE.load(Ordering::SeqCst) {
        return;
    }
    let scale = win.scale_factor().unwrap_or(1.0).clamp(1.0, 4.0);
    let pw = (cw * scale).round() as i32;
    let ph = (ch * scale).round() as i32;
    let cur = crate::winframe::visible_rect(&win).or_else(|| *lock(&SELBAR_RECT));
    if let Some((l, t, _, _)) = cur {
        let mut nx = l;
        let mut ny = t;
        if let Ok(Some(m)) = app.monitor_from_point(f64::from(l + 16), f64::from(t + 16)) {
            let area = (m.work_area().position.x, m.work_area().position.y, m.work_area().size.width as i32, m.work_area().size.height as i32);
            (nx, ny) = clamp_to_area((l, t), (pw, ph), area);
            if nx != l || ny != t {
                let _ = win.set_position(tauri::PhysicalPosition::new(nx, ny));
            }
        }
        *lock(&SELBAR_RECT) = Some((nx, ny, nx + pw, ny + ph));
    }
}

#[tauri::command]
pub fn selbar_off_app(app: AppHandle) -> AppResult<String> {
    let exe = lock(&STATE).payload.as_ref().map(|p| p.app.clone()).unwrap_or_default();
    if exe.is_empty() {
        return Ok(String::new());
    }
    let st = app.state::<Arc<AppState>>();
    st.update_settings(|cfg| {
        if !cfg.selbar.app_off(&exe) {
            cfg.selbar.off_apps.push(exe.clone());
            cfg.selbar.sanitize();
        }
    })?;
    hide_reason(&app, "排除当前程序");
    Ok(exe)
}

/// 结果卡片“替换原文”：仅当设置开启且目标可写时允许写回原窗口，并支持撤销。
#[tauri::command]
pub fn selbar_replace(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, text: String) -> AppResult<String> {
    if text.trim().is_empty() {
        return Err(AppError::invalid("没有可替换的文字。"));
    }
    if !state.settings_raw().selbar.replace_enabled {
        return Err(AppError::invalid("尚未在设置中开启“允许划词替换原文”。"));
    }
    let (hwnd, exe, can_replace) = {
        let s = lock(&STATE);
        let p = s.payload.clone().unwrap_or_default();
        (s.hwnd, p.app, p.can_replace)
    };
    if !can_replace || hwnd == 0 {
        return Err(AppError::invalid("当前位置不支持直接替换原文，请改为复制。"));
    }
    let old_text = app.clipboard().read_text().ok().filter(|t| !t.is_empty());
    ignore_clipboard(&app, &text);
    let res = crate::writeassist::apply_to_hwnd(&app, hwnd, old_text, &text, true).map_err(AppError::msg)?;
    crate::writeassist::remember_applied(&state, &exe, &text);
    Ok(res)
}

/// 结果卡片写回后的撤销（复用写作窗撤销逻辑）。
#[tauri::command]
pub async fn selbar_undo() -> bool {
    crate::writeassist::write_undo().await
}

/// 结果卡片“在写作窗继续”：把当前文本交给清影写作窗继续多轮修改。
#[tauri::command]
pub async fn selbar_continue(app: AppHandle, text: String) -> AppResult<bool> {
    let (raw, hwnd, exe) = {
        let s = lock(&STATE);
        let p = s.payload.clone().unwrap_or_default();
        let chosen = if text.trim().is_empty() { p.raw_text } else { text };
        (chosen, s.hwnd, p.app)
    };
    hide_reason(&app, "转入写作窗继续");
    if raw.trim().is_empty() {
        return Ok(false);
    }
    crate::writeassist::open_with_text(&app, raw, hwnd, exe);
    Ok(true)
}

/// 结果卡片“存摘录”：将 AI 生成结果保存为摘录。
#[tauri::command]
pub fn selbar_excerpt_text(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, text: String) -> AppResult<bool> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(false);
    }
    let exe = lock(&STATE).payload.as_ref().map(|p| p.app.clone()).unwrap_or_default();
    let _ = crate::excerpts::add(&state.data_dir, trimmed, &exe)?;
    let _ = app.emit(crate::excerpts::EVT_CHANGED, ());
    Ok(true)
}

/// 打开主窗口并跳转到 设置 → 写作（操作管理）。
#[tauri::command]
pub fn selbar_open_actions(app: AppHandle) {
    hide_reason(&app, "打开操作管理");
    crate::tray::show_main(&app);
    let _ = app.emit("nav://settings-writing", ());
}

#[cfg(windows)]
pub use win::start;

#[cfg(not(windows))]
pub fn start(_app: &tauri::AppHandle) {}

#[cfg(windows)]
mod win {
    use super::*;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use windows::core::Interface;
    use windows::Win32::Foundation::POINT as WinPoint;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTextPattern, IUIAutomationValuePattern, UIA_ButtonControlTypeId,
        UIA_CheckBoxControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId, UIA_HeaderItemControlTypeId, UIA_ImageControlTypeId,
        UIA_MenuControlTypeId, UIA_MenuItemControlTypeId, UIA_RadioButtonControlTypeId, UIA_ScrollBarControlTypeId, UIA_SeparatorControlTypeId,
        UIA_SliderControlTypeId, UIA_SplitButtonControlTypeId, UIA_StatusBarControlTypeId, UIA_TabItemControlTypeId, UIA_TextPattern2Id, UIA_TextPatternId,
        UIA_ThumbControlTypeId, UIA_TitleBarControlTypeId, UIA_ToolBarControlTypeId, UIA_ToolTipControlTypeId, UIA_ValuePatternId, UIA_CONTROLTYPE_ID,
    };
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_ESCAPE, VK_LWIN, VK_MBUTTON, VK_MENU, VK_RBUTTON, VK_RWIN};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetClassNameW, GetCursorInfo, GetCursorPos, GetGUIThreadInfo, GetMessageW, GetWindowRect, LoadCursorW,
        SendMessageTimeoutW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, WindowFromPoint, CURSORINFO, GUITHREADINFO, HHOOK, IDC_NO, IDC_SIZEALL,
        IDC_SIZENESW, IDC_SIZENS, IDC_SIZENWSE, IDC_SIZEWE, MSG, MSLLHOOKSTRUCT, SMTO_ABORTIFHUNG, WH_MOUSE_LL, WM_GETTEXT, WM_GETTEXTLENGTH, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MOUSEWHEEL, WM_RBUTTONDOWN,
    };

    const EM_GETSEL: u32 = 0x00B0;

    enum Ev {
        MouseDown { x: i32, y: i32 },
        MouseUp { x: i32, y: i32, down_x: i32, down_y: i32, drag_dist_sq: i64, double_click: bool },
        DismissOutside { x: i32, y: i32 },
        Wheel { x: i32, y: i32 },
    }

    struct MouseTrack {
        down_x: i32,
        down_y: i32,
        down: bool,
        last_up_ms: u64,
        last_up_x: i32,
        last_up_y: i32,
    }

    struct VisibleSession {
        last_active: Instant,
        target_hwnd: isize,
    }

    static TX: OnceLock<Mutex<std::sync::mpsc::Sender<Ev>>> = OnceLock::new();
    static MOUSE_STATE: Mutex<MouseTrack> = Mutex::new(MouseTrack { down_x: 0, down_y: 0, down: false, last_up_ms: 0, last_up_x: 0, last_up_y: 0 });

    fn now_ms() -> u64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }

    fn now_secs() -> i64 {
        (now_ms() / 1000) as i64
    }

    pub fn cursor_pos() -> Option<(i32, i32)> {
        let mut pt = POINT { x: 0, y: 0 };
        if unsafe { GetCursorPos(&mut pt) } != 0 {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }

    fn try_send(ev: Ev) {
        if let Some(tx) = TX.get() {
            if let Ok(g) = tx.try_lock() {
                let _ = g.send(ev);
            }
        }
    }

    unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && lparam != 0 {
            let info = &*(lparam as *const MSLLHOOKSTRUCT);
            let x = info.pt.x;
            let y = info.pt.y;
            match wparam as u32 {
                WM_LBUTTONDOWN => {
                    if let Ok(mut m) = MOUSE_STATE.try_lock() {
                        m.down = true;
                        m.down_x = x;
                        m.down_y = y;
                    }
                    try_send(Ev::MouseDown { x, y });
                }
                WM_LBUTTONUP => {
                    let mut ev = None;
                    if let Ok(mut m) = MOUSE_STATE.try_lock() {
                        if m.down {
                            m.down = false;
                            let down_x = m.down_x;
                            let down_y = m.down_y;
                            let dx = i64::from(x - down_x);
                            let dy = i64::from(y - down_y);
                            let dist_sq = dx * dx + dy * dy;
                            let t = now_ms();
                            let ddx = i64::from(x - m.last_up_x);
                            let ddy = i64::from(y - m.last_up_y);
                            let dbl = t.saturating_sub(m.last_up_ms) <= 400 && (ddx * ddx + ddy * ddy) <= 64;
                            m.last_up_ms = t;
                            m.last_up_x = x;
                            m.last_up_y = y;
                            ev = Some(Ev::MouseUp { x, y, down_x, down_y, drag_dist_sq: dist_sq, double_click: dbl });
                        }
                    }
                    if let Some(e) = ev {
                        try_send(e);
                    }
                }
                WM_RBUTTONDOWN | WM_MBUTTONDOWN => {
                    try_send(Ev::DismissOutside { x, y });
                }
                WM_MOUSEWHEEL => {
                    try_send(Ev::Wheel { x, y });
                }
                _ => {}
            }
        }
        CallNextHookEx(std::ptr::null_mut() as HHOOK, code, wparam, lparam)
    }

    pub fn start(app: &AppHandle) {
        let (tx, rx) = std::sync::mpsc::channel::<Ev>();
        if TX.set(Mutex::new(tx)).is_err() {
            return;
        }
        std::thread::spawn(|| unsafe {
            let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), std::ptr::null_mut(), 0);
            if hook.is_null() {
                log::warn!("全局划词：安装鼠标钩子失败");
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            UnhookWindowsHookEx(hook);
        });
        let app = app.clone();
        std::thread::spawn(move || worker(app, rx));
    }

    fn current_selbar_rect(app: &AppHandle) -> Option<(i32, i32, i32, i32)> {
        if !VISIBLE.load(Ordering::SeqCst) {
            return None;
        }
        if let Some(w) = app.get_webview_window(LABEL) {
            if let Some(r) = crate::winframe::visible_rect(&w) {
                return Some(r);
            }
        }
        *lock(&SELBAR_RECT)
    }

    fn point_in_selbar(app: &AppHandle, x: i32, y: i32) -> bool {
        current_selbar_rect(app).is_some_and(|r| in_rect(x, y, r))
    }

    /// 紧凑条模式下点击是否落在右上角 `✕` 关闭按钮区域（WebView2 兜底）。
    fn in_close_zone(app: &AppHandle, x: i32, y: i32) -> bool {
        if CARD_OPEN.load(Ordering::SeqCst) {
            return false;
        }
        let Some(rect) = current_selbar_rect(app) else { return false };
        let scale = app.get_webview_window(LABEL).and_then(|w| w.scale_factor().ok()).unwrap_or(1.0);
        in_close_rect(x, y, rect, scale)
    }

    fn window_rect(hwnd: isize) -> Option<(i32, i32, i32, i32)> {
        if hwnd == 0 {
            return None;
        }
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if unsafe { GetWindowRect(hwnd as HWND, &mut r) } != 0 {
            Some((r.left, r.top, r.right, r.bottom))
        } else {
            None
        }
    }

    fn win_class_of(hwnd: HWND) -> String {
        if hwnd.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }

    fn win_class_at(x: i32, y: i32) -> String {
        let hwnd = unsafe { WindowFromPoint(POINT { x, y }) };
        win_class_of(hwnd)
    }

    fn key_down(vk: u16) -> bool {
        unsafe { GetAsyncKeyState(i32::from(vk)) < 0 }
    }

    fn modifier_or_other_button_held() -> bool {
        [VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_RBUTTON, VK_MBUTTON].iter().any(|k| key_down(*k))
    }

    /// 光标处于窗口缩放/拖动/禁止状态时不触发剪贴板探测（避免拉边框/拖标题栏误触发）。
    fn is_resize_or_drag_cursor() -> bool {
        unsafe {
            let mut ci: CURSORINFO = std::mem::zeroed();
            ci.cbSize = std::mem::size_of::<CURSORINFO>() as u32;
            if GetCursorInfo(&mut ci) == 0 || ci.hCursor.is_null() {
                return false;
            }
            for idc in [IDC_SIZENWSE, IDC_SIZENESW, IDC_SIZEWE, IDC_SIZENS, IDC_SIZEALL, IDC_NO] {
                let h = LoadCursorW(std::ptr::null_mut(), idc);
                if !h.is_null() && ci.hCursor == h {
                    return true;
                }
            }
            false
        }
    }

    /// 严格属于界面装饰/交互按钮/滚动条/标题栏的控件类型；
    /// 刻意不包含 `ListItem` / `DataItem` / `TreeItem`，因为微信、Slack、网页表格和聊天记录的正文常位于其中。
    fn is_chrome_control(ct: UIA_CONTROLTYPE_ID) -> bool {
        matches!(
            ct,
            UIA_ButtonControlTypeId
                | UIA_SplitButtonControlTypeId
                | UIA_CheckBoxControlTypeId
                | UIA_RadioButtonControlTypeId
                | UIA_SliderControlTypeId
                | UIA_ScrollBarControlTypeId
                | UIA_ThumbControlTypeId
                | UIA_TitleBarControlTypeId
                | UIA_MenuControlTypeId
                | UIA_MenuItemControlTypeId
                | UIA_ToolBarControlTypeId
                | UIA_TabItemControlTypeId
                | UIA_StatusBarControlTypeId
                | UIA_ToolTipControlTypeId
                | UIA_HeaderItemControlTypeId
                | UIA_ImageControlTypeId
                | UIA_SeparatorControlTypeId
        )
    }

    enum UiaResult {
        Text(String),
        Chrome,
        NoSelection,
        Unsupported,
    }

    fn uia_try_text_pattern(el: &IUIAutomationElement) -> Option<Option<String>> {
        for pid in [UIA_TextPatternId, UIA_TextPattern2Id] {
            if let Ok(pat) = unsafe { el.GetCurrentPattern(pid) } {
                if let Ok(tp) = pat.cast::<IUIAutomationTextPattern>() {
                    if let Ok(arr) = unsafe { tp.GetSelection() } {
                        let len = unsafe { arr.Length() }.unwrap_or(0);
                        if len <= 0 {
                            return Some(None);
                        }
                        let mut combined = String::new();
                        let count = len.min(8);
                        for i in 0..count {
                            if let Ok(range) = unsafe { arr.GetElement(i) } {
                                if let Ok(raw) = unsafe { range.GetText(4000) } {
                                    let part = raw.to_string();
                                    if !part.is_empty() {
                                        if !combined.is_empty() {
                                            combined.push('\n');
                                        }
                                        combined.push_str(&part);
                                    }
                                }
                            }
                        }
                        let cleaned = clean_copy_text(&combined);
                        return Some(if cleaned.chars().count() >= 2 { Some(cleaned) } else { None });
                    }
                }
            }
        }
        None
    }

    /// 在元素自身及最多 `max_ancestors` 层父节点上尝试 `TextPattern` / `TextPattern2`。
    fn uia_walk_extract(auto: &IUIAutomation, start: IUIAutomationElement, max_ancestors: usize) -> UiaResult {
        let walker = unsafe { auto.ControlViewWalker() }.ok();
        let mut cur = start;
        let mut saw_empty_pattern = false;
        for depth in 0..=max_ancestors {
            match uia_try_text_pattern(&cur) {
                Some(Some(text)) => return UiaResult::Text(text),
                Some(None) => saw_empty_pattern = true,
                None => {}
            }
            if depth == max_ancestors {
                break;
            }
            let Some(ref w) = walker else { break };
            let Ok(parent) = (unsafe { w.GetParentElement(&cur) }) else { break };
            cur = parent;
        }
        if saw_empty_pattern {
            UiaResult::NoSelection
        } else {
            UiaResult::Unsupported
        }
    }

    fn uia_selected_text(auto: &IUIAutomation, x: i32, y: i32, down_x: i32, down_y: i32) -> UiaResult {
        let mut pt_empty = false;
        // 先检查按下起点：如果从按钮/滚动条/标题栏/滑块/图标上开始按下并拖动，绝不是划词（同时允许从正文起笔、抬起时略微拖出到边缘）
        let el_down = unsafe { auto.ElementFromPoint(WinPoint { x: down_x, y: down_y }) }.ok();
        if let Some(ref ed) = el_down {
            if unsafe { ed.CurrentControlType() }.is_ok_and(is_chrome_control) {
                return UiaResult::Chrome;
            }
        }
        if let Ok(el_pt) = unsafe { auto.ElementFromPoint(WinPoint { x, y }) } {
            if !unsafe { el_pt.CurrentControlType() }.is_ok_and(is_chrome_control) {
                match uia_walk_extract(auto, el_pt, 4) {
                    UiaResult::Text(t) => return UiaResult::Text(t),
                    UiaResult::NoSelection => pt_empty = true,
                    UiaResult::Chrome => return UiaResult::Chrome,
                    UiaResult::Unsupported => {}
                }
            }
        }
        if let Some(ed) = el_down {
            match uia_walk_extract(auto, ed, 4) {
                UiaResult::Text(t) => return UiaResult::Text(t),
                UiaResult::NoSelection => pt_empty = true,
                UiaResult::Chrome => return UiaResult::Chrome,
                UiaResult::Unsupported => {}
            }
        }
        if let Ok(el_focus) = unsafe { auto.GetFocusedElement() } {
            match uia_walk_extract(auto, el_focus, 3) {
                UiaResult::Text(t) => return UiaResult::Text(t),
                UiaResult::NoSelection => return UiaResult::NoSelection,
                UiaResult::Chrome => return UiaResult::Chrome,
                UiaResult::Unsupported => {}
            }
        }
        if pt_empty {
            UiaResult::NoSelection
        } else {
            UiaResult::Unsupported
        }
    }

    /// 第二层：经典 Win32 `Edit` / `RichEdit` 控件通过 `EM_GETSEL` + `WM_GETTEXT` 无感取词。
    fn win32_edit_selected_text() -> Option<String> {
        unsafe {
            let mut gti: GUITHREADINFO = std::mem::zeroed();
            gti.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
            if GetGUIThreadInfo(0, &mut gti) == 0 || gti.hwndFocus.is_null() {
                return None;
            }
            let focus = gti.hwndFocus;
            if !is_edit_win_class(&win_class_of(focus)) {
                return None;
            }
            let mut start: u32 = 0;
            let mut end: u32 = 0;
            let mut res: usize = 0;
            let ok =
                SendMessageTimeoutW(focus, EM_GETSEL, (&mut start as *mut u32) as WPARAM, (&mut end as *mut u32) as LPARAM, SMTO_ABORTIFHUNG, 60, &mut res);
            if ok == 0 || end <= start || end - start > 10_000 {
                return None;
            }
            let mut total_len: usize = 0;
            if SendMessageTimeoutW(focus, WM_GETTEXTLENGTH, 0, 0, SMTO_ABORTIFHUNG, 60, &mut total_len) == 0 || total_len == 0 || total_len > 200_000 {
                return None;
            }
            let mut buf = vec![0u16; total_len + 2];
            let mut copied: usize = 0;
            if SendMessageTimeoutW(focus, WM_GETTEXT, buf.len(), buf.as_mut_ptr() as LPARAM, SMTO_ABORTIFHUNG, 80, &mut copied) == 0 || copied == 0 {
                return None;
            }
            let s = (start as usize).min(copied);
            let e = (end as usize).min(copied);
            if e <= s {
                return None;
            }
            let cleaned = clean_copy_text(&String::from_utf16_lossy(&buf[s..e]));
            (cleaned.chars().count() >= 2).then_some(cleaned)
        }
    }

    /// 探测当前选区所在控件是否可写，以及是否为密码框/敏感输入框（供“替换原文”与隐私保护使用）。
    fn uia_target_meta(auto: Option<&IUIAutomation>, x: i32, y: i32) -> (bool, String) {
        let Some(auto) = auto else { return (false, String::new()) };
        let el = unsafe { auto.GetFocusedElement() }.ok().or_else(|| unsafe { auto.ElementFromPoint(WinPoint { x, y }) }.ok());
        let Some(el) = el else { return (false, String::new()) };
        let password = unsafe { el.CurrentIsPassword() }.map(|b| b.as_bool()).unwrap_or(false);
        let name = unsafe { el.CurrentName() }.map(|s| s.to_string()).unwrap_or_default();
        let aid = unsafe { el.CurrentAutomationId() }.map(|s| s.to_string()).unwrap_or_default();
        let label = format!("{name} {aid}");
        let sensitive = if password {
            "当前位于密码输入框".to_string()
        } else if crate::writebadge::sensitive_name(&label) {
            "当前输入框可能是密码、验证码或敏感表单".to_string()
        } else {
            String::new()
        };
        let ct = unsafe { el.CurrentControlType() }.ok();
        let mut has_value = false;
        let mut read_only = false;
        if let Ok(p) = unsafe { el.GetCurrentPattern(UIA_ValuePatternId) } {
            if let Ok(v) = p.cast::<IUIAutomationValuePattern>() {
                has_value = true;
                read_only = unsafe { v.CurrentIsReadOnly() }.map(|b| b.as_bool()).unwrap_or(false);
            }
        }
        let editable = !password && !read_only && (ct == Some(UIA_EditControlTypeId) || (ct == Some(UIA_DocumentControlTypeId) && has_value) || has_value);
        (editable, sensitive)
    }

    fn own_exe() -> String {
        std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase())).unwrap_or_default()
    }

    fn is_fullscreen(app: &AppHandle, hwnd: isize, x: i32, y: i32) -> bool {
        let Ok(Some(m)) = app.monitor_from_point(f64::from(x), f64::from(y)) else { return false };
        let Some((l, t, r, b)) = window_rect(hwnd) else { return false };
        let (mp, ms) = (m.position(), m.size());
        l <= mp.x && t <= mp.y && r >= mp.x + ms.width as i32 && b >= mp.y + ms.height as i32
    }

    fn worker(app: AppHandle, rx: std::sync::mpsc::Receiver<Ev>) {
        let auto: Option<IUIAutomation> = unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()
        };
        let mut session: Option<VisibleSession> = None;
        let mut down_in_selbar = false;
        let mut down_hwnd: isize = 0;
        let mut down_rect: Option<(i32, i32, i32, i32)> = None;
        let mut esc_was_down = false;

        loop {
            let poll = if session.is_some() { Duration::from_millis(120) } else { Duration::from_millis(400) };
            match rx.recv_timeout(poll) {
                Ok(Ev::MouseDown { x, y }) => {
                    if VISIBLE.load(Ordering::SeqCst) {
                        if in_close_zone(&app, x, y) {
                            user_close_reason(&app, "点击关闭");
                            session = None;
                            down_in_selbar = true;
                        } else if point_in_selbar(&app, x, y) {
                            down_in_selbar = true;
                            if let Some(s) = session.as_mut() {
                                s.last_active = Instant::now();
                            }
                        } else {
                            hide_reason(&app, "点击外部");
                            session = None;
                            down_in_selbar = false;
                        }
                    } else {
                        down_in_selbar = false;
                    }
                    let (fg, _) = crate::writeassist::foreground();
                    down_hwnd = fg;
                    down_rect = window_rect(fg);
                }
                Ok(Ev::DismissOutside { x, y }) => {
                    if VISIBLE.load(Ordering::SeqCst) && !point_in_selbar(&app, x, y) {
                        hide_reason(&app, "点击其他键");
                        session = None;
                    }
                }
                Ok(Ev::Wheel { x, y }) => {
                    if VISIBLE.load(Ordering::SeqCst) && !point_in_selbar(&app, x, y) {
                        hide_reason(&app, "外部滚轮");
                        session = None;
                    }
                }
                Ok(Ev::MouseUp { x, y, down_x, down_y, drag_dist_sq, double_click }) => {
                    if down_in_selbar {
                        down_in_selbar = false;
                        continue;
                    }
                    if !double_click && drag_dist_sq < 64 {
                        continue;
                    }
                    if point_in_selbar(&app, x, y) {
                        continue;
                    }
                    // 等目标程序把选区提交完毕；若期间又发生了新点击/滚轮则放弃本次探测
                    std::thread::sleep(Duration::from_millis(50));
                    let mut aborted = false;
                    while let Ok(next_ev) = rx.try_recv() {
                        match next_ev {
                            Ev::MouseDown { x: dx, y: dy } => {
                                if VISIBLE.load(Ordering::SeqCst) && !point_in_selbar(&app, dx, dy) {
                                    hide_reason(&app, "点击外部");
                                    session = None;
                                }
                                aborted = true;
                            }
                            Ev::DismissOutside { .. } | Ev::Wheel { .. } => {
                                aborted = true;
                            }
                            Ev::MouseUp { .. } => {}
                        }
                    }
                    if aborted {
                        continue;
                    }

                    let Some(st) = app.try_state::<Arc<AppState>>() else { continue };
                    let cfg = st.settings_raw().selbar;
                    let locked = crate::security::status(&st).locked;
                    let (hwnd, exe) = crate::writeassist::foreground();
                    if hwnd == 0 {
                        continue;
                    }
                    let cur_rect = window_rect(hwnd);
                    let window_moved = hwnd == down_hwnd && down_rect.is_some() && cur_rect.is_some() && down_rect != cur_rect;
                    let own = exe == own_exe() || crate::writeassist::is_own_window(hwnd);
                    let ctx = TriggerCtx {
                        exe: exe.clone(),
                        own,
                        fullscreen: is_fullscreen(&app, hwnd, x, y),
                        locked,
                        drag_dist_sq,
                        double_click,
                        modifier_held: modifier_or_other_button_held(),
                        window_moved,
                    };
                    if let Err(why) = should_trigger(&ctx, &cfg, now_secs()) {
                        log::info!("全局划词：跳过（{why:?}，{exe}）");
                        continue;
                    }

                    // 第一层：Windows UI Automation（带父节点向上遍历）
                    let mut raw = String::new();
                    let mut source = "";
                    let uia = auto.as_ref().map_or(UiaResult::Unsupported, |a| uia_selected_text(a, x, y, down_x, down_y));
                    match uia {
                        UiaResult::Text(t) => {
                            raw = t;
                            source = "UIA";
                        }
                        UiaResult::Chrome => {
                            log::info!("全局划词：未弹出（{exe}，原因：非文本界面控件）");
                            continue;
                        }
                        // 浏览器网页正文、Electron、PDF 等的 UIA TextPattern 常常存在却读不到选区（返回空），
                        // 不能据此断定“没有选中”；继续走后面的 Win32 / 剪贴板探测（探测在无选区时零副作用）。
                        UiaResult::NoSelection | UiaResult::Unsupported => {}
                    }

                    // 第二层：Win32 经典 Edit / RichEdit
                    if raw.is_empty() {
                        if let Some(t) = win32_edit_selected_text() {
                            raw = t;
                            source = "Win32";
                        }
                    }

                    // 第三层：安全剪贴板探测并还原（仅对安全程序与非文件/非壳控件启用）
                    if raw.is_empty() {
                        let cls_up = win_class_at(x, y);
                        let cls_dn = win_class_at(down_x, down_y);
                        let blocked_cls = if is_non_text_win_class(&cls_up) {
                            cls_up.as_str()
                        } else if is_non_text_win_class(&cls_dn) {
                            cls_dn.as_str()
                        } else {
                            ""
                        };
                        if !can_use_clipboard_probe(&exe, blocked_cls, &cfg) {
                            log::info!("全局划词：未弹出（{exe}，原因：UIA 不支持且已跳过剪贴板探测，class={blocked_cls}）");
                            continue;
                        }
                        if is_resize_or_drag_cursor() {
                            log::info!("全局划词：未弹出（{exe}，原因：缩放或拖动光标）");
                            continue;
                        }
                        let _guard = crate::clipboard::suppress_watcher();
                        let snap = crate::writeassist::ClipboardSnapshot::capture();
                        let probed = if snap.can_probe() { crate::writeassist::probe_selection_fast() } else { Copied::Skipped };
                        match probed {
                            Copied::Text(t) => {
                                raw = clean_copy_text(&t);
                                source = "剪贴板";
                                if let Some(old) = snap.text_preview() {
                                    ignore_clipboard(&app, old);
                                }
                                snap.restore();
                            }
                            Copied::Skipped => {
                                log::info!("全局划词：未弹出（{exe}，原因：剪贴板含文件或超大图片，已保护跳过）");
                                continue;
                            }
                            Copied::Nothing | Copied::Unsupported => {
                                log::info!("全局划词：未弹出（{exe}，原因：未选中文字）");
                                continue;
                            }
                        }
                    }

                    // 严格保证：没有真实选中文字（≥2 字符）绝不弹出
                    if raw.chars().count() < 2 {
                        log::info!("全局划词：未弹出（{exe}，原因：选中字数不足 2 字）");
                        continue;
                    }
                    if recently_closed(&exe, &raw) {
                        log::info!("全局划词：未弹出（{exe}，原因：同一选区刚被关闭）");
                        continue;
                    }
                    let (can_replace, ctl_sensitive) = uia_target_meta(auto.as_ref(), x, y);
                    let sensitive_hint =
                        if !ctl_sensitive.is_empty() { ctl_sensitive } else { crate::actions::check_sensitive_text(&raw, "").unwrap_or("").to_string() };
                    log::info!("全局划词：在 {exe} 弹出（{source}，{} 字，可写={can_replace}）", raw.chars().count());

                    let payload = SelbarPayload {
                        text: collapse_text(&raw),
                        has_text: true,
                        raw_text: raw,
                        app: exe,
                        seq: SEQ.fetch_add(1, Ordering::Relaxed),
                        can_replace,
                        sensitive_hint,
                        auto_action: String::new(),
                    };
                    {
                        let mut s = lock(&STATE);
                        s.payload = Some(payload.clone());
                        s.hwnd = hwnd;
                    }
                    show_window(&app, (x, y), &payload);
                    session = Some(VisibleSession { last_active: Instant::now(), target_hwnd: hwnd });
                    esc_was_down = key_down(VK_ESCAPE);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if !VISIBLE.load(Ordering::SeqCst) {
                        session = None;
                        esc_was_down = false;
                        continue;
                    }
                    // 1. Esc 键关闭（无焦点窗口收不到 WebView keydown，由这里兜底）
                    let esc_down = key_down(VK_ESCAPE);
                    if esc_down && !esc_was_down {
                        user_close_reason(&app, "按 Esc");
                        session = None;
                        esc_was_down = true;
                        continue;
                    }
                    esc_was_down = esc_down;

                    let Some(s) = session.as_mut() else { continue };
                    // 2. 切换前景窗口立即收起
                    let fg = crate::writeassist::foreground().0;
                    if s.target_hwnd != 0 && fg != 0 && fg != s.target_hwnd && !crate::writeassist::is_own_window(fg) {
                        hide_reason(&app, "切换窗口");
                        session = None;
                        continue;
                    }
                    // 3. 悬停保持 & 空闲超时自动收起（展开 AI 卡片时延长至 25 秒）
                    let hovering = cursor_pos().is_some_and(|(cx, cy)| point_in_selbar(&app, cx, cy));
                    if hovering {
                        s.last_active = Instant::now();
                    } else {
                        let ttl = if CARD_OPEN.load(Ordering::SeqCst) { Duration::from_secs(25) } else { Duration::from_secs(5) };
                        if s.last_active.elapsed() > ttl {
                            hide_reason(&app, "超时自动收起");
                            session = None;
                        }
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> TriggerCtx {
        TriggerCtx {
            exe: "notepad.exe".into(),
            own: false,
            fullscreen: false,
            locked: false,
            drag_dist_sq: 100,
            double_click: false,
            modifier_held: false,
            window_moved: false,
        }
    }

    #[test]
    fn trigger_filters_work() {
        let mut cfg = SelbarSettings::default();
        assert!(cfg.clipboard_fallback, "兼容取词默认应开启");
        assert!(should_trigger(&ctx(), &cfg, 1000).is_ok());
        assert_eq!(should_trigger(&TriggerCtx { drag_dist_sq: 10, ..ctx() }, &cfg, 1000), Err(Skip::GestureTooSmall));
        assert!(should_trigger(&TriggerCtx { drag_dist_sq: 0, double_click: true, ..ctx() }, &cfg, 1000).is_ok());
        assert_eq!(should_trigger(&TriggerCtx { own: true, ..ctx() }, &cfg, 1000), Err(Skip::Own));
        assert_eq!(should_trigger(&TriggerCtx { fullscreen: true, ..ctx() }, &cfg, 1000), Err(Skip::Fullscreen));
        assert_eq!(should_trigger(&TriggerCtx { locked: true, ..ctx() }, &cfg, 1000), Err(Skip::Locked));
        assert_eq!(should_trigger(&TriggerCtx { modifier_held: true, ..ctx() }, &cfg, 1000), Err(Skip::ModifierHeld));
        assert_eq!(should_trigger(&TriggerCtx { window_moved: true, ..ctx() }, &cfg, 1000), Err(Skip::WindowMoved));
        cfg.off_apps.push("notepad.exe".into());
        assert_eq!(should_trigger(&ctx(), &cfg, 1000), Err(Skip::OffApp));
        cfg.enabled = false;
        assert_eq!(should_trigger(&ctx(), &cfg, 1000), Err(Skip::Disabled));
    }

    #[test]
    fn clipboard_probe_guard_rules() {
        let mut cfg = SelbarSettings::default();
        assert!(can_use_clipboard_probe("weixin.exe", "WeChatMainWndForPC", &cfg));
        assert!(can_use_clipboard_probe("antigravity.exe", "Chrome_RenderWidgetHostHWND", &cfg));
        // 终端与文件管理器永不发 Ctrl+C
        assert!(!can_use_clipboard_probe("WindowsTerminal.exe", "", &cfg));
        assert!(!can_use_clipboard_probe("powershell.exe", "", &cfg));
        assert!(!can_use_clipboard_probe("Explorer.EXE", "", &cfg));
        assert!(!can_use_clipboard_probe("Everything.exe", "", &cfg));
        assert!(!can_use_clipboard_probe("totalcmd64.exe", "", &cfg));
        // 非文本 Win32 控件类永不发 Ctrl+C
        assert!(!can_use_clipboard_probe("app.exe", "SysListView32", &cfg));
        assert!(!can_use_clipboard_probe("app.exe", "DirectUIHWND", &cfg));
        assert!(!can_use_clipboard_probe("app.exe", "SysTreeView32", &cfg));
        assert!(!can_use_clipboard_probe("app.exe", "Shell_TrayWnd", &cfg));
        // 经典 Edit 类识别
        assert!(is_edit_win_class("Edit"));
        assert!(is_edit_win_class("RICHEDIT50W"));
        assert!(!is_edit_win_class("SysListView32"));
        // 关闭兼容取词后不探测
        cfg.clipboard_fallback = false;
        assert!(!can_use_clipboard_probe("weixin.exe", "WeChatMainWndForPC", &cfg));
    }

    #[test]
    fn terminal_detection_and_copy_clean() {
        assert!(is_terminal_exe("WindowsTerminal.exe"));
        assert!(is_terminal_exe("powershell.exe"));
        assert!(!is_terminal_exe("notepad.exe"));
        assert!(is_shell_exe("Explorer.EXE"));
        assert!(is_shell_exe("searchhost.exe"));
        assert!(!is_shell_exe("notepad.exe"));
        assert_eq!(clean_copy_text("\r\n  a\r\n  b\n\n"), "  a\n  b");
        assert_eq!(clean_copy_text("   \n\t "), "");
        assert_eq!(collapse_text("a\n  b\tc"), "a b c");
    }

    #[test]
    fn closed_selection_does_not_pop_again() {
        assert_ne!(close_key("a.exe", "x"), close_key("a.exe", "y"));
        *lock(&CLOSED_KEY) = close_key("a.exe", "hello");
        CLOSED_AT_MS.store(1, Ordering::Relaxed);
        assert!(recently_closed("a.exe", "hello"), "same selection stays closed");
        assert!(!recently_closed("a.exe", "other"));
        assert!(!recently_closed("a.exe", ""));
    }

    #[test]
    fn place_bar_and_hit_zones_work() {
        let area = (0, 0, 1920, 1040);
        // 正常居中上方
        let (x, y) = place_bar((500, 300), (356, 46), area);
        assert_eq!(x, 322);
        assert_eq!(y, 242);
        // 贴顶时自动落到光标下方
        let (_, y2) = place_bar((500, 20), (356, 46), area);
        assert_eq!(y2, 34);
        // 卡片展开后超出右下边缘自动拉回工作区
        assert_eq!(clamp_to_area((1700, 900), (380, 320), area), (1532, 712));
        // 命中与关闭热区（150% DPI）
        let rect = (100, 200, 634, 269);
        assert!(in_rect(200, 230, rect));
        assert!(!in_rect(50, 230, rect));
        assert!(in_close_rect(610, 230, rect, 1.5));
        assert!(!in_close_rect(400, 230, rect, 1.5));
    }

    #[test]
    fn ext_caps_decouple_writing_and_selbar() {
        crate::writebadge::mark_ext_caps("opera", true, false, 8000);
        assert!(crate::writebadge::ext_covers("opera.exe", 8020));
        assert!(!crate::writebadge::ext_covers_selbar("opera.exe", 8020));
        let cfg = SelbarSettings::default();
        let opera_ctx = TriggerCtx { exe: "opera.exe".into(), ..ctx() };
        assert!(should_trigger(&opera_ctx, &cfg, 8020).is_ok(), "扩展关掉划词条时桌面端应接手");
        crate::writebadge::mark_ext_caps("opera", true, true, 8030);
        assert_eq!(should_trigger(&opera_ctx, &cfg, 8040), Err(Skip::Extension));
    }
}
