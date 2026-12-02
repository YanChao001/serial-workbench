use serial_workbench_core::{HostError, HostResult};
use sha2::{Digest as _, Sha256};
use std::{
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null,
};
use windows_sys::Win32::{
    Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{CreateSemaphoreW, ReleaseSemaphore, WaitForSingleObject},
};

pub(super) struct DeviceLease {
    handle: Option<OwnedHandle>,
    released_by_tool: bool,
}

impl DeviceLease {
    pub(super) fn acquire(namespace: &str, identity: &str) -> HostResult<Self> {
        let name = format!(
            r"Global\SerialWorkbench.{namespace}.{:x}",
            Sha256::digest(identity.as_bytes())
        )
        .encode_utf16()
        .chain([0])
        .collect::<Vec<_>>();
        let raw = unsafe { CreateSemaphoreW(null(), 1, 1, name.as_ptr()) };
        if raw.is_null() {
            return Err(error(
                "DEVICE_BUSY",
                "Could not reserve the USB tool device",
            ));
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        match unsafe { WaitForSingleObject(handle.as_raw_handle(), 0) } {
            WAIT_OBJECT_0 => Ok(Self {
                handle: Some(handle),
                released_by_tool: true,
            }),
            WAIT_TIMEOUT => Err(error(
                "DEVICE_BUSY",
                "The USB tool device is already reserved",
            )),
            _ => Err(error(
                "DEVICE_BUSY",
                "Could not reserve the USB tool device",
            )),
        }
    }

    pub(super) fn observe<T>(&mut self, run: impl FnOnce() -> HostResult<T>) -> HostResult<T> {
        self.released_by_tool = false;
        let result = run();
        self.released_by_tool = !result
            .as_ref()
            .is_err_and(|error| error.code == "TOOL_EXIT_UNCONFIRMED");
        result
    }
}

impl Drop for DeviceLease {
    fn drop(&mut self) {
        let Some(handle) = self.handle.take() else {
            return;
        };
        if self.released_by_tool {
            unsafe { ReleaseSemaphore(handle.as_raw_handle(), 1, std::ptr::null_mut()) };
        } else {
            // 工具退出未证实时锁预留保留到 Host 进程退出。
            std::mem::forget(handle);
        }
    }
}

fn error(code: &'static str, message: &'static str) -> HostError {
    HostError::new(code, message)
}
