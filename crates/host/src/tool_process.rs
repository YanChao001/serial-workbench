use serial_workbench_core::HostError;
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) mod unix_owner;

pub(crate) enum ToolOutput<'a> {
    Started,
    Bytes(&'a [u8]),
}

pub(crate) fn stop_reason(deadline: Instant, cancel: &AtomicBool) -> Option<HostError> {
    if cancel.load(Ordering::Acquire) {
        Some(HostError::new(
            "CANCELLED",
            "The external tool was cancelled",
        ))
    } else if Instant::now() >= deadline {
        Some(deadline_exceeded())
    } else {
        None
    }
}

fn deadline_exceeded() -> HostError {
    HostError::new("LIMIT_EXCEEDED", "The external tool reached its deadline")
}

pub(crate) fn start_failed() -> HostError {
    HostError::new(
        "TOOL_START_FAILED",
        "Cannot start the verified external tool",
    )
}

pub(crate) fn exit_unconfirmed() -> HostError {
    HostError::new(
        "TOOL_EXIT_UNCONFIRMED",
        "External tool exit could not be confirmed; the device remains reserved",
    )
}
