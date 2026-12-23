use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serial_workbench_core::RequestId;
use specta::Type;
use tauri::{
    Emitter, EventTarget, Manager, WebviewUrl, WebviewWindowBuilder,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
#[cfg(not(windows))]
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::{ActionPerformed, NotificationExt};

use crate::{
    error::{ErrorCode, NativeError, NativeResult},
    platform_settings::PlatformSettings,
    window_geometry,
};

pub struct DesktopState {
    pub tray_available: AtomicBool,
    menu: Mutex<Option<TrayMenu>>,
    window_creation: Mutex<()>,
    reveal_pending: AtomicBool,
    native_ready: AtomicBool,
    main_ready: AtomicBool,
    started: Instant,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            tray_available: AtomicBool::new(false),
            menu: Mutex::new(None),
            window_creation: Mutex::new(()),
            reveal_pending: AtomicBool::new(false),
            native_ready: AtomicBool::new(false),
            main_ready: AtomicBool::new(false),
            started: Instant::now(),
        }
    }
}

pub fn log_startup(app: &tauri::AppHandle, phase: &str) {
    let state = app.state::<DesktopState>();
    log::info!(
        "Startup phase={phase} elapsed_ms={}",
        state.started.elapsed().as_millis()
    );
}

/// WebView2 创建首个窗口期间，合并重复启动请求。
/// 单实例回调在 WM_COPYDATA 中同步执行，必须立即返回，避免后续启动等待超时。
pub fn request_show_main(app: &tauri::AppHandle) {
    let state = app.state::<DesktopState>();
    // WM_COPYDATA 可能在插件初始化期间到达，setup 会在存储与托盘就绪后创建首个窗口。
    if !state.native_ready.load(Ordering::Acquire) {
        return;
    }
    if state.reveal_pending.swap(true, Ordering::AcqRel) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = show_main(&handle) {
            log::error!("Cannot open main window: {error}");
        }
        handle
            .state::<DesktopState>()
            .reveal_pending
            .store(false, Ordering::Release);
    });
}

pub fn start_main(app: &tauri::AppHandle) {
    app.state::<DesktopState>()
        .native_ready
        .store(true, Ordering::Release);
    request_show_main(app);
}

/// WebView2 窗口创建必须离开同步命令和事件回调，以免阻塞原生消息循环。
pub fn dispatch(app: &tauri::AppHandle, action: fn(&tauri::AppHandle) -> NativeResult<()>) {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = action(&handle) {
            log::warn!("{error}");
        }
    });
}

struct TrayMenu {
    show: MenuItem<tauri::Wry>,
    recover: MenuItem<tauri::Wry>,
    secondary: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

fn tray_labels(app: &tauri::AppHandle) -> [&'static str; 4] {
    let english = app
        .state::<PlatformSettings>()
        .value()
        .is_ok_and(|value| value.language == serial_workbench_core::Language::En);
    if english {
        [
            "Show main window",
            "Move main window to primary display",
            "Open secondary window",
            "Quit",
        ]
    } else {
        ["显示主窗口", "将主窗口移回主屏", "打开次窗口", "退出"]
    }
}

pub fn refresh_tray(app: &tauri::AppHandle) -> NativeResult<()> {
    let state = app.try_state::<DesktopState>().ok_or_else(|| {
        NativeError::new(
            ErrorCode::WindowError,
            "Application window state is not ready",
        )
    })?;
    let menu = state
        .menu
        .lock()
        .map_err(|_| NativeError::new(ErrorCode::Internal, "Tray menu is unavailable"))?;
    if let Some(menu) = menu.as_ref() {
        let labels = tray_labels(app);
        menu.show
            .set_text(labels[0])
            .and_then(|()| menu.recover.set_text(labels[1]))
            .and_then(|()| menu.secondary.set_text(labels[2]))
            .and_then(|()| menu.quit.set_text(labels[3]))
            .map_err(|e| {
                NativeError::operation(ErrorCode::WindowError, "Cannot update tray language", e)
            })?;
    }
    Ok(())
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatus {
    pub tray_available: bool,
    pub notification_sound: &'static str,
    pub secondary_open: bool,
    pub autostart_supported: bool,
    pub run_in_background: bool,
}

pub(crate) fn recover_main(app: &tauri::AppHandle) -> NativeResult<()> {
    show_main(app)?;
    window_geometry::request_primary(app)
}

pub fn show_main(app: &tauri::AppHandle) -> NativeResult<()> {
    let state = app.try_state::<DesktopState>().ok_or_else(|| {
        NativeError::new(
            ErrorCode::WindowError,
            "Application startup is not complete",
        )
    })?;
    let _creation = state
        .window_creation
        .lock()
        .map_err(|_| NativeError::new(ErrorCode::Internal, "Window creation is unavailable"))?;
    if let Some(window) = app.get_webview_window("main") {
        // 重复启动需等待首帧完成，由渲染进程或三秒兜底显示窗口。
        if !state.main_ready.load(Ordering::Acquire) {
            return Ok(());
        }
        let _lifecycle = app
            .state::<crate::lifecycle::LifecycleState>()
            .begin_window_creation()?;
        window
            .unminimize()
            .and_then(|()| window.show())
            .and_then(|()| window.set_focus())
            .map_err(|e| {
                NativeError::operation(ErrorCode::WindowError, "Cannot show main window", e)
            })?;
    } else {
        create_window(app, "main")?;
    }
    Ok(())
}

fn create_window(app: &tauri::AppHandle, label: &str) -> NativeResult<()> {
    let _lifecycle = app
        .state::<crate::lifecycle::LifecycleState>()
        .begin_window_creation()?;
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == "main")
        .ok_or_else(|| {
            NativeError::new(
                ErrorCode::WindowError,
                "Main window configuration is missing",
            )
        })?;
    let mut config = config.clone();
    config.label = label.into();
    #[cfg(feature = "e2e")]
    {
        let paths = app.state::<crate::storage::DataPaths>();
        config.data_directory = paths
            .config
            .parent()
            .map(|root| root.join("webview").join(label));
    }
    config.visible = false;
    config.url = WebviewUrl::App("index.html".into());
    if label == "main" {
        app.state::<DesktopState>()
            .main_ready
            .store(false, Ordering::Release);
        log_startup(app, "window-create-start");
    }
    let builder = WebviewWindowBuilder::from_config(app, &config).map_err(|e| {
        NativeError::operation(ErrorCode::WindowError, "Cannot configure window", e)
    })?;
    // Windows 主窗与独立插件窗都采用 WebView2 的键盘缩放。
    #[cfg(windows)]
    let builder = builder.zoom_hotkeys_enabled(true);
    let window = builder
        .build()
        .map_err(|e| NativeError::operation(ErrorCode::WindowError, "Cannot create window", e))?;
    // Wry 在 Linux 关闭了预编辑。工作台需要组字事件来区分候选键和发送快捷键。
    #[cfg(target_os = "linux")]
    if let Err(error) = window.with_webview(|webview| {
        use webkit2gtk::{InputMethodContextExt, WebViewExt};

        if let Some(context) = webview.inner().input_method_context() {
            context.set_enable_preedit(true);
        }
    }) {
        log::warn!("Cannot enable input method preedit: {error}");
    }
    #[cfg(all(windows, feature = "e2e"))]
    if label == "main" && crate::e2e_zoom::enabled() {
        let owner = window.as_ref().window();
        if let Err(error) = window.with_webview(move |webview| {
            crate::e2e_zoom::observe(&owner, webview.controller());
        }) {
            log::warn!("Cannot access the main WebView2 controller: {error}");
        }
    }
    app.state::<crate::host_bridge::DesktopHostBridge>()
        .register_new_window(&window)
        .map_err(|error| NativeError::new(ErrorCode::WindowError, error.message))?;
    if label == "main" {
        log_startup(app, "window-created");
    }
    if let Err(error) = window_geometry::prepare(window.clone()) {
        log::warn!("Cannot prepare initial window geometry: {error}");
    }
    reveal_after_timeout(window);
    Ok(())
}

pub fn complete_frontend_startup(window: tauri::WebviewWindow) -> NativeResult<()> {
    window_geometry::prepare(window.clone())?;
    if window.label() == "main" {
        let app = window.app_handle();
        app.state::<DesktopState>()
            .main_ready
            .store(true, Ordering::Release);
        log_startup(app, "frontend-ready");
    }
    window
        .show()
        .and_then(|()| window.set_focus())
        .map_err(|error| {
            NativeError::operation(ErrorCode::WindowError, "Cannot reveal ready window", error)
        })?;
    // macOS 将窗口前置与指定键盘响应视图分开处理。只在首次显示时聚焦内容，
    // 避免再次激活已有窗口时抢走插件或其他控件的焦点。
    #[cfg(target_os = "macos")]
    window.as_ref().set_focus().map_err(|error| {
        NativeError::operation(ErrorCode::WindowError, "Cannot focus ready webview", error)
    })?;
    Ok(())
}

/// 保留首帧显示兜底；用户已关闭的窗口不会再次打开。
pub fn reveal_after_timeout(window: tauri::WebviewWindow) {
    let cancelled = Arc::new(AtomicBool::new(false));
    let cancellation = cancelled.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
        ) {
            cancellation.store(true, Ordering::Release);
        }
    });
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        let app = window.app_handle().clone();
        let _ = app.run_on_main_thread(move || {
            if !cancelled.load(Ordering::Acquire)
                && !window.is_visible().unwrap_or(true)
                && !window.is_minimized().unwrap_or(false)
            {
                if let Err(error) = window_geometry::before_show(&window.as_ref().window()) {
                    log::warn!("Cannot prepare fallback window geometry: {error}");
                }
                if window.label() == "main" {
                    window
                        .app_handle()
                        .state::<DesktopState>()
                        .main_ready
                        .store(true, Ordering::Release);
                    log_startup(window.app_handle(), "window-reveal-fallback");
                }
                let _ = window.show();
            }
        });
    });
}

pub fn open_secondary(app: &tauri::AppHandle) -> NativeResult<()> {
    let state = app.state::<DesktopState>();
    let _creation = state
        .window_creation
        .lock()
        .map_err(|_| NativeError::new(ErrorCode::Internal, "Window creation is unavailable"))?;
    if let Some(window) = app.get_webview_window("secondary") {
        window
            .unminimize()
            .and_then(|()| window.show())
            .and_then(|()| window.set_focus())
            .map_err(|e| {
                NativeError::operation(ErrorCode::WindowError, "Cannot focus secondary window", e)
            })
    } else {
        create_window(app, "secondary")
    }
}

pub fn persist_secondary_closed(app: &tauri::AppHandle) {
    let state = app.state::<DesktopState>();
    let Ok(_creation) = state.window_creation.lock() else {
        log::warn!("Cannot persist the closed workspace window: window creation unavailable");
        return;
    };
    // 延迟执行的旧关闭事件不能覆盖已经重开的次窗口。
    if app.get_webview_window("secondary").is_none() {
        app.state::<crate::system_commands::SystemState>()
            .secondary_closed();
    }
}

pub fn status(app: &tauri::AppHandle) -> DesktopStatus {
    DesktopStatus {
        notification_sound: NOTIFICATION_SOUND,
        tray_available: app
            .state::<DesktopState>()
            .tray_available
            .load(Ordering::Acquire),
        secondary_open: app.get_webview_window("secondary").is_some(),
        autostart_supported: !cfg!(feature = "e2e"),
        run_in_background: app.state::<PlatformSettings>().run_in_background(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BackgroundAlertResult {
    Submitted,
    BackgroundDisabled,
    TrayUnavailable,
    WindowVisible,
    PermissionRequired,
    Skipped,
}

fn alert_suppression(
    background: bool,
    tray: bool,
    visible: impl FnOnce() -> NativeResult<bool>,
) -> NativeResult<Option<BackgroundAlertResult>> {
    use BackgroundAlertResult::*;
    Ok(if !background {
        Some(BackgroundDisabled)
    } else if !tray {
        Some(TrayUnavailable)
    } else if visible()? {
        Some(WindowVisible)
    } else {
        None
    })
}

// 设置页自检和后台规则共用同一系统提示音，不改变系统音量或勿扰策略。
pub(crate) const NOTIFICATION_SOUND: &str = if cfg!(windows) {
    "Default"
} else if cfg!(target_os = "macos") {
    "NSUserNotificationDefaultSoundName"
} else {
    "message-new-instant"
};

const RULE_ALERT: &str = "ruleAlert";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RuleAlertActivation {
    window: String,
    instance: u64,
    id: RequestId,
}

fn clicked_rule_alert(action: &ActionPerformed) -> Option<RuleAlertActivation> {
    if action.action_id() != "tap" {
        return None;
    }
    let extra = action.notification()?.extra().get(RULE_ALERT)?;
    let alert: RuleAlertActivation = serde_json::from_value(extra.clone()).ok()?;
    crate::commands::require_host_window(&alert.window).ok()?;
    Some(alert)
}

pub(crate) fn listen_for_rule_alerts(app: &Arc<tauri::AppHandle>) {
    // 插件持有回调至进程退出，避免回调再强持有应用。
    let owner = Arc::downgrade(app);
    if let Err(error) = app.notification().on_action(move |action| {
        let Some(alert) = clicked_rule_alert(action) else {
            return;
        };
        let Some(handle) = owner.upgrade() else {
            return;
        };
        let app = handle.as_ref().clone();
        // 与窗口销毁、重建及文档切换串行核对，不能只凭可复用的窗口标签路由。
        let _ = handle.run_on_main_thread(move || {
            let Some(window) = app.get_webview_window(&alert.window) else {
                return;
            };
            let bridge = app.state::<crate::host_bridge::DesktopHostBridge>();
            if bridge.bind_window(&window).ok() == Some(alert.instance) {
                let _ = app.emit_to(
                    EventTarget::webview_window(alert.window),
                    "app://rule-alert-activated",
                    alert.id.as_str(),
                );
            }
        });
    }) {
        log::warn!("Cannot listen for rule notification clicks: {error}");
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_notification;

fn rule_notification<R: tauri::Runtime>(
    notification: tauri_plugin_notification::NotificationBuilder<R>,
    message: &str,
    window: &str,
    instance: u64,
    activation_id: Option<&str>,
) -> tauri_plugin_notification::NotificationBuilder<R> {
    let notification = notification.body(message).sound(NOTIFICATION_SOUND);
    match activation_id.and_then(|id| RequestId::try_from(id).ok()) {
        Some(id) => notification.extra(
            RULE_ALERT,
            RuleAlertActivation {
                window: window.to_owned(),
                instance,
                id,
            },
        ),
        None => notification,
    }
}

pub(crate) fn present_background_rule_alert(
    window: &tauri::WebviewWindow,
    instance: u64,
    message: &str,
    activation_id: Option<&str>,
) -> NativeResult<BackgroundAlertResult> {
    crate::error::bounded_text(message, 768, "Rule alert message")?;
    let app = window.app_handle();
    if message.trim().is_empty() {
        return Ok(BackgroundAlertResult::Skipped);
    }
    let suppression = || {
        alert_suppression(
            app.state::<PlatformSettings>().run_in_background(),
            app.state::<DesktopState>()
                .tray_available
                .load(Ordering::Acquire),
            || {
                window.is_visible().map_err(|error| {
                    NativeError::operation(
                        ErrorCode::WindowError,
                        "Cannot read rule window visibility",
                        error,
                    )
                })
            },
        )
    };
    if let Some(reason) = suppression()? {
        return Ok(reason);
    }
    let notification = app.notification();
    let permission = notification.permission_state().map_err(|error| {
        NativeError::operation(
            ErrorCode::PlatformUnavailable,
            "Cannot check notification permission",
            error,
        )
    })?;
    if permission != tauri::plugin::PermissionState::Granted {
        return Ok(BackgroundAlertResult::PermissionRequired);
    }
    let notification = rule_notification(
        notification.builder(),
        message,
        window.label(),
        instance,
        activation_id,
    );
    if !app
        .state::<crate::host_bridge::DesktopHostBridge>()
        .bind_window(window)
        .is_ok_and(|current| current == instance)
    {
        return Ok(BackgroundAlertResult::Skipped);
    }
    // 查询系统权限期间可能已恢复窗口或关闭后台运行。
    if let Some(reason) = suppression()? {
        return Ok(reason);
    }
    notification.show().map_err(|error| {
        NativeError::operation(
            ErrorCode::PlatformUnavailable,
            "Cannot submit background rule alert",
            error,
        )
    })?;
    Ok(BackgroundAlertResult::Submitted)
}

#[test]
fn rule_alert_click_uses_only_the_original_notification_metadata() {
    use serde_json::json;

    let click = |action: &str, extra| {
        let event = serde_json::from_value(json!({
            "actionId": action,
            "notification": {"id": 7, "body": "same alarm", "extra": extra},
        }))
        .unwrap();
        clicked_rule_alert(&event)
    };
    let id = "00000000-0000-4000-8000-000000000001";
    let extra = json!({"ruleAlert": {"window": "secondary", "instance": 42, "id": id}});
    let alert = click("tap", extra.clone()).unwrap();
    assert_eq!(alert.window, "secondary");
    assert_eq!(alert.instance, 42);
    assert_eq!(alert.id.as_str(), id);
    assert!(click("dismiss", extra).is_none());
    assert!(click("tap", json!({})).is_none());
    for invalid in [
        json!({"window": "plugin", "instance": 42, "id": id}),
        json!({"window": "main", "id": id}),
        json!({"window": "main", "instance": 42, "id": "same alarm"}),
        json!({"window": "main", "instance": 42, "id": id, "task": "other"}),
    ] {
        assert!(click("tap", json!({"ruleAlert": invalid})).is_none());
    }
}

#[test]
fn background_alert_requires_background_tray_and_hidden_window() {
    use BackgroundAlertResult::*;
    assert_eq!(
        alert_suppression(false, true, || unreachable!()).unwrap(),
        Some(BackgroundDisabled)
    );
    assert_eq!(
        alert_suppression(true, false, || unreachable!()).unwrap(),
        Some(TrayUnavailable)
    );
    assert_eq!(
        alert_suppression(true, true, || Ok(true)).unwrap(),
        Some(WindowVisible)
    );
    assert_eq!(alert_suppression(true, true, || Ok(false)).unwrap(), None);
}

pub fn get_autostart(app: &tauri::AppHandle) -> NativeResult<bool> {
    if cfg!(feature = "e2e") {
        return Err(NativeError::new(
            ErrorCode::PlatformUnavailable,
            "Autostart is disabled in isolated test builds",
        ));
    }
    #[cfg(windows)]
    {
        crate::autostart::enabled(&app.config().identifier)
    }
    #[cfg(not(windows))]
    app.autolaunch().is_enabled().map_err(|e| {
        NativeError::operation(
            ErrorCode::AutostartError,
            "Cannot read system autostart state",
            e,
        )
    })
}

pub fn set_autostart(app: &tauri::AppHandle, enabled: bool) -> NativeResult<bool> {
    if cfg!(feature = "e2e") {
        return Err(NativeError::new(
            ErrorCode::PlatformUnavailable,
            "Autostart is disabled in isolated test builds",
        ));
    }
    #[cfg(windows)]
    {
        crate::autostart::set(&app.config().identifier, enabled)
    }
    #[cfg(not(windows))]
    {
        let manager = app.autolaunch();
        if enabled {
            manager.enable()
        } else if manager.is_enabled().unwrap_or(true) {
            manager.disable()
        } else {
            Ok(())
        }
        .map_err(|e| {
            NativeError::operation(
                ErrorCode::AutostartError,
                "Cannot change system autostart state",
                e,
            )
        })?;
        get_autostart(app)
    }
}

pub fn install_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let labels = tray_labels(app);
    let show = MenuItem::with_id(app, "show", labels[0], true, None::<&str>)?;
    let recover = MenuItem::with_id(app, "recover", labels[1], true, None::<&str>)?;
    let secondary = MenuItem::with_id(app, "secondary", labels[2], true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", labels[3], true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &recover, &secondary, &quit])?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip(app.package_info().name.clone())
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                request_show_main(app);
            }
            "recover" => dispatch(app, recover_main),
            "secondary" => {
                dispatch(app, open_secondary);
            }
            "quit" => {
                crate::lifecycle::request_action(app, crate::lifecycle::LifecycleAction::Quit, None)
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                #[cfg(all(target_os = "macos", feature = "e2e"))]
                eprintln!("macOS main-tray left up");
                #[cfg(all(windows, feature = "e2e"))]
                eprintln!("Windows main-tray left up");
                request_show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    if let Ok(mut menu) = app.state::<DesktopState>().menu.lock() {
        *menu = Some(TrayMenu {
            show,
            recover,
            secondary,
            quit,
        });
    }
    app.state::<DesktopState>()
        .tray_available
        .store(true, Ordering::Release);
    Ok(())
}
