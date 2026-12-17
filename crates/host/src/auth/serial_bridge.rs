use serial_workbench_core::{HostError, HostResult, Target, U64};
use std::sync::{Arc, Mutex, MutexGuard};

/// One session scope. Linked sessions share the write gate, never their targets.
#[derive(Debug)]
pub(crate) struct SerialBridgePeer {
    target: Target,
    access: Arc<Mutex<Access>>,
}

#[derive(Debug)]
struct Access {
    open: bool,
    writable: bool,
    revision: U64,
}

impl SerialBridgePeer {
    pub(super) fn new(target: Target, writable: bool) -> Self {
        Self {
            target,
            access: Arc::new(Mutex::new(Access {
                open: true,
                writable,
                revision: 1.into(),
            })),
        }
    }

    pub(super) fn paired(&self, target: Target) -> Self {
        Self {
            target,
            access: self.access.clone(),
        }
    }

    pub(super) fn target(&self) -> &Target {
        &self.target
    }

    pub(super) fn revision(&self) -> HostResult<U64> {
        Ok(self.access()?.revision)
    }

    pub(crate) fn can_write(&self) -> bool {
        self.require("device.modify", &self.target).is_ok()
    }

    pub(super) fn require(&self, permission: &str, target: &Target) -> HostResult<()> {
        let access = self.access()?;
        if access.open
            && target == &self.target
            && (matches!(permission, "metadata.read" | "content.read")
                || (permission == "device.modify" && access.writable))
        {
            Ok(())
        } else {
            Err(denied())
        }
    }

    pub(super) fn revoke_write(
        &self,
        permissions: &[String],
        targets: &[Target],
    ) -> HostResult<U64> {
        if permissions != ["device.modify"] || targets != std::slice::from_ref(&self.target) {
            return Err(denied());
        }
        let mut access = self.access()?;
        if access.writable {
            access.revision = access.revision.checked_next()?;
            access.writable = false;
        }
        Ok(access.revision)
    }

    pub(super) fn close(&self) -> HostResult<()> {
        self.access()?.open = false;
        Ok(())
    }

    /// The serial owner calls this at its existing begin point. No lock is
    /// retained while the device driver performs or settles the write.
    pub(crate) fn begin_write<T>(&self, begin: impl FnOnce() -> HostResult<T>) -> HostResult<T> {
        let access = self.access()?;
        if !access.open || !access.writable {
            return Err(denied());
        }
        begin()
    }

    fn access(&self) -> HostResult<MutexGuard<'_, Access>> {
        self.access.lock().map_err(|_| denied())
    }
}

fn denied() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "The serial bridge peer lacks this access",
    )
}
