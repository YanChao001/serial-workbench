use std::{
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serial_workbench_core::{Id, U64};
use specta::Type;
use tauri::{Emitter, State};
use tokio::sync::oneshot;

use crate::{
    blocking,
    commands::require_host_window,
    desktop,
    error::{ErrorCode, NativeError, NativeResult},
};

#[derive(Clone, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionWindowTarget {
    host_id: Id,
    instance_epoch: U64,
    session_id: Id,
    session_epoch: U64,
}

#[derive(Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionWindowRequest {
    request_id: String,
    target: SessionWindowTarget,
}

#[derive(Default)]
pub struct SessionWindows {
    sequence: AtomicU64,
    pending: Mutex<Option<Pending>>,
}

struct Pending {
    request_id: String,
    destination: &'static str,
    answer: Option<oneshot::Sender<bool>>,
}

struct Visit<'a> {
    state: &'a SessionWindows,
    request_id: String,
    answer: oneshot::Receiver<bool>,
}

impl Drop for Visit<'_> {
    fn drop(&mut self) {
        // 请求结束后再释放位置，取消和超时也走同一路径。
        self.state
            .pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
    }
}

impl SessionWindows {
    fn begin(&self, destination: &'static str) -> NativeResult<Visit<'_>> {
        let mut pending = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        if pending.is_some() {
            return Err(NativeError::new(
                ErrorCode::NativeBusy,
                "Session navigation is already pending",
            ));
        }
        let request_id = self.sequence.fetch_add(1, Ordering::Relaxed).to_string();
        let (sender, answer) = oneshot::channel();
        *pending = Some(Pending {
            request_id: request_id.clone(),
            destination,
            answer: Some(sender),
        });
        Ok(Visit {
            state: self,
            request_id,
            answer,
        })
    }

    fn confirm(&self, label: &str, request_id: &str, accepted: bool) -> NativeResult<()> {
        let sender = self
            .pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_mut()
            .filter(|p| p.destination == label && p.request_id == request_id)
            .and_then(|p| p.answer.take())
            .ok_or_else(|| {
                NativeError::new(
                    ErrorCode::Conflict,
                    "No matching session navigation request",
                )
            })?;
        sender
            .send(accepted)
            .map_err(|_| NativeError::new(ErrorCode::Conflict, "Session navigation expired"))
    }
}

#[tauri::command]
#[specta::specta]
pub async fn open_session_window(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, SessionWindows>,
    target: SessionWindowTarget,
) -> NativeResult<()> {
    require_host_window(window.label())?;
    let destination = if window.label() == "main" {
        "secondary"
    } else {
        "main"
    };
    let mut visit = state.begin(destination)?;
    let handle = app.clone();
    blocking::run(move || {
        if destination == "secondary" {
            desktop::open_secondary(&handle)
        } else {
            desktop::show_main(&handle)
        }
    })
    .await?;
    let request = SessionWindowRequest {
        request_id: visit.request_id.clone(),
        target,
    };
    // 新窗口首次接收事件时可能尚未挂载监听器，重试沿用同一个请求号。
    tokio::time::timeout(Duration::from_secs(12), async {
        loop {
            app.emit_to(destination, "app://session-window", &request)
                .map_err(|err| {
                    NativeError::operation(
                        ErrorCode::WindowError,
                        "Could not send session navigation",
                        err,
                    )
                })?;
            if let Ok(answer) =
                tokio::time::timeout(Duration::from_millis(300), &mut visit.answer).await
            {
                return match answer {
                    Ok(true) => Ok(()),
                    Ok(false) => Err(NativeError::new(
                        ErrorCode::WindowError,
                        "Target window declined session navigation",
                    )),
                    Err(_) => Err(NativeError::new(
                        ErrorCode::WindowError,
                        "Session navigation interrupted",
                    )),
                };
            }
        }
    })
    .await
    .map_err(|_| {
        NativeError::new(
            ErrorCode::WindowError,
            "Target window did not confirm session navigation in time",
        )
    })?
}

#[tauri::command]
#[specta::specta]
pub fn confirm_session_window(
    window: tauri::WebviewWindow,
    state: State<'_, SessionWindows>,
    request_id: String,
    accepted: bool,
) -> NativeResult<()> {
    require_host_window(window.label())?;
    state.confirm(window.label(), &request_id, accepted)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_destination_can_answer_the_current_request_once() {
        let state = SessionWindows::default();
        let mut visit = state.begin("secondary").unwrap();
        assert!(state.begin("main").is_err());
        assert!(state.confirm("main", &visit.request_id, true).is_err());
        assert!(state.confirm("secondary", "stale", true).is_err());
        state
            .confirm("secondary", &visit.request_id, false)
            .unwrap();
        assert!(!visit.answer.try_recv().unwrap());
        assert!(state.confirm("secondary", &visit.request_id, true).is_err());
    }

    #[test]
    fn cancellation_releases_the_slot_without_reusing_the_request() {
        let state = SessionWindows::default();
        let stale = state.begin("main").unwrap().request_id.clone();
        let mut visit = state.begin("main").unwrap();
        assert!(state.confirm("main", &stale, false).is_err());
        state.confirm("main", &visit.request_id, true).unwrap();
        assert!(visit.answer.try_recv().unwrap());
    }

    #[test]
    fn event_preserves_string_epochs_and_identity() {
        let value = serde_json::json!({
            "hostId":"host", "instanceEpoch":"9007199254740993",
            "sessionId":"session", "sessionEpoch":"18446744073709551615"
        });
        let target = serde_json::from_value(value.clone()).unwrap();
        let event = SessionWindowRequest {
            request_id: "1".into(),
            target,
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({"requestId":"1","target":value})
        );
    }
}
