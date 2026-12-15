use super::{Runtime, TransmissionService, invalid};
use serial_workbench_core::{HostError, HostResult, Id, LeaseKind, LeaseState, Target};
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

pub(super) struct FileProtocolMark {
    lease: Id,
    root: Id,
    order: u64,
    active: bool,
}

pub(crate) struct FileProtocolCheckpoint {
    runtime: Arc<Runtime>,
    observed: Option<Id>,
}

impl Runtime {
    pub(super) fn capture_file_protocol(
        self: &Arc<Self>,
        claim: Option<&Id>,
    ) -> HostResult<FileProtocolCheckpoint> {
        let mark = self.file_protocol.lock().map_err(|_| invalid())?;
        if mark
            .as_ref()
            .is_some_and(|mark| mark.active && Some(&mark.lease) != claim)
        {
            return Err(conflict());
        }
        Ok(FileProtocolCheckpoint {
            runtime: self.clone(),
            observed: mark.as_ref().map(|mark| mark.lease.clone()),
        })
    }

    pub(super) fn start_file_protocol(
        &self,
        lease: &Id,
        root: &Id,
        order: &AtomicU64,
    ) -> HostResult<()> {
        let mut mark = self.file_protocol.lock().map_err(|_| invalid())?;
        *mark = Some(FileProtocolMark {
            lease: lease.clone(),
            root: root.clone(),
            order: order.fetch_add(1, Ordering::Relaxed),
            active: true,
        });
        Ok(())
    }

    pub(super) fn finish_file_protocol(&self, lease: &Id) -> HostResult<()> {
        let mut mark = self.file_protocol.lock().map_err(|_| invalid())?;
        let mark = mark
            .as_mut()
            .filter(|mark| &mark.lease == lease)
            .ok_or_else(invalid)?;
        mark.active = false;
        Ok(())
    }

    pub(super) fn require_file_protocol_owner(&self, lease: &Id, root: &Id) -> HostResult<()> {
        let mark = self.file_protocol.lock().map_err(|_| invalid())?;
        if mark
            .as_ref()
            .is_some_and(|mark| &mark.lease == lease && &mark.root != root)
        {
            return Err(conflict());
        }
        Ok(())
    }
}

impl FileProtocolCheckpoint {
    pub(crate) fn check_task(&self, root: &Id) -> HostResult<()> {
        self.check(None, |mark| &mark.root == root)
    }

    pub(super) fn check_write(
        &self,
        root: &Id,
        claim: Option<&Id>,
        task_order: Option<u64>,
    ) -> HostResult<()> {
        self.check(task_order, |mark| {
            mark.active && &mark.root == root && Some(&mark.lease) == claim
        })
    }

    fn check(
        &self,
        task_order: Option<u64>,
        owns: impl FnOnce(&FileProtocolMark) -> bool,
    ) -> HostResult<()> {
        let mark = self.runtime.file_protocol.lock().map_err(|_| invalid())?;
        if let Some(mark) = mark.as_ref()
            && (mark.active
                || self.observed.as_ref() != Some(&mark.lease)
                || task_order.is_some_and(|order| order < mark.order))
            && !owns(mark)
        {
            return Err(conflict());
        }
        Ok(())
    }
}

impl TransmissionService {
    pub(crate) fn next_file_protocol_order(&self) -> u64 {
        self.file_protocol_order.fetch_add(1, Ordering::Relaxed)
    }

    pub(crate) fn capture_file_protocol_task(
        &self,
        target: &Target,
    ) -> HostResult<FileProtocolCheckpoint> {
        self.devices.session(target)?;
        self.runtime(target)?.capture_file_protocol(None)
    }

    pub(crate) fn require_live_file_protocol(&self, target: &Target, root: &Id) -> HostResult<()> {
        self.devices.session(target)?;
        let runtime = self.runtime(target)?;
        let current = runtime.lease.lock().map_err(|_| invalid())?;
        let lease = current
            .as_ref()
            .filter(|lease| {
                lease.kind == LeaseKind::FileProtocol
                    && lease.state == LeaseState::Active
                    && self.now() < lease.expires_at_mono_ns.get()
            })
            .ok_or_else(super::leases::expired)?;
        runtime.require_file_protocol_owner(&lease.lease_id, root)
    }
}

fn conflict() -> HostError {
    HostError::new(
        "FILE_PROTOCOL_CONFLICT",
        "A file protocol owns or has used this session since the request began",
    )
}

pub(crate) fn file_protocol_task_required() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "File protocol leases require a supervised Node task",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn late_epoch_lookup_preserves_new_file_protocol_ownership() {
        let h = crate::test_support::Harness::new().await;
        let old = h.open("file-protocol-epoch").await;
        let service = TransmissionService::new(h.host.devices().clone());
        let lease = Id::try_from("current-lease").unwrap();
        let owner = Id::try_from("current-owner").unwrap();
        let stale = Id::try_from("previous-lease").unwrap();
        let previous = service.runtime(&old).unwrap();
        previous
            .start_file_protocol(&stale, &owner, &service.file_protocol_order)
            .unwrap();
        let closed = h.action(&old, "session.close", serde_json::json!({})).await;
        assert_eq!(
            closed.state,
            serial_workbench_core::OperationState::Succeeded
        );
        let current = h.open("file-protocol-epoch").await;
        assert_eq!(old.id, current.id);
        assert_eq!(
            current.session_epoch,
            Some(old.session_epoch.unwrap().checked_next().unwrap())
        );
        // 新代两次发送之间只有调度表保留运行状态。
        service
            .runtime(&current)
            .unwrap()
            .start_file_protocol(&lease, &owner, &service.file_protocol_order)
            .unwrap();
        service
            .runtime(&old)
            .unwrap()
            .finish_file_protocol(&stale)
            .unwrap();
        drop(previous);
        let mut future = current.clone();
        future.session_epoch = Some(current.session_epoch.unwrap().checked_next().unwrap());
        for wrong in [&old, &future] {
            assert!(
                matches!(service.capture_file_protocol_task(wrong), Err(error) if error.code == "EPOCH_MISMATCH")
            );
        }
        assert!(
            matches!(service.capture_file_protocol_task(&current), Err(error) if error.code == "FILE_PROTOCOL_CONFLICT")
        );
        assert_eq!(service.runtimes.lock().unwrap().len(), 1);
        service
            .runtime(&current)
            .unwrap()
            .finish_file_protocol(&lease)
            .unwrap();
        assert!(service.capture_file_protocol_task(&current).is_ok());
        h.host.shutdown().await.unwrap();
    }

    #[test]
    fn completed_file_protocol_still_blocks_old_work_that_reaches_the_session_late() {
        let runtime = Arc::new(Runtime::default());
        let order = AtomicU64::new(0);
        let stale_order = order.fetch_add(1, Ordering::Relaxed);
        let lease = Id::try_from("file-lease").unwrap();
        let owner = Id::try_from("owner").unwrap();
        let other = Id::try_from("other").unwrap();
        let queued = runtime.capture_file_protocol(None).unwrap();
        runtime.start_file_protocol(&lease, &owner, &order).unwrap();
        assert!(runtime.capture_file_protocol(None).is_err());
        let claimed = runtime.capture_file_protocol(Some(&lease)).unwrap();
        assert!(claimed.check_write(&owner, Some(&lease), None).is_ok());
        assert!(claimed.check_write(&other, Some(&lease), None).is_err());
        runtime.finish_file_protocol(&lease).unwrap();

        assert!(queued.check_write(&other, None, None).is_err());
        let fresh = runtime.capture_file_protocol(None).unwrap();
        assert!(fresh.check_write(&other, None, Some(stale_order)).is_err());
        let fresh_order = order.fetch_add(1, Ordering::Relaxed);
        assert!(fresh.check_write(&other, None, Some(fresh_order)).is_ok());
        assert!(fresh.check_write(&other, None, None).is_ok());
    }
}
