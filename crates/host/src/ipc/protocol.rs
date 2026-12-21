use super::ConnectionContext;
use crate::{
    auth::{AuthenticatedActor, HostIdentity},
    storage::Store,
};
use serial_workbench_core::*;
use serial_workbench_ipc::frame::MAX_FRAME_BYTES;

pub(super) fn negotiate_protocol(peer_versions: &[String]) -> HostResult<ProtocolVersion> {
    let current = ProtocolVersion::CURRENT.as_wire();
    if peer_versions.iter().any(|version| version == current) {
        return Ok(ProtocolVersion::CURRENT);
    }
    let mut error = HostError::new(
        "PROTOCOL_UNSUPPORTED",
        format!("Host protocol {current} is required"),
    );
    let target = JsonValue::String(current.into());
    error.details = Some(Box::new(
        [
            (
                "supportedProtocolVersions".into(),
                JsonValue::Array(vec![target.clone()]),
            ),
            ("upgradeTarget".into(), target),
        ]
        .into(),
    ));
    Err(error)
}

pub(super) async fn attach(
    store: &Store,
    identity: &HostIdentity,
    actor: &AuthenticatedActor,
    params: AttachParams,
) -> HostResult<AttachResult> {
    if params.client_id != *actor.client_id() {
        return Err(HostError::new(
            "ACTOR_MISMATCH",
            "Attached client identity does not match authentication",
        ));
    }
    if params
        .expected_host_id
        .as_ref()
        .is_some_and(|id| id != &identity.host_id)
    {
        return Err(host_mismatch());
    }
    let protocol_version = negotiate_protocol(&params.supported_protocol_versions)?;
    let store = store.clone();
    let current_actor = actor.clone();
    let (context, current_identity) =
        blocking(move || Ok((store.issue_context(&current_actor)?, store.identity()?))).await?;
    Ok(AttachResult {
        host_id: identity.host_id.clone(),
        instance_epoch: identity.instance_epoch,
        protocol_version,
        catalog_version: current_identity.catalog_version,
        actor_id: actor.id().clone(),
        client_id: actor.client_id().clone(),
        request_context: context.token,
        request_context_accept_until: context.accept_until,
        limits: Limits {
            max_request_bytes: (MAX_FRAME_BYTES as u64).into(),
            max_page_items: 100.into(),
            max_batch_bytes: 262144.into(),
            max_reader_queue_bytes: 4194304.into(),
            result_retention_ms: RetentionMs::try_from(U64::from(604800000))
                .expect("minimum retention"),
            max_lease_ttl_ms: DurationMs::try_from(U64::from(30000)).expect("lease TTL"),
        },
    })
}
pub(super) fn validate_request(
    context: &ConnectionContext,
    identity: &HostIdentity,
    outer_id: &RequestId,
    request: &RpcRequest,
) -> HostResult<()> {
    let required = request.required_channel()?;
    if context.channel == IpcChannel::Control && required == RequestChannel::Raw {
        return Err(HostError::new(
            "PERMISSION_DENIED",
            "Stream requests require an attached raw connection",
        ));
    }
    if context.channel == IpcChannel::Raw && required == RequestChannel::Control {
        return Err(HostError::new(
            "PERMISSION_DENIED",
            "Raw connections cannot execute control requests",
        ));
    }
    let (actor, host, epoch, target, inner_id) = match request {
        RpcRequest::Attach(_) => return Ok(()),
        RpcRequest::BrowserAccess(_) => {
            if !context.actor.is_user_control() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Managing browser access requires local user control",
                ));
            }
            return Ok(());
        }
        RpcRequest::BrowserFileHandoff(params) => {
            if context.browser_upload.is_none() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "File handoff requires a paired Control connection",
                ));
            }
            if matches!(params, BrowserFileHandoffParams::SubmitSequence { .. })
                && context.browser_stopped.is_none()
            {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Sequence file handoff requires a paired browser Control connection",
                ));
            }
            let call = match params {
                BrowserFileHandoffParams::Submit { call, .. }
                | BrowserFileHandoffParams::SubmitSequence { call, .. } => call,
                _ => return Ok(()),
            };
            (
                &call.actor_id,
                &call.host_id,
                call.instance_epoch,
                &call.target,
                Some(&call.request_id),
            )
        }
        RpcRequest::BrowserTakeover(params) => {
            let allowed = match params {
                BrowserTakeoverParams::Request { .. } => context.browser_stopped.is_some(),
                BrowserTakeoverParams::Decide { .. } => {
                    context.browser_stopped.is_none() && context.actor.is_user_control()
                }
            };
            return if allowed {
                Ok(())
            } else {
                Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Invalid authority for browser takeover",
                ))
            };
        }
        RpcRequest::LanAccess(_) => {
            return if context.actor.is_user_control() {
                Ok(())
            } else {
                Err(HostError::new(
                    "PERMISSION_DENIED",
                    "LAN management requires local user control",
                ))
            };
        }
        RpcRequest::SerialBridge(_) => {
            return if context.actor.is_user_control() {
                Ok(())
            } else {
                Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Serial bridge management requires local user control",
                ))
            };
        }
        RpcRequest::ClientRegister(_)
        | RpcRequest::ClientUnregister(_)
        | RpcRequest::ClientReceipt(_) => {
            if !context.actor.is_user_control() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Client receiver management requires user control",
                ));
            }
            return Ok(());
        }
        RpcRequest::DebugScript(params) => {
            if !context.actor.is_user_control() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Script debugging requires local user control",
                ));
            }
            return if &params.request_id == outer_id {
                Ok(())
            } else {
                Err(invalid())
            };
        }
        RpcRequest::RunConfirmedScript(params) => {
            if !context.actor.is_user_control() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Script confirmation requires local user control",
                ));
            }
            if &params.call.request_id != outer_id {
                return Err(invalid());
            }
            return params.call.target.validate();
        }
        RpcRequest::SendConfirmedCredential(params) => {
            if !context.actor.is_user_control() || context.browser_stopped.is_some() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Credential confirmation requires local user control",
                ));
            }
            if &params.call.request_id != outer_id {
                return Err(invalid());
            }
            return params.call.target.validate();
        }
        RpcRequest::SaveLocalCredential(params) => {
            if !context.actor.is_user_control() || context.browser_stopped.is_some() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Credential saving requires local user control",
                ));
            }
            if &params.request_id != outer_id {
                return Err(invalid());
            }
            if params.host_id != identity.host_id {
                return Err(host_mismatch());
            }
            if params.instance_epoch != identity.instance_epoch {
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Host instance has changed",
                ));
            }
            return Ok(());
        }
        RpcRequest::RunConfirmedCredentialSequence(params) => {
            if !context.actor.is_user_control() || context.browser_stopped.is_some() {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Credential sequence confirmation requires local user control",
                ));
            }
            if &params.call.request_id != outer_id {
                return Err(invalid());
            }
            return params.call.target.validate();
        }
        RpcRequest::Invoke(call) | RpcRequest::OperationCancel(call) => (
            &call.actor_id,
            &call.host_id,
            call.instance_epoch,
            &call.target,
            Some(&call.request_id),
        ),
        RpcRequest::InvokeChild(call) => (
            &call.actor_id,
            &call.host_id,
            call.instance_epoch,
            &call.target,
            None,
        ),
        RpcRequest::Query(query)
        | RpcRequest::CatalogList(query)
        | RpcRequest::OperationGet(query)
        | RpcRequest::StateSnapshot(query)
        | RpcRequest::StateSubscribe(query)
        | RpcRequest::SubscriptionClose(query)
        | RpcRequest::ObjectRead(query)
        | RpcRequest::StreamRead(query)
        | RpcRequest::StreamSubscribe(query)
        | RpcRequest::StreamCredit(query) => (
            &query.actor_id,
            &query.host_id,
            query.instance_epoch,
            &query.target,
            Some(&query.request_id),
        ),
    };
    if actor != context.actor.id() {
        return Err(HostError::new(
            "ACTOR_MISMATCH",
            "Actor does not match the authenticated connection",
        ));
    }
    if host != &identity.host_id || target.host_id != identity.host_id {
        return Err(host_mismatch());
    }
    if epoch != identity.instance_epoch {
        return Err(HostError::new(
            "EPOCH_MISMATCH",
            "Host instance has changed",
        ));
    }
    if inner_id.is_some_and(|id| id != outer_id) {
        return Err(invalid());
    }
    target.validate()
}
pub(super) fn is_urgent(request: &RpcRequest) -> bool {
    if matches!(
        request,
        RpcRequest::LanAccess(LanAccessParams::Disable {} | LanAccessParams::Unpair { .. })
            | RpcRequest::SerialBridge(SerialBridgeParams::Stop { .. })
    ) {
        return true;
    }
    let action = match request {
        RpcRequest::BrowserAccess(BrowserAccessParams::Revoke { .. }) => return true,
        RpcRequest::BrowserTakeover(BrowserTakeoverParams::Decide { .. }) => return true,
        RpcRequest::Invoke(call) | RpcRequest::OperationCancel(call) => call.action_id.as_str(),
        RpcRequest::Query(query) | RpcRequest::SubscriptionClose(query) => query.action_id.as_str(),
        _ => return false,
    };
    crate::limits::is_stop(action)
}
pub(super) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> HostResult<T> + Send + 'static,
) -> HostResult<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| storage())?
}
pub(super) fn new_id() -> Id {
    Id::try_from(uuid::Uuid::new_v4().to_string().as_str()).expect("UUID Id")
}
pub(super) fn error_frame(
    request_id: RequestId,
    channel: IpcChannel,
    error: HostError,
) -> WireFrame {
    WireFrame {
        request_id,
        channel,
        body: IpcMessage::Error { error },
    }
}
pub(super) fn failure(error: HostError) -> RpcReply {
    RpcReply::Failure { ok: False, error }
}
pub(super) fn invalid() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid local protocol message")
}
pub(super) fn storage() -> HostError {
    HostError::new("STORAGE_UNAVAILABLE", "Host state is unavailable")
}
pub(super) fn busy() -> HostError {
    HostError::new("HOST_BUSY", "Host connection capacity is exhausted")
}
pub(super) fn unauthenticated() -> HostError {
    HostError::new("UNAUTHENTICATED", "Local authentication is required")
}
pub(crate) fn host_mismatch() -> HostError {
    HostError::new(
        "HOST_ID_MISMATCH",
        "Host identity does not match the trusted profile",
    )
}
