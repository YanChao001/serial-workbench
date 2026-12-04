//! 本机窗口只传入引用，系统凭据由 Host 在设备操作内解析。
use super::DesktopHostBridge;
use serial_workbench_core::*;

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalCredentialIntent {
    request_id: RequestId,
    target: Target,
    session_revision: U64,
    params: CredentialTxParams,
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalCredentialSave {
    host_id: Id,
    name: Id,
    hex: String,
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LocalSequenceFileBinding {
    input: Id,
    source_ref: ObjectRef,
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalCredentialSequenceIntent {
    request_id: RequestId,
    target: Target,
    session_revision: U64,
    configuration_revision: U64,
    definition: String,
    start_event_seq: U64,
    file_bindings: Vec<LocalSequenceFileBinding>,
    credentials: Vec<WorkspaceCredentialReference>,
}

impl DesktopHostBridge {
    async fn save_serial_credential(
        &self,
        window: &str,
        generation: U64,
        intent: LocalCredentialSave,
    ) -> HostResult<WorkspaceCredentialReference> {
        let LocalCredentialSave { host_id, name, hex } = intent;
        let hex = zeroize::Zeroizing::new(hex);
        let attachment = self
            .control_attachment_at_generation(window, generation)
            .await?;
        if attachment.host_id != host_id {
            return Err(HostError::new(
                "HOST_MISMATCH",
                "Choose the current local Host",
            ));
        }
        #[cfg(any(windows, target_os = "linux"))]
        {
            let profile = self.profile.clone();
            let saved = tokio::task::spawn_blocking(move || {
                serial_workbench_ipc::serial_credentials::save_named(&profile, &host_id, name, &hex)
            })
            .await
            .map_err(|_| HostError::new("CREDENTIAL_UNAVAILABLE", "Credential saving stopped"))??;
            self.control_attachment_at_generation(window, generation)
                .await?;
            Ok(saved)
        }
        #[cfg(target_os = "macos")]
        {
            let mut hex = hex;
            let request = RpcRequest::SaveLocalCredential(LocalCredentialSaveRequest {
                request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str())?,
                host_id,
                instance_epoch: attachment.instance_epoch,
                name,
                hex: std::mem::take(&mut *hex),
            });
            match self
                .control_request_at_generation(window, generation, request)
                .await?
            {
                RpcReply::Success { result, .. } => match *result {
                    RpcResult::CredentialSaved(result) => Ok(result.credential),
                    _ => Err(HostError::new(
                        "INTERNAL",
                        "Invalid credential save response",
                    )),
                },
                RpcReply::Failure { error, .. } => Err(error),
            }
        }
        #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
        {
            drop((name, hex));
            Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "The local credential provider is unavailable",
            ))
        }
    }

    async fn send_confirmed_credential(
        &self,
        window: &str,
        generation: U64,
        intent: LocalCredentialIntent,
    ) -> HostResult<Operation> {
        let attachment = self.attachment_at_generation(window, generation).await?;
        let target = intent.target;
        target.validate()?;
        if target.kind.as_str() != "session" || target.host_id != attachment.host_id {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Choose an active local session",
            ));
        }
        let action = BuiltinAction::SessionTxCredential;
        let params = serde_json::to_value(intent.params)
            .and_then(serde_json::from_value)
            .map_err(|_| HostError::new("INVALID_ARGUMENT", "Invalid credential reference"))?;
        let call = Call {
            protocol_version: attachment.protocol_version,
            host_id: attachment.host_id,
            instance_epoch: attachment.instance_epoch,
            actor_id: attachment.actor_id,
            request_context: attachment.request_context,
            request_id: intent.request_id,
            action_id: action.spec().action_id.clone(),
            reveal_target: action.spec().reveal_target.clone(),
            target,
            params,
            expected_revision: Some(intent.session_revision),
            lease_id: None,
            execution_mode: Some(ExecutionMode::Independent),
            workspace_startup: None,
        };
        let request = RpcRequest::SendConfirmedCredential(ConfirmedCredentialSend {
            client_id: attachment.client_id,
            call: Box::new(call),
        });
        self.credential_operation(window, generation, request).await
    }

    async fn run_confirmed_credential_sequence(
        &self,
        window: &str,
        generation: U64,
        intent: LocalCredentialSequenceIntent,
    ) -> HostResult<Operation> {
        let attachment = self.attachment_at_generation(window, generation).await?;
        let target = intent.target;
        target.validate()?;
        if target.kind.as_str() != "session" || target.host_id != attachment.host_id {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Choose an active local session",
            ));
        }
        let mut params = serde_json::json!({
            "definition": intent.definition,
            "startEventSeq": intent.start_event_seq,
        });
        if !intent.file_bindings.is_empty() {
            params["fileBindings"] = serde_json::json!(intent.file_bindings);
        }
        let call = Call {
            protocol_version: attachment.protocol_version,
            host_id: attachment.host_id,
            instance_epoch: attachment.instance_epoch,
            actor_id: attachment.actor_id,
            request_context: attachment.request_context,
            request_id: intent.request_id,
            action_id: Id::try_from("swb.builtin.automation.sequence")?,
            reveal_target: RevealTarget {
                page_id: Id::try_from("workbench")?,
                panel_id: Some(Id::try_from("commandSequence")?),
                session_id: target.session_id.clone(),
                workspace_id: None,
                result_ref: None,
            },
            target,
            params: serde_json::from_value(params)
                .map_err(|_| HostError::new("INVALID_ARGUMENT", "Invalid sequence parameters"))?,
            expected_revision: Some(intent.session_revision),
            lease_id: None,
            execution_mode: Some(ExecutionMode::Independent),
            workspace_startup: None,
        };
        let request = RpcRequest::RunConfirmedCredentialSequence(ConfirmedCredentialSequence {
            client_id: attachment.client_id,
            call: Box::new(call),
            configuration_revision: intent.configuration_revision,
            credentials: intent.credentials,
        });
        self.credential_operation(window, generation, request).await
    }

    async fn credential_operation(
        &self,
        window: &str,
        generation: U64,
        request: RpcRequest,
    ) -> HostResult<Operation> {
        match self
            .control_request_at_generation(window, generation, request)
            .await?
        {
            RpcReply::Success { result, .. } => match *result {
                RpcResult::Operation(result) => Ok(result.operation),
                _ => Err(HostError::new(
                    "INTERNAL",
                    "Invalid credential operation response",
                )),
            },
            RpcReply::Failure { error, .. } => Err(error),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_save_serial_credential(
    window: tauri::WebviewWindow,
    generation: U64,
    intent: LocalCredentialSave,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<WorkspaceCredentialReference> {
    state.bind_window(&window)?;
    state
        .save_serial_credential(window.label(), generation, intent)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_send_confirmed_credential(
    window: tauri::WebviewWindow,
    generation: U64,
    intent: LocalCredentialIntent,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    state.bind_window(&window)?;
    state
        .send_confirmed_credential(window.label(), generation, intent)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_run_confirmed_credential_sequence(
    window: tauri::WebviewWindow,
    generation: U64,
    intent: LocalCredentialSequenceIntent,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    state.bind_window(&window)?;
    state
        .run_confirmed_credential_sequence(window.label(), generation, intent)
        .await
}
