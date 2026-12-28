//! 原生插件视图使用独立 Wry renderer，系统窗口只负责生命周期。
mod host;
mod protocol;
#[cfg(test)]
pub(crate) mod test_support;

use crate::host_bridge::DesktopHostBridge;
use host::{ViewHost, ViewStream};
use serial_workbench_core::{HostError, HostResult, Id, U64};
use std::{
    cell::RefCell,
    collections::BTreeMap,
    sync::{
        Arc, LazyLock,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{Manager, WebviewWindow};
use tokio::sync::{Mutex, Semaphore, watch};

static VIEWS_LIMIT: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(4)));
thread_local! {
    static VIEWS: RefCell<BTreeMap<String, NativeView>> = const { RefCell::new(BTreeMap::new()) };
}

struct NativeView {
    renderer: wry::WebView,
    window: tauri::Window,
    context: Arc<ViewContext>,
    owner: ViewOwner,
    ready: Arc<AtomicBool>,
    locales: ViewLocales,
}

// 系统标题在建窗时即可更新。壳要等加载完成，两者独立记录成功结果。
#[derive(Clone, Copy)]
struct ViewLocales {
    title: Option<&'static str>,
    shell: Option<&'static str>,
}

impl ViewLocales {
    fn new(locale: &'static str) -> Self {
        Self {
            title: Some(locale),
            shell: Some(locale),
        }
    }

    fn refresh(
        mut self,
        locale: &'static str,
        ready: bool,
        set_title: impl FnOnce() -> bool,
        set_shell: impl FnOnce() -> bool,
    ) -> Self {
        if self.title != Some(locale) {
            self.title = set_title().then_some(locale);
        }
        if ready && self.shell != Some(locale) {
            self.shell = set_shell().then_some(locale);
        }
        self
    }
}

struct PendingView {
    window: Option<tauri::Window>,
}

impl PendingView {
    fn show(&self) -> HostResult<()> {
        let window = self.window.as_ref().expect("pending window");
        window.show().map_err(|_| unavailable())?;
        #[cfg(feature = "e2e")]
        trace_terminal_view(window.label(), "shown", 0, 0, None);
        Ok(())
    }

    fn commit(mut self) {
        drop(self.window.take());
    }
}

impl Drop for PendingView {
    fn drop(&mut self) {
        if let Some(window) = &self.window {
            let _ = window.destroy();
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
struct ViewOwner {
    label: String,
    instance: u64,
}

impl ViewOwner {
    fn require_current(
        &self,
        bridge: &DesktopHostBridge,
        window: &WebviewWindow,
    ) -> HostResult<()> {
        if bridge.bind_window(window)? != self.instance {
            return Err(HostError::new(
                "EPOCH_MISMATCH",
                "View owner document changed",
            ));
        }
        Ok(())
    }
}

struct ViewContext {
    _permit: tokio::sync::OwnedSemaphorePermit,
    host: ViewHost,
    reader: Mutex<Option<ViewStream>>,
    stopped: watch::Sender<bool>,
    assets: Semaphore,
    snapshot_pending: AtomicBool,
    shell_token: String,
    frame_id: String,
    titles: NodeViewTitles,
    locale: &'static str,
    dark: bool,
}

fn unavailable() -> HostError {
    HostError::new(
        "PLATFORM_UNAVAILABLE",
        "Cannot create isolated plugin renderer",
    )
}

#[cfg(feature = "e2e")]
fn trace_terminal_view(
    label: &str,
    event: &str,
    position: u64,
    rx_bytes: usize,
    digest: Option<&str>,
) {
    match std::env::var("STARTER_E2E_PHASE").as_deref() {
        Ok("terminal-automated") => {
            let digest = digest.unwrap_or("-");
            log::info!(
                "e2e_terminal view={label} event={event} position={position} rx_bytes={rx_bytes} digest={digest}"
            );
        }
        Ok("chart-automated" | "plugin-windows") => {
            log::info!("e2e_chart_window view={label} event={event}")
        }
        _ => {}
    }
}

impl ViewContext {
    fn stop(&self) {
        self.stopped.send_replace(true);
        if let Ok(mut reader) = self.reader.try_lock() {
            reader.take();
        }
    }
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeViewTitles {
    en: String,
    zh: String,
}

impl NodeViewTitles {
    fn normalized(self) -> Self {
        fn clean(title: &str, fallback: &str) -> String {
            let value: String = title
                .trim()
                .chars()
                .filter(|c| !c.is_control())
                .take(128)
                .collect();
            if value.trim().is_empty() {
                fallback.to_owned()
            } else {
                value
            }
        }
        Self {
            en: clean(&self.en, "Plugin view"),
            zh: clean(&self.zh, "插件视图"),
        }
    }

    fn get(&self, locale: &str) -> &str {
        if locale == "zh-CN" {
            &self.zh
        } else {
            &self.en
        }
    }
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct NodeViewPresentation {
    titles: NodeViewTitles,
    locale: String,
    dark: bool,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_open_node_view(
    window: WebviewWindow,
    generation: U64,
    operation_id: Id,
    view_id: Id,
    presentation: NodeViewPresentation,
    bridge: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Id> {
    let owner = ViewOwner {
        label: window.label().to_owned(),
        instance: bridge.bind_window(&window)?,
    };
    let permit = VIEWS_LIMIT
        .clone()
        .try_acquire_owned()
        .map_err(|_| HostError::new("HOST_BUSY", "Too many plugin views are open"))?;
    let host = ViewHost::attach(
        bridge.inner().clone(),
        owner.label.clone(),
        generation,
        operation_id,
        view_id,
    )
    .await?;
    let reader = host.open_stream().await?;
    let frame_id = token();
    #[cfg(feature = "e2e")]
    let reader = reader.with_e2e_label(format!("node-view-{frame_id}"));
    let context = ViewContext {
        _permit: permit,
        host,
        reader: Mutex::new(Some(reader)),
        stopped: watch::channel(false).0,
        assets: Semaphore::new(4),
        snapshot_pending: AtomicBool::new(true),
        shell_token: token(),
        frame_id,
        titles: presentation.titles.normalized(),
        locale: if presentation.locale == "zh" {
            "zh-CN"
        } else {
            "en"
        },
        dark: presentation.dark,
    };
    let label = Id::try_from(format!("node-view-{}", context.frame_id).as_str())?;
    let retired = bridge
        .watch_view_generation_end(&owner.label, generation)
        .await?;
    let id = label.clone();
    let app = window.app_handle().clone();
    let handle = app.clone();
    let bridge = bridge.inner().clone();
    let owned_window = window.clone();
    let owned_bridge = bridge.clone();
    let view_owner = owner.clone();
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        if !send.is_closed() {
            let result = view_owner
                .require_current(&owned_bridge, &owned_window)
                .and_then(|()| prepare_view(&handle, &id, &view_owner, context, retired));
            let _ = send.send(result);
        }
    })
    .map_err(|_| unavailable())?;
    let view = receive.await.map_err(|_| unavailable())??;

    // Keep the connection current through the show call. Renderer setup has finished.
    let current = bridge
        .lock_current_generation(&owner.label, generation)
        .await?;
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        if send.is_closed() {
            drop(current);
            return;
        }
        let result = owner
            .require_current(&bridge, &window)
            .and_then(|()| view.show());
        drop(current);
        let _ = send.send(result.map(|()| view));
    })
    .map_err(|_| unavailable())?;
    receive.await.map_err(|_| unavailable())??.commit();
    Ok(label)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_close_node_view(
    window: WebviewWindow,
    id: Id,
    bridge: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<()> {
    let owner = ViewOwner {
        label: window.label().to_owned(),
        instance: bridge.bind_window(&window)?,
    };
    window
        .app_handle()
        .run_on_main_thread(move || close_view(id.as_str(), &owner))
        .map_err(|_| unavailable())
}

fn token() -> String {
    serial_workbench_ipc::identity::random_token()
        .as_str()
        .to_owned()
}

fn close_view(label: &str, owner: &ViewOwner) {
    let window = VIEWS.with_borrow(|views| {
        views
            .get(label)
            .filter(|view| view.owner == *owner)
            .map(|view| view.window.clone())
    });
    if let Some(window) = window {
        let _ = window.close();
    }
}

fn platform_locale(app: &tauri::AppHandle) -> Option<&'static str> {
    let settings = app.state::<crate::platform_settings::PlatformSettings>();
    let snapshot = settings.snapshot().ok().flatten()?;
    Some(match snapshot.value.language {
        serial_workbench_core::Language::Zh => "zh-CN",
        serial_workbench_core::Language::En => "en",
    })
}

pub(crate) fn refresh_locales(app: &tauri::AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(locale) = platform_locale(&handle) else {
            return;
        };
        VIEWS.with_borrow_mut(|views| {
            for view in views.values_mut() {
                view.locales = view.locales.refresh(
                    locale,
                    view.ready.load(Ordering::Acquire),
                    || {
                        view.window
                            .set_title(view.context.titles.get(locale))
                            .inspect_err(|error| {
                                log::warn!("Cannot refresh plugin window title: {error}")
                            })
                            .is_ok()
                    },
                    || {
                        update_shell_locale(view, locale)
                            .inspect_err(|error| {
                                log::warn!("Cannot refresh plugin view language: {error}")
                            })
                            .is_ok()
                    },
                );
            }
        });
    })
}

fn update_shell_locale(view: &NativeView, locale: &'static str) -> wry::Result<()> {
    let script = format!("globalThis.swbViewSetLocale('{locale}');");
    #[cfg(feature = "e2e")]
    if matches!(
        std::env::var("STARTER_E2E_PHASE").as_deref(),
        Ok("terminal-automated" | "plugin-windows")
    ) {
        let label = view.window.label().to_owned();
        return view.renderer.evaluate_script_with_callback(
            &format!("{script} document.title === document.querySelector('iframe')?.title && document.title === document.body.dataset.{} && document.documentElement.lang;", if locale == "zh-CN" { "titleZh" } else { "titleEn" }),
            move |result| {
                if serde_json::from_str::<String>(&result).as_deref().ok() == Some(locale) {
                    log::info!("e2e_node_view_locale view={label} locale={locale}");
                }
            },
        );
    }
    view.renderer.evaluate_script(&script)
}

fn prepare_view(
    app: &tauri::AppHandle,
    id: &Id,
    owner: &ViewOwner,
    mut context: ViewContext,
    mut retired: watch::Receiver<()>,
) -> HostResult<PendingView> {
    // 等待读流与所有者校验期间，另一窗口可能已提交新语言。
    context.locale = platform_locale(app).unwrap_or(context.locale);
    let context = Arc::new(context);
    let window = tauri::window::WindowBuilder::new(app, id.as_str())
        .visible(false)
        .title(context.titles.get(context.locale))
        .inner_size(780.0, 440.0)
        .build()
        .map_err(|error| {
            log::warn!("Cannot create plugin window: {error}");
            unavailable()
        })?;
    let url = context.shell_url().to_string();
    let shell = context.clone();
    let package = context.clone();
    let ready = Arc::new(AtomicBool::new(false));
    let shell_ready = ready.clone();
    let shell_url = url.clone();
    let shell_app = app.clone();
    let renderer = wry::WebViewBuilder::new()
        .with_incognito(true)
        // 独立视图的原生折叠项在子帧内处理，不改签名包内容。
        .with_initialization_script_for_main_only(
            include_str!("../../resources/plugin-summary.js"),
            false,
        )
        .with_url(url.clone())
        .with_asynchronous_custom_protocol(protocol::SHELL.into(), move |_, request, responder| {
            shell.clone().respond_shell(request, responder)
        })
        .with_asynchronous_custom_protocol(protocol::ASSET.into(), move |_, request, responder| {
            package.clone().respond_asset(request, responder)
        })
        .with_on_page_load_handler(move |event, destination| {
            if matches!(event, wry::PageLoadEvent::Finished) && destination == shell_url {
                shell_ready.store(true, Ordering::Release);
                if let Err(error) = refresh_locales(&shell_app) {
                    log::warn!("Cannot schedule plugin view language refresh: {error}");
                }
            }
        })
        .with_navigation_handler(move |destination| {
            destination == url || (!cfg!(windows) && protocol::is_asset_url(&destination))
        })
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_download_started_handler(|_, _| false);
    #[cfg(windows)]
    let renderer = renderer.with_hotkeys_zoom(true);
    #[cfg(target_os = "linux")]
    let renderer = {
        use wry::WebViewBuilderExtUnix;
        window
            .default_vbox()
            .map_err(|_| unavailable())
            .and_then(|container| {
                renderer.build_gtk(&container).map_err(|error| {
                    log::warn!("Cannot build plugin renderer: {error}");
                    unavailable()
                })
            })
    };
    #[cfg(not(target_os = "linux"))]
    let renderer = renderer.build(&window).map_err(|error| {
        log::warn!("Cannot build plugin renderer: {error}");
        unavailable()
    });
    #[cfg(windows)]
    let renderer = renderer.and_then(|renderer| {
        guard_frame_navigation(&renderer)?;
        Ok(renderer)
    });
    let renderer = match renderer {
        Ok(renderer) => renderer,
        Err(error) => {
            context.stop();
            let _ = window.destroy();
            return Err(error);
        }
    };
    #[cfg(all(windows, feature = "e2e"))]
    if crate::e2e_zoom::enabled() {
        use wry::WebViewExtWindows;
        crate::e2e_zoom::observe(&window, renderer.controller());
    }
    let label = id.as_str().to_owned();
    let retired_app = app.clone();
    let retired_label = label.clone();
    let watch_connection = tauri::async_runtime::spawn(async move {
        let _ = retired.changed().await;
        let _ = retired_app.run_on_main_thread(move || {
            let window = VIEWS.with_borrow(|views| {
                views.get(&retired_label).map(|view| {
                    view.context.stop();
                    view.window.clone()
                })
            });
            if let Some(window) = window {
                let _ = window.destroy();
            }
        });
    });
    let stop = context.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            watch_connection.abort();
            stop.stop();
            VIEWS.with_borrow_mut(|views| views.remove(&label));
            #[cfg(feature = "e2e")]
            trace_terminal_view(&label, "closed", 0, 0, None);
        }
    });
    VIEWS.with_borrow_mut(|views| {
        views.insert(
            id.as_str().into(),
            NativeView {
                renderer,
                window: window.clone(),
                locales: ViewLocales::new(context.locale),
                ready,
                context,
                owner: owner.clone(),
            },
        )
    });
    if let Err(error) = refresh_locales(app) {
        log::warn!("Cannot schedule plugin view language refresh: {error}");
    }
    Ok(PendingView {
        window: Some(window),
    })
}

#[cfg(windows)]
fn guard_frame_navigation(renderer: &wry::WebView) -> HostResult<()> {
    use webview2_com::{NavigationStartingEventHandler, take_pwstr};
    use windows_core::PWSTR;
    use wry::WebViewExtWindows;

    let handler = NavigationStartingEventHandler::create(Box::new(|_, args| {
        if let Some(args) = args {
            let mut uri = PWSTR::null();
            // WebView2 在 UI 线程回调并分配 Uri，take_pwstr 释放其 COM 缓冲区。
            unsafe {
                args.Uri(&mut uri)?;
                args.SetCancel(!protocol::is_asset_url(&take_pwstr(uri)))?;
            }
        }
        Ok(())
    }));
    // WebView2 持有处理器，销毁这个独立 renderer 时一并释放。
    unsafe {
        renderer
            .webview()
            .add_FrameNavigationStarting(&handler, &mut 0)
    }
    .map_err(|error| {
        log::warn!("Cannot guard plugin frame navigation: {error}");
        unavailable()
    })
}

pub(crate) fn close_owned_views(owner: &str, instance: Option<u64>) {
    let windows = VIEWS.with_borrow(|views| {
        views
            .values()
            .filter(|view| {
                view.owner.label == owner && instance.is_none_or(|id| id == view.owner.instance)
            })
            .map(|view| {
                view.context.stop();
                view.window.clone()
            })
            .collect::<Vec<_>>()
    });
    for window in windows {
        let _ = window.destroy();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_follow_settings_while_the_shell_loads() {
        let loading =
            ViewLocales::new("en").refresh("zh-CN", false, || true, || panic!("shell not ready"));
        assert_eq!(loading.title, Some("zh-CN"));
        assert_eq!(loading.shell, Some("en"));
        let ready = loading.refresh("zh-CN", true, || panic!("title already current"), || true);
        assert_eq!(ready.shell, Some("zh-CN"));
    }

    #[test]
    fn only_the_failed_locale_update_is_retried() {
        let failed = ViewLocales::new("en").refresh("zh-CN", true, || false, || true);
        assert_eq!(failed.title, None);
        assert_eq!(failed.shell, Some("zh-CN"));
        let retry = failed.refresh("zh-CN", true, || true, || panic!("shell already current"));
        assert_eq!(retry.title, Some("zh-CN"));
        let switched = retry.refresh("en", true, || true, || false);
        assert_eq!(switched.title, Some("en"));
        assert_eq!(switched.shell, None);
        let recovered = switched.refresh("en", true, || panic!("title already current"), || true);
        assert_eq!(recovered.shell, Some("en"));
    }

    #[test]
    fn view_titles_follow_the_locale_and_keep_publisher_text() {
        let titles = NodeViewTitles {
            en: "  Meter\n & <Tools>  ".into(),
            zh: " \t\0 ".into(),
        }
        .normalized();
        assert_eq!(titles.get("en"), "Meter & <Tools>");
        assert_eq!(titles.get("zh-CN"), "插件视图");
        let titles = NodeViewTitles {
            en: String::new(),
            zh: "电".repeat(130),
        }
        .normalized();
        assert_eq!(titles.get("en"), "Plugin view");
        assert_eq!(titles.get("zh-CN"), "电".repeat(128));
    }
}
