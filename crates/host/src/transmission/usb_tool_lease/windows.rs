use super::{busy, unavailable};
use serial_workbench_core::HostResult;
use sha2::{Digest as _, Sha256};
use std::{
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null,
};
use windows_sys::Win32::{
    Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{CreateSemaphoreW, ReleaseSemaphore, WaitForSingleObject},
};

pub(super) struct Reservation(OwnedHandle);

impl Reservation {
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
            return Err(unavailable());
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        match unsafe { WaitForSingleObject(handle.as_raw_handle(), 0) } {
            WAIT_OBJECT_0 => Ok(Self(handle)),
            WAIT_TIMEOUT => Err(busy()),
            _ => Err(unavailable()),
        }
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        unsafe { ReleaseSemaphore(self.0.as_raw_handle(), 1, std::ptr::null_mut()) };
    }
}
