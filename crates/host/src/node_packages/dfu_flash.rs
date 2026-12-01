use super::*;
use crate::transmission::usb_dfu::{FlashInput, flash};

struct Authority {
    manager: NodePackageManager,
    actor: AuthenticatedActor,
    call: Call,
    operation_id: Id,
    stamp: Option<GrantStamp>,
    params: UsbDfuFlashParams,
    source: Mutex<Option<VerifiedNodePackageSource>>,
}

impl Authority {
    fn check(&self) -> HostResult<()> {
        self.manager.auth.require_control(&self.actor)?;
        if *self.manager.stop.borrow() {
            return Err(failure("HOST_CLOSING", "usbDfuFlash"));
        }
        let identity = self.manager.store.identity()?;
        if identity.host_id != self.call.host_id
            || identity.instance_epoch != self.call.instance_epoch
        {
            return Err(failure("EPOCH_MISMATCH", "usbDfuFlash"));
        }
        if let Some(stamp) = &self.stamp {
            self.manager.auth.validate_grants(stamp)?;
        }
        self.manager
            .auth
            .require(&self.actor, "auth.manage", &self.call.target)?;
        self.manager
            .files
            .require_tool_firmware(&self.params.source_ref, &self.actor, false)?;
        if NodePackageInstaller::read_snapshot(&self.manager.store)?.revision
            != self.params.selection.probe.expected_install_revision
        {
            return Err(failure("REVISION_CONFLICT", "packageSnapshotChanged"));
        }
        let source = self
            .source
            .lock()
            .map_err(|_| failure("STORAGE_UNAVAILABLE", "usbDfuFlash"))?
            .clone();
        if let Some(source) = source {
            NodePackageSources::new(self.manager.store.clone()).require_current(&source)?;
        }
        match self.manager.store.operation_state(&self.operation_id)? {
            OperationState::Queued | OperationState::Running => Ok(()),
            OperationState::CancelRequested | OperationState::Cancelled => {
                Err(failure("CANCELLED", "usbDfuFlash"))
            }
            _ => Err(failure("OPERATION_INTERRUPTED", "usbDfuFlash")),
        }
    }

    fn run(
        &self,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> (Option<UsbDfuFlashResult>, HostResult<()>) {
        let prepare = || {
            self.check()?;
            let installer = NodePackageInstaller::new(
                self.manager.store.clone(),
                self.manager.store.profile(),
            )?;
            let params = &self.params.selection.probe;
            let limits = NodePackageLimits {
                timeout: deadline.saturating_duration_since(Instant::now()),
                ..Default::default()
            };
            let tool = installer.verify_external_tool(
                &params.package_id,
                params.expected_install_revision,
                &params.archive_sha256,
                &params.tool_id,
                &limits,
                cancel,
            )?;
            let source = tool
                .verified_source()
                .ok_or_else(|| failure("PERMISSION_DENIED", "usbDfuFlashSource"))?;
            *self
                .source
                .lock()
                .map_err(|_| failure("STORAGE_UNAVAILABLE", "usbDfuFlash"))? = Some(source.clone());
            self.check()?;
            let length = self
                .manager
                .files
                .tool_firmware_length(&self.params.source_ref, &self.actor)?;
            if length != u64::from(self.params.selection.confirmed_byte_length) {
                return Err(failure("INVALID_ARGUMENT", "usbDfuFlashLength"));
            }
            let firmware = self.manager.files.open_tool_firmware(
                &self.params.source_ref,
                &self.actor,
                || {
                    crate::transmission::usb_dfu::check_running(deadline, cancel)?;
                    self.check()
                },
            )?;
            Ok((tool, firmware))
        };
        let (tool, mut firmware) = match prepare() {
            Ok(prepared) => prepared,
            Err(error) => return (None, Err(error)),
        };
        let Some(probe) = tool.usb_dfu_probe(&self.params.selection.probe.probe_id) else {
            return (
                None,
                Err(failure("UNSUPPORTED_CAPABILITY", "usbDfuFlashProfile")),
            );
        };
        flash(
            FlashInput {
                tool: &tool,
                probe,
                params: self.params.clone(),
                source: &mut firmware,
                profile: self.manager.store.profile(),
                deadline,
                cancel,
            },
            || self.check(),
            || self.manager.store.mark_dispatch(&self.operation_id),
            |completed| {
                let _ = self.manager.store.record_progress(
                    &self.operation_id,
                    &Progress {
                        completed: U64::from(completed),
                        total: Some(U64::from(100)),
                        unit: "percent".into(),
                    },
                );
            },
        )
    }
}

impl NodePackageManager {
    pub(crate) async fn usb_dfu_flash(
        &self,
        accepted: &AcceptedCall,
        stamp: Option<GrantStamp>,
    ) -> HostResult<Settlement> {
        let permit = self
            .read_capacity
            .clone()
            .try_acquire_owned()
            .map_err(|_| failure("HOST_BUSY", "packageReadCapacity"))?;
        let params: UsbDfuFlashParams = serde_json::from_value(
            serde_json::to_value(&accepted.call.params)
                .map_err(|_| failure("INVALID_ARGUMENT", "usbDfuFlash"))?,
        )
        .map_err(|_| failure("INVALID_ARGUMENT", "usbDfuFlash"))?;
        let selection = &params.selection;
        if selection.timeout_ms.get() > 300_000
            || !(1..=32 * 1024 * 1024).contains(&selection.confirmed_byte_length)
        {
            return Err(failure("INVALID_ARGUMENT", "usbDfuFlashLimits"));
        }
        let deadline = Instant::now() + Duration::from_millis(selection.timeout_ms.get());
        let authority = Arc::new(Authority {
            manager: self.clone(),
            actor: accepted.actor.clone(),
            call: accepted.call.clone(),
            operation_id: accepted.operation.operation_id.clone(),
            stamp,
            params,
            source: Mutex::new(None),
        });
        let cancel = Arc::new(AtomicBool::new(false));
        let _stop_on_drop = CancelOnDrop(cancel.clone());
        let worker = authority.clone();
        let worker_cancel = cancel.clone();
        let mut work = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            worker.run(deadline, &worker_cancel)
        });
        let mut checks = tokio::time::interval(Duration::from_millis(250));
        checks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut stop_reason = None;
        let outcome = loop {
            tokio::select! {
                result = &mut work => break result,
                _ = checks.tick(), if stop_reason.is_none() && !cancel.load(Ordering::Acquire) => {
                    let authority = authority.clone();
                    let check = tokio::task::spawn_blocking(move || authority.check()).await
                        .unwrap_or_else(|_| Err(failure("STORAGE_UNAVAILABLE", "usbDfuFlash")));
                    if let Err(error) = check {
                        stop_reason = Some(error);
                        cancel.store(true, Ordering::Release);
                    }
                }
            }
        };

        let (receipt, result) = outcome.unwrap_or_else(|_| {
            (
                None,
                Err(failure("TOOL_EXIT_UNCONFIRMED", "usbDfuFlashOwner")),
            )
        });
        let result = match result {
            Err(error) if error.code == "CANCELLED" => Err(stop_reason.unwrap_or(error)),
            result => result,
        };
        let store = self.store.clone();
        let id = authority.operation_id.clone();
        let current = tokio::task::spawn_blocking(move || store.operation_state(&id))
            .await
            .map_err(|_| failure("STORAGE_UNAVAILABLE", "usbDfuFlash"))??;
        let state = match (&result, current) {
            (Ok(()), _) => OperationState::Succeeded,
            (Err(_), OperationState::Queued | OperationState::Cancelled) => {
                OperationState::Interrupted
            }
            (Err(error), _) if error.code == "TOOL_EXIT_UNCONFIRMED" => OperationState::Unknown,
            (Err(error), OperationState::CancelRequested) if error.code == "CANCELLED" => {
                OperationState::Cancelled
            }
            (Err(error), _)
                if matches!(
                    error.code.as_str(),
                    "HOST_CLOSING"
                        | "PERMISSION_DENIED"
                        | "EPOCH_MISMATCH"
                        | "OPERATION_INTERRUPTED"
                ) =>
            {
                OperationState::Interrupted
            }
            (Err(_), _) => OperationState::Failed,
        };
        Ok(Settlement {
            state,
            result: receipt.map(|fact| ActionResult::UsbDfuFlash(Box::new(fact))),
            error: result.err(),
        })
    }
}
