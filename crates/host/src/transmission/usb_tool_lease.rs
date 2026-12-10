use serial_workbench_core::{HostError, HostResult};

#[cfg(windows)]
#[path = "usb_tool_lease/windows.rs"]
mod platform;
#[cfg(target_os = "linux")]
#[path = "usb_tool_lease/linux.rs"]
mod platform;

pub(super) struct DeviceLease {
    reservation: Option<platform::Reservation>,
    released_by_tool: bool,
}

impl DeviceLease {
    pub(super) fn acquire(namespace: &str, identity: &str) -> HostResult<Self> {
        Ok(Self {
            reservation: Some(platform::Reservation::acquire(namespace, identity)?),
            released_by_tool: true,
        })
    }

    pub(super) fn observe<T>(&mut self, run: impl FnOnce(&Self) -> HostResult<T>) -> HostResult<T> {
        self.released_by_tool = false;
        let result = run(self);
        self.released_by_tool = !result
            .as_ref()
            .is_err_and(|error| error.code == "TOOL_EXIT_UNCONFIRMED");
        result
    }

    #[cfg(target_os = "linux")]
    pub(super) fn file(&self) -> &std::fs::File {
        &self.reservation.as_ref().expect("USB lease is held").file
    }
}

impl Drop for DeviceLease {
    fn drop(&mut self) {
        if !self.released_by_tool
            && let Some(reservation) = self.reservation.take()
        {
            // 工具退出未证实时，Host 持有的预约保留到 Host 进程退出。
            std::mem::forget(reservation);
        }
    }
}

fn busy() -> HostError {
    HostError::new("DEVICE_BUSY", "The USB tool device is already reserved")
}

fn unavailable() -> HostError {
    HostError::new("DEVICE_BUSY", "Could not reserve the USB tool device")
}
