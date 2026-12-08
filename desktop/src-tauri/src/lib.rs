pub mod actions;
pub mod ai;
pub mod ai_cmds;
pub mod ai_pool;
pub mod ai_probe;
pub mod api;
pub mod appterms;
pub mod audiofx;
pub mod backup;
pub mod batch;
pub mod bt;
pub mod checksum;
pub mod cli;
mod clipboard;
mod commands;
pub mod console;
pub mod cookies;
pub mod datareg;
pub mod db;
pub mod diagnostics;
pub mod dictate;
pub mod download;
pub mod ed2k;
pub mod edit;
pub mod engine;
pub mod error;
pub mod excerpts;
pub mod experts;
pub mod experts_cmds;
pub mod filetr;
pub mod filetr_ext;
pub mod fmtmark;
pub mod glossary;
pub mod glossary_cmds;
pub mod grab;
pub mod healthjob;
pub mod i18n;
pub mod imagetext;
pub mod imgtrans;
pub mod inbox;
pub mod lan;
pub mod library;
pub mod library_cmds;
pub mod library_media;
pub mod links;
pub mod listops;
pub mod live;
pub mod liveaudio;
pub mod livecore;
pub mod liveshot;
mod livetr;
pub mod livetx;
pub mod livevoice;
pub mod livewin;
pub mod lut;
mod mcp;
pub mod media_cmds;
pub mod media_server;
pub mod media_tools;
pub mod ml;
pub mod model;
pub mod mt;
pub mod mt_cloud;
pub mod naming;
pub mod net;
pub mod notify;
pub mod ocr;
pub mod ocr_models;
pub mod ocr_paddle;
pub mod ocr_pre;
pub mod organize;
pub mod pdfx;
pub mod phone;
pub mod player;
pub mod postprocess;
pub mod power;
pub mod preview;
pub mod providers;
pub mod quality;
pub mod rules;
pub mod safebox;
pub mod scrcap;
pub mod secret;
pub mod security;
pub mod security_cmds;
pub mod selbar;
pub mod settings;
pub mod shotwin;
pub mod stt_cloud;
pub mod subclean;
pub mod subedit;
pub mod subgen;
pub mod subs;
pub mod subtitle;
pub mod subtitle_io;
pub mod subtitle_tools;
pub mod supadata;
pub mod tm;
mod tool_preview;
pub mod tools;
pub mod track;
pub mod transfer;
pub mod transqa;
mod tray;
pub mod upload;
pub mod vault;
pub mod vidcaps;
pub mod videocache;
pub mod vidnorm;
pub mod vocab;
pub mod vsum;
pub mod webhealth;
pub mod weblist;
mod winframe;
pub mod writeassist;
pub mod writebadge;
pub mod writepersona;
pub mod writing;

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, RwLock};

use tauri::{Emitter, Manager, WindowEvent};

use crate::cookies::CookieStore;
use crate::db::Db;
use crate::download::DownloadManager;
use crate::settings::Settings;

/// 设置变了就通知所有窗口（主窗口、贴字层、写作窗、截图窗），界面把别处的改动合进自己正在编辑的表单。
static APP_HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

pub fn settings_changed(s: &Settings) {
    if let Some(app) = APP_HANDLE.get() {
        use tauri::Emitter;
        let _ = app.emit("settings-changed", s);
    }
}

pub struct AppState {
    pub settings: RwLock<Settings>,
    pub settings_path: PathBuf,
    pub db: Db,
    /// 解析用（带总超时）
    pub client: reqwest::Client,
    /// 下载用（只有读超时，适合大文件）
    pub dl_client: reqwest::Client,
    pub downloads: DownloadManager,
    /// 托盘里临时暂停剪贴板监听
    pub clipboard_paused: AtomicBool,
    /// 程序自己写入剪贴板的内容，监听时忽略
    pub clipboard_ignore: Mutex<Option<String>>,
    pub cookies: CookieStore,
    pub samples_dir: PathBuf,
    pub log_dir: PathBuf,
    /// 最近一次注册全局快捷键失败的原因
    pub shortcut_error: Mutex<Option<String>>,
    /// 按网站分流的网络客户端、限速与请求间隔
    pub net: Arc<net::NetManager>,
    /// 程序管理的外部组件目录（yt-dlp、ffmpeg）
    pub tools_dir: PathBuf,
    pub tools: tools::ToolsState,
    pub data_dir: PathBuf,
    pub phone: phone::PhoneState,
    /// 全部下载完成后的动作：none / sleep / shutdown（不保存，每次启动为 none）
    pub after_all_done: Mutex<String>,
    /// 批量下载的批次
    pub batches: batch::BatchStore,
    pub subs: subs::SubsState,
    pub live: live::LiveState,
    /// 媒体工具箱的后台任务
    pub media_jobs: media_tools::MediaJobs,
    /// AI 模型池的运行状态（今日用量、冷却）
    pub ai_pool: Arc<ai_pool::AiPool>,
    pub glossary: Arc<glossary::Store>,
    pub experts: Arc<experts::Store>,
    /// 加密保存的密钥（API 密钥、密码等）
    pub vault: vault::Vault,
    /// 应用锁状态
    pub lock: security::LockState,
    /// 加密保险箱
    pub safebox: safebox::Safebox,
    /// 内置播放器用的本机媒体服务
    pub media: media_server::MediaServer,
    /// ffmpeg 的能力（滤镜、编码器）检测结果缓存
    pub vcaps: vidcaps::CapsCache,
}

impl AppState {
    /// 实际生效的设置（省流量模式下会调低并发和清晰度）。读写设置页要用 [`settings_raw`](Self::settings_raw)。
    pub fn settings(&self) -> Settings {
        self.settings_raw().metered_view()
    }

    /// 只读访问设置里的几个字段，不克隆整份（手机请求这类热路径用；省流量模式不影响的字段才能用它）。
    pub fn read_settings<R>(&self, f: impl FnOnce(&Settings) -> R) -> R {
        f(&self.settings.read().unwrap_or_else(|e| e.into_inner()))
    }

    /// 保存的设置原样（不含省流量模式的临时调整）。
    pub fn settings_raw(&self) -> Settings {
        self.settings.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// 后端改设置的唯一入口：在一把写锁里完成“读、改、存盘”，改完通知所有窗口。
    /// 以前各处是“复制一份、改、整份写回”，两处同时改、或设置页开着时，会把别人的改动覆盖掉。
    pub fn update_settings<R>(&self, f: impl FnOnce(&mut Settings) -> R) -> crate::error::AppResult<R> {
        let (r, snap) = {
            let mut g = self.settings.write().unwrap_or_else(|e| e.into_inner());
            let mut s = g.clone();
            let r = f(&mut s);
            if s == *g {
                return Ok(r);
            }
            s.save(&self.settings_path)?;
            *g = s.clone();
            (r, s)
        };
        settings_changed(&snap);
        Ok(r)
    }

    /// 解析用的上下文；开启“录制样本”时附带样本目录。
    pub fn parse_ctx<'a>(&'a self, settings: &'a Settings) -> providers::Ctx<'a> {
        let mut ctx = providers::Ctx::new(&self.client, settings, &self.cookies);
        ctx.net = Some(&self.net);
        if settings.record_samples {
            ctx.samples = Some(self.samples_dir.clone());
        }
        if settings.use_ytdlp {
            ctx.ytdlp = tools::resolve(self, tools::Tool::YtDlp);
        }
        ctx.ffmpeg = tools::resolve(self, tools::Tool::Ffmpeg);
        ctx
    }
}

/// 定期检查即将过期的登录 Cookie 并发送通知（每个账号每天最多提醒一次）。
fn spawn_account_reminders(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut notified: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
        tokio::time::sleep(std::time::Duration::from_secs(20)).await;
        loop {
            let st = app.state::<Arc<AppState>>().inner().clone();
            // 定期检查登录状态：从有效变为失效时提醒（网络错误不算失效）
            for a in st.cookies.summaries().into_iter().filter(|a| a.checkable) {
                if let Ok(status) = commands::verify_account(&st, &a.id).await {
                    if !status.logged_in && a.valid != Some(false) {
                        use tauri_plugin_notification::NotificationExt;
                        let body = format!("{}账号“{}”的登录已失效，需要登录的内容将无法下载。请在“设置 → 账号与 Cookie”中重新登录。", a.site_name, a.label);
                        let _ = app.notification().builder().title("登录已失效").body(&body).show();
                        notify::emit(&app, notify::Event::Account, "登录已失效", &body);
                    }
                }
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            }
            let _ = app.emit("accounts://updated", ());
            let now = db::now();
            for a in st.cookies.summaries() {
                let Some(exp) = a.expires_at else { continue };
                let left = exp - now;
                if left > 3 * 86400 || notified.get(&a.id).is_some_and(|t| now - t < 86400) {
                    continue;
                }
                let body = if left <= 0 {
                    format!("{}账号“{}”的登录状态已过期，需要登录的内容将无法下载。", a.site_name, a.label)
                } else {
                    format!("{}账号“{}”的登录状态将在 {} 小时后过期。", a.site_name, a.label, left / 3600 + 1)
                };
                use tauri_plugin_notification::NotificationExt;
                let _ = app.notification().builder().title("登录即将失效").body(&body).show();
                notify::emit(&app, notify::Event::Account, "登录即将失效", &body);
                notified.insert(a.id.clone(), now);
            }
            tokio::time::sleep(std::time::Duration::from_secs(6 * 3600)).await;
        }
    });
}

/// 构建所对应的提交（短哈希），由 build.rs 写入。
pub const COMMIT: &str = env!("CLEARCLIP_COMMIT");

/// 便携模式：程序目录下有 `portable` 文件（或 `data` 目录）时，设置、数据和日志都保存在程序目录的 `data` 下。
pub fn portable_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    (dir.join("portable").exists() || dir.join("data").is_dir()).then(|| dir.join("data"))
}

pub fn run() {
    // 命令行子命令（list / status / pause …）：执行完就退出，不启动界面
    if let Some(code) = cli::try_run() {
        std::process::exit(code);
    }
    let portable = portable_dir();
    let log_target = match &portable {
        Some(p) => tauri_plugin_log::TargetKind::Folder { path: p.join("logs"), file_name: Some("clearclip".into()) },
        None => tauri_plugin_log::TargetKind::LogDir { file_name: Some("clearclip".into()) },
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // `clearclip://wake`：浏览器扩展唤起，已经在运行就不抢焦点
            if args.iter().any(|a| a.starts_with("clearclip://wake")) {
                return;
            }
            if args.iter().any(|a| a.starts_with("clearclip://")) {
                tray::show_main(app);
                return;
            }
            // `clearclip add <链接>` 交给已经在运行的这一个
            match cli::add_text(&args) {
                Some(text) => {
                    let _ = phone::receive_trusted(app, "cli", "cli", "命令行", text);
                }
                None => tray::show_main(app),
            }
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--autostart"])))
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout), tauri_plugin_log::Target::new(log_target)])
                .level(log::LevelFilter::Info)
                .max_file_size(2 * 1024 * 1024)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let st = app.try_state::<Arc<AppState>>().map(|s| s.settings_raw());
                        let parse = |s: &str| s.trim().parse::<tauri_plugin_global_shortcut::Shortcut>().ok();
                        let panic = st.as_ref().and_then(|s| parse(&s.security.panic_shortcut));
                        let write = st.as_ref().and_then(|s| parse(&s.writing.hotkey));
                        let selbar_hk = st.as_ref().and_then(|s| parse(&s.selbar.hotkey));
                        let shot = st.as_ref().and_then(|s| parse(&s.shot_hotkey));
                        let live = |pick: fn(&settings::LiveSettings) -> &str| st.as_ref().and_then(|s| parse(pick(&s.live)));
                        let sc = Some(*shortcut);
                        if panic == sc {
                            security::panic(app);
                        } else if shot == sc {
                            shotwin::hotkey(app);
                        } else if write == sc {
                            writeassist::hotkey(app);
                        } else if selbar_hk == sc {
                            selbar::hotkey(app);
                        } else if live(|l| &l.hotkey) == sc {
                            livetr::hotkey(app, "toggle");
                        } else if live(|l| &l.hotkey_pick) == sc {
                            livetr::hotkey(app, "pick");
                        } else if live(|l| &l.hotkey_hide) == sc {
                            livetr::hotkey(app, "hide");
                        } else if live(|l| &l.hotkey_mode) == sc {
                            livetr::hotkey(app, "mode");
                        } else if live(|l| &l.hotkey_shot) == sc {
                            livetr::hotkey(app, "shot");
                        } else if let Some((action_id, _, _)) =
                            st.as_ref().and_then(|s| actions::action_hotkeys(&s.selbar.actions).into_iter().find(|(_, _, hk)| parse(hk) == sc))
                        {
                            selbar::hotkey_action(app, &action_id);
                        } else {
                            clipboard::parse_clipboard_now(app);
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            let _ = APP_HANDLE.set(app.handle().clone());
            let handle = app.handle().clone();
            let (config_dir, data_dir) = match portable_dir() {
                Some(p) => (p.clone(), p),
                None => (app.path().app_config_dir()?, app.path().app_data_dir()?),
            };
            let default_dl = app.path().download_dir().or_else(|_| app.path().home_dir()).unwrap_or_else(|_| PathBuf::from(".")).join("ClearClip");
            let settings_path = config_dir.join("settings.json");
            // 上次选择了“还原备份”：在打开数据库之前替换数据库和设置
            if backup::apply_pending(&data_dir, &settings_path) {
                log::info!("restored a backup");
            }
            let mut settings = Settings::load(&settings_path, &default_dl);
            let _ = ml::DATA_DIR.set(data_dir.clone());
            bt::init(data_dir.clone());
            engine::hostmem::init(data_dir.clone());
            let db = Db::open(&data_dir.join("clearclip.db")).map_err(|e| e.to_string())?;
            let log_dir = if portable_dir().is_some() { data_dir.join("logs") } else { app.path().app_log_dir().unwrap_or_else(|_| data_dir.join("logs")) };
            log::info!(
                "ClearClip {} ({COMMIT}{}) starting on {}, identifier {}",
                app.package_info().version,
                if cfg!(debug_assertions) { ", debug" } else { "" },
                std::env::consts::OS,
                app.config().identifier
            );
            // 调试版：标题栏写上版本和提交号，和正式版、其他调试包一眼就能分开
            if cfg!(debug_assertions) {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.set_title(&format!("清影 ClearClip 调试版 {} · {COMMIT}", app.package_info().version));
                }
            }

            let key = secret::load_or_create_key(&data_dir);
            let cookie_store = CookieStore::open(cookies::store_path(&data_dir), key.key, key.in_keyring);
            if !settings.cookies.is_empty() {
                match cookie_store.migrate_legacy(&settings.cookies) {
                    Ok(n) => {
                        log::info!("migrated {n} legacy cookie entries into the encrypted store");
                        settings.cookies.clear();
                        settings.cookie_updated_at.clear();
                        crate::error::log_err("保存迁移后的设置", settings.save(&settings_path));
                    }
                    Err(e) => log::warn!("legacy cookie migration failed: {e}"),
                }
            }

            let vault = vault::Vault::open_with(
                data_dir.join("vault.bin"),
                key.key,
                (!key.persisted).then(|| {
                    "加密密钥没能保存到系统钥匙串或密钥文件，为避免写出以后解不开的数据，本次运行不保存密钥。请检查数据目录的写入权限后重启。".to_string()
                }),
            );
            // 设置了应用锁的，每次启动都先锁住
            let locked = vault.has(security::APPLOCK);
            // 隐私模式：上次异常退出时没来得及清理的记录，启动时补清
            if settings.security.privacy_mode {
                security::purge_private(&db);
            }
            // 保险箱解密出来临时查看的文件，上次没清掉的也一并清理
            safebox::shred_dir(&data_dir.join(security::VIEW_DIR));
            let (media, media_listener) = media_server::MediaServer::bind().map_err(|e| format!("无法启动播放器的本机服务：{e}"))?;
            tauri::async_runtime::spawn(media.clone().serve(media_listener));
            app.manage(Arc::new(AppState {
                settings: RwLock::new({
                    providers::wechat::set_enabled(settings.wechat_on);
                    settings.clone()
                }),
                settings_path,
                db,
                client: providers::build_client(),
                dl_client: download::build_download_client(),
                downloads: DownloadManager::default(),
                clipboard_paused: AtomicBool::new(false),
                clipboard_ignore: Mutex::new(None),
                cookies: cookie_store,
                samples_dir: diagnostics::samples_dir(&data_dir),
                log_dir,
                shortcut_error: Mutex::new(None),
                net: Arc::new(net::NetManager::default()),
                tools_dir: data_dir.join("tools"),
                tools: tools::ToolsState::default(),
                data_dir: data_dir.clone(),
                phone: phone::PhoneState::default(),
                after_all_done: Mutex::new("none".into()),
                batches: batch::BatchStore::default(),
                subs: subs::SubsState::default(),
                live: live::LiveState::default(),
                media_jobs: media_tools::MediaJobs::default(),
                ai_pool: {
                    let p = Arc::new(ai_pool::AiPool::default());
                    p.load_chars(&data_dir);
                    p
                },
                glossary: Arc::new(glossary::Store::open(&data_dir)),
                experts: Arc::new(experts::Store::open(&data_dir)),
                vault,
                lock: security::LockState::new(locked),
                safebox: safebox::Safebox::new(data_dir.join("safebox")),
                media,
                vcaps: vidcaps::CapsCache::default(),
            }));
            // 媒体库封面缓存通过 asset 协议显示
            let covers = data_dir.join("covers");
            let _ = std::fs::create_dir_all(&covers);
            let _ = app.asset_protocol_scope().allow_directory(&covers, false);
            let previews = data_dir.join("previews");
            let _ = std::fs::create_dir_all(&previews);
            let _ = app.asset_protocol_scope().allow_directory(&previews, false);
            ai_pool::migrate_default(&app.state::<Arc<AppState>>());
            download::restore(&handle);
            batch::restore(&handle);
            // 以前浏览器扩展存成“收到的文件”文字便签的摘录，搬进“摘录”（只做一次）
            {
                let st = app.state::<Arc<AppState>>();
                let n = excerpts::migrate_browser_notes(&st.data_dir, &st.db);
                if n > 0 {
                    log::info!("moved {n} browser notes into excerpts");
                }
            }
            if let Ok(n) = app.state::<Arc<AppState>>().db.inbox_prune(settings.inbox.keep_days, settings.inbox.max_items) {
                if n > 0 {
                    log::info!("pruned {n} old inbox items");
                }
            }
            download::spawn_timer(&handle);
            // 限速计划：按时段切换限速
            {
                let st = app.state::<Arc<AppState>>().inner().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        st.net.refresh_limit(&st.settings_raw().speed_schedule);
                        tokio::time::sleep(std::time::Duration::from_secs(20)).await;
                    }
                });
            }
            // BT tracker 列表：到期自动更新（失败沿用旧列表）
            {
                let st = app.state::<Arc<AppState>>().inner().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                    loop {
                        let settings = st.settings_raw();
                        if settings.bt_tracker_auto_update {
                            let probe = settings.bt_tracker_sources.first().cloned().unwrap_or_else(|| bt::trackers::DEFAULT_SOURCES[0].to_string());
                            if let Ok(clients) = st.net.clients_for(&settings.network, &probe) {
                                bt::trackers::refresh_if_due(&clients.api, &st.data_dir, &settings).await;
                            }
                        }
                        tokio::time::sleep(std::time::Duration::from_secs(6 * 3600)).await;
                    }
                });
            }
            library_cmds::spawn_maintenance(&handle);
            security::spawn_idle_watch(&handle);
            security::apply_window_protection(&handle, settings.security.content_protection);
            if !locked {
                tray::sync_float(&handle);
            }
            spawn_account_reminders(handle.clone());

            tray::create(&handle)?;
            writebadge::start(&handle);
            selbar::start(&handle);
            tray::spawn_speed_ticker(&handle);
            commands::apply_shortcut(&handle, &settings.shortcut);
            clipboard::start_watcher(handle.clone());
            transfer::restore(&handle);
            phone::restore(&handle);
            subs::spawn_scheduler(&handle);
            live::spawn_monitor(&handle);
            // `clearclip add <链接>` 启动的：等界面和任务恢复好后加入下载
            if let Some(text) = cli::add_text(&std::env::args().collect::<Vec<_>>()) {
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    let _ = phone::receive_trusted(&h, "cli", "cli", "命令行", text);
                });
            }
            // 开机自启或静默唤起时只在托盘运行
            if std::env::args().any(|a| a == "--autostart" || a.starts_with("clearclip://wake")) {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            register_url_protocol();
            Ok(())
        })
        .on_window_event(|window, event| {
            // 迷你窗、悬浮拖拽窗是按需创建的，关闭就是销毁，不用拦截
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    let app = window.app_handle();
                    let to_tray = app.state::<Arc<AppState>>().settings().close_to_tray;
                    if to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                        security::on_hide(app);
                    } else {
                        app.exit(0);
                    }
                }
            }
        })
        // 构建时提供了签名公钥才启用程序内更新；否则注册一个空插件占位（读取同名配置，但不做任何事）
        .plugin(match commands::UPDATER_PUBKEY.filter(|k| !k.is_empty()) {
            Some(key) => tauri_plugin_updater::Builder::new().pubkey(key).build(),
            None => tauri::plugin::Builder::<tauri::Wry, tauri_plugin_updater::Config>::new("updater").build(),
        })
        .invoke_handler(security::lock_gate(tauri::generate_handler![
            commands::get_app_info,
            commands::get_settings,
            commands::bt_tracker_status,
            commands::bt_update_trackers,
            commands::save_settings,
            commands::detect_links,
            commands::resolve_link,
            commands::resolve_and_enqueue,
            commands::enqueue,
            commands::enqueue_entries,
            commands::creator_tabs,
            commands::expand_list,
            commands::tools_status,
            commands::install_tool,
            commands::rollback_tool,
            commands::import_tool,
            commands::list_extractors,
            commands::open_tools_dir,
            commands::make_slideshow,
            commands::live_rooms,
            commands::live_check,
            commands::live_add,
            commands::live_update,
            commands::live_set_monitoring,
            commands::live_delete,
            commands::live_start,
            commands::live_stop,
            commands::live_recordings,
            commands::subs_list,
            commands::subs_preview,
            commands::subs_add,
            commands::subs_update,
            commands::subs_set_paused,
            commands::subs_delete,
            commands::subs_check,
            commands::subs_items,
            commands::subs_download_items,
            commands::subs_ignore_items,
            commands::subs_clear_new,
            commands::library_platforms,
            commands::redownload,
            commands::health_check,
            commands::site_rule_test,
            commands::move_task,
            commands::prioritize_task,
            commands::schedule_task,
            commands::get_after_all_done,
            commands::batch_extract,
            commands::batch_read_file,
            commands::batch_preview,
            commands::batch_preview_cancel,
            commands::batch_enqueue,
            commands::batch_list,
            commands::batch_action,
            commands::batch_update,
            commands::batch_export_failed,
            commands::batch_save_text,
            commands::batch_quick,
            commands::set_after_all_done,
            commands::read_links_file,
            commands::is_portable,
            commands::phone_info,
            commands::phone_enable,
            commands::phone_reset_token,
            commands::phone_revoke,
            commands::phone_pair_respond,
            commands::phone_set_options,
            ai_cmds::stt_cloud_test,
            commands::phone_chat_list,
            commands::phone_chat_clear,
            commands::transfer_list,
            commands::transfer_send_files,
            commands::transfer_send_text,
            commands::transfer_stage_file,
            commands::transfer_thumb,
            commands::transfer_remove,
            commands::transfer_clear,
            commands::list_tasks,
            commands::task_detail,
            commands::pause_task,
            commands::resume_task,
            commands::cancel_task,
            commands::remove_task,
            commands::clear_finished,
            commands::pause_all,
            commands::resume_all,
            commands::login_site,
            commands::preferred_subtitles,
            commands::downloaded_entries,
            commands::inbox_list,
            commands::inbox_counts,
            commands::inbox_retry,
            commands::inbox_retry_failed,
            commands::inbox_ignore,
            commands::inbox_delete,
            commands::inbox_clear,
            commands::list_history,
            commands::delete_history,
            commands::clear_history,
            commands::list_library,
            commands::delete_library,
            ai_cmds::notify_test,
            ai_cmds::upload_test,
            library_cmds::library_set_meta,
            library_cmds::library_set_tags,
            library_cmds::library_bulk_tags,
            library_cmds::library_bulk_favorite,
            library_cmds::library_tags,
            library_cmds::library_delete,
            library_cmds::library_remove_missing,
            library_cmds::library_import,
            library_cmds::library_stats,
            library_cmds::library_preview,
            library_cmds::library_scenes,
            library_cmds::library_split_scenes,
            library_cmds::library_export,
            library_cmds::trash_list,
            library_cmds::trash_restore,
            library_cmds::trash_purge,
            library_cmds::trash_empty,
            library_cmds::reorganize_plan,
            library_cmds::reorganize_apply,
            library_cmds::duplicates_exact,
            library_cmds::duplicates_similar,
            library_cmds::cues_search,
            library_cmds::cues_reindex,
            library_cmds::ext_data_status,
            library_cmds::backup_export,
            library_cmds::backup_import,
            library_cmds::restart_app,
            ai_cmds::tm_stats,
            ai_cmds::tm_clear,
            ai_cmds::secret_set,
            ai_cmds::secret_has,
            ai_cmds::ai_status,
            ai_cmds::ai_test,
            ai_cmds::ai_pool_status,
            ai_cmds::ai_pool_presets,
            ai_cmds::ai_pool_reset,
            ai_cmds::ai_pool_test,
            ai_probe::ai_probe_models,
            ai_probe::ai_probe_test,
            ai_probe::ai_pool_copy_key,
            glossary_cmds::glossary_state,
            glossary_cmds::glossary_save,
            glossary_cmds::glossary_delete,
            glossary_cmds::glossary_folder_add,
            glossary_cmds::glossary_folder_rename,
            glossary_cmds::glossary_folder_remove,
            glossary_cmds::glossary_import,
            glossary_cmds::glossary_import_file,
            glossary_cmds::glossary_export,
            glossary_cmds::glossary_community,
            glossary_cmds::glossary_community_install,
            glossary_cmds::glossary_extract,
            glossary_cmds::glossary_resolve,
            glossary_cmds::glossary_sites_save,
            experts_cmds::experts_state,
            experts_cmds::experts_save,
            experts_cmds::experts_delete,
            experts_cmds::experts_import,
            experts_cmds::experts_import_file,
            experts_cmds::experts_export,
            experts_cmds::experts_community,
            experts_cmds::experts_community_install,
            ai_cmds::ai_translate,
            ai_cmds::ai_summarize,
            ai_cmds::ai_transcribe,
            ai_cmds::subgen_start,
            ai_cmds::subgen_correct,
            ai_cmds::filetr_start,
            ai_cmds::filetr_preview,
            ai_cmds::filetr_view,
            ai_cmds::filetr_page_preview,
            ai_cmds::filetr_page_layout,
            ai_cmds::filetr_edit,
            ai_cmds::filetr_block_adjust,
            ai_cmds::filetr_block_style,
            ai_cmds::filetr_replace_color,
            ai_cmds::filetr_retranslate,
            ai_cmds::filetr_plan,
            ai_cmds::filetr_recent,
            ai_cmds::filetr_recent_remove,
            ai_cmds::filetr_cache_delete,
            ai_cmds::filetr_export,
            subedit::subtitle_tracks,
            subedit::subedit_load,
            subedit::subedit_validate,
            subedit::subedit_save,
            subedit::subgen_burn_presets,
            subedit::subgen_mux,
            subedit::subgen_burn_preview,
            ai_cmds::media_job_text,
            media_cmds::media_job_start,
            media_cmds::media_jobs,
            media_cmds::media_job_cancel,
            media_cmds::media_job_remove,
            media_cmds::media_jobs_clear,
            media_cmds::media_info,
            media_cmds::video_caps,
            media_cmds::video_presets,
            media_cmds::video_analyze,
            media_cmds::video_color,
            media_cmds::video_preview,
            media_cmds::audio_fx_preview,
            tool_preview::tool_frame_preview,
            tool_preview::tool_trial,
            edit::cmds::edit_probe,
            edit::cmds::edit_thumb,
            edit::cmds::edit_preview_url,
            edit::cmds::edit_preview_start,
            edit::cmds::edit_save,
            edit::analyze::edit_scenes,
            edit::analyze::edit_silences,
            edit::analyze::edit_beats,
            edit::analyze::edit_detect_key,
            ml::store::ml_models,
            ml::vocals::edit_vocals,
            ml::store::ml_model_download,
            ml::store::ml_model_import,
            ml::store::ml_model_remove,
            ml::whisper_cli::whisper_cli_status,
            ml::whisper_cli::whisper_cli_install,
            ml::sensevoice::sensevoice_status,
            ml::sensevoice::sensevoice_install,
            ml::sensevoice::sensevoice_remove,
            ml::asr_models::asr_models_list,
            ml::asr_models::asr_model_check_updates,
            ml::asr_models::asr_model_download,
            ml::asr_models::asr_model_load,
            ml::asr_models::asr_model_delete,
            vocab::vocab_list,
            vocab::vocab_stats,
            vocab::vocab_add,
            vocab::vocab_remove,
            vocab::vocab_review,
            vocab::vocab_anki_push,
            vocab::vocab_export,
            videocache::videocache_infos,
            videocache::videocache_get,
            videocache::videocache_remove,
            videocache::videocache_clear,
            videocache::videocache_stats,
            videocache::videocache_open,
            pdfx::pdfx_status,
            pdfx::pdfx_install,
            pdfx::pdfx_install_font,
            pdfx::pdfx_remove,
            excerpts::excerpt_list,
            excerpts::excerpt_add,
            excerpts::excerpt_remove,
            excerpts::excerpt_note,
            excerpts::excerpt_markdown,
            excerpts::excerpt_export,
            edit::highlights::edit_highlights,
            edit::highlights::edit_highlights_llm,
            edit::analyze::edit_waveform,
            edit::analyze::edit_noise_floor,
            edit::analyze::edit_auto_reframe,
            edit::transcript::edit_transcribe,
            edit::transcript::edit_stt_status,
            edit::transcript::edit_translate_lines,
            edit::cmds::edit_open,
            edit::cmds::edit_missing,
            edit::cmds::edit_proxy,
            edit::cmds::edit_subtitle_cues,
            edit::cmds::edit_fonts,
            track::cmds::track_detect,
            track::cmds::track_follow,
            track::cmds::track_cancel,
            lut::cmds::lut_looks,
            lut::cmds::lut_inspect,
            lut::cmds::lut_sample,
            lut::cmds::lut_preview,
            lut::cmds::lut_save,
            lut::cmds::lut_export_image,
            media_cmds::subtitle_tool,
            commands::list_orphan_parts,
            commands::delete_orphan_parts,
            commands::list_accounts,
            commands::import_cookies_file,
            commands::import_cookies_text,
            commands::rename_account,
            commands::set_default_account,
            commands::delete_account,
            commands::check_account,
            commands::test_route,
            commands::route_speedtest,
            commands::get_diagnostics,
            commands::open_log_dir,
            commands::open_samples_dir,
            commands::copy_text,
            commands::open_file,
            commands::reveal_file,
            commands::open_url,
            commands::show_main,
            commands::hide_mini,
            commands::mini_ready,
            shotwin::shot_take,
            shotwin::shot_run,
            shotwin::shot_close,
            shotwin::shot_pin,
            shotwin::shot_pin_take,
            shotwin::shot_pin_close,
            shotwin::shot_compare,
            shotwin::shot_hist_add,
            shotwin::shot_hist_list,
            shotwin::shot_hist_save,
            shotwin::shot_hist_clear,
            livetr::sc_status,
            liveaudio::sc_audio_start,
            liveaudio::sc_audio_stop,
            livevoice::sc_audio_transcript,
            writepersona::write_personas,
            writeassist::write_memory_set,
            writeassist::write_memory_clear,
            writeassist::write_memory_forget,
            livevoice::sc_audio_clear,
            livevoice::sc_audio_export,
            livevoice::sc_audio_summary,
            livetr::sc_start,
            livetr::sc_stop,
            livetr::sc_toggle,
            livetr::sc_pick,
            livetr::sc_pick_take,
            livetr::sc_pick_done,
            livetr::sc_pick_cancel,
            livetr::sc_set_mode,
            livetr::sc_hide,
            livetr::sc_pause,
            livetr::sc_windows,
            livetr::sc_ocr_langs,
            livetr::sc_overlay_state,
            glossary_cmds::glossary_app_packs,
            glossary_cmds::glossary_app_install,
            glossary_cmds::glossary_for_app,
            livetr::sc_shot,
            livetr::sc_shot_frame,
            livetr::sc_shot_save,
            livetr::sc_ack_manga,
            livetr::sc_bar,
            tray::float_expand,
            tray::float_fit,
            livetr::sc_try,
            livetr::sc_history,
            livetr::sc_history_clear,
            livetr::sc_cache_clear,
            ocr::ocr_test,
            ocr_models::ocr_models_list,
            ocr_models::ocr_model_check_updates,
            ocr_models::ocr_model_download,
            ocr_models::ocr_model_load,
            ocr_models::ocr_model_delete,
            ocr_paddle::ocr_status,
            ocr_paddle::ocr_install,
            ocr_paddle::ocr_import,
            ocr_paddle::ocr_remove,
            ocr_paddle::ocr_packs,
            ocr_paddle::ocr_pack_import,
            ocr_paddle::ocr_pack_install,
            ocr_paddle::ocr_pack_remove,
            writeassist::write_take,
            writeassist::write_badge_click,
            writeassist::write_off_this_app,
            writeassist::write_settings,
            writeassist::write_run,
            writeassist::write_job,
            writeassist::write_dictate,
            dictate::write_dictate_start,
            dictate::write_dictate_push,
            dictate::write_dictate_stop,
            writeassist::write_cancel,
            writeassist::write_apply,
            writeassist::write_close,
            writeassist::write_undo,
            writeassist::write_pin,
            writeassist::write_prefs,
            writeassist::write_relation,
            writeassist::write_open_settings,
            writeassist::write_pause,
            selbar::selbar_state,
            selbar::selbar_copy,
            selbar::selbar_resolve,
            selbar::selbar_excerpt,
            selbar::selbar_write,
            selbar::selbar_hide,
            selbar::selbar_fit,
            selbar::selbar_off_app,
            selbar::selbar_replace,
            selbar::selbar_undo,
            selbar::selbar_continue,
            selbar::selbar_excerpt_text,
            selbar::selbar_open_actions,
            actions::actions_list,
            actions::actions_save,
            actions::actions_reset,
            actions::actions_export,
            actions::actions_import,
            actions::action_run,
            commands::open_login,
            commands::save_login_cookies,
            commands::check_update,
            commands::install_update,
            player::player_source,
            player::preview_source,
            player::preview_asset,
            security_cmds::lock_status,
            security_cmds::lock_set_password,
            security_cmds::lock_remove_password,
            security_cmds::lock_now,
            security_cmds::lock_unlock,
            security_cmds::wipe_traces,
            security_cmds::safebox_status,
            security_cmds::safebox_create,
            security_cmds::safebox_unlock,
            security_cmds::safebox_lock,
            security_cmds::safebox_change_password,
            security_cmds::safebox_list,
            security_cmds::safebox_add_files,
            security_cmds::safebox_add_library,
            security_cmds::safebox_open,
            security_cmds::safebox_export,
            security_cmds::safebox_remove,
        ]))
        .build(tauri::generate_context!())
        .expect("error while building ClearClip")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(st) = app.try_state::<Arc<AppState>>() {
                    security::seal_safebox(&st);
                    if st.settings_raw().security.privacy_mode {
                        security::purge_private(&st.db);
                    }
                }
            }
        });
}

/// Windows 下把 `clearclip://` 自定义协议注册到当前用户（HKCU，无需管理员权限），
/// 让浏览器扩展在清影关闭时也能一键唤起主程序（便携版同样生效）。
fn register_url_protocol() {
    #[cfg(windows)]
    {
        std::thread::spawn(|| {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let Ok(exe) = std::env::current_exe() else { return };
            let exe = exe.to_string_lossy().to_string();
            let cmd_val = format!("\"{exe}\" \"%1\"");
            let base = r"HKCU\Software\Classes\clearclip";
            let reg_exe = std::env::var("SystemRoot").map_or_else(|_| "reg".to_string(), |r| format!(r"{r}\System32\reg.exe"));
            let run = |args: &[&str]| match std::process::Command::new(&reg_exe).args(args).creation_flags(CREATE_NO_WINDOW).output() {
                Ok(o) if o.status.success() => {}
                Ok(o) => log::warn!("注册 clearclip:// 协议失败：{}", String::from_utf8_lossy(&o.stderr).trim()),
                Err(e) => log::warn!("注册 clearclip:// 协议失败：{e}"),
            };
            run(&["add", base, "/ve", "/d", "URL:ClearClip Protocol", "/f"]);
            run(&["add", base, "/v", "URL Protocol", "/d", "", "/f"]);
            run(&["add", &format!(r"{base}\DefaultIcon"), "/ve", "/d", &format!("\"{exe}\",0"), "/f"]);
            run(&["add", &format!(r"{base}\shell\open\command"), "/ve", "/d", &cmd_val, "/f"]);
            log::info!("已注册 clearclip:// 协议 → {exe}");
        });
    }
}

#[cfg(all(test, unix))]
mod test_util;
