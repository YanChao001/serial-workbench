use super::local_request_id;
use serial_workbench_core::*;

pub(super) fn host_target(attachment: &AttachResult) -> HostResult<Target> {
    Ok(Target {
        host_id: attachment.host_id.clone(),
        kind: ResourceKind::try_from("host")?,
        id: attachment.host_id.clone(),
        session_id: None,
        session_epoch: None,
    })
}

pub(super) fn query(
    attachment: &AttachResult,
    target: Target,
    action: BuiltinAction,
    params: impl serde::Serialize,
) -> HostResult<Query> {
    let spec = action.spec();
    Ok(Query {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: local_request_id(),
        action_id: spec.action_id.clone(),
        target,
        params: serde_json::to_value(params)
            .and_then(serde_json::from_value)
            .map_err(|_| HostError::new("INVALID_ARGUMENT", "Invalid local Host parameters"))?,
        reveal_target: spec.reveal_target.clone(),
    })
}

pub(super) fn call(attachment: &AttachResult, query: Query, request_id: RequestId) -> Call {
    Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id,
        request_context: attachment.request_context.clone(),
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        expected_revision: None,
        lease_id: None,
        execution_mode: Some(ExecutionMode::Independent),
        workspace_startup: None,
    }
}
