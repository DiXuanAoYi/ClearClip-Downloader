//! 全局划词浮窗（桌面端，不限于浏览器）：
//!
//! Windows 上通过低级鼠标钩子监听左键拖选（移动 ≥ 8px）或双击抬起：
//! 1. 先按规则过滤（自身窗口、全屏应用、用户黑名单、以及浏览器扩展 `ext_covers()` 已覆盖的浏览器）；
//! 2. 优先用 Windows UI Automation (`IUIAutomationTextPattern::GetSelection`) 无感取词，不碰剪贴板；
//! 3. 控件不支持 UIA 时：默认采用“零副作用模式”（不偷偷发 Ctrl+C，只在用户点击「复制 / 翻译 / 摘录 / 写作」时向原窗口发一次 Ctrl+C）；
//!    用户若在设置里开启“增强取词”，则对非终端程序自动借用剪贴板取词并还原；
//! 4. 弹出透明置顶无焦点小窗（`WS_EX_NOACTIVATE`），点「复制」时写入 `clipboard_ignore` 避免误触下载迷你窗。
//!
//! 纯逻辑（触发判断、终端名单、坐标避让、原文整理）在跨平台部分，Linux/Windows 上都能跑单元测试。

use std::sync::atomic::{AtomicU64, Ordering};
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

/// 内置终端程序名单：开启“增强自动取词”时也绝不自动向终端发 Ctrl+C（会发 SIGINT 中断命令）。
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
];

/// 系统外壳/文件管理器名单：绝不对其使用借用剪贴板取词（在资源管理器里按 Ctrl+C 会复制选中文件），
/// 仅在 UIA TextPattern 明确读到选中文字（如重命名文件、地址栏）时弹出。
const SHELL_EXES: &[&str] = &["explorer.exe", "searchhost.exe", "shellexperiencehost.exe", "startmenuexperiencehost.exe", "taskmgr.exe", "lockapp.exe"];

pub fn is_terminal_exe(exe: &str) -> bool {
    let e = exe.trim().to_lowercase();
    !e.is_empty() && TERMINAL_EXES.iter().any(|t| *t == e)
}

pub fn is_shell_exe(exe: &str) -> bool {
    let e = exe.trim().to_lowercase();
    !e.is_empty() && SHELL_EXES.iter().any(|t| *t == e)
}

#[derive(Debug, Clone)]
pub struct TriggerCtx {
    pub exe: String,
    pub own: bool,
    pub fullscreen: bool,
    pub locked: bool,
    pub drag_dist_sq: i64,
    pub double_click: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    Disabled,
    Locked,
    Own,
    Fullscreen,
    OffApp,
    Extension,
    GestureTooSmall,
}

/// 判断这次鼠标抬起是否应该触发全局划词浮窗。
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
    if crate::writebadge::ext_covers(&ctx.exe, now) {
        return Err(Skip::Extension);
    }
    if !ctx.double_click && ctx.drag_dist_sq < 64 {
        return Err(Skip::GestureTooSmall);
    }
    Ok(())
}

/// 浮窗位置：优先放在光标上方 12px，顶部放不下时改放下方 14px，始终限制在工作区内。
pub fn place_bar(cursor: (i32, i32), size: (i32, i32), area: (i32, i32, i32, i32)) -> (i32, i32) {
    let (ax, ay, aw, ah) = area;
    let x = (cursor.0 - size.0 / 2).min(ax + aw - size.0 - 8).max(ax + 8);
    let above = cursor.1 - size.1 - 12;
    let y = if above >= ay + 8 { above } else { (cursor.1 + 14).min(ay + ah - size.1 - 8).max(ay + 8) };
    (x, y)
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
}

#[derive(Debug, Clone, Default)]
struct ActiveState {
    payload: Option<SelbarPayload>,
    hwnd: isize,
}

static STATE: Mutex<ActiveState> = Mutex::new(ActiveState { payload: None, hwnd: 0 });
static SEQ: AtomicU64 = AtomicU64::new(1);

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

/// 用户主动关闭（点 ✕ / Esc）：记下当前选区，避免随后一次双击或原地点击又把浮窗弹出来。
pub fn user_close(app: &AppHandle) {
    let key = lock(&STATE).payload.as_ref().map(|p| close_key(&p.app, &p.raw_text)).unwrap_or_default();
    *lock(&CLOSED_KEY) = key;
    CLOSED_AT_MS.store(unix_ms(), Ordering::Relaxed);
    hide(app);
}

/// 刚被用户关闭不久（800ms 内），或者是关闭时同一段文字：不要再弹。
#[cfg(any(windows, test))]
fn recently_closed(app_exe: &str, raw: &str) -> bool {
    if unix_ms().saturating_sub(CLOSED_AT_MS.load(Ordering::Relaxed)) < 800 {
        return true;
    }
    !raw.is_empty() && *lock(&CLOSED_KEY) == close_key(app_exe, raw)
}

/// 隐藏全局划词浮窗。
pub fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        crate::winframe::hide_win(&w);
    }
}

/// 快捷键手动呼出（非 Windows 兜底，Windows 也可用于手动触发）。
pub fn hotkey(app: &AppHandle) {
    if app.try_state::<Arc<AppState>>().is_some_and(|st| crate::security::status(&st).locked) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (hwnd, exe) = crate::writeassist::foreground();
        let raw = match crate::writeassist::copy_selection_now() {
            Copied::Text(t) => clean_copy_text(&t),
            _ => app.clipboard().read_text().ok().map(|t| clean_copy_text(&t)).unwrap_or_default(),
        };
        if raw.is_empty() {
            return;
        }
        let payload = SelbarPayload { text: collapse_text(&raw), raw_text: raw, app: exe, has_text: true, seq: SEQ.fetch_add(1, Ordering::Relaxed) };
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
    use tauri::{PhysicalPosition, WebviewUrl, WebviewWindowBuilder};
    let bar_w = 340;
    let bar_h = 48;
    let area = app
        .monitor_from_point(f64::from(cursor.0), f64::from(cursor.1))
        .ok()
        .flatten()
        .map(|m| (m.work_area().position.x, m.work_area().position.y, m.work_area().size.width as i32, m.work_area().size.height as i32))
        .unwrap_or((0, 0, 1920, 1080));
    let (x, y) = place_bar(cursor, (bar_w, bar_h), area);

    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.set_position(PhysicalPosition::new(x, y));
        let _ = w.emit(EVT_SHOW, payload);
        crate::winframe::show_no_activate(&w);
        return;
    }
    if !crate::webhealth::should_try() {
        return;
    }
    let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#selbar".into()))
        .title("清影划词浮窗")
        .inner_size(f64::from(bar_w), f64::from(bar_h))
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
            let _ = w.set_position(PhysicalPosition::new(x, y));
            let _ = w.emit(EVT_SHOW, payload);
            crate::winframe::show_no_activate(&w);
        }
        Err(e) => {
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
    // 零副作用延迟取词：只有用户真的点了浮窗按钮才向原窗口发一次 Ctrl+C
    let prev = if keep_in_clipboard { None } else { app.clipboard().read_text().ok() };
    if hwnd != 0 {
        crate::writeassist::activate_window(hwnd);
    }
    let got = match crate::writeassist::copy_selection_now() {
        Copied::Text(t) => clean_copy_text(&t),
        _ => String::new(),
    };
    if keep_in_clipboard {
        if !got.is_empty() {
            ignore_clipboard(app, &got);
        }
    } else if let Some(old) = prev {
        ignore_clipboard(app, &old);
        let _ = app.clipboard().write_text(old);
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
    hide(&app);
    Ok(true)
}

#[tauri::command]
pub async fn selbar_write(app: AppHandle) -> AppResult<bool> {
    let app2 = app.clone();
    let (raw, hwnd, exe) =
        tauri::async_runtime::spawn_blocking(move || resolve_text(&app2, false)).await.map_err(|e| AppError::msg(format!("取词失败：{e}")))?;
    hide(&app);
    if raw.is_empty() {
        return Ok(false);
    }
    crate::writeassist::open_with_text(&app, raw, hwnd, exe);
    Ok(true)
}

#[tauri::command]
pub fn selbar_hide(app: AppHandle) {
    user_close(&app);
}

#[tauri::command]
pub fn selbar_fit(app: AppHandle, w: f64, h: f64) {
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.set_size(tauri::LogicalSize::new(w.clamp(120.0, 520.0), h.clamp(40.0, 480.0)));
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
    hide(&app);
    Ok(exe)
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
    use windows::Win32::Foundation::{HWND, POINT as WinPoint, RECT};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTextPattern, UIA_ButtonControlTypeId, UIA_CheckBoxControlTypeId,
        UIA_DataItemControlTypeId, UIA_HeaderItemControlTypeId, UIA_ImageControlTypeId, UIA_ListItemControlTypeId, UIA_MenuControlTypeId,
        UIA_MenuItemControlTypeId, UIA_RadioButtonControlTypeId, UIA_ScrollBarControlTypeId, UIA_SliderControlTypeId, UIA_StatusBarControlTypeId,
        UIA_TabItemControlTypeId, UIA_TextPatternId, UIA_ThumbControlTypeId, UIA_TitleBarControlTypeId, UIA_ToolBarControlTypeId, UIA_ToolTipControlTypeId,
        UIA_TreeItemControlTypeId, UIA_CONTROLTYPE_ID,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, POINT, WPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetCursorPos, GetMessageW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, HHOOK, MSG, MSLLHOOKSTRUCT,
        WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MOUSEWHEEL, WM_RBUTTONDOWN,
    };

    enum Ev {
        Select { x: i32, y: i32, drag_dist_sq: i64, double_click: bool },
        Dismiss { x: i32, y: i32 },
    }

    static TX: OnceLock<Mutex<std::sync::mpsc::Sender<Ev>>> = OnceLock::new();
    static MOUSE_STATE: Mutex<MouseTrack> = Mutex::new(MouseTrack { down_x: 0, down_y: 0, down: false, last_up_ms: 0, last_up_x: 0, last_up_y: 0 });

    struct MouseTrack {
        down_x: i32,
        down_y: i32,
        down: bool,
        last_up_ms: u64,
        last_up_x: i32,
        last_up_y: i32,
    }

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

    unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code >= 0 && lparam != 0 {
            let info = &*(lparam as *const MSLLHOOKSTRUCT);
            let x = info.pt.x;
            let y = info.pt.y;
            let msg = wparam as u32;
            match msg {
                WM_LBUTTONDOWN => {
                    if let Ok(mut m) = MOUSE_STATE.try_lock() {
                        m.down = true;
                        m.down_x = x;
                        m.down_y = y;
                    }
                    if let Some(tx) = TX.get() {
                        let _ = lock(tx).send(Ev::Dismiss { x, y });
                    }
                }
                WM_LBUTTONUP => {
                    let mut ev = None;
                    if let Ok(mut m) = MOUSE_STATE.try_lock() {
                        if m.down {
                            m.down = false;
                            let dx = i64::from(x - m.down_x);
                            let dy = i64::from(y - m.down_y);
                            let dist_sq = dx * dx + dy * dy;
                            let t = now_ms();
                            let ddx = i64::from(x - m.last_up_x);
                            let ddy = i64::from(y - m.last_up_y);
                            let dbl = t.saturating_sub(m.last_up_ms) <= 360 && (ddx * ddx + ddy * ddy) <= 64;
                            m.last_up_ms = t;
                            m.last_up_x = x;
                            m.last_up_y = y;
                            if dist_sq >= 64 || dbl {
                                ev = Some(Ev::Select { x, y, drag_dist_sq: dist_sq, double_click: dbl });
                            }
                        }
                    }
                    if let (Some(e), Some(tx)) = (ev, TX.get()) {
                        let _ = lock(tx).send(e);
                    }
                }
                WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_MOUSEWHEEL => {
                    if let Some(tx) = TX.get() {
                        let _ = lock(tx).send(Ev::Dismiss { x, y });
                    }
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

    fn point_in_selbar(app: &AppHandle, x: i32, y: i32) -> bool {
        let Some(w) = app.get_webview_window(LABEL) else { return false };
        let Some((l, t, r, b)) = crate::winframe::visible_rect(&w) else { return false };
        x >= l && x <= r && y >= t && y <= b
    }

    /// 明确属于非文本交互控件（文件列表项、按钮、滚动条、标题栏、图标等），点击/拖动它们绝不弹出划词浮窗。
    fn is_non_text_control(ct: UIA_CONTROLTYPE_ID) -> bool {
        matches!(
            ct,
            UIA_ListItemControlTypeId
                | UIA_TreeItemControlTypeId
                | UIA_DataItemControlTypeId
                | UIA_ButtonControlTypeId
                | UIA_MenuItemControlTypeId
                | UIA_TabItemControlTypeId
                | UIA_ThumbControlTypeId
                | UIA_ScrollBarControlTypeId
                | UIA_TitleBarControlTypeId
                | UIA_ImageControlTypeId
                | UIA_CheckBoxControlTypeId
                | UIA_RadioButtonControlTypeId
                | UIA_SliderControlTypeId
                | UIA_ToolBarControlTypeId
                | UIA_HeaderItemControlTypeId
                | UIA_MenuControlTypeId
                | UIA_StatusBarControlTypeId
                | UIA_ToolTipControlTypeId
        )
    }

    /// UIA 取词结果：有选中文字 / 明确没有选中文字（或非文本控件） / 控件不支持文本模式。
    enum Uia {
        Text(String),
        NoSelection,
        Unsupported,
    }

    fn uia_extract_from(el: &IUIAutomationElement) -> Uia {
        if let Ok(pat) = unsafe { el.GetCurrentPattern(UIA_TextPatternId) } {
            if let Ok(tp) = pat.cast::<IUIAutomationTextPattern>() {
                if let Ok(arr) = unsafe { tp.GetSelection() } {
                    let len = unsafe { arr.Length() }.unwrap_or(0);
                    if len <= 0 {
                        return Uia::NoSelection;
                    }
                    if let Ok(range) = unsafe { arr.GetElement(0) } {
                        if let Ok(raw) = unsafe { range.GetText(4000) } {
                            let cleaned = clean_copy_text(&raw.to_string());
                            return if cleaned.chars().count() >= 2 { Uia::Text(cleaned) } else { Uia::NoSelection };
                        }
                    }
                }
            }
        }
        if let Ok(ct) = unsafe { el.CurrentControlType() } {
            if is_non_text_control(ct) {
                return Uia::NoSelection;
            }
        }
        Uia::Unsupported
    }

    fn uia_selected_text(auto: &IUIAutomation, x: i32, y: i32) -> Uia {
        if let Ok(el_pt) = unsafe { auto.ElementFromPoint(WinPoint { x, y }) } {
            match uia_extract_from(&el_pt) {
                Uia::Text(t) => return Uia::Text(t),
                Uia::NoSelection => {
                    // 明确点在文件项/按钮/滚动条等非文本控件上时直接结束；若只是光标略微移出文本区再兜底查焦点元素
                    if unsafe { el_pt.CurrentControlType() }.is_ok_and(is_non_text_control) {
                        return Uia::NoSelection;
                    }
                }
                Uia::Unsupported => {}
            }
        }
        let Ok(el) = (unsafe { auto.GetFocusedElement() }) else { return Uia::Unsupported };
        uia_extract_from(&el)
    }

    /// 点击是否落在 ✕ 按钮区域（浮窗最右上角）。WebView2 在“不抢焦点”窗口里偶尔收不到点击，所以关闭按钮由鼠标钩子兜底。
    fn in_close_zone(app: &AppHandle, x: i32, y: i32) -> bool {
        let Some(w) = app.get_webview_window(LABEL) else { return false };
        let Some((_l, t, r, _b)) = crate::winframe::visible_rect(&w) else { return false };
        let s = w.scale_factor().unwrap_or(1.0);
        let left = r - (44.0 * s) as i32;
        x >= left && x <= r && y >= t && y <= t + (44.0 * s) as i32
    }

    fn own_exe() -> String {
        std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase())).unwrap_or_default()
    }

    fn is_fullscreen(app: &AppHandle, hwnd: isize, x: i32, y: i32) -> bool {
        let Ok(Some(m)) = app.monitor_from_point(f64::from(x), f64::from(y)) else { return false };
        let mut wr = RECT::default();
        if unsafe { GetWindowRect(HWND(hwnd as *mut _), &mut wr) }.is_err() {
            return false;
        }
        let (mp, ms) = (m.position(), m.size());
        wr.left <= mp.x && wr.top <= mp.y && wr.right >= mp.x + ms.width as i32 && wr.bottom >= mp.y + ms.height as i32
    }

    fn worker(app: AppHandle, rx: std::sync::mpsc::Receiver<Ev>) {
        let auto: Option<IUIAutomation> = unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()
        };
        let mut shown_at: Option<Instant> = None;
        let mut shown_hwnd: isize = 0;
        loop {
            match rx.recv_timeout(Duration::from_millis(400)) {
                Ok(Ev::Dismiss { x, y }) => {
                    if in_close_zone(&app, x, y) {
                        user_close(&app);
                        shown_at = None;
                        shown_hwnd = 0;
                    } else if !point_in_selbar(&app, x, y) {
                        hide(&app);
                        shown_at = None;
                        shown_hwnd = 0;
                    } else {
                        // 点在浮窗内部按钮上：顺延自动消失计时
                        shown_at = Some(Instant::now());
                    }
                }
                Ok(Ev::Select { x, y, drag_dist_sq, double_click }) => {
                    std::thread::sleep(Duration::from_millis(65));
                    // 在浮窗自己身上抬起鼠标（点按钮）不算新的划词
                    if point_in_selbar(&app, x, y) {
                        continue;
                    }
                    let Some(st) = app.try_state::<Arc<AppState>>() else { continue };
                    let cfg = st.settings_raw().selbar;
                    let locked = crate::security::status(&st).locked;
                    let (hwnd, exe) = crate::writeassist::foreground();
                    if hwnd == 0 {
                        continue;
                    }
                    let own = exe == own_exe() || crate::writeassist::is_own_window(hwnd);
                    let ctx = TriggerCtx { exe: exe.clone(), own, fullscreen: is_fullscreen(&app, hwnd, x, y), locked, drag_dist_sq, double_click };
                    if let Err(why) = should_trigger(&ctx, &cfg, now_secs()) {
                        log::info!("全局划词：跳过（{why:?}，{exe}）");
                        continue;
                    }

                    let uia = auto.as_ref().map_or(Uia::Unsupported, |a| uia_selected_text(a, x, y));
                    let mut raw = String::new();
                    match uia {
                        Uia::Text(t) => raw = t,
                        Uia::NoSelection => {
                            log::debug!("全局划词：{exe} 没有选中文字或非文本控件");
                            continue;
                        }
                        Uia::Unsupported => {}
                    }
                    if raw.is_empty() && cfg.auto_copy_fallback && !is_terminal_exe(&exe) && !is_shell_exe(&exe) {
                        let prev = app.clipboard().read_text().ok();
                        if let Copied::Text(t) = crate::writeassist::copy_selection_now() {
                            raw = clean_copy_text(&t);
                        }
                        if let Some(old) = prev {
                            ignore_clipboard(&app, &old);
                            let _ = app.clipboard().write_text(old);
                        }
                    }

                    // 严格保证：没有真正选中文字（≥2 字符）绝不弹出浮窗，杜绝点击/双击文件误弹
                    if raw.chars().count() < 2 {
                        continue;
                    }
                    if recently_closed(&exe, &raw) {
                        continue;
                    }
                    log::info!("全局划词：在 {exe} 弹出（已取到 {} 字）", raw.chars().count());

                    let payload =
                        SelbarPayload { text: collapse_text(&raw), has_text: true, raw_text: raw, app: exe, seq: SEQ.fetch_add(1, Ordering::Relaxed) };
                    {
                        let mut s = lock(&STATE);
                        s.payload = Some(payload.clone());
                        s.hwnd = hwnd;
                    }
                    show_window(&app, (x, y), &payload);
                    shown_at = Some(Instant::now());
                    shown_hwnd = hwnd;
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if let Some(t) = shown_at {
                        let hovering = cursor_pos().is_some_and(|(cx, cy)| point_in_selbar(&app, cx, cy));
                        if hovering {
                            // 光标停在浮窗上（正在查看翻译/释义卡片或准备点按钮）：暂不自动收起
                            shown_at = Some(Instant::now());
                        } else {
                            let fg = crate::writeassist::foreground().0;
                            let switched = shown_hwnd != 0 && fg != 0 && fg != shown_hwnd && !crate::writeassist::is_own_window(fg);
                            if switched || t.elapsed() > Duration::from_secs(5) {
                                hide(&app);
                                shown_at = None;
                                shown_hwnd = 0;
                            }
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
        TriggerCtx { exe: "notepad.exe".into(), own: false, fullscreen: false, locked: false, drag_dist_sq: 100, double_click: false }
    }

    #[test]
    fn trigger_filters_work() {
        let mut cfg = SelbarSettings::default();
        assert!(should_trigger(&ctx(), &cfg, 1000).is_ok());
        assert_eq!(should_trigger(&TriggerCtx { drag_dist_sq: 10, ..ctx() }, &cfg, 1000), Err(Skip::GestureTooSmall));
        assert!(should_trigger(&TriggerCtx { drag_dist_sq: 0, double_click: true, ..ctx() }, &cfg, 1000).is_ok());
        assert_eq!(should_trigger(&TriggerCtx { own: true, ..ctx() }, &cfg, 1000), Err(Skip::Own));
        assert_eq!(should_trigger(&TriggerCtx { fullscreen: true, ..ctx() }, &cfg, 1000), Err(Skip::Fullscreen));
        assert_eq!(should_trigger(&TriggerCtx { locked: true, ..ctx() }, &cfg, 1000), Err(Skip::Locked));
        cfg.off_apps.push("notepad.exe".into());
        assert_eq!(should_trigger(&ctx(), &cfg, 1000), Err(Skip::OffApp));
        cfg.enabled = false;
        assert_eq!(should_trigger(&ctx(), &cfg, 1000), Err(Skip::Disabled));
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
    fn place_bar_stays_inside_work_area() {
        let area = (0, 0, 1920, 1040);
        // 正常居中上方
        let (x, y) = place_bar((500, 300), (340, 48), area);
        assert_eq!(x, 330);
        assert_eq!(y, 240);
        // 靠顶边时落到下方
        let (_, y2) = place_bar((500, 20), (340, 48), area);
        assert_eq!(y2, 34);
        // 靠右边时往左收
        let (x3, _) = place_bar((1910, 300), (340, 48), area);
        assert_eq!(x3, 1920 - 340 - 8);
    }
}
