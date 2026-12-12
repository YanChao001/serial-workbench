#[cfg(windows)]
use super::serial_tool_recipe::legacy_esptool;
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
use super::serial_tool_recipe::{PreparedSerialTool, SerialRecipeRequest};
use super::*;
use crate::{
    auth::AuthService,
    device::sessions::ReservedToolPort,
    files::FileService,
    node_packages::{
        NodePackageInstaller, NodePackageLimits, NodePackageSources, VerifiedExternalTool,
        VerifiedNodePackageSource,
    },
    storage::Store,
};
use std::time::Instant;

#[derive(Clone)]
struct ToolAuthority {
    store: Store,
    auth: AuthService,
    actor: AuthenticatedActor,
    target: Target,
    instance_epoch: U64,
    params: ToolHandoffParams,
    files: FileService,
}

impl ToolAuthority {
    fn require_current(
        &self,
        expected_source: Option<&VerifiedNodePackageSource>,
        at_launch: bool,
    ) -> HostResult<VerifiedNodePackageSource> {
        self.auth.require_control(&self.actor)?;
        self.auth
            .require(&self.actor, "auth.manage", &self.target)?;
        if let Some(source) = self.params.firmware_source() {
            self.files
                .require_tool_firmware(source, &self.actor, false)?;
        }
        let identity = self.store.identity()?;
        if identity.host_id != self.target.host_id || identity.instance_epoch != self.instance_epoch
        {
            return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
        }
        let snapshot = NodePackageInstaller::read_snapshot(&self.store)?;
        if at_launch && snapshot.revision != self.params.expected_install_revision {
            return Err(HostError::new(
                "REVISION_CONFLICT",
                "The approved tool installation changed before launch",
            ));
        }
        let package = snapshot
            .packages
            .into_iter()
            .find(|package| package.manifest.id == self.params.package_id)
            .filter(|package| {
                package.enabled && package.archive_sha256 == self.params.archive_sha256
            })
            .ok_or_else(tool_permission_denied)?;
        let approved = package.execution_trust.as_ref().is_some_and(|trust| {
            trust.archive_sha256 == package.archive_sha256
                && trust.permissions == package.manifest.permissions
                && trust.verified_source == package.verified_source
                && trust
                    .permissions
                    .external_tools
                    .contains(&self.params.tool_id)
        });
        let source = package
            .verified_source
            .filter(|source| approved && expected_source.is_none_or(|expected| expected == source))
            .ok_or_else(tool_permission_denied)?;
        NodePackageSources::new(self.store.clone()).require_current(&source)?;
        Ok(source)
    }
}

struct PreparedTool {
    authority: ToolAuthority,
    tool: VerifiedExternalTool,
    plan: ToolPlan,
    source: VerifiedNodePackageSource,
    handoff: ReservedToolPort,
    deadline: Instant,
}

enum ToolPlan {
    #[cfg(not(target_os = "macos"))]
    Legacy,
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    Recipe(Box<PreparedSerialTool>),
}

#[derive(Default)]
struct ToolReceipt {
    esptool: Option<EsptoolFlashResult>,
    recipe: Option<SerialToolRecipeResult>,
}

impl ToolReceipt {
    fn write_unverified(&self) -> bool {
        self.esptool
            .as_ref()
            .is_some_and(|receipt| !receipt.write_verified)
            || self
                .recipe
                .as_ref()
                .is_some_and(|receipt| !receipt.write_verified)
    }

    fn record_reopen_failure(&mut self, code: &str) {
        if let Some(error) = self
            .esptool
            .as_mut()
            .map(|receipt| &mut receipt.reopen_error_code)
            .or_else(|| {
                self.recipe
                    .as_mut()
                    .map(|receipt| &mut receipt.reopen_error_code)
            })
        {
            *error = Some(code.into());
        }
    }
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub(super) fn resolve_serial_recipe<'tool>(
    tool: &'tool VerifiedExternalTool,
    handoff: &ToolHandoffParams,
) -> HostResult<SerialRecipeRequest<'tool>> {
    if let Some(params) = &handoff.recipe {
        return SerialRecipeRequest::signed(
            tool,
            &handoff.package_id,
            &handoff.archive_sha256,
            params,
        );
    }
    #[cfg(windows)]
    {
        legacy_esptool::normalize_request(tool, handoff)
    }
    #[cfg(not(windows))]
    {
        Err(invalid())
    }
}

impl ToolPlan {
    fn prepare(
        authority: &ToolAuthority,
        tool: &VerifiedExternalTool,
        #[cfg_attr(
            not(any(windows, target_os = "linux", target_os = "macos")),
            allow(unused_variables)
        )]
        deadline: Instant,
        #[cfg_attr(
            not(any(windows, target_os = "linux", target_os = "macos")),
            allow(unused_variables)
        )]
        cancel: &AtomicBool,
    ) -> HostResult<Self> {
        #[cfg(any(windows, target_os = "linux"))]
        if tool.is_usb_probe_tool() {
            return Err(invalid());
        }
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        if authority.params.recipe.is_some() || cfg!(windows) && authority.params.esptool.is_some()
        {
            VerifiedExternalTool::require_serial_process_owner()?;
            let request = resolve_serial_recipe(tool, &authority.params)?;
            let tool = PreparedSerialTool::prepare(
                request,
                &authority.files,
                &authority.actor,
                authority.store.profile(),
                deadline,
                cancel,
            )?;
            return Ok(Self::Recipe(Box::new(tool)));
        }
        #[cfg(target_os = "macos")]
        {
            Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "macOS serial tools require a signed serial recipe",
            ))
        }
        #[cfg(not(target_os = "macos"))]
        Self::prepare_legacy(authority, tool)
    }

    #[cfg(not(target_os = "macos"))]
    fn prepare_legacy(authority: &ToolAuthority, _tool: &VerifiedExternalTool) -> HostResult<Self> {
        #[cfg(target_os = "linux")]
        if authority.params.esptool.is_none() {
            return Err(invalid());
        }
        if authority.params.esptool.is_none() {
            #[cfg(windows)]
            if !_tool.recipes().is_empty() {
                return Err(invalid());
            }
            return Ok(Self::Legacy);
        }
        Err(HostError::new(
            "UNSUPPORTED_CAPABILITY",
            "esptool support requires Windows x64",
        ))
    }

    fn check_device(&self, _device: &DeviceFingerprint) -> HostResult<()> {
        match self {
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            Self::Recipe(recipe) if !recipe.matches_device(_device) => Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "The device does not match the signed serial tool recipe",
            )),
            _ => Ok(()),
        }
    }

    fn receipt(&self) -> ToolReceipt {
        match self {
            #[cfg(not(target_os = "macos"))]
            Self::Legacy => ToolReceipt::default(),
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            Self::Recipe(tool) => {
                #[cfg(windows)]
                if let Some(esptool) = legacy_esptool::project_receipt(tool) {
                    return ToolReceipt {
                        esptool: Some(esptool),
                        recipe: None,
                    };
                }
                ToolReceipt {
                    esptool: None,
                    recipe: Some(tool.receipt()),
                }
            }
        }
    }

    fn run(
        &mut self,
        tool: &VerifiedExternalTool,
        locator: &str,
        deadline: Instant,
        cancel: &AtomicBool,
        #[cfg_attr(
            not(any(windows, target_os = "linux", target_os = "macos")),
            allow(unused_variables)
        )]
        progress: impl FnMut(u64),
    ) -> HostResult<u32> {
        match self {
            #[cfg(not(target_os = "macos"))]
            Self::Legacy => tool.run(locator, deadline, cancel),
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            Self::Recipe(recipe) => {
                tool.check_locator(locator)?;
                recipe.run(locator, deadline, cancel, progress)
            }
        }
    }
}

impl TransmissionService {
    pub(crate) async fn serial_tool_recipes(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
    ) -> HostResult<SerialToolRecipeList> {
        let device = self.devices.tool_recipe_device(actor, target).await?;
        let store = self.devices.inner.store.clone();
        blocking(move || NodePackageInstaller::list_serial_tool_recipes(&store, device.as_ref()))
            .await
    }

    async fn prepare_tool(
        &self,
        accepted: &AcceptedCall,
        token: &ControlToken,
    ) -> HostResult<PreparedTool> {
        let params: ToolHandoffParams = decode(&accepted.call.params)?;
        let deadline = Instant::now()
            .checked_add(Duration::from_millis(params.timeout_ms.get()))
            .ok_or_else(invalid)?;
        let authority = ToolAuthority {
            store: self.devices.inner.store.clone(),
            auth: self.devices.inner.auth.clone(),
            actor: accepted.actor.clone(),
            target: accepted.call.target.clone(),
            instance_epoch: accepted.call.instance_epoch,
            params,
            files: FileService::new(
                self.devices.inner.store.clone(),
                self.devices.inner.auth.clone(),
                self.devices.inner.identity.clone(),
            ),
        };
        let grant = authority.clone();
        let cancel = token.cancelled.clone();
        let (tool, source, plan) = blocking(move || {
            let source = grant.require_current(None, true)?;
            let installer = NodePackageInstaller::new(grant.store.clone(), grant.store.profile())?;
            let mut limits = NodePackageLimits::default();
            limits.timeout = limits
                .timeout
                .min(deadline.saturating_duration_since(Instant::now()));
            let tool = installer.verify_external_tool(
                &grant.params.package_id,
                grant.params.expected_install_revision,
                &grant.params.archive_sha256,
                &grant.params.tool_id,
                &limits,
                &cancel,
            )?;
            if !tool.path().is_absolute() {
                return Err(HostError::new(
                    "INTEGRITY_FAILED",
                    "The verified tool is outside the resolved installation context",
                ));
            }
            let plan = ToolPlan::prepare(&grant, &tool, deadline, &cancel)?;
            Ok((tool, source, plan))
        })
        .await?;
        let handoff = self
            .devices
            .reserve_native_tool(&accepted.actor, &accepted.call.target)
            .await?;
        tool.check_locator(handoff.initial_locator())?;
        plan.check_device(handoff.fingerprint())?;
        if Instant::now() >= deadline {
            return Err(tool_deadline());
        }
        Ok(PreparedTool {
            authority,
            tool,
            plan,
            source,
            handoff,
            deadline,
        })
    }

    fn acquire_handoff_gate(&self, token: &ControlToken, runtime: &Runtime) -> HostResult<()> {
        // 关闭门禁和新接纳共享 token 锁，门禁可见后不会接纳新的常规设备动作。
        let _tokens = self.tokens.lock().map_err(|_| invalid())?;
        if token.cancelled.load(Ordering::SeqCst) {
            return Err(cancelled());
        }
        runtime
            .closing
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| HostError::new("HOST_BUSY", "Session is already closing"))?;
        token.holds_tool_gate.store(true, Ordering::SeqCst);
        Ok(())
    }

    fn release_handoff_gate(token: &ControlToken, runtime: &Runtime) {
        token.holds_tool_gate.store(false, Ordering::SeqCst);
        Self::release_close_gate(runtime);
    }

    pub(super) async fn tool_handoff(
        &self,
        accepted: &AcceptedCall,
        token: &ControlToken,
        session: &Session,
        runtime: &Runtime,
    ) -> HostResult<Completion> {
        let mut prepared = self.prepare_tool(accepted, token).await?;
        self.acquire_handoff_gate(token, runtime)?;
        if let Err(error) = self.dispatch(accepted, token, session).await {
            Self::release_handoff_gate(token, runtime);
            return Err(error);
        }

        // 一旦发布 Closing，必须等待 owner 真实结算，工具期限不能丢弃关停动作。
        if let Err(error) = self.close_owner(accepted, session).await {
            let still_open = session
                .snapshot()
                .is_ok_and(|snapshot| snapshot.state == SessionState::Open);
            if still_open {
                Self::release_handoff_gate(token, runtime);
            }
            let unknown = !still_open && !session.cleanup_confirmed().unwrap_or(false);
            return Ok(tool_completion(
                None,
                None,
                prepared.plan.receipt(),
                unknown,
                Some(error),
            ));
        }
        let stop = if token.cancelled.load(Ordering::SeqCst) {
            Some(cancelled())
        } else if Instant::now() >= prepared.deadline {
            Some(tool_deadline())
        } else {
            None
        };
        if let Some(error) = stop {
            return Ok(self
                .finish_tool_handoff(
                    accepted,
                    &prepared.handoff,
                    None,
                    prepared.plan.receipt(),
                    Some(error),
                )
                .await);
        }
        let locator = match self
            .devices
            .begin_native_tool(
                &accepted.actor,
                &accepted.call.target,
                &mut prepared.handoff,
            )
            .await
        {
            Ok(locator) => locator,
            Err(error) => {
                return Ok(tool_completion(
                    None,
                    None,
                    prepared.plan.receipt(),
                    false,
                    Some(error),
                ));
            }
        };

        let authority = prepared.authority.clone();
        let source = prepared.source.clone();
        let operation_id = accepted.operation.operation_id.clone();
        let cancel = token.cancelled.clone();
        let work = blocking(move || {
            // 该执行者同时持有实际设备预约与已验证的文件，取消等待不放弃持有责任。
            let result = prepared
                .handoff
                .arm_restart_guard()
                .and_then(|_| {
                    prepared
                        .authority
                        .require_current(Some(&prepared.source), true)
                })
                .and_then(|_| {
                    eprintln!(
                        "external_tool_dispatch operation={} tool={} bytes={} sha256={}",
                        operation_id.as_str(),
                        prepared.authority.params.tool_id.as_str(),
                        prepared.tool.size().get(),
                        prepared.tool.sha256().as_str(),
                    );
                    prepared.plan.run(
                        &prepared.tool,
                        &locator,
                        prepared.deadline,
                        &cancel,
                        |percent| {
                            let _ = prepared.authority.store.record_progress(
                                &operation_id,
                                &Progress {
                                    completed: U64::from(percent),
                                    total: Some(U64::from(100)),
                                    unit: "percent".into(),
                                },
                            );
                        },
                    )
                });
            let release_error = if result
                .as_ref()
                .is_err_and(|error| error.code == "TOOL_EXIT_UNCONFIRMED")
            {
                None
            } else {
                prepared.handoff.confirm_tool_exit().err()
            };
            Ok((
                prepared.handoff,
                prepared.plan.receipt(),
                result,
                release_error,
            ))
        });
        tokio::pin!(work);
        let mut checks = tokio::time::interval(Duration::from_millis(250));
        checks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut authorization_error = None;
        let outcome = loop {
            tokio::select! {
                result = &mut work => break result,
                _ = checks.tick(), if authorization_error.is_none()
                    && !token.cancelled.load(Ordering::SeqCst) => {
                    let authority = authority.clone();
                    let source = source.clone();
                    if let Err(error) = blocking(move || authority.require_current(Some(&source), false)).await {
                        authorization_error = Some(error);
                        token.cancel();
                    }
                }
            }
        };
        let (handoff, mut receipt, outcome, release_error) = match outcome {
            Ok(outcome) => outcome,
            Err(error) => {
                return Ok(tool_completion(
                    None,
                    None,
                    ToolReceipt::default(),
                    true,
                    Some(error),
                ));
            }
        };
        let (code, error) = match outcome {
            Ok(0) if receipt.write_unverified() => (
                Some(0),
                Some(HostError::new(
                    "TOOL_WRITE_UNVERIFIED",
                    "The tool completed without confirming the written data",
                )),
            ),
            Ok(0) => (Some(0), None),
            Ok(code) => (
                Some(code),
                Some(HostError::new(
                    "TOOL_FAILED",
                    "The external tool returned a nonzero exit code",
                )),
            ),
            Err(error) if error.code == "TOOL_EXIT_UNCONFIRMED" => {
                return Ok(tool_completion(None, None, receipt, true, Some(error)));
            }
            Err(error) if error.code == "CANCELLED" => {
                (None, Some(authorization_error.unwrap_or(error)))
            }
            Err(error) => (None, Some(error)),
        };
        if let Some(release_error) = release_error {
            receipt.record_reopen_failure(&release_error.code);
            return Ok(tool_completion(
                code,
                None,
                receipt,
                false,
                error.or(Some(release_error)),
            ));
        }
        Ok(self
            .finish_tool_handoff(accepted, &handoff, code, receipt, error)
            .await)
    }

    async fn finish_tool_handoff(
        &self,
        accepted: &AcceptedCall,
        handoff: &ReservedToolPort,
        code: Option<u32>,
        mut receipt: ToolReceipt,
        mut error: Option<HostError>,
    ) -> Completion {
        let reopened = if self.quiescing.load(Ordering::SeqCst) {
            Err(HostError::new(
                "HOST_CLOSING",
                "Host shutdown is in progress",
            ))
        } else {
            // 工具取消已终结。恢复原持有者仍由当前权限和 Host 的实际关停门禁约束。
            self.devices
                .return_native_tool(
                    &accepted.actor,
                    &accepted.call.target,
                    handoff,
                    self.quiescing.clone(),
                )
                .await
        };
        let reopened = match reopened {
            Ok(opened) => Some(opened),
            Err(failure) => {
                receipt.record_reopen_failure(&failure.code);
                error.get_or_insert(failure);
                None
            }
        };
        tool_completion(code, reopened, receipt, false, error)
    }
}

fn tool_completion(
    exit_code: Option<u32>,
    reopened: Option<OpenResult>,
    receipt: ToolReceipt,
    ownership_unconfirmed: bool,
    error: Option<HostError>,
) -> Completion {
    let state = if ownership_unconfirmed {
        OperationState::Unknown
    } else if let Some(error) = &error {
        if error.code == "CANCELLED" {
            OperationState::Cancelled
        } else {
            OperationState::Failed
        }
    } else {
        OperationState::Succeeded
    };
    Completion {
        state,
        result: ActionResult::ToolHandoff(ToolHandoffResult {
            exit_code,
            reopened,
            ownership_unconfirmed,
            esptool: receipt.esptool,
            recipe: receipt.recipe.map(Box::new),
        }),
        error,
    }
}

fn tool_permission_denied() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "The external tool no longer has current execution trust",
    )
}

pub(super) fn tool_deadline() -> HostError {
    HostError::new(
        "LIMIT_EXCEEDED",
        "The external tool handoff reached its deadline",
    )
}

#[cfg(test)]
mod tests {
    use super::{super::tool_handoff_test_package::SignedHandoffFixture, *};
    use crate::test_support::Profile;
    use serial_workbench_core::{DeviceTransportKind, IdentityEvidence};

    #[test]
    fn signed_serial_recipe_discovery_requires_the_same_process_owner_as_execution() {
        let profile = Profile::isolated("serial-recipe-platform-");
        let store = Store::open(profile.path()).unwrap();
        store.begin_instance().unwrap();
        let resource = if cfg!(windows) {
            "bin/serial-probe.exe"
        } else {
            "bin/serial-probe"
        };
        let fixture = SignedHandoffFixture::install_archive(
            &store,
            profile.path(),
            profile.path().into(),
            resource,
            b"unused signed tool fixture".to_vec(),
            true,
        );
        let params = fixture.params(2_000, None);
        let device = DeviceFingerprint {
            transport: DeviceTransportKind::Serial,
            vid: None,
            pid: None,
            serial_number: Some("signed-tool-test-device".into()),
            topology_path: None,
            evidence: IdentityEvidence::SerialNumber,
        };
        let found = NodePackageInstaller::list_serial_tool_recipes(&store, Some(&device)).unwrap();
        assert_eq!(found.install_revision, params.expected_install_revision);
        if VerifiedExternalTool::require_serial_process_owner().is_ok() {
            let [recipe] = found.recipes.as_slice() else {
                panic!("expected one approved matching recipe");
            };
            assert_eq!(recipe.package_id, params.package_id);
            assert_eq!(recipe.tool_id, params.tool_id);
            assert_eq!(recipe.archive_sha256, params.archive_sha256);
        } else {
            let error = VerifiedExternalTool::require_serial_process_owner().unwrap_err();
            assert_eq!(error.code, "UNSUPPORTED_CAPABILITY");
            assert!(found.recipes.is_empty());
        }
    }
}
