//! 逻辑结果是不可变资源；原任务的当前读取权限不依赖插件是否仍启用。
use super::*;
use base64::Engine as _;
use sha2::Digest as _;
impl FileService {
    pub(super) fn plugin_result_authority(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<Option<Target>> {
        let Some(id) = crate::storage::plugin_result_operation(reference)? else {
            return Ok(None);
        };
        if reference.host_id != self.identity.host_id
            || reference.revision.is_some_and(|value| value != 1.into())
        {
            return Err(changed());
        }
        if !matches!(permission, "metadata.read" | "content.read") {
            return Err(denied());
        }
        let (operation, params) = self.store.retained_operation(&id)?;
        self.require_protocol_result_sources(&operation, params.as_ref(), actor)?;
        if operation.action_id.as_str() == crate::node_packages::TRUSTED_SCRIPT_ACTION
            && &operation.actor_id != actor.id()
        {
            return Err(denied());
        }
        let authority =
            if crate::node_packages::is_protocol_learning_action(operation.action_id.as_str())
                && operation.target.kind.as_str() == "session"
            {
                self.store
                    .operation_source_authority(&id)
                    .map_err(|error| {
                        if error.code == "SOURCE_AUTHORITY_UNAVAILABLE" {
                            denied()
                        } else {
                            error
                        }
                    })?
            } else {
                operation.target
            };
        self.auth.require(actor, permission, &authority)?;
        if crate::node_packages::is_uart_waveform_action(operation.action_id.as_str())
            && authority.kind.as_str() == "file"
        {
            let params = params.as_ref().ok_or_else(denied)?;
            let source = crate::node_packages::uart_waveform_source(params)?.ok_or_else(denied)?;
            if source.host_id != authority.host_id || source.id != authority.id {
                return Err(denied());
            }
            self.require_inspection_reference(&source, actor, permission)?;
        }
        self.store.plugin_operation(&id)?;
        let Some(ActionResult::Reference(result)) = &operation.result else {
            return Err(HostError::new(
                "NOT_FOUND",
                "Plugin result is not committed",
            ));
        };
        if result.result_ref.kind != reference.kind
            || result.result_ref.id != reference.id
            || result.result_ref.host_id != reference.host_id
        {
            return Err(changed());
        }
        Ok(Some(authority))
    }
    pub(crate) fn require_protocol_result_sources(
        &self,
        operation: &Operation,
        params: Option<&JsonObject>,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        use crate::node_packages::{
            KERMIT_RECEIVE, KERMIT_SEND, VERIFY_READBACK, VERIFY_READBACK_RETRY, XMODEM_RECEIVE,
            XMODEM_SEND, YMODEM_RECEIVE, YMODEM_SEND, ZMODEM_ARM_RECEIVE, ZMODEM_RECEIVE,
            ZMODEM_SEND,
        };
        let action = operation.action_id.as_str();
        if !matches!(
            action,
            KERMIT_SEND
                | KERMIT_RECEIVE
                | VERIFY_READBACK
                | VERIFY_READBACK_RETRY
                | XMODEM_SEND
                | XMODEM_RECEIVE
                | YMODEM_SEND
                | YMODEM_RECEIVE
                | ZMODEM_SEND
                | ZMODEM_RECEIVE
                | ZMODEM_ARM_RECEIVE
        ) {
            return Ok(());
        }
        if &operation.actor_id != actor.id() {
            return Err(denied());
        }
        let params = params.ok_or_else(denied)?;
        if matches!(action, VERIFY_READBACK | VERIFY_READBACK_RETRY) {
            self.auth
                .require(actor, "content.read", &operation.target)?;
            let params = if action == VERIFY_READBACK_RETRY {
                crate::transfer_readback::decode::<TransferReadbackRetryParams>(params)?.comparison
            } else {
                crate::transfer_readback::decode(params)?
            };
            let comparison = crate::transfer_readback::bind(
                &self.store,
                actor.id(),
                &operation.target,
                params,
                None,
            )?;
            let file_actor = actor.readback_file_grantee(&operation.target)?;
            for file in comparison.files {
                self.require_inspection_reference(&file, &file_actor, "content.read")?;
            }
            return Ok(());
        }
        if action == YMODEM_SEND {
            let params: YmodemSendParams =
                serde_json::from_value(serde_json::to_value(params).map_err(|_| invalid())?)
                    .map_err(|_| invalid())?;
            for source in params.sources {
                self.require_inspection_reference(&source.source_ref, actor, "content.read")?;
            }
            return Ok(());
        }
        if matches!(action, ZMODEM_RECEIVE | ZMODEM_ARM_RECEIVE) {
            let params: ZmodemReceiveParams =
                serde_json::from_value(serde_json::to_value(params).map_err(|_| invalid())?)
                    .map_err(|_| invalid())?;
            if let Some(prefix) = params.prefix_ref {
                self.require_inspection_reference(&prefix, actor, "content.read")?;
            }
            return self.require_reference(&params.target_ref, actor, "workspace.modify");
        }
        let field = match action {
            KERMIT_SEND | XMODEM_SEND | ZMODEM_SEND => "sourceRef",
            KERMIT_RECEIVE | XMODEM_RECEIVE => "targetRef",
            _ => "directoryRef",
        };
        let value = params.get(field).ok_or_else(denied)?;
        let file: ObjectRef =
            serde_json::from_value(serde_json::to_value(value).map_err(|_| invalid())?)
                .map_err(|_| invalid())?;
        if matches!(action, KERMIT_SEND | XMODEM_SEND | ZMODEM_SEND) {
            self.require_inspection_reference(&file, actor, "content.read")
        } else {
            self.require_reference(&file, actor, "workspace.modify")
        }
    }
    pub(super) fn read_plugin_result(
        &self,
        params: &FileReadParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<Option<FileReadResult>> {
        let Some(authority) =
            self.plugin_result_authority(&params.file_ref, actor, "content.read")?
        else {
            return Ok(None);
        };
        let document = self.store.plugin_result(&params.file_ref.id)?;
        let bytes = STANDARD
            .decode(document.bytes_base64.as_str())
            .map_err(|_| changed())?;
        if bytes.len() as u64 != document.length.get()
            || Digest::try_from(format!("{:x}", Sha256::digest(&bytes)).as_str())?
                != document.fingerprint
        {
            return Err(changed());
        }
        if params.offset.get() > document.length.get() {
            return Err(invalid());
        }
        let start = params.offset.get() as usize;
        let end = (start + params.max_bytes.get() as usize).min(bytes.len());
        let encoded = Bytes::try_from(STANDARD.encode(&bytes[start..end]).as_str())?;
        self.auth.require(actor, "content.read", &authority)?;
        Ok(Some(FileReadResult {
            file_ref: ObjectRef {
                revision: Some(1.into()),
                ..params.file_ref.clone()
            },
            offset: params.offset,
            next_offset: (end as u64).into(),
            total_bytes: document.length,
            bytes_base64: encoded,
            fingerprint: document.fingerprint,
            at_end: end == bytes.len(),
        }))
    }
    pub(super) fn plugin_result_metadata(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<Option<FileMetadata>> {
        let Some(authority) = self.plugin_result_authority(reference, actor, permission)? else {
            return Ok(None);
        };
        let document = self.store.plugin_result(&reference.id)?;
        self.auth.require(actor, permission, &authority)?;
        Ok(Some(FileMetadata {
            file_ref: ObjectRef {
                revision: Some(1.into()),
                ..reference.clone()
            },
            purpose: FilePurpose::ReadFile,
            length: document.length,
            fingerprint: document.fingerprint,
        }))
    }
}
