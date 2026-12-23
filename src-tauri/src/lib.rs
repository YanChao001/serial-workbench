//! 应用入口，只做组装：注册插件、挂命令、启动逻辑。
//! 具体命令的实现放在 `commands.rs`，不要让这个文件变成第二个业务层。

#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!(
    "The e2e WebDriver service requires a debug/test profile and must not be included in release builds"
);

mod app_config;
#[cfg(windows)]
mod autostart;
pub mod bindings;
mod blocking;
mod client_state;
mod commands;
mod desktop;
mod diagnostics;
#[cfg(all(windows, feature = "e2e"))]
mod e2e_process;
#[cfg(all(windows, feature = "e2e"))]
mod e2e_zoom;
mod error;
mod file_access;
mod file_commands;
mod file_resource_commands;
mod fixture_commands;
mod global_send;
mod host_bridge;
mod lan_file_commands;
mod lifecycle;
mod media_protocol;
mod network;
mod node_view;
mod platform_settings;
mod recovery;
mod redaction;
mod session_window;
mod storage;
mod system_commands;
mod transfer_drop;
pub mod update_signature;
mod updater;
mod window_geometry;

use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_log::{RotationStrategy, TimezoneStrategy};
use tauri_plugin_window_state::StateFlags;

fn logging_plugin(
    target: Option<tauri_plugin_log::TargetKind>,
    filter: log::LevelFilter,
) -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let mut targets = vec![tauri_plugin_log::Target::new(
        tauri_plugin_log::TargetKind::Stderr,
    )];
    if let Some(target) = target {
        targets.push(tauri_plugin_log::Target::new(target));
    }
    tauri_plugin_log::Builder::new()
        .targets(targets.into_iter().map(|target| {
            target.format(|out, message, _record| {
                out.finish(format_args!("{}", redaction::redact(&message.to_string())));
            })
        }))
        .level(filter)
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(3))
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    updater::windows_install::run_if_requested();
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(feature = "e2e")]
    let test_root = {
        assert!(
            context.config().identifier.ends_with(".e2e"),
            "E2E requires a separate identifier"
        );
        let path = std::env::var_os("STARTER_TEST_DATA_DIR")
            .map(std::path::PathBuf::from)
            .filter(|path| path.is_absolute() && path.parent().is_some())
            .expect("E2E requires an absolute STARTER_TEST_DATA_DIR");
        #[cfg(windows)]
        if let Some(receipt) = std::env::var_os("STARTER_E2E_WINDOWS_JOB_RECEIPT") {
            e2e_process::contain(std::path::Path::new(&receipt))
                .expect("Failed to contain the E2E desktop process tree");
        }
        for window in &mut context.config_mut().app.windows {
            window.data_directory = Some(path.join("webview").join(&window.label));
            // WKWebView 不支持 data_directory，使用非持久化存储
            // 使尚不支持 dataStoreIdentifier 的 macOS 版本也能隔离测试数据
            #[cfg(target_os = "macos")]
            {
                window.incognito = true;
            }
        }
        path
    };
    let window_state = tauri_plugin_window_state::Builder::default().with_state_flags(
        StateFlags::all()
            .difference(StateFlags::DECORATIONS | StateFlags::VISIBLE | StateFlags::SIZE),
    );
    #[cfg(feature = "e2e")]
    let window_state =
        window_state.with_filename(test_root.join("config/window-state.json").to_string_lossy());
    #[cfg(feature = "e2e")]
    let log_target = tauri_plugin_log::TargetKind::Folder {
        path: test_root.join("logs"),
        file_name: Some("app".into()),
    };
    #[cfg(not(feature = "e2e"))]
    let log_target = tauri_plugin_log::TargetKind::LogDir {
        file_name: Some("app".into()),
    };
    let builder = tauri::Builder::default()
        .invoke_system(include_str!("ipc-transport.js"))
        .manage(desktop::DesktopState::default())
        .manage(session_window::SessionWindows::default())
        .manage(lifecycle::LifecycleState::default())
        .manage(system_commands::ActivationInbox::default());
    let builder = media_protocol::register_protocol(builder);

    // 单实例必须最先注册，让重复启动在初始化日志等共享资源前退出。
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        system_commands::activate(app, args, "single-instance");
        desktop::request_show_main(app);
    }));

    let builder = builder
        // 尺寸由几何模块统一持久化，避免旧物理像素存档覆盖逻辑尺寸。
        // 装饰由平台配置决定；显示时机由前端首帧和下方兜底决定。
        // 插件默认会恢复旧的 decorations，并在窗口 ready 时直接 show()
        // （没有存档时也会），因此这两项不能参与状态恢复。
        .plugin(window_state.build())
        .plugin(window_geometry::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(all(desktop, not(windows), not(feature = "e2e")))]
    let builder = builder.plugin(
        tauri_plugin_autostart::Builder::new()
            .app_name(context.config().identifier.clone())
            .build(),
    );
    #[cfg(feature = "e2e")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    let builder = builder.setup(move |app| {
        let startup = serial_workbench_ipc::startup_config::resolve(None)?;
        let log_filter = startup.log_filter();
        let paths = storage::DataPaths::resolve(app.handle())?;
        // 日志目录不可写时仍可进入数据恢复界面，不能让文件日志阻断启动。
        if let Err(error) = app
            .handle()
            .plugin(logging_plugin(Some(log_target), log_filter))
        {
            app.handle().plugin(logging_plugin(None, log_filter))?;
            log::warn!(
                "File logging is unavailable; using stderr: {}",
                redaction::redact(&error.to_string())
            );
        }
        serial_workbench_ipc::startup_config::log_startup_configuration(&startup.snapshot());
        let initialized = recovery::initialize(&paths)?;
        let system = system_commands::SystemState::open(paths.config.join("workspace.json"));
        app.manage(media_protocol::MediaTickets::default());
        app.manage(transfer_drop::TransferDrops::default());
        app.manage(lan_file_commands::SourceTickets::default());
        app.manage(paths);
        app.manage(initialized.recovery);
        app.manage(initialized.client_state);
        app.manage(platform_settings::PlatformSettings::default());
        global_send::setup(app.handle());
        let host_events = app.handle().clone();
        app.manage(
            host_bridge::DesktopHostBridge::new(startup.profile().to_path_buf())
                .with_catalog_notifier(move |label, generation, _| {
                    use tauri::Emitter;
                    let _ = host_events.emit_to(label, "app://host-catalog-changed", generation);
                }),
        );
        app.manage(system);
        system_commands::drain_activations(app.handle());
        app.manage(diagnostics::DiagnosticsState::default());
        app.manage(updater::UpdateManager::default());
        let handle = app.handle().clone();
        app.deep_link().on_open_url(move |event| {
            system_commands::activate(
                &handle,
                event.urls().iter().map(ToString::to_string),
                "deep-link",
            );
        });
        if !system_commands::activate(app.handle(), std::env::args_os().skip(1), "startup")
            && let Ok(Some(urls)) = app.deep_link().get_current()
        {
            system_commands::activate(
                app.handle(),
                urls.iter().map(ToString::to_string),
                "deep-link-startup",
            );
        }
        desktop::log_startup(app.handle(), "native-state-ready");
        if let Err(error) = desktop::install_tray(app.handle()) {
            log::warn!("Tray is unavailable: {error}");
        }
        // 每次启动记一条，既方便对照版本，也顺便验证日志链路是通的
        log::info!("Application started v{}", app.package_info().version);

        // 启动 WebView2 前完成应用状态初始化；从工作线程创建窗口
        // 使事件循环能够继续接收单实例激活请求
        desktop::start_main(app.handle());
        Ok(())
    });

    let app = builder
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                #[cfg(all(feature = "e2e", target_os = "linux"))]
                log::debug!("WebView committed a document for {}", webview.label());
                let app = webview.app_handle();
                global_send::reset_window(app, webview.label());
                if let Some(window) = app.get_webview_window(webview.label()) {
                    app.state::<host_bridge::DesktopHostBridge>()
                        .document_started(&window);
                }
            }
        })
        .on_webview_event(transfer_drop::on_drop)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let lifecycle = app.state::<lifecycle::LifecycleState>();
                if !lifecycle
                    .approved_exit
                    .load(std::sync::atomic::Ordering::Acquire)
                {
                    if lifecycle.active_action().is_some() {
                        // 安装或协商期间不能关闭窗口。
                        api.prevent_close();
                    } else if lifecycle::is_workbench(window.label()) {
                        api.prevent_close();
                        if app
                            .state::<platform_settings::PlatformSettings>()
                            .run_in_background()
                            && desktop::status(app).tray_available
                        {
                            if let Err(error) = window.hide() {
                                log::warn!("Cannot hide window: {error}");
                            }
                        } else {
                            lifecycle::request_action(
                                app,
                                lifecycle::LifecycleAction::Close,
                                Some(window.label().into()),
                            );
                        }
                    }
                }
            }
            if let tauri::WindowEvent::Destroyed = event {
                global_send::reset_window(window.app_handle(), window.label());
                node_view::close_owned_views(window.label(), None);
                window
                    .app_handle()
                    .state::<lifecycle::LifecycleState>()
                    .remove_window(window.label());
                if window.label() == "secondary"
                    && !window
                        .app_handle()
                        .state::<lifecycle::LifecycleState>()
                        .approved_exit
                        .load(std::sync::atomic::Ordering::Acquire)
                {
                    let app = window.app_handle().clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        desktop::persist_secondary_closed(&app)
                    });
                }
            }
        })
        .invoke_handler(bindings::builder().invoke_handler())
        .build(context)
        .expect("error while building tauri application");
    // 插件在 build 中完成初始化，先注册监听再由 run 的 setup 创建首个窗口。
    let alert_app = std::sync::Arc::new(app.handle().clone());
    desktop::listen_for_rule_alerts(&alert_app);
    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } = &event
        {
            #[cfg(feature = "e2e")]
            eprintln!("macOS Reopen visible={has_visible_windows}");
            if !has_visible_windows {
                desktop::request_show_main(app);
            }
        }

        if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
            let state = app.state::<lifecycle::LifecycleState>();
            let reservation = match state.reserve_exit() {
                Ok(Some(reservation)) => reservation,
                Ok(None) => {
                    api.prevent_exit();
                    lifecycle::defer_exit_for_window_creation(app, code);
                    return;
                }
                Err(error) => {
                    api.prevent_exit();
                    log::warn!("Cannot reserve application exit: {error}");
                    return;
                }
            };
            let mut can_exit = true;
            if !state
                .approved_exit
                .load(std::sync::atomic::Ordering::Acquire)
            {
                if let Some(action) = state.active_action() {
                    // 已授权 Close 销毁最后一个窗口后可正常退出，不能留下无窗口进程。
                    if action != lifecycle::LifecycleAction::Close
                        || !app.webview_windows().is_empty()
                    {
                        api.prevent_exit();
                        can_exit = false;
                    }
                } else if app
                    .webview_windows()
                    .keys()
                    .any(|label| lifecycle::is_workbench(label))
                {
                    api.prevent_exit();
                    drop(reservation);
                    lifecycle::request_action(app, lifecycle::LifecycleAction::Quit, None);
                    return;
                }
            }
            if can_exit {
                if let Err(error) = reservation.commit() {
                    api.prevent_exit();
                    log::warn!("Cannot confirm application exit: {error}");
                    return;
                }
                state
                    .approved_exit
                    .store(true, std::sync::atomic::Ordering::Release);
            }
        }
    });
}
