//! Retained operation inspection follows current resource rights with a limited owner-only view for connection receipts.
use super::*;

impl Host {
    pub(super) async fn inspect_operation(
        &self,
        actor: &AuthenticatedActor,
        request_target: &Target,
        selector: OperationGetParams,
        include_input: bool,
    ) -> HostResult<(Operation, OperationInput)> {
        let store = self.inner.store.clone();
        let auth = self.inner.auth.clone();
        let reader = actor.clone();
        let (mut operation, params, source, stamp) = blocking(move || {
            let stamp = auth.capture_grants(&reader)?;
            let record = match &selector {
                OperationGetParams::ById { operation_id, .. } => {
                    match store.retained_operation(operation_id) {
                        Err(error) if error.code == "NOT_FOUND" => {
                            // Preserve request-context validation for missing IDs.
                            store.get_selected(&reader, &selector)?;
                            return Err(error);
                        }
                        result => result?,
                    }
                }
                _ => {
                    let selected = store.get_selected(&reader, &selector)?;
                    store.retained_operation(&selected.operation_id)?
                }
            };
            let source = if matches!(
                record.0.action_id.as_str(),
                "capture.recover"
                    | "replay.control"
                    | "replay.close"
                    | "session.close"
                    | "replay.peer.open"
                    | "replay.peer.submit"
                    | "transfer.file"
            ) {
                match store.operation_source(&record.0.operation_id) {
                    Ok(source) => Some(source),
                    Err(error)
                        if error.code == "SOURCE_AUTHORITY_UNAVAILABLE"
                            && matches!(
                                record.0.action_id.as_str(),
                                "session.close" | "transfer.file"
                            ) =>
                    {
                        None
                    }
                    Err(error) if error.code == "SOURCE_AUTHORITY_UNAVAILABLE" => {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Retained source authority is unavailable",
                        ));
                    }
                    Err(error) => return Err(error),
                }
            } else {
                store
                    .plugin_operation_source(&record.0)?
                    .map(crate::storage::OperationSource::from_target)
            };
            Ok((record.0, record.1, source, stamp))
        })
        .await?;
        if request_target.kind.as_str() == "operation"
            && request_target.id != operation.operation_id
        {
            return Err(invalid());
        }
        let auth = self.inner.auth.clone();
        let files = self.inner.files.clone();
        let reader = actor.clone();
        let store = self.inner.store.clone();
        blocking(move || {
            if operation.owner.kind == OwnerKind::Plugin {
                store.plugin_operation(&operation.operation_id)?;
            }
            if let Some(source) = &source {
                if let Some(reference) = &source.capture_ref {
                    if auth.snapshot(&reader)?.is_lan_peer() && reader.id() != &operation.actor_id {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "The replay receipt belongs to another actor",
                        ));
                    }
                    files.require_reference(reference, &reader, "metadata.read")?;
                    files.require_reference(reference, &reader, "content.read")?;
                } else {
                    auth.require(&reader, "metadata.read", &source.source)?;
                    auth.require(&reader, "content.read", &source.source)?;
                }
            }
            if let Err(error) = authorize_inspection(
                &auth,
                &files,
                &reader,
                &operation,
                params.as_ref(),
                source.as_ref().map(|source| &source.source),
                include_input,
            ) {
                if include_input || error.code != "PERMISSION_DENIED" {
                    return Err(error);
                }
                if allows_connection_sequence_tx_state(&auth, &store, &reader, &operation)?
                    || allows_lan_cancel_state(&auth, &store, &reader, &operation)?
                {
                    operation.error = None;
                    operation.progress = None;
                } else if !allows_file_protocol_receive_state(
                    &auth,
                    &files,
                    &reader,
                    &operation,
                    params.as_ref(),
                )? {
                    return Err(error);
                }
                operation.result = None;
                operation.reveal_target.result_ref = None;
            }
            let input = if include_input {
                typed_input(&operation, params.as_ref())
            } else {
                OperationInput::Redacted {
                    reason: OperationInputRedaction::UnsupportedAction,
                }
            };
            redact_error_details(&mut operation);
            if let Some(stamp) = &stamp {
                auth.validate_grants(stamp)?;
            }
            Ok((operation, input))
        })
        .await
    }
}

fn allows_lan_cancel_state(
    auth: &AuthService,
    store: &Store,
    actor: &AuthenticatedActor,
    receipt: &Operation,
) -> HostResult<bool> {
    if receipt.action_id.as_str() != "operation.cancel"
        || receipt.target.kind.as_str() != "operation"
        || receipt.actor_id != *actor.id()
    {
        return Ok(false);
    }
    let snapshot = auth.snapshot(actor)?;
    if !snapshot.is_lan_peer() {
        return Ok(false);
    }
    // LAN shares identify sessions, not the operation IDs targeted by cancellation.
    let original = store.get(actor, &receipt.target.id)?;
    Ok(original.execution_host_id == receipt.execution_host_id
        && original.target.kind.as_str() == "session"
        && snapshot.require("metadata.read", &original.target).is_ok()
        && snapshot.require("device.modify", &original.target).is_ok())
}

fn allows_file_protocol_receive_state(
    auth: &AuthService,
    files: &crate::files::FileService,
    actor: &AuthenticatedActor,
    operation: &Operation,
    params: Option<&JsonObject>,
) -> HostResult<bool> {
    use crate::node_packages::{
        KERMIT_RECEIVE, XMODEM_RECEIVE, ZMODEM_ARM_RECEIVE, ZMODEM_RECEIVE,
    };

    // The save picker grants modification. The output can be published before
    // the peer settles, while the original caller still needs to observe the operation.
    if operation.actor_id != *actor.id()
        || operation.target.kind.as_str() != "session"
        || !matches!(
            operation.action_id.as_str(),
            KERMIT_RECEIVE | XMODEM_RECEIVE | ZMODEM_ARM_RECEIVE | ZMODEM_RECEIVE
        )
        || !matches!(&operation.result, Some(ActionResult::Reference(value))
            if value.result_ref.kind.as_str() == "file")
    {
        return Ok(false);
    }
    let snapshot = auth.snapshot(actor)?;
    Ok(snapshot.require("metadata.read", &operation.target).is_ok()
        && snapshot.require("content.read", &operation.target).is_ok()
        && files
            .require_protocol_result_sources(operation, params, actor)
            .is_ok())
}

// The owner can identify a settled send in their signed connection task even
// while the fresh session stays private. TX input and content use the normal session ACL.
fn allows_connection_sequence_tx_state(
    auth: &AuthService,
    store: &Store,
    actor: &AuthenticatedActor,
    child: &Operation,
) -> HostResult<bool> {
    let Admission::Child {
        parent_operation_id,
        ..
    } = &child.admission
    else {
        return Ok(false);
    };
    if child.action_id.as_str() != "session.tx"
        || child.actor_id != *actor.id()
        || child.target.kind.as_str() != "session"
        || child.root_operation_id != *parent_operation_id
        || !child.state.is_terminal()
    {
        return Ok(false);
    }
    let snapshot = auth.snapshot(actor)?;
    if snapshot.is_lan_peer() || snapshot.require("metadata.read", &child.target).is_err() {
        return Ok(false);
    }
    let (parent, _) = store.retained_operation(parent_operation_id)?;
    Ok(parent.actor_id == child.actor_id
        && parent.execution_host_id == child.execution_host_id
        && parent.root_operation_id == parent.operation_id
        && parent.target.kind.as_str() == "device"
        && parent.state.is_terminal()
        && crate::node_packages::is_product_connection_sequence(&parent)
        && snapshot.require("metadata.read", &parent.target).is_ok())
}

fn public_capture_queue(details: &JsonObject) -> bool {
    let Some(JsonValue::String(reason)) = details.get("queueReason") else {
        return false;
    };
    match reason.as_str() {
        "channel_full" | "channel_closed" => details.len() == 1,
        "capture_budget" | "host_budget" => {
            let bytes = |key: &str| match details.get(key) {
                Some(JsonValue::String(value)) => U64::try_from(value.as_str()).ok(),
                _ => None,
            };
            details.len() == 3
                && bytes("requestedBytes").is_some_and(|requested| requested.get() > 0)
                && bytes("availableBytes").is_some()
        }
        _ => false,
    }
}

pub(super) fn redact_error_details(operation: &mut Operation) {
    // 查询和同键重放保持同一公开投影，持久证据中的私有诊断仍保留。
    if let Some(error) = operation.error.as_mut() {
        let public_open_detail = operation.action_id.as_str() == "device.open"
            && error.code == "PLUGIN_TRANSPORT_OPEN_FAILED"
            && error
                .details
                .as_deref()
                .is_some_and(crate::device::plugin_transport::is_public_rfc2217_open_detail);
        let open_conflict = operation.owner.kind == OwnerKind::Host
            && operation.action_id.as_str() == "device.open"
            && operation.target.kind.as_str() == "device"
            && operation.state == OperationState::Failed
            && error.code == "CONFIGURATION_CONFLICT"
            && error.details.as_deref().is_some_and(|details| {
                details.len() == 1
                    && matches!(details.get("revision"), Some(JsonValue::String(value))
                        if U64::try_from(value.as_str()).is_ok())
            });
        let peer_position = operation.action_id.as_str() == "replay.peer.submit"
            && error.code == "REPLAY_PEER_MISMATCH"
            && error.details.as_deref().is_some_and(|details| {
                details.len() == 3
                    && ["turn", "matchedBytes", "mismatchOffset"]
                        .iter()
                        .all(|key| {
                            details
                                .get(*key)
                                .and_then(|value| serde_json::to_value(value).ok())
                                .and_then(|value| value.as_u64())
                                .is_some_and(|value| value <= 512 * 1024)
                        })
            });
        let capture_queue = operation.owner.kind == OwnerKind::Host
            && operation.execution_mode == ExecutionMode::Independent
            && operation.state == OperationState::Failed
            && error.code == "CAPTURE_IO_FAILED"
            && matches!(
                (operation.action_id.as_str(), operation.target.kind.as_str()),
                ("capture.start", "file") | ("lan.recording.start", "session")
            )
            && error.details.as_deref().is_some_and(public_capture_queue);
        let loaded_plugin = operation.owner.kind == OwnerKind::Host
            && operation.action_id.as_str() == "node.packages.uninstall"
            && operation.target.kind.as_str() == "host"
            && operation.target.id == operation.target.host_id
            && operation.target.host_id == operation.execution_host_id
            && operation.state == OperationState::Failed
            && operation.result.is_none()
            && error.code == "HOST_BUSY"
            && error.retryable
            && error.details.as_deref().is_some_and(|details| {
                details.len() == 2
                    && matches!(details.get("component"), Some(JsonValue::String(value)) if value == "nodePackage")
                    && matches!(details.get("reason"), Some(JsonValue::String(value)) if value == "installationCodeStillLoaded")
            });
        if !(public_open_detail || open_conflict || peer_position || capture_queue || loaded_plugin)
        {
            error.details = None;
        }
    }
}

fn authorize_inspection(
    auth: &AuthService,
    files: &crate::files::FileService,
    actor: &AuthenticatedActor,
    operation: &Operation,
    params: Option<&JsonObject>,
    saved_source: Option<&Target>,
    include_input: bool,
) -> HostResult<()> {
    let action = operation.action_id.as_str();
    let replay = matches!(
        action,
        "replay.control" | "replay.close" | "replay.peer.open" | "replay.peer.submit"
    ) || (action == "session.close" && saved_source.is_some());
    let file_read = |reference: &ObjectRef| {
        files.require_inspection_reference(reference, actor, "metadata.read")?;
        files.require_inspection_reference(reference, actor, "content.read")
    };
    let stored = || {
        params.ok_or_else(|| {
            HostError::new(
                "PERMISSION_DENIED",
                "Stored resource authority is unavailable",
            )
        })
    };
    match action {
        "node.packages.install" => {
            auth.require(actor, "metadata.read", &operation.target)?;
            if include_input {
                let input: NodePackageInstallParams = decode(stored()?)?;
                files.require_inspection_reference(&input.archive_ref, actor, "content.read")?;
            }
        }
        "lan.recording.start" => {
            let authorization = auth.snapshot(actor)?;
            authorization.require("metadata.read", &operation.target)?;
            if authorization.is_lan_peer() && actor.id() != &operation.actor_id {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "The recording belongs to another actor",
                ));
            }
        }
        "capture.start" => {
            let input: CaptureStartParams = decode(stored()?)?;
            file_read(&input.target_ref)?;
            for source in input.session_refs {
                auth.require(actor, "metadata.read", &source)?;
                auth.require(actor, "content.read", &source)?;
            }
        }
        "capture.stop" | "capture.verify" => {
            let input: CaptureVerifyParams = decode(stored()?)?;
            file_read(&input.capture_ref)?;
        }
        "capture.export" => {
            let input: TextExportParams = decode(stored()?)?;
            file_read(&input.capture_ref)?;
            file_read(&input.target_ref)?;
        }
        "capture.recover" => {
            let input: RecoverPrefixParams = decode(stored()?)?;
            file_read(&input.target_ref)?;
        }
        "replay.open" => {
            let input: ReplayOpenParams = decode(stored()?)?;
            file_read(&input.capture_ref)?;
        }
        "replay.transmit" => {
            let input: ReplayTransmitParams = decode(stored()?)?;
            auth.require(actor, "metadata.read", &operation.target)?;
            file_read(&input.selection.capture_ref)?;
            authorize_transfer_result(files, actor, operation)?;
        }
        "replay.peer.open" => {
            let input: ReplayPeerOpenParams = decode(stored()?)?;
            file_read(&input.capture_ref)?;
        }
        "replay.control" | "replay.close" | "replay.peer.submit" => {} // Current rights on the persisted source were checked above.
        "replay.peer.close" => {
            if actor.id() != &operation.actor_id {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "The recorded peer belongs to another actor",
                ));
            }
        }
        "workspace.commands.export" => {
            auth.require(actor, "metadata.read", &operation.target)?;
            auth.require(actor, "content.read", &operation.target)?;
            if let Some(ActionResult::Reference(value)) = &operation.result
                && file_read(&value.result_ref).is_ok()
            {
                return Ok(());
            }
            // 保存授权可观察自己选择的目的地回执，读取归档仍需独立权限。
            let input: CommandLibraryFileParams = decode(stored()?)?;
            files.require_reference(&input.file_ref, actor, "workspace.modify")?;
            return Ok(());
        }
        "file.register" => {
            if let Some(ActionResult::FileMetadata(metadata)) = &operation.result {
                files.require_inspection_reference(&metadata.file_ref, actor, "metadata.read")?;
            } else {
                auth.require(actor, "metadata.read", &operation.target)?;
            }
        }
        "usb.dfuFlash" | "debug.openOcdFlash" => {
            auth.require_control(actor)?;
            authorize_transfer_result(files, actor, operation)?;
            if include_input && let Some(params) = params {
                let source = firmware_source(action, params)?;
                files.require_tool_firmware(&source, actor, true)?;
            }
        }
        "session.toolHandoff" => {
            auth.require_control(actor)?;
            authorize_transfer_result(files, actor, operation)?;
            if include_input && let Some(params) = params {
                let handoff: ToolHandoffParams = decode(params)?;
                if let Some(source) = handoff.firmware_source() {
                    files.require_tool_firmware(source, actor, true)?;
                }
            }
        }
        _ if saved_source.is_some() && operation.owner.kind == OwnerKind::Plugin => {}
        _ if replay => {}
        _ => {
            auth.require(actor, "metadata.read", &operation.target)?;
            if matches!(
                action,
                "session.tx" | "session.txCredential" | "transfer.file" | "transfer.paste"
            ) || matches!(
                operation.result,
                Some(ActionResult::Tx(_) | ActionResult::Reference(_))
            ) {
                auth.require(actor, "content.read", &operation.target)?;
            }
            if action == "transfer.file" {
                if saved_source == Some(&operation.target) {
                    // 配对临时文件没有可单独打开的文件条目。任务查询仍须对应本父任务的文件槽。
                    if matches!(&operation.admission, Admission::Child { .. })
                        && let Some(task) = actor.task()
                    {
                        let input: FileTransferParams = decode(stored()?)?;
                        let source = input.source_ref;
                        let target = Target {
                            host_id: source.host_id,
                            id: source.id,
                            kind: source.kind,
                            session_id: None,
                            session_epoch: None,
                        };
                        if task.bound_transfer_source.as_ref() != Some(&target) {
                            return Err(HostError::new(
                                "PERMISSION_DENIED",
                                "File receipt belongs to another task",
                            ));
                        }
                    }
                    authorize_transfer_result(files, actor, operation)?;
                    return Ok(());
                }
                if matches!(operation.result, Some(ActionResult::FileTransfer(_))) {
                    authorize_transfer_result(files, actor, operation)?;
                } else {
                    let input: FileTransferParams = decode(stored()?)?;
                    files.require_inspection_reference(&input.source_ref, actor, "content.read")?;
                }
            }
            if let Some(capability) = ClientCapability::find(action) {
                match capability {
                    ClientCapability::ClipboardReadText => {
                        auth.require(actor, "client.clipboard.read", &operation.target)?;
                    }
                    ClientCapability::ClipboardWriteText if include_input => {
                        auth.require(actor, "client.clipboard.read", &operation.target)?;
                    }
                    ClientCapability::DiagnosticsRead => {
                        auth.require(actor, "content.read", &operation.target)?;
                    }
                    _ => {}
                }
            }
        }
    }
    // Derived result references carry their saved parent's rights, not the outer call target.
    match &operation.result {
        Some(ActionResult::CaptureStatus(value)) => file_read(&value.capture_ref)?,
        Some(ActionResult::Reference(value))
            if matches!(
                value.result_ref.kind.as_str(),
                "file" | "capture" | "capture_record" | "plugin_result"
            ) =>
        {
            file_read(&value.result_ref)?
        }
        _ => {}
    }
    Ok(())
}

fn typed_input(operation: &Operation, params: Option<&JsonObject>) -> OperationInput {
    let redacted = |reason| OperationInput::Redacted { reason };
    if operation.action_id.as_str() == "file.register" {
        return redacted(OperationInputRedaction::SensitivePath);
    }
    let Some(params) = params else {
        return redacted(OperationInputRedaction::InvalidStoredInput);
    };
    let decoded = match operation.action_id.as_str() {
        // 只投影已按来源复核正文读取权的随包解码结果。编辑器另行校验定义和样本。
        "swb.reference.fields.decode"
            if operation.state == OperationState::Succeeded
                && operation.target.kind.as_str() == "session"
                && operation.target.session_id.as_ref() == Some(&operation.target.id)
                && operation.target.session_epoch.is_some()
                && matches!(operation.result, Some(ActionResult::Reference(_)))
                && crate::node_packages::is_bundled_field_decode(operation) =>
        {
            decode(params).map(OperationInput::ProtocolDraft)
        }
        "device.open" => decode(params).map(OperationInput::Open),
        "session.tx" => decode(params).map(OperationInput::Tx),
        "session.txCredential" => decode(params).map(OperationInput::CredentialTx),
        "transfer.file" => decode(params).map(OperationInput::FileTransfer),
        "transfer.paste" => decode(params).map(OperationInput::PasteTransfer),
        "capture.start" => decode(params).map(OperationInput::CaptureStart),
        "session.configure" => decode(params).map(OperationInput::Configure),
        "session.control" => decode(params).map(OperationInput::Control),
        "session.terminalSize" => decode(params).map(OperationInput::TerminalSize),
        "session.break" => decode(params).map(OperationInput::Break),
        "settings.save" if operation.state == OperationState::Succeeded => {
            decode(params).map(OperationInput::SettingsSave)
        }
        "workspace.save" if operation.state == OperationState::Succeeded => {
            decode(params).map(OperationInput::WorkspaceSave)
        }
        action => {
            if let Some(capability) = ClientCapability::find(action) {
                ClientEffectAction::from_params(capability, params).map(OperationInput::Client)
            } else {
                return redacted(
                    if matches!(action, "auth.authorize" | "auth.revoke" | "host.shutdown") {
                        OperationInputRedaction::Management
                    } else {
                        OperationInputRedaction::UnsupportedAction
                    },
                );
            }
        }
    };
    decoded.unwrap_or_else(|_| redacted(OperationInputRedaction::InvalidStoredInput))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Harness, id};
    use serde_json::json;

    #[tokio::test]
    async fn capture_queue_inspection_exposes_only_the_terminal_budget_or_channel_reason() {
        let h = Harness::new().await;
        let session = h.open("queue").await;
        let reader = h
            .auth
            .authenticate_user_control(
                &id("inspector"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let mut call = h.call(&session, "lan.recording.start", json!({}));
        call.execution_mode = Some(ExecutionMode::Independent);
        let Acceptance::New(owner) = h
            .store
            .accept(&h.actor, &call, &canonical_digest(&call).unwrap())
            .unwrap()
        else {
            panic!("new recording")
        };
        h.store.mark_dispatch(&owner.operation_id).unwrap();
        // 拒绝后采样，可用额度可以大于当次请求。读取不能改写持久证据。
        let budget =
            json!({"queueReason":"host_budget","requestedBytes":"80","availableBytes":"96"});
        let mut error = HostError::new("CAPTURE_IO_FAILED", "Writer queue exhausted");
        error.details = Some(serde_json::from_value(budget.clone()).unwrap());
        let failed = h
            .store
            .settle(
                &owner.operation_id,
                Settlement {
                    state: OperationState::Failed,
                    result: None,
                    error: Some(error),
                },
            )
            .unwrap();
        let (visible, _) = h
            .host
            .inspect_operation(
                &reader,
                &session,
                OperationGetParams::ById {
                    operation_id: owner.operation_id.clone(),
                    request_context: None,
                },
                false,
            )
            .await
            .unwrap();
        assert_eq!(json!(visible.error.unwrap().details), budget);
        let project = |mut operation: Operation, details: serde_json::Value| {
            operation.error.as_mut().unwrap().details =
                Some(serde_json::from_value(details).unwrap());
            redact_error_details(&mut operation);
            json!(operation.error.unwrap().details)
        };
        let mut local = failed.clone();
        local.action_id = id("capture.start");
        local.target = h.device("destination");
        local.target.kind = ResourceKind::try_from("file").unwrap();
        for valid in [
            json!({"queueReason":"capture_budget","requestedBytes":"1","availableBytes":"0"}),
            json!({"queueReason":"channel_full"}),
            json!({"queueReason":"channel_closed"}),
        ] {
            assert_eq!(project(local.clone(), valid.clone()), valid);
        }
        for malformed in [
            json!({"queueReason":"capture_budget","requestedBytes":"80","availableBytes":"0","path":"private"}),
            json!({"queueReason":"host_budget","requestedBytes":"01","availableBytes":"0"}),
            json!({"queueReason":"host_budget","requestedBytes":"0","availableBytes":"0"}),
            json!({"queueReason":"host_budget","requestedBytes":"1","availableBytes":"18446744073709551616"}),
            json!({"queueReason":"host_budget","requestedBytes":1,"availableBytes":"0"}),
            json!({"queueReason":"capture_budget"}),
            json!({"queueReason":"channel_closed","privateDiagnostic":"private"}),
            json!({"queueReason":"private"}),
        ] {
            assert!(project(local.clone(), malformed).is_null());
        }
        let mut plugin = failed.clone();
        plugin.owner.kind = OwnerKind::Plugin;
        let mut wrong_action = failed.clone();
        wrong_action.action_id = id("session.configure");
        let mut wrong_code = failed.clone();
        wrong_code.error.as_mut().unwrap().code = "INVALID_ARGUMENT".into();
        let mut wrong_state = failed.clone();
        wrong_state.state = OperationState::Running;
        let mut wrong_target = failed.clone();
        wrong_target.action_id = id("capture.start");
        for other in [plugin, wrong_action, wrong_code, wrong_state, wrong_target] {
            assert!(project(other, budget.clone()).is_null());
        }
        assert_eq!(h.store.get(&h.actor, &owner.operation_id).unwrap(), failed);
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn open_conflict_replay_exposes_only_the_original_session_revision() {
        let h = Harness::new().await;
        let session = h.open("conflict").await;
        let revision = h.host.devices().snapshot(&session).await.unwrap().revision;
        let changed = SerialConfiguration {
            parity: Parity::Even,
            ..Default::default()
        };
        let call = h.call(
            &h.device("conflict"),
            "device.open",
            json!({"configuration": changed}),
        );
        let accepted = h.invoke(call.clone()).await;
        let conflict = h.wait(&accepted.operation_id).await;
        assert_eq!(
            conflict.error.as_ref().unwrap().code,
            "CONFIGURATION_CONFLICT"
        );
        let closed = h.action(&session, "session.close", json!({})).await;
        assert_eq!(closed.state, OperationState::Succeeded);
        let replay = h.invoke(call).await;
        assert_eq!(replay.operation_id, conflict.operation_id);
        assert_eq!(
            json!(replay.error.unwrap().details),
            json!({"revision": revision})
        );

        let redacted = |mut operation: Operation| {
            redact_error_details(&mut operation);
            assert!(operation.error.unwrap().details.is_none());
        };
        for malformed in [
            json!({"revision": "2", "privateDiagnostic": "hidden"}),
            json!({"revision": 2}),
            json!({"revision": "02"}),
            json!({"revision": "18446744073709551616"}),
        ] {
            let mut operation = conflict.clone();
            operation.error.as_mut().unwrap().details =
                Some(serde_json::from_value(malformed).unwrap());
            redacted(operation);
        }
        let mut plugin = conflict.clone();
        plugin.owner.kind = OwnerKind::Plugin;
        redacted(plugin);
        let mut wrong_target = conflict.clone();
        wrong_target.target = session;
        redacted(wrong_target);
        let mut wrong_code = conflict.clone();
        wrong_code.error.as_mut().unwrap().code = "REVISION_CONFLICT".into();
        redacted(wrong_code);
        let mut other = conflict;
        other.action_id = id("session.configure");
        redacted(other);
        h.host.shutdown().await.unwrap();
    }
}
