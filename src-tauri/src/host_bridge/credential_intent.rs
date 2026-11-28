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
        #[cfg(windows)]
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
        #[cfg(not(windows))]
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
