//! 动态动作复用持久接纳与实际派发，工作名额一直跟随真实后台与结果提交。
use super::node_queries::QueryAuthority;
use super::protocol_file_task::ProtocolFileAccess;
use super::sequence_credentials::{
    BINDING_DIGEST, SequenceCredentialSelection, SequenceCredentials, confirmation_required,
    is_credential_definition,
};
use super::*;
use crate::{
    capture::node_export::NodeCaptureExport,
    node_backend::RegisteredHandler,
    node_packages::TRUSTED_SCRIPT_ACTION,
    storage::{PluginAdmission, PluginOperation},
    transmission::FileProtocolCheckpoint,
};
use serial_workbench_core::{
    MDF4_SIGNATURE, NODE_CAPTURE_EXPORT_KEY, NODE_CSV_RESULT_MAX_BYTES, NODE_FILE_RESULT_KEY,
    NODE_MDF4_RESULT_MAX_BYTES, NODE_PNG_RESULT_MAX_BYTES, PNG_SIGNATURE, SchemaValue,
};

#[path = "node_actions/http_push.rs"]
pub(super) mod http_push;

pub(super) struct ActionAuthority {
    host: Host,
    operation: Id,
    root: Id,
    authority: ExtensionAuthority,
    cached: Mutex<(OperationState, tokio::sync::watch::Receiver<()>)>,
}
enum ExtensionRequest {
    Existing(Box<Operation>),
    New(Box<PreparedExtension>),
    Dormant,
}
#[derive(Clone)]
enum ExtensionSources {
    Standard,
    Browser(Box<super::browser_file::BrowserUploadAdmission>),
    Credentials(Arc<SequenceCredentialSelection>),
}
struct ExtensionAuthority {
    caller: Arc<QueryAuthority>,
    file_protocol: Option<FileProtocolCheckpoint>,
    file_protocol_order: u64,
    protocol_file: Option<Arc<ProtocolFileAccess>>,
    capture_export: Option<Arc<NodeCaptureExport>>,
}
enum ExtensionOutput {
    Result { bytes: Vec<u8>, script_failed: bool },
    CaptureExport(Arc<ActionAuthority>),
}
struct PreparedExtension {
    call: Call,
    binding: Arc<RegisteredHandler>,
    authority: ExtensionAuthority,
    plugin: PluginOperation,
    browser_file: Option<super::browser_file::BrowserSequenceAdmission>,
    credentials: Option<Arc<SequenceCredentials>>,
}
fn request_conflict() -> HostError {
    HostError::new(
        "REQUEST_CONFLICT",
        "Request identity is already bound to another intent",
    )
}
impl ActionAuthority {
    pub(super) fn protocol_file(&self) -> Option<Arc<ProtocolFileAccess>> {
        self.authority.protocol_file.clone()
    }

    pub(super) fn http_push(&self) -> Option<Arc<http_push::Authenticated>> {
        self.authority
            .caller
            .http_receiver
            .as_ref()?
            .authenticated
            .clone()
    }

    pub(super) fn capture_export(&self) -> Option<Arc<NodeCaptureExport>> {
        self.authority.capture_export.clone()
    }

    pub(super) fn file_protocol_order(&self) -> u64 {
        self.authority.file_protocol_order
    }

    fn new(host: Host, operation: Id, root: Id, authority: ExtensionAuthority) -> HostResult<Self> {
        let mut changes = host.inner.store.subscribe_operation_state_changes();
        changes.borrow_and_update();
        let state = host.inner.store.operation_state(&operation)?;
        Ok(Self {
            host,
            operation,
            root,
            authority,
            cached: Mutex::new((state, changes)),
        })
    }
    pub(super) fn check(&self) -> HostResult<()> {
        self.authority.caller.check()?;
        if let Some(file) = &self.authority.protocol_file {
            file.check()?;
        }
        if let Some(export) = &self.authority.capture_export {
            export.check()?;
        }
        if let Some(checkpoint) = &self.authority.file_protocol {
            checkpoint.check_task(&self.root)?;
        }
        let mut cached = self.cached.lock().map_err(|_| busy())?;
        if cached.1.has_changed().unwrap_or(true) {
            cached.1.borrow_and_update();
            cached.0 = self.host.inner.store.operation_state(&self.operation)?;
        }
        match cached.0 {
            OperationState::Queued | OperationState::Running => Ok(()),
            OperationState::CancelRequested | OperationState::Cancelled => Err(HostError::new(
                "CANCELLED",
                "Operation cancellation requested",
            )),
            _ => Err(HostError::new(
                "OPERATION_NOT_RUNNING",
                "Operation is not running",
            )),
        }
    }
}
impl Host {
    fn replay_extension_call(
        &self,
        actor: &AuthenticatedActor,
        raw: &Call,
    ) -> HostResult<Option<Operation>> {
        self.extension_identity(actor, &call_query(raw))?;
        let selector = if let Some(task) = actor.task() {
            let child = task.child()?;
            OperationGetParams::ByChild {
                parent_operation_id: child.parent_operation_id.clone(),
                child_key: child.child_key,
            }
        } else {
            OperationGetParams::ByRequest {
                actor_id: raw.actor_id.clone(),
                request_id: raw.request_id.clone(),
                request_context: raw.request_context.clone(),
            }
        };
        let previous = match self.inner.store.get_selected(actor, &selector) {
            Ok(operation) => operation,
            Err(error) if error.code == "NOT_FOUND" => return Ok(None),
            Err(error) => return Err(error),
        };
        if previous.owner.kind != OwnerKind::Plugin || previous.action_id != raw.action_id {
            return Err(request_conflict());
        }
        let saved = self.inner.store.plugin_operation(&previous.operation_id)?;
        if previous.action_id.as_str() == crate::node_packages::CONNECTION_SEQUENCE_ACTION
            && !crate::node_packages::is_product_connection_sequence(&previous)
        {
            return Err(request_conflict());
        }
        let (_, retained_params) = self
            .inner
            .store
            .retained_operation(&previous.operation_id)?;
        // 已接纳参数的有界形状约束比较；相同输入无需在全局压力下重新编译。
        // 缺失默认值或不同输入仍按原保存schema规范化，再核对完整摘要。
        let params = match retained_params {
            Some(params) if params == raw.params => params,
            _ => crate::node_backend::normalize_saved_parameters(&saved.spec, &raw.params)
                .map_err(|error| {
                    if error.code == "INVALID_ARGUMENT" {
                        request_conflict()
                    } else {
                        error
                    }
                })?,
        };
        let mut normalized = raw.clone();
        normalized.params = params;
        self.inner
            .store
            .lookup_call(actor, &normalized, &canonical_digest(&normalized)?)?
            .map(Some)
            .ok_or_else(|| {
                HostError::new(
                    "RESULT_EXPIRED",
                    "Retained operation evidence is no longer available",
                )
            })
    }
    fn prepare_extension_call(
        &self,
        actor: &AuthenticatedActor,
        mut call: Call,
        sources: ExtensionSources,
    ) -> HostResult<PreparedExtension> {
        let binding = self.inner.registry.runtime.resolve(&call.action_id)?;
        if call.action_id.as_str() == crate::node_packages::CONNECTION_SEQUENCE_ACTION
            && !crate::node_packages::is_current_automation_archive(
                binding.package(),
                binding.archive_sha256(),
            )
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Connection sequence requires the current signed product package",
            ));
        }
        if call.action_id.as_str() == TRUSTED_SCRIPT_ACTION
            && !crate::node_packages::is_current_automation_archive(
                binding.package(),
                binding.archive_sha256(),
            )
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "User scripts require the current signed automation package",
            ));
        }
        if binding.spec().kind != ActionKind::Action {
            return Err(invalid());
        }
        let mut caller = QueryAuthority::new(
            self.clone(),
            actor.clone(),
            call.target.clone(),
            binding.clone(),
        )?;
        call.params = binding.normalize_parameters(&call.params)?;
        binding.validate_call(&call)?;
        caller.bind_http_receiver(&call.params)?;
        let caller = Arc::new(caller);
        let file_protocol = (call.target.kind.as_str() == "session"
            && (binding
                .spec()
                .permissions
                .iter()
                .any(|permission| permission == "device.modify")
                || binding.host_api().iter().any(|scope| {
                    scope
                        .target_kinds
                        .iter()
                        .any(|kind| kind.as_str() == "session")
                        && scope
                            .permissions
                            .iter()
                            .any(|permission| permission == "device.modify")
                })))
        .then(|| self.inner.sessions.capture_file_protocol_task(&call.target))
        .transpose()?;
        let authority = ExtensionAuthority {
            caller,
            file_protocol,
            file_protocol_order: actor.task().map_or_else(
                || self.inner.sessions.next_file_protocol_order(),
                |task| task.file_protocol_order,
            ),
            protocol_file: ProtocolFileAccess::prepare(self, actor, &call, &binding)?,
            capture_export: binding
                .spec()
                .output_schema
                .contains_key(NODE_CAPTURE_EXPORT_KEY)
                .then(|| {
                    NodeCaptureExport::bind(
                        self.inner.files.clone(),
                        self.inner.auth.clone(),
                        actor,
                        &call,
                        crate::capture::node_export::staging_root(self.inner.store.profile()),
                    )
                })
                .transpose()?
                .map(Arc::new),
        };
        if crate::node_packages::is_uart_waveform_action(call.action_id.as_str()) {
            self.validate_uart_waveform_source(actor, &call)?;
        }
        let browser_file = if call.action_id.as_str() == super::task_children::FILE_SEQUENCE_ACTION
        {
            let files = super::task_children::sequence_file_bindings(&call, &binding)?;
            if let ExtensionSources::Browser(upload) = &sources {
                Some(upload.clone().prepare_sequence(&call.params, files)?)
            } else {
                for source in files {
                    self.inner.files.require_reference(
                        &source.source_ref,
                        actor,
                        "content.read",
                    )?;
                }
                None
            }
        } else {
            None
        };
        let credentials = if let ExtensionSources::Credentials(selection) = sources {
            if !crate::node_packages::is_current_automation_archive(
                binding.package(),
                binding.archive_sha256(),
            ) {
                return Err(confirmation_required());
            }
            authority.caller.check()?;
            Some(Arc::new(selection.resolve(self, &call)?))
        } else {
            None
        };
        if call.action_id.as_str() == TRUSTED_SCRIPT_ACTION {
            Self::validate_script_source(&call)?;
            self.validate_script_target(&call)?;
        }
        if call.action_id.as_str() == "swb.builtin.automation.loopback" {
            self.validate_loopback_target(&call)?;
        }
        if let Some(selection) = &call.workspace_startup {
            let reference = &selection.reference;
            if binding.package() != &reference.package_id
                || binding.version() != reference.version.as_str()
                || binding.archive_sha256() != &reference.archive_sha256
            {
                return Err(super::workspace_configuration_api::startup_dependency_unavailable());
            }
        }
        binding.current()?;
        call.reveal_target = binding.spec().reveal_target.clone();
        if serde_json::to_vec(&call).map_err(|_| invalid())?.len()
            > serial_workbench_ipc::frame::MAX_FRAME_BYTES
        {
            return Err(HostError::new(
                "LIMIT_EXCEEDED",
                "Normalized action exceeds the control frame budget",
            ));
        }
        let plugin = PluginOperation {
            format_version: "0.1".into(),
            package: binding.package().clone(),
            version: NodePackageVersion::try_from(binding.version())?,
            archive_sha256: binding.archive_sha256().clone(),
            instance_id: binding.instance_id().clone(),
            host_api: binding.host_api().to_vec(),
            spec: binding.spec().clone(),
        };
        Ok(PreparedExtension {
            call,
            binding,
            authority,
            plugin,
            browser_file,
            credentials,
        })
    }

    fn validate_uart_waveform_source(
        &self,
        actor: &AuthenticatedActor,
        call: &Call,
    ) -> HostResult<()> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use sha2::{Digest as _, Sha256};

        let source = crate::node_packages::uart_waveform_source(&call.params)?;
        if call.target.kind.as_str() == "host" && source.is_none() {
            return Ok(());
        }
        let source = source.ok_or_else(invalid)?;
        if source.host_id != call.target.host_id
            || source.id != call.target.id
            || source.kind != call.target.kind
        {
            return Err(invalid());
        }
        let metadata = self.inner.files.metadata(&source, actor)?;
        let Some(JsonValue::String(encoded)) = call.params.get("captureBase64") else {
            return Err(invalid());
        };
        let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
        if metadata.purpose != FilePurpose::ReadFile
            || metadata.file_ref != source
            || bytes.len() as u64 != metadata.length.get()
            || format!("{:x}", Sha256::digest(&bytes)) != metadata.fingerprint.as_str()
        {
            return Err(HostError::new(
                "REVISION_CONFLICT",
                "Waveform input no longer matches its source file",
            ));
        }
        Ok(())
    }
    fn validate_script_target(&self, call: &Call) -> HostResult<()> {
        let session = self.inner.devices.session(&call.target)?.snapshot()?;
        if session.state != SessionState::Open
            || session.read_only
            || session.tx_gate != TxGate::Ready
        {
            return Err(HostError::new(
                "SCRIPT_TARGET_UNAVAILABLE",
                "Script execution requires a writable open session",
            ));
        }
        for (name, revision) in [
            ("sessionRevision", session.revision),
            ("configurationRevision", session.configuration_revision),
        ] {
            if call.params.get(name) != Some(&JsonValue::String(revision.get().to_string())) {
                return Err(HostError::new(
                    "REVISION_CONFLICT",
                    "Script session configuration changed",
                ));
            }
        }
        Ok(())
    }

    fn validate_script_source(call: &Call) -> HostResult<()> {
        use sha2::{Digest as _, Sha256};

        let setting = |key: &str| match call.params.get(key) {
            Some(JsonValue::String(value)) => Ok(value.as_str()),
            _ => Err(invalid()),
        };
        let language = setting("language")?;
        let source = setting("source")?;
        if !matches!(language, "js" | "ts") || source.trim().is_empty() || source.len() > 64 * 1024
        {
            return Err(HostError::new(
                "INVALID_SCRIPT_SOURCE",
                "Script source must be nonempty JS or TS within the source budget",
            ));
        }
        let mut digest = Sha256::new();
        digest.update(b"serial-workbench-script-v1\0");
        digest.update(language.as_bytes());
        digest.update(b"\0");
        digest.update(source.as_bytes());
        if setting("sourceSha256")? != format!("{:x}", digest.finalize()) {
            return Err(HostError::new(
                "SCRIPT_SOURCE_CHANGED",
                "Script source differs from the confirmed snapshot",
            ));
        }
        Ok(())
    }

    fn validate_loopback_target(&self, call: &Call) -> HostResult<()> {
        let session = self.inner.devices.session(&call.target)?.snapshot()?;
        if session.state != SessionState::Open
            || session.read_only
            || session.tx_gate != TxGate::Ready
        {
            return Err(HostError::new(
                "LOOPBACK_TARGET_UNAVAILABLE",
                "Loopback requires a writable open session",
            ));
        }
        for (name, value) in [
            ("sessionRevision", session.revision),
            ("configurationRevision", session.configuration_revision),
        ] {
            if call.params.get(name) != Some(&JsonValue::String(value.get().to_string())) {
                return Err(HostError::new(
                    "REVISION_CONFLICT",
                    "Loopback session configuration changed",
                ));
            }
        }
        let device = self
            .inner
            .device_runtime
            .as_ref()
            .ok_or_else(|| {
                HostError::new(
                    "LOOPBACK_TARGET_UNAVAILABLE",
                    "The Host device directory is unavailable",
                )
            })?
            .descriptor(&session.device_id)?;
        let wired = call.params.get("wired") == Some(&JsonValue::Bool(true));
        let source = match device.fingerprint.transport {
            DeviceTransportKind::Virtual
                if device.device_id.as_str() == "virtual:echo" && !wired =>
            {
                "virtual_echo"
            }
            DeviceTransportKind::Serial if wired => "serial_loopback",
            _ => {
                return Err(HostError::new(
                    "LOOPBACK_TARGET_UNAVAILABLE",
                    "Select Virtual Echo or confirm TX/RX wiring on a native serial port",
                ));
            }
        };
        if call.params.get("source") != Some(&JsonValue::String(source.into())) {
            return Err(HostError::new(
                "LOOPBACK_TARGET_UNAVAILABLE",
                "The supplied loopback source does not match the session",
            ));
        }
        Ok(())
    }
    fn prepare_extension_request(
        &self,
        caller: &AuthenticatedActor,
        call: Call,
        sources: ExtensionSources,
    ) -> HostResult<ExtensionRequest> {
        self.extension_identity(caller, &call_query(&call))?;
        if call.action_id.as_str() == super::task_children::FILE_SEQUENCE_ACTION
            && !matches!(&sources, ExtensionSources::Credentials(_))
            && (call.params.contains_key(BINDING_DIGEST) || is_credential_definition(&call.params))
        {
            return Err(confirmation_required());
        }
        if let Some(existing) = self.replay_extension_call(caller, &call)? {
            return Ok(ExtensionRequest::Existing(Box::new(existing)));
        }
        #[cfg(test)]
        self.inner.node_test_gates.action_lookup_missing.arrive();
        let prepared = self
            .check_workspace_startup(caller, &call)
            .and_then(|()| self.prepare_extension_call(caller, call.clone(), sources));
        match prepared {
            Ok(prepared) => Ok(ExtensionRequest::New(Box::new(prepared))),
            Err(error) => match self.replay_extension_call(caller, &call)? {
                Some(existing) => Ok(ExtensionRequest::Existing(Box::new(existing))),
                None if error.code == "UNSUPPORTED_CAPABILITY" => Ok(ExtensionRequest::Dormant),
                None => Err(error),
            },
        }
    }
    pub(super) async fn invoke_extension(
        &self,
        actor: &AuthenticatedActor,
        call: Call,
    ) -> HostResult<Operation> {
        if call.action_id.as_str() == TRUSTED_SCRIPT_ACTION {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "User scripts require explicit local operator confirmation",
            ));
        }
        self.invoke_admitted_extension(actor, call, ExtensionSources::Standard)
            .await
    }

    pub(super) async fn invoke_browser_sequence(
        &self,
        actor: &AuthenticatedActor,
        call: Call,
        browser_file: super::browser_file::BrowserUploadAdmission,
    ) -> HostResult<Operation> {
        if call.action_id.as_str() != super::task_children::FILE_SEQUENCE_ACTION
            || call.workspace_startup.is_some()
            || call.execution_mode != Some(ExecutionMode::Independent)
        {
            return Err(invalid());
        }
        self.invoke_admitted_extension(
            actor,
            call,
            ExtensionSources::Browser(Box::new(browser_file)),
        )
        .await
    }

    pub(super) async fn invoke_confirmed_script(
        &self,
        operator: &AuthenticatedActor,
        params: ConfirmedScriptInvocation,
    ) -> HostResult<Operation> {
        let ConfirmedScriptInvocation { client_id, call } = params;
        if call.action_id.as_str() != TRUSTED_SCRIPT_ACTION || call.workspace_startup.is_some() {
            return Err(invalid());
        }
        let actor =
            self.inner
                .auth
                .restore_for_operator(operator, client_id, call.actor_id.clone())?;
        self.invoke_admitted_extension(&actor, *call, ExtensionSources::Standard)
            .await
    }

    pub(super) async fn invoke_confirmed_credential_sequence(
        &self,
        operator: &AuthenticatedActor,
        params: ConfirmedCredentialSequence,
    ) -> HostResult<Operation> {
        let ConfirmedCredentialSequence {
            client_id,
            mut call,
            configuration_revision,
            credentials,
        } = params;
        let auth = self.inner.auth.clone();
        let operator = operator.clone();
        let actor_id = call.actor_id.clone();
        let actor =
            blocking(move || auth.restore_for_operator(&operator, client_id, actor_id)).await?;
        let selection =
            SequenceCredentialSelection::bind(&mut call, configuration_revision, credentials)?;
        self.invoke_admitted_extension(
            &actor,
            *call,
            ExtensionSources::Credentials(Arc::new(selection)),
        )
        .await
    }

    async fn invoke_admitted_extension(
        &self,
        actor: &AuthenticatedActor,
        call: Call,
        sources: ExtensionSources,
    ) -> HostResult<Operation> {
        let host = self.clone();
        let caller = actor.clone();
        let raw_call = call.clone();
        let initial_sources = sources.clone();
        let mut prepared =
            blocking(move || host.prepare_extension_request(&caller, call, initial_sources))
                .await?;
        let mut activation_permit = None;
        if matches!(prepared, ExtensionRequest::Dormant) {
            // 懒激活等待也占同一个Host名额，重放仍在此前返回，不占backend执行名额。
            let permit = self
                .inner
                .capacity
                .clone()
                .try_acquire_owned()
                .map_err(|_| busy())?;
            let permit = Arc::new(permit);
            let activation = self
                .ensure_extension_active(
                    actor,
                    &call_query(&raw_call),
                    ActionKind::Action,
                    raw_call
                        .workspace_startup
                        .as_ref()
                        .map(|selection| &selection.reference),
                    permit.clone(),
                )
                .await;
            let host = self.clone();
            let caller = actor.clone();
            let call = raw_call.clone();
            let preparation_budget = permit.clone();
            prepared = blocking(move || {
                let _budget = preparation_budget;
                match activation {
                    Ok(()) => host.prepare_extension_request(&caller, call, sources),
                    Err(error) => host
                        .replay_extension_call(&caller, &call)?
                        .map(|operation| ExtensionRequest::Existing(Box::new(operation)))
                        .ok_or(error),
                }
            })
            .await?;
            activation_permit = Some(permit);
        }
        let prepared = match prepared {
            ExtensionRequest::Existing(existing) => {
                let (operation, _) = self
                    .inspect_operation(
                        actor,
                        &raw_call.target,
                        OperationGetParams::ById {
                            operation_id: existing.operation_id,
                            request_context: None,
                        },
                        false,
                    )
                    .await?;
                return Ok(operation);
            }
            ExtensionRequest::New(prepared) => *prepared,
            ExtensionRequest::Dormant => {
                return Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "Contribution is not registered",
                ));
            }
        };
        let PreparedExtension {
            call,
            binding,
            authority,
            plugin,
            browser_file,
            credentials,
        } = prepared;
        let backend_permit = binding.reserve_action()?;
        let permit = match activation_permit {
            Some(permit) => permit,
            None => Arc::new(
                self.inner
                    .capacity
                    .clone()
                    .try_acquire_owned()
                    .map_err(|_| busy())?,
            ),
        };
        let (sent, receive) = oneshot::channel();
        let host = self.clone();
        let actor = actor.clone();
        {
            let mut jobs = self.inner.jobs.lock().map_err(|_| busy())?;
            if jobs.closing {
                return Err(HostError::new("HOST_CLOSING", "Host is closing"));
            }
            jobs.handles.retain(|job| !job.handle.is_finished());
            let operation_id = Arc::new(Mutex::new(None));
            let accepted_slot = operation_id.clone();
            actor.mark_admission_queued();
            let handle = tokio::spawn(async move {
                let _permit = permit;
                let store = host.inner.store.clone();
                let accept_actor = actor.clone();
                let accept_call = call.clone();
                let check = authority.caller.clone();
                let active = binding.clone();
                let replay_host = host.clone();
                let original = raw_call;
                let confirmed = credentials.clone();
                #[cfg(test)]
                let gates = host.inner.node_test_gates.clone();
                let accepted = blocking(move || {
                    let attempt = (|| {
                        let auth = &replay_host.inner.auth;
                        let stamp = if accept_call.workspace_startup.is_some()
                            || confirmed.is_some()
                            || crate::capture::replay::is_replay_session_id(&accept_call.target.id)
                            || crate::node_packages::is_protocol_learning_action(
                                accept_call.action_id.as_str(),
                            ) {
                            auth.capture_grants(&accept_actor)?
                        } else {
                            None
                        };
                        let source = check.checked_source()?;
                        active.current()?;
                        let startup_revisions = if accept_call.workspace_startup.is_some() {
                            let revisions = replay_host
                                .inner
                                .node_packages
                                .workspace_script_admission_revisions()?;
                            replay_host.check_workspace_startup(&accept_actor, &accept_call)?;
                            Some(revisions)
                        } else {
                            None
                        };
                        #[cfg(test)]
                        gates.action_before_accept.arrive();
                        if let Some(credentials) = confirmed {
                            credentials.validate(&replay_host, &accept_call)?;
                            check.check()?;
                        }
                        let digest = canonical_digest(&accept_call)?;
                        if let Some(browser_file) = browser_file {
                            return browser_file.accept(
                                &replay_host,
                                &accept_call,
                                &digest,
                                &plugin,
                            );
                        }
                        let commit = || {
                            store.accept_plugin(
                                &accept_actor,
                                &accept_call,
                                &digest,
                                &plugin,
                                PluginAdmission {
                                    source,
                                    startup_revisions,
                                },
                            )
                        };
                        let acceptance = match stamp {
                            Some(stamp) => auth.commit_grant_stamp(&stamp, commit),
                            None => commit(),
                        }?;
                        Ok((acceptance, None))
                    })();
                    let acceptance = match attempt {
                        Ok((Acceptance::New(operation), upload)) => {
                            (Acceptance::New(operation), upload)
                        }
                        other => {
                            match replay_host.replay_extension_call(&accept_actor, &original)? {
                                Some(operation) => (Acceptance::Existing(operation), None),
                                None => other?,
                            }
                        }
                    };
                    let operation = match &acceptance.0 {
                        Acceptance::New(operation) | Acceptance::Existing(operation) => operation,
                    };
                    *accepted_slot.lock().map_err(|_| busy())? =
                        Some(operation.operation_id.clone());
                    Ok(acceptance)
                })
                .await;
                match accepted {
                    Err(error) => {
                        let _ = sent.send(Err(error));
                    }
                    Ok((Acceptance::Existing(operation), _)) => {
                        let replay = host
                            .inspect_operation(
                                &actor,
                                &call.target,
                                OperationGetParams::ById {
                                    operation_id: operation.operation_id,
                                    request_context: None,
                                },
                                false,
                            )
                            .await
                            .map(|(operation, _)| operation);
                        let _ = sent.send(replay);
                    }
                    Ok((Acceptance::New(operation), upload)) => {
                        host.observe_mcp_operation(&actor, &operation).await;
                        let _ = sent.send(Ok(operation.clone()));
                        let mut call = call;
                        call.request_id = operation.request_id.clone();
                        host.execute_extension(
                            AcceptedCall {
                                actor,
                                call,
                                operation,
                            },
                            binding,
                            authority,
                            backend_permit,
                            upload,
                            credentials,
                        )
                        .await;
                    }
                }
            });
            jobs.handles.push(OwnedJob {
                handle,
                operation_id,
            });
        }
        receive.await.map_err(|_| busy())?
    }
    async fn execute_extension(
        &self,
        accepted: AcceptedCall,
        binding: Arc<RegisteredHandler>,
        authority: ExtensionAuthority,
        permit: tokio::sync::OwnedSemaphorePermit,
        browser_file: Option<super::browser_file::BrowserSequence>,
        credentials: Option<Arc<SequenceCredentials>>,
    ) {
        let host = self.clone();
        let operation_id = accepted.operation.operation_id.clone();
        let id = operation_id.clone();
        let runtime = tokio::runtime::Handle::current();
        let script_action = accepted.call.action_id.as_str() == TRUSTED_SCRIPT_ACTION;
        let protocol_file = authority.protocol_file.clone();
        let output = blocking(move || {
            let authority = Arc::new(ActionAuthority::new(
                host.clone(),
                id.clone(),
                accepted.operation.root_operation_id.clone(),
                authority,
            )?);
            authority.check()?;
            let capture_export = authority.capture_export();
            if let Some(export) = &capture_export {
                export.prepare()?;
            }
            if accepted.actor.mcp_client_id().is_none() {
                host.activity_with_reveal(
                    &accepted.actor,
                    &call_query(&accepted.call),
                    binding.spec().reveal_target.clone(),
                )?;
            }
            let check = authority.clone();
            let dispatch = authority.clone();
            let dispatcher = host.clone();
            let active = binding.clone();
            let dispatch_call = AcceptedCall {
                actor: accepted.actor.clone(),
                call: accepted.call.clone(),
                operation: accepted.operation.clone(),
            };
            let _task = host.task_lease(&id);
            let observation_store = host.inner.store.clone();
            let observation_id = id.clone();
            let observation_instance = binding.instance_id().clone();
            let observation_epoch = accepted.call.instance_epoch;
            let mut invocation = accepted.call;
            invocation.workspace_startup = None;
            let value = binding.invoke_reserved(
                invocation,
                permit,
                move || check.check(),
                move || {
                    dispatch.check()?;
                    if dispatch_call.call.action_id.as_str() == TRUSTED_SCRIPT_ACTION {
                        dispatcher.validate_script_target(&dispatch_call.call)?;
                    }
                    if let Some(credentials) = &credentials {
                        credentials.validate(&dispatcher, &dispatch_call.call)?;
                    }
                    dispatcher
                        .dispatch_extension_task(
                            &dispatch_call,
                            active.clone(),
                            dispatch.clone(),
                            runtime.clone(),
                            browser_file.clone(),
                            credentials.clone(),
                        )
                        .map(Some)
                },
                Arc::new(move |observation| {
                    observation_store
                        .record_plugin_observation(
                            &observation_id,
                            &observation_instance,
                            observation_epoch,
                            observation.progress.clone(),
                            observation.worker_observation.clone(),
                        )
                        .map(|_| ())
                }),
            )?;
            if capture_export.is_some() {
                if value.as_bool() != Some(true) {
                    return Err(HostError::new(
                        "NODE_OUTPUT_INVALID",
                        "Capture exporter did not finish",
                    ));
                }
                return Ok(ExtensionOutput::CaptureExport(authority));
            }
            if let Some(format) = binding.spec().output_schema.get(NODE_FILE_RESULT_KEY) {
                use base64::{Engine as _, engine::general_purpose::STANDARD};
                return value
                    .as_str()
                    .and_then(|encoded| STANDARD.decode(encoded).ok())
                    .filter(|bytes| !bytes.is_empty())
                    .filter(|bytes| match format {
                        SchemaValue::String(mime) if mime == "text/csv" => {
                            bytes.len() <= NODE_CSV_RESULT_MAX_BYTES
                                && std::str::from_utf8(bytes).is_ok()
                        }
                        SchemaValue::String(mime) if mime == "image/png" => {
                            bytes.len() <= NODE_PNG_RESULT_MAX_BYTES
                                && bytes.starts_with(PNG_SIGNATURE)
                        }
                        SchemaValue::String(mime) if mime == "application/x-asam-mdf" => {
                            bytes.len() >= 64
                                && bytes.len() <= NODE_MDF4_RESULT_MAX_BYTES
                                && bytes.starts_with(MDF4_SIGNATURE)
                                && bytes[8..10] == *b"4."
                        }
                        _ => true,
                    })
                    .map(|bytes| ExtensionOutput::Result {
                        bytes,
                        script_failed: false,
                    })
                    .ok_or_else(|| {
                        HostError::new(
                            "NODE_OUTPUT_INVALID",
                            "Invalid base64 artifact or file contents",
                        )
                    });
            }
            let script_failed = script_action
                && value.get("kind").and_then(serde_json::Value::as_str) == Some("failed");
            serde_json::to_vec(&value)
                .map(|bytes| ExtensionOutput::Result {
                    bytes,
                    script_failed,
                })
                .map_err(|_| HostError::new("NODE_OUTPUT_INVALID", "Cannot encode plugin result"))
        })
        .await;
        if let Some(file) = protocol_file {
            file.retire().await;
        }
        let child_outcome = self.wait_task_children(&operation_id).await;
        let store = self.inner.store.clone();
        let _ = blocking(move || {
            let prepared = output.and_then(|output| match output {
                ExtensionOutput::Result {
                    bytes,
                    script_failed,
                } => Ok({
                    match store.record_plugin_result(&operation_id, &bytes) {
                        Ok(result) => Settlement {
                            state: if script_failed {
                                OperationState::Failed
                            } else {
                                OperationState::Succeeded
                            },
                            result: Some(result),
                            error: script_failed.then(|| {
                                HostError::new("SCRIPT_EXECUTION_FAILED", "Script execution failed")
                            }),
                        },
                        Err(error) => Settlement {
                            state: OperationState::Unknown,
                            result: None,
                            error: Some(error),
                        },
                    }
                }),
                ExtensionOutput::CaptureExport(authority) => {
                    if child_outcome {
                        return Err(HostError::new(
                            "CHILD_OUTCOME_UNKNOWN",
                            "A child effect could not be confirmed",
                        ));
                    }
                    let export = authority.capture_export().ok_or_else(invalid)?;
                    let result_ref = export.publish(&operation_id, || authority.check())?;
                    Ok(Settlement {
                        state: OperationState::Succeeded,
                        result: Some(ActionResult::Reference(ResultReference { result_ref })),
                        error: None,
                    })
                }
            });
            let mut outcome = match prepared {
                Ok(outcome) => outcome,
                Err(error) => {
                    let state = store.operation_state(&operation_id)?;
                    if state.is_terminal() {
                        return Ok(());
                    }
                    let terminal = if matches!(state, OperationState::Queued) {
                        if error.code == "CANCELLED" {
                            OperationState::Cancelled
                        } else {
                            OperationState::Interrupted
                        }
                    } else if error.code == "CANCELLED" && state == OperationState::CancelRequested
                    {
                        OperationState::Cancelled
                    } else if [
                        "CANCELLED",
                        "NODE_BACKEND_INTERRUPTED",
                        "NODE_OWNER_EXIT_UNCONFIRMED",
                    ]
                    .contains(&error.code.as_str())
                    {
                        OperationState::Unknown
                    } else if [
                        "PERMISSION_DENIED",
                        "HOST_CLOSING",
                        "CATALOG_CHANGED",
                        "NODE_WORKER_INTERRUPTED",
                    ]
                    .contains(&error.code.as_str())
                    {
                        OperationState::Interrupted
                    } else {
                        OperationState::Failed
                    };
                    Settlement {
                        state: terminal,
                        result: None,
                        error: Some(error),
                    }
                }
            };
            if child_outcome {
                outcome.state = OperationState::Unknown;
                outcome.error = Some(HostError::new(
                    "CHILD_OUTCOME_UNKNOWN",
                    "A child effect could not be confirmed",
                ));
            }
            store.settle(&operation_id, outcome).map(|_| ())
        })
        .await;
    }
}

#[cfg(test)]
#[path = "node_actions/native_tests.rs"]
mod native_tests;

#[cfg(test)]
#[path = "node_actions/trusted_script_tests.rs"]
mod trusted_script_tests;

#[cfg(test)]
#[path = "node_actions/task_lifetime_tests.rs"]
mod task_lifetime_tests;

#[cfg(test)]
#[path = "node_actions/restart_tests.rs"]
mod restart_tests;

#[cfg(test)]
#[path = "node_actions/upgrade_tests.rs"]
mod upgrade_tests;

#[cfg(test)]
#[path = "node_actions/lifecycle_tests.rs"]
mod lifecycle_tests;

#[cfg(test)]
#[path = "node_actions/lifecycle_commit_tests.rs"]
mod lifecycle_commit_tests;
