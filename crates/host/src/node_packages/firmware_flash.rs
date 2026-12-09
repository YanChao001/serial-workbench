use super::*;
#[cfg(windows)]
use crate::transmission::openocd;
use crate::transmission::usb_dfu;

enum FlashParams {
    UsbDfu(UsbDfuFlashParams),
    #[cfg(windows)]
    OpenOcd(OpenOcdFlashParams),
}

impl FlashParams {
    fn tool(&self) -> (ProbeToolSelection<'_>, &Id) {
        let (package_id, revision, archive_sha256, tool_id, probe_id) = match self {
            Self::UsbDfu(params) => {
                let probe = &params.selection.probe;
                (
                    &probe.package_id,
                    probe.expected_install_revision,
                    &probe.archive_sha256,
                    &probe.tool_id,
                    &probe.probe_id,
                )
            }
            #[cfg(windows)]
            Self::OpenOcd(params) => {
                let probe = &params.selection.target.probe;
                (
                    &probe.package_id,
                    probe.expected_install_revision,
                    &probe.archive_sha256,
                    &probe.tool_id,
                    &probe.probe_id,
                )
            }
        };
        (
            ProbeToolSelection {
                package_id,
                revision,
                archive_sha256,
                tool_id,
            },
            probe_id,
        )
    }

    fn firmware(&self) -> (&ObjectRef, u32, u64) {
        match self {
            Self::UsbDfu(params) => (
                &params.source_ref,
                params.selection.confirmed_byte_length,
                params.selection.timeout_ms.get(),
            ),
            #[cfg(windows)]
            Self::OpenOcd(params) => (
                &params.source_ref,
                params.selection.confirmed_byte_length,
                params.selection.timeout_ms.get(),
            ),
        }
    }
}

struct Authority {
    manager: NodePackageManager,
    actor: AuthenticatedActor,
    call: Call,
    operation_id: Id,
    stamp: Option<GrantStamp>,
    params: FlashParams,
    context: &'static str,
    source: Mutex<Option<VerifiedNodePackageSource>>,
}

impl Authority {
    fn check(&self) -> HostResult<()> {
        self.manager.auth.require_control(&self.actor)?;
        if *self.manager.stop.borrow() {
            return Err(failure("HOST_CLOSING", self.context));
        }
        let identity = self.manager.store.identity()?;
        if identity.host_id != self.call.host_id
            || identity.instance_epoch != self.call.instance_epoch
        {
            return Err(failure("EPOCH_MISMATCH", self.context));
        }
        if let Some(stamp) = &self.stamp {
            self.manager.auth.validate_grants(stamp)?;
        }
        self.manager
            .auth
            .require(&self.actor, "auth.manage", &self.call.target)?;
        self.manager
            .files
            .require_tool_firmware(self.params.firmware().0, &self.actor, false)?;
        if NodePackageInstaller::read_snapshot(&self.manager.store)?.revision
            != self.params.tool().0.revision
        {
            return Err(failure("REVISION_CONFLICT", "packageSnapshotChanged"));
        }
        let source = self
            .source
            .lock()
            .map_err(|_| failure("STORAGE_UNAVAILABLE", self.context))?
            .clone();
        if let Some(source) = source {
            NodePackageSources::new(self.manager.store.clone()).require_current(&source)?;
        }
        match self.manager.store.operation_state(&self.operation_id)? {
            OperationState::Queued | OperationState::Running => Ok(()),
            OperationState::CancelRequested | OperationState::Cancelled => {
                Err(failure("CANCELLED", self.context))
            }
            _ => Err(failure("OPERATION_INTERRUPTED", self.context)),
        }
    }

    fn run(
        &self,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> (Option<ActionResult>, HostResult<()>) {
        let prepare = || {
            self.check()?;
            let installer = NodePackageInstaller::new(
                self.manager.store.clone(),
                self.manager.store.profile(),
            )?;
            let (tool_selection, _) = self.params.tool();
            let limits = NodePackageLimits {
                timeout: deadline.saturating_duration_since(Instant::now()),
                ..Default::default()
            };
            let tool = installer.verify_external_tool(
                tool_selection.package_id,
                tool_selection.revision,
                tool_selection.archive_sha256,
                tool_selection.tool_id,
                &limits,
                cancel,
            )?;
            let source = tool
                .verified_source()
                .ok_or_else(|| failure("PERMISSION_DENIED", &format!("{}Source", self.context)))?;
            *self
                .source
                .lock()
                .map_err(|_| failure("STORAGE_UNAVAILABLE", self.context))? = Some(source.clone());
            self.check()?;
            let (source_ref, confirmed_length, _) = self.params.firmware();
            let length = self
                .manager
                .files
                .tool_firmware_length(source_ref, &self.actor)?;
            if length != u64::from(confirmed_length) {
                return Err(failure(
                    "INVALID_ARGUMENT",
                    &format!("{}Length", self.context),
                ));
            }
            let firmware =
                self.manager
                    .files
                    .open_tool_firmware(source_ref, &self.actor, || {
                        match &self.params {
                            FlashParams::UsbDfu(_) => usb_dfu::check_running(deadline, cancel)?,
                            #[cfg(windows)]
                            FlashParams::OpenOcd(_) => openocd::check_running(deadline, cancel)?,
                        }
                        self.check()
                    })?;
            Ok((tool, firmware))
        };
        let (tool, mut firmware) = match prepare() {
            Ok(prepared) => prepared,
            Err(error) => return (None, Err(error)),
        };
        let (_, probe_id) = self.params.tool();
        let authorize = || self.check();
        let dispatch = || self.manager.store.mark_dispatch(&self.operation_id);
        let progress = |completed| {
            let _ = self.manager.store.record_progress(
                &self.operation_id,
                &Progress {
                    completed: U64::from(completed),
                    total: Some(U64::from(100)),
                    unit: "percent".into(),
                },
            );
        };
        let profile = self.manager.store.profile();
        let missing_probe = || {
            (
                None,
                Err(failure(
                    "UNSUPPORTED_CAPABILITY",
                    &format!("{}Profile", self.context),
                )),
            )
        };
        match &self.params {
            FlashParams::UsbDfu(params) => {
                let Some(probe) = tool.usb_dfu_probe(probe_id) else {
                    return missing_probe();
                };
                let (receipt, result) = usb_dfu::flash(
                    usb_dfu::FlashInput {
                        tool: &tool,
                        probe,
                        params: params.clone(),
                        source: &mut firmware,
                        profile,
                        deadline,
                        cancel,
                    },
                    authorize,
                    dispatch,
                    progress,
                );
                (
                    receipt.map(|fact| ActionResult::UsbDfuFlash(Box::new(fact))),
                    result,
                )
            }
            #[cfg(windows)]
            FlashParams::OpenOcd(params) => {
                let Some(probe) = tool.open_ocd_probe(probe_id) else {
                    return missing_probe();
                };
                let (receipt, result) = openocd::flash(
                    openocd::FlashInput {
                        tool: &tool,
                        probe,
                        params: params.clone(),
                        source: &mut firmware,
                        profile,
                        deadline,
                        cancel,
                    },
                    authorize,
                    dispatch,
                    progress,
                );
                (
                    receipt.map(|fact| ActionResult::OpenOcdFlash(Box::new(fact))),
                    result,
                )
            }
        }
    }
}

impl NodePackageManager {
    pub(crate) async fn fixed_firmware_flash(
        &self,
        action: BuiltinAction,
        accepted: &AcceptedCall,
        stamp: Option<GrantStamp>,
    ) -> HostResult<Settlement> {
        let permit = self
            .read_capacity
            .clone()
            .try_acquire_owned()
            .map_err(|_| failure("HOST_BUSY", "packageReadCapacity"))?;
        let context = if action == BuiltinAction::OpenOcdFlash {
            "openOcdFlash"
        } else {
            "usbDfuFlash"
        };
        let invalid = |_| failure("INVALID_ARGUMENT", context);
        let params = serde_json::to_value(&accepted.call.params).map_err(invalid)?;
        let params = if action == BuiltinAction::OpenOcdFlash {
            #[cfg(windows)]
            {
                FlashParams::OpenOcd(serde_json::from_value(params).map_err(invalid)?)
            }
            #[cfg(target_os = "linux")]
            return Err(failure("UNSUPPORTED_CAPABILITY", context));
        } else {
            FlashParams::UsbDfu(serde_json::from_value(params).map_err(invalid)?)
        };
        let (_, length, timeout) = params.firmware();
        let max_length = if action == BuiltinAction::OpenOcdFlash {
            1024 * 1024
        } else {
            32 * 1024 * 1024
        };
        if timeout > 300_000 || !(1..=max_length).contains(&length) {
            return Err(failure("INVALID_ARGUMENT", &format!("{context}Limits")));
        }
        let deadline = Instant::now() + Duration::from_millis(timeout);
        let authority = Arc::new(Authority {
            manager: self.clone(),
            actor: accepted.actor.clone(),
            call: accepted.call.clone(),
            operation_id: accepted.operation.operation_id.clone(),
            stamp,
            params,
            context,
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
                        .unwrap_or_else(|_| Err(failure("STORAGE_UNAVAILABLE", context)));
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
                Err(failure("TOOL_EXIT_UNCONFIRMED", &format!("{context}Owner"))),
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
            .map_err(|_| failure("STORAGE_UNAVAILABLE", context))??;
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
            result: receipt,
            error: result.err(),
        })
    }
}
