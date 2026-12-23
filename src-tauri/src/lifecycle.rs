//! 原生退出协商：仅在全部相关窗口完成保存或明确放弃后执行操作。

use crate::error::{ErrorCode, NativeError, NativeResult, bounded_text};
use serde::Serialize;
use specta::Type;
use std::collections::{HashMap, HashSet};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering},
};
use tauri::{Emitter, Manager};
use tokio::sync::oneshot;

#[derive(Debug, Clone, Copy, Serialize, Type, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum LifecycleAction {
    Close,
    Quit,
    Restart,
    InstallUpdate,
}

#[derive(Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleRequest {
    pub id: u32,
    pub action: LifecycleAction,
    pub windows: Vec<String>,
}

pub fn is_workbench(label: &str) -> bool {
    matches!(label, "main" | "secondary")
}

struct Pending {
    request: LifecycleRequest,
    waiting: HashSet<String>,
    result: oneshot::Sender<bool>,
}

fn cancel_pending(pending: &Mutex<Option<Pending>>, id: u32) {
    if let Ok(mut pending) = pending.lock()
        && pending.as_ref().is_some_and(|value| value.request.id == id)
        && let Some(value) = pending.take()
    {
        let _ = value.result.send(false);
    }
}

#[derive(Default)]
struct Activity {
    action: Option<LifecycleAction>,
    window_creations: usize,
    exit_reservations: usize,
    exiting: bool,
}

#[derive(Default)]
pub struct LifecycleState {
    dirty: Mutex<HashMap<String, Vec<String>>>,
    pending: Arc<Mutex<Option<Pending>>>,
    active: Arc<Mutex<Activity>>,
    sequence: AtomicU32,
    waiting_for_window_creation: AtomicBool,
    pub approved_exit: AtomicBool,
}

impl LifecycleState {
    fn begin(&self, action: LifecycleAction) -> NativeResult<Operation> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?;
        if active.action.is_some()
            || active.window_creations > 0
            || active.exit_reservations > 0
            || active.exiting
            || self.approved_exit.load(Ordering::Acquire)
        {
            return Err(NativeError::new(
                ErrorCode::Conflict,
                "Another lifecycle operation or window creation is already running",
            ));
        }
        let id = self
            .sequence
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_add(1);
        active.action = Some(action);
        Ok(Operation {
            id,
            active: self.active.clone(),
            pending: self.pending.clone(),
        })
    }

    pub fn active_action(&self) -> Option<LifecycleAction> {
        self.active
            .lock()
            .map(|active| active.action)
            // 状态不可用时阻止破坏性动作，不把故障当作没有协商。
            .unwrap_or(Some(LifecycleAction::InstallUpdate))
    }

    /// 与退出协商原子互斥，构建窗口期间不持锁，避免原生事件重入死锁。
    pub fn begin_window_creation(&self) -> NativeResult<WindowCreation> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?;
        if active.action.is_some()
            || active.exit_reservations > 0
            || active.exiting
            || self.approved_exit.load(Ordering::Acquire)
        {
            return Err(NativeError::new(
                ErrorCode::Conflict,
                "A lifecycle operation is already running",
            ));
        }
        active.window_creations += 1;
        Ok(WindowCreation(self.active.clone()))
    }

    #[cfg(test)]
    fn creating_windows(&self) -> bool {
        self.active
            .lock()
            .map_or(true, |active| active.window_creations > 0)
    }

    /// 在判断是否真正退出前预留边界，期间不能插入新窗口或另一轮协商。
    pub fn reserve_exit(&self) -> NativeResult<Option<ExitReservation>> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?;
        if active.window_creations > 0 {
            return Ok(None);
        }
        active.exit_reservations += 1;
        Ok(Some(ExitReservation(self.active.clone())))
    }

    pub fn is_dirty(&self, label: Option<&str>) -> bool {
        self.dirty
            .lock()
            .map(|values| match label {
                Some(label) => values.get(label).is_some_and(|names| !names.is_empty()),
                None => values.values().any(|names| !names.is_empty()),
            })
            .unwrap_or(true)
    }

    fn participants(
        action: LifecycleAction,
        only: Option<&str>,
        open: impl Iterator<Item = String>,
    ) -> NativeResult<Vec<String>> {
        // 状态上报可能晚于编辑，确认对象由当前打开的工作台决定。
        let windows: Vec<_> = open
            .filter(|label| is_workbench(label))
            .filter(|label| action != LifecycleAction::Close || Some(label.as_str()) == only)
            .collect();
        if action == LifecycleAction::Close && windows.is_empty() {
            return Err(NativeError::new(
                ErrorCode::Conflict,
                "Close target is no longer available",
            ));
        }
        Ok(windows)
    }

    fn wait_for_windows(
        &self,
        request: &LifecycleRequest,
    ) -> NativeResult<oneshot::Receiver<bool>> {
        let (tx, rx) = oneshot::channel();
        *self
            .pending
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))? =
            Some(Pending {
                request: request.clone(),
                waiting: request.windows.iter().cloned().collect(),
                result: tx,
            });
        Ok(rx)
    }

    fn waiting_request(&self, label: &str) -> Option<LifecycleRequest> {
        self.pending
            .lock()
            .ok()?
            .as_ref()
            .filter(|p| p.waiting.contains(label))
            .map(|p| p.request.clone())
    }

    fn cancel(&self, id: u32) {
        cancel_pending(&self.pending, id);
    }

    pub fn remove_window(&self, label: &str) {
        if let Ok(mut dirty) = self.dirty.lock() {
            dirty.remove(label);
        }
        if let Some(request) = self.waiting_request(label) {
            self.cancel(request.id);
        }
    }

    fn respond(&self, label: &str, id: u32, approved: bool) -> NativeResult<()> {
        let mut pending = self
            .pending
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?;
        let request = pending
            .as_mut()
            .filter(|p| {
                p.request.id == id && p.request.windows.iter().any(|window| window == label)
            })
            .ok_or_else(|| NativeError::new(ErrorCode::Conflict, "Close request expired"))?;
        if !approved {
            if let Some(value) = pending.take() {
                let _ = value.result.send(false);
            }
            return Ok(());
        }
        if !request.waiting.contains(label) {
            return Ok(());
        }
        let mut dirty = self
            .dirty
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?;
        request.waiting.remove(label);
        dirty.remove(label);
        if request.waiting.is_empty()
            && let Some(value) = pending.take()
        {
            // 较早确认的窗口可能在等待其他窗口时又登记了未保存工作。
            let clean = value
                .request
                .windows
                .iter()
                .all(|label| dirty.get(label).is_none_or(Vec::is_empty));
            let _ = value.result.send(clean);
        }
        Ok(())
    }
}

struct Operation {
    id: u32,
    active: Arc<Mutex<Activity>>,
    pending: Arc<Mutex<Option<Pending>>>,
}

impl Drop for Operation {
    fn drop(&mut self) {
        cancel_pending(&self.pending, self.id);
        if let Ok(mut active) = self.active.lock() {
            active.action = None;
        }
    }
}

pub struct WindowCreation(Arc<Mutex<Activity>>);

impl Drop for WindowCreation {
    fn drop(&mut self) {
        if let Ok(mut active) = self.0.lock() {
            active.window_creations -= 1;
        }
    }
}

pub struct ExitReservation(Arc<Mutex<Activity>>);

impl ExitReservation {
    pub fn commit(self) -> NativeResult<()> {
        self.0
            .lock()
            .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?
            .exiting = true;
        Ok(())
    }
}

impl Drop for ExitReservation {
    fn drop(&mut self) {
        if let Ok(mut active) = self.0.lock() {
            active.exit_reservations -= 1;
        }
    }
}

/// 关闭最后窗口时，仍在创建的新窗口决定是否需要继续运行。
pub fn defer_exit_for_window_creation(app: &tauri::AppHandle, code: Option<i32>) {
    let state = app.state::<LifecycleState>();
    if !state
        .waiting_for_window_creation
        .swap(true, Ordering::AcqRel)
    {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = handle.state::<LifecycleState>();
            let reservation = loop {
                match state.reserve_exit() {
                    Ok(Some(reservation)) => break reservation,
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(10)),
                    Err(error) => {
                        log::warn!("Cannot resume deferred exit: {error}");
                        state
                            .waiting_for_window_creation
                            .store(false, Ordering::Release);
                        return;
                    }
                }
            };
            state
                .waiting_for_window_creation
                .store(false, Ordering::Release);
            let allowed = state.approved_exit.load(Ordering::Acquire)
                || (!state.is_dirty(None)
                    && state
                        .active_action()
                        .is_none_or(|action| action == LifecycleAction::Close));
            // 先预留再查看窗口，避免空窗口检查后又完成一次新建。
            if handle.webview_windows().is_empty() && allowed {
                if let Err(error) = reservation.commit() {
                    log::warn!("Cannot confirm deferred exit: {error}");
                    return;
                }
                state.approved_exit.store(true, Ordering::Release);
                handle.exit(code.unwrap_or(0));
            }
        });
    }
}

pub struct Authorization {
    app: tauri::AppHandle,
    operation: Operation,
    requested: bool,
}
impl Drop for Authorization {
    fn drop(&mut self) {
        let id = self.operation.id;
        if self.requested {
            let _ = self.app.emit("app://lifecycle-finished", id);
        }
        // operation 随后释放占用，覆盖事件通知及实际执行阶段。
    }
}

pub async fn authorize(
    app: &tauri::AppHandle,
    action: LifecycleAction,
    only: Option<&str>,
) -> NativeResult<Authorization> {
    let state = app.state::<LifecycleState>();
    let mut authorization = Authorization {
        app: app.clone(),
        operation: state.begin(action)?,
        requested: false,
    };
    let windows = LifecycleState::participants(action, only, app.webview_windows().into_keys())?;
    if windows.is_empty() {
        return Ok(authorization);
    }
    let id = authorization.operation.id;
    let request = LifecycleRequest {
        id,
        action,
        windows,
    };
    let rx = state.wait_for_windows(&request)?;
    authorization.requested = true;
    for label in &request.windows {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.show();
            let _ = window.set_focus();
        }
        if app
            .emit_to(label, "app://lifecycle-request", &request)
            .is_err()
        {
            state.cancel(id);
        }
    }
    let accepted = tokio::time::timeout(std::time::Duration::from_secs(180), rx)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(false);
    if accepted {
        let _ = app.emit("app://lifecycle-executing", id);
        Ok(authorization)
    } else {
        Err(NativeError::new(
            ErrorCode::UserCancelled,
            "The operation was cancelled; your work is preserved",
        ))
    }
}

pub(crate) fn request_bound_window_close(
    app: &tauri::AppHandle,
    window: tauri::WebviewWindow,
    instance: u64,
) -> serial_workbench_core::HostResult<()> {
    use serial_workbench_core::HostError;
    let bridge = app.state::<crate::host_bridge::DesktopHostBridge>();
    if bridge.bind_window(&window)? != instance {
        return Err(HostError::new("EPOCH_MISMATCH", "Window instance changed"));
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let label = window.label().to_owned();
        let Ok(_authorization) = authorize(&app, LifecycleAction::Close, Some(&label)).await else {
            return;
        };
        let bridge = app.state::<crate::host_bridge::DesktopHostBridge>();
        if bridge.can_close_window_instance(&label, instance)
            && bridge
                .bind_window(&window)
                .is_ok_and(|current| current == instance)
            && let Err(error) = window.destroy()
        {
            log::warn!("Cannot close window: {error}");
        }
    });
    Ok(())
}

pub fn request_action(app: &tauri::AppHandle, action: LifecycleAction, label: Option<String>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _authorization = match authorize(&app, action, label.as_deref()).await {
            Ok(value) => value,
            Err(error) => {
                if error.code != ErrorCode::UserCancelled {
                    log::warn!("Lifecycle request: {error}");
                }
                return;
            }
        };
        match action {
            LifecycleAction::Close => {
                if let Some(window) = label.and_then(|label| app.get_webview_window(&label))
                    && let Err(error) = window.destroy()
                {
                    log::warn!("Cannot close window: {error}");
                }
            }
            LifecycleAction::Quit => {
                app.state::<LifecycleState>()
                    .approved_exit
                    .store(true, Ordering::Release);
                app.exit(0);
            }
            LifecycleAction::Restart => {
                app.state::<LifecycleState>()
                    .approved_exit
                    .store(true, Ordering::Release);
                app.restart();
            }
            LifecycleAction::InstallUpdate => {}
        }
    });
}

#[tauri::command]
#[specta::specta]
pub fn set_window_work_state(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, LifecycleState>,
    names: Vec<String>,
) -> NativeResult<()> {
    if names.len() > 20 {
        return Err(NativeError::new(
            ErrorCode::InvalidArgument,
            "Too many unsaved work items",
        ));
    }
    for name in &names {
        bounded_text(name, 160, "Work label")?;
    }
    state
        .dirty
        .lock()
        .map_err(|_| NativeError::new(ErrorCode::Internal, "Lifecycle state unavailable"))?
        .insert(window.label().to_owned(), names);
    // 首次上报在前端监听就绪后发出。补送可能错过的请求，沿用原 ID 去重。
    if let Some(request) = state.waiting_request(window.label())
        && window
            .emit_to(window.label(), "app://lifecycle-request", &request)
            .is_err()
    {
        state.cancel(request.id);
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn respond_lifecycle(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, LifecycleState>,
    id: u32,
    approved: bool,
) -> NativeResult<()> {
    state.respond(window.label(), id, approved)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dirty_state_is_per_window_and_destroy_cancels_pending() {
        let state = LifecycleState::default();
        state
            .dirty
            .lock()
            .unwrap()
            .insert("main".into(), vec!["Notes".into()]);
        assert!(state.is_dirty(None));
        assert!(!state.is_dirty(Some("secondary")));
        let mut rx = state
            .wait_for_windows(&LifecycleRequest {
                id: 1,
                action: LifecycleAction::Close,
                windows: vec!["main".into()],
            })
            .unwrap();
        state.remove_window("main");
        assert!(!state.is_dirty(None));
        assert_eq!(rx.try_recv(), Ok(false));
    }
    #[test]
    fn app_actions_wait_for_an_unreported_edit_in_a_second_window() {
        for action in [
            LifecycleAction::Restart,
            LifecycleAction::Quit,
            LifecycleAction::InstallUpdate,
        ] {
            let state = LifecycleState::default();
            let operation = state.begin(action).unwrap();
            let open = ["main", "auxiliary", "secondary"]
                .into_iter()
                .map(String::from);
            let windows = LifecycleState::participants(action, None, open).unwrap();
            assert_eq!(windows, ["main", "secondary"]);
            assert!(!state.is_dirty(None));
            let mut rx = state
                .wait_for_windows(&LifecycleRequest {
                    id: operation.id,
                    action,
                    windows,
                })
                .unwrap();
            assert_eq!(state.waiting_request("secondary").unwrap().action, action);
            state.respond("main", operation.id, true).unwrap();
            assert_eq!(rx.try_recv(), Err(oneshot::error::TryRecvError::Empty));
            assert!(state.waiting_request("main").is_none());
            let retry = state.waiting_request("secondary").unwrap();
            assert_eq!(retry.id, operation.id);
            assert_eq!(retry.windows, ["main", "secondary"]);
            state.respond("secondary", operation.id, false).unwrap();
            assert_eq!(rx.try_recv(), Ok(false));
            assert!(!state.approved_exit.load(Ordering::Acquire));
        }
    }

    #[test]
    fn closing_one_window_does_not_include_another_windows_drafts() {
        let state = LifecycleState::default();
        let open = || ["main", "secondary"].into_iter().map(String::from);
        state
            .dirty
            .lock()
            .unwrap()
            .insert("secondary".into(), vec!["unsaved".into()]);
        assert_eq!(
            LifecycleState::participants(LifecycleAction::Close, Some("main"), open()).unwrap(),
            ["main"]
        );
        assert_eq!(
            LifecycleState::participants(LifecycleAction::Close, Some("secondary"), open())
                .unwrap(),
            ["secondary"]
        );
        assert!(
            LifecycleState::participants(LifecycleAction::Restart, None, std::iter::empty())
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn close_requires_an_open_target_and_preserves_a_late_first_edit() {
        let state = LifecycleState::default();
        for only in [None, Some("missing"), Some("auxiliary")] {
            let open = ["main", "auxiliary"].into_iter().map(String::from);
            assert!(LifecycleState::participants(LifecycleAction::Close, only, open).is_err());
        }
        let operation = state.begin(LifecycleAction::Close).unwrap();
        let windows = LifecycleState::participants(
            LifecycleAction::Close,
            Some("secondary"),
            ["main", "secondary"].into_iter().map(String::from),
        )
        .unwrap();
        let mut rx = state
            .wait_for_windows(&LifecycleRequest {
                id: operation.id,
                action: LifecycleAction::Close,
                windows,
            })
            .unwrap();
        assert!(state.waiting_request("main").is_none());
        assert!(state.respond("main", operation.id, true).is_err());
        assert_eq!(rx.try_recv(), Err(oneshot::error::TryRecvError::Empty));
        let retry = state.waiting_request("secondary").unwrap();
        assert_eq!(retry.action, LifecycleAction::Close);
        assert_eq!(retry.windows, ["secondary"]);
        state
            .dirty
            .lock()
            .unwrap()
            .insert("secondary".into(), vec!["unsaved".into()]);
        state.respond("secondary", retry.id, false).unwrap();
        assert_eq!(rx.try_recv(), Ok(false));
        assert!(state.is_dirty(Some("secondary")));
        assert!(state.waiting_request("secondary").is_none());
    }

    #[test]
    fn final_approval_preserves_new_work_in_an_already_confirmed_window() {
        for still_dirty in [true, false] {
            let state = LifecycleState::default();
            let operation = state.begin(LifecycleAction::InstallUpdate).unwrap();
            let mut rx = state
                .wait_for_windows(&LifecycleRequest {
                    id: operation.id,
                    action: LifecycleAction::InstallUpdate,
                    windows: vec!["main".into(), "secondary".into()],
                })
                .unwrap();
            state.respond("main", operation.id, true).unwrap();
            state
                .dirty
                .lock()
                .unwrap()
                .insert("main".into(), vec!["unsaved".into()]);
            // 重复答复仍属于上一次确认，不能代替对新草稿的处理。
            state.respond("main", operation.id, true).unwrap();
            assert!(state.is_dirty(Some("main")));
            if !still_dirty {
                state
                    .dirty
                    .lock()
                    .unwrap()
                    .insert("main".into(), Vec::new());
            }
            state.respond("secondary", operation.id, true).unwrap();
            assert_eq!(rx.try_recv(), Ok(!still_dirty));
            assert_eq!(state.is_dirty(Some("main")), still_dirty);
        }
    }

    #[test]
    fn authorization_stays_exclusive_after_the_last_window_approves() {
        let state = LifecycleState::default();
        let operation = state.begin(LifecycleAction::InstallUpdate).unwrap();
        // 无脏工作同样不能穿透正在执行的安装。
        assert!(!state.is_dirty(None));
        assert!(matches!(
            state.begin(LifecycleAction::Quit),
            Err(NativeError {
                code: ErrorCode::Conflict,
                ..
            })
        ));
        let mut rx = state
            .wait_for_windows(&LifecycleRequest {
                id: operation.id,
                action: LifecycleAction::InstallUpdate,
                windows: vec!["main".into()],
            })
            .unwrap();
        state.respond("main", operation.id, true).unwrap();
        assert_eq!(rx.try_recv(), Ok(true));
        assert!(state.pending.lock().unwrap().is_none());
        assert!(state.begin(LifecycleAction::Restart).is_err());
        assert_eq!(state.active_action(), Some(LifecycleAction::InstallUpdate));
        drop(operation);
        assert!(state.begin(LifecycleAction::Quit).is_ok());
    }

    #[test]
    fn cancellation_and_dropped_async_operations_release_pending_work() {
        for explicitly_cancel in [true, false] {
            let state = LifecycleState::default();
            let operation = state.begin(LifecycleAction::Restart).unwrap();
            let mut rx = state
                .wait_for_windows(&LifecycleRequest {
                    id: operation.id,
                    action: LifecycleAction::Restart,
                    windows: vec!["main".into()],
                })
                .unwrap();
            if explicitly_cancel {
                state.respond("main", operation.id, false).unwrap();
            }
            drop(operation);
            assert_eq!(rx.try_recv(), Ok(false));
            assert!(state.pending.lock().unwrap().is_none());
            assert!(state.active_action().is_none());
            assert!(state.begin(LifecycleAction::Quit).is_ok());
        }
    }

    #[test]
    fn finishing_an_old_request_does_not_cancel_a_new_request() {
        let state = LifecycleState::default();
        let mut rx = state
            .wait_for_windows(&LifecycleRequest {
                id: 2,
                action: LifecycleAction::Close,
                windows: vec!["main".into()],
            })
            .unwrap();
        state.cancel(1);
        assert!(rx.try_recv().is_err());
        assert_eq!(state.waiting_request("main").unwrap().id, 2);
        state.cancel(2);
        assert_eq!(rx.try_recv(), Ok(false));
    }

    #[test]
    fn window_creation_and_lifecycle_authorization_cannot_overtake_each_other() {
        let state = LifecycleState::default();
        let main = state.begin_window_creation().unwrap();
        let secondary = state.begin_window_creation().unwrap();
        assert!(state.creating_windows());
        // 查询会重新加锁；创建租约不能将锁一直持有至原生 build 返回。
        assert!(state.active_action().is_none());
        for action in [LifecycleAction::Quit, LifecycleAction::InstallUpdate] {
            assert_eq!(state.begin(action).err().unwrap().code, ErrorCode::Conflict);
        }
        drop(main);
        assert!(state.begin(LifecycleAction::Restart).is_err());
        drop(secondary);
        assert!(!state.creating_windows());
        let update = state.begin(LifecycleAction::InstallUpdate).unwrap();
        assert_eq!(
            state.begin_window_creation().err().unwrap().code,
            ErrorCode::Conflict
        );
        drop(update);
        assert!(state.begin_window_creation().is_ok());
        state.approved_exit.store(true, Ordering::Release);
        assert!(state.begin_window_creation().is_err());
        assert!(state.begin(LifecycleAction::InstallUpdate).is_err());
    }

    #[test]
    fn exit_decisions_and_window_creation_share_an_atomic_boundary() {
        let state = LifecycleState::default();
        let creation = state.begin_window_creation().unwrap();
        assert!(state.reserve_exit().unwrap().is_none());
        drop(creation);
        let exit = state.reserve_exit().unwrap().unwrap();
        assert!(state.begin_window_creation().is_err());
        assert!(state.begin(LifecycleAction::Quit).is_err());
        // 主退出回调与延迟退出检查可以同时预留，取消一方不能释放另一方的边界。
        let deferred = state.reserve_exit().unwrap().unwrap();
        drop(exit);
        assert!(state.begin_window_creation().is_err());
        drop(deferred);
        assert!(state.begin_window_creation().is_ok());

        state.reserve_exit().unwrap().unwrap().commit().unwrap();
        assert!(state.begin_window_creation().is_err());
        assert!(state.begin(LifecycleAction::Restart).is_err());
        // 再次收到 ExitRequested 时，仍可完成同一次退出。
        let retry = state.reserve_exit().unwrap().unwrap();
        drop(retry);
        assert!(state.begin_window_creation().is_err());
    }
}
