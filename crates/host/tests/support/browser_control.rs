use serde_json::{Value, json};
use serial_workbench_client::HostClient;
use serial_workbench_core::*;
use std::time::Duration;
use tokio::time::timeout;

pub(super) fn query(
    attachment: &AttachResult,
    target: Target,
    action: &str,
    params: Value,
) -> Query {
    Query {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: Id::try_from(action).unwrap(),
        target,
        params: serde_json::from_value(params).unwrap(),
        reveal_target: RevealTarget {
            page_id: Id::try_from("workbench").unwrap(),
            workspace_id: None,
            session_id: None,
            panel_id: None,
            result_ref: None,
        },
    }
}

#[track_caller]
pub(super) fn success(reply: RpcReply) -> RpcResult {
    match reply {
        RpcReply::Success { result, .. } => *result,
        RpcReply::Failure { error, .. } => panic!("Host rejected test request: {}", error.code),
    }
}

pub(super) fn invoke_request(
    client: &HostClient,
    action: &str,
    target: Target,
    params: Value,
) -> RpcRequest {
    let attachment = client.attachment();
    let query = query(attachment, target, action, params);
    let call = Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id: query.request_id,
        request_context: attachment.request_context.clone(),
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        expected_revision: None,
        lease_id: None,
        execution_mode: None,
        workspace_startup: None,
    };
    RpcRequest::Invoke(call)
}

pub(super) async fn invoke(
    client: &HostClient,
    action: &str,
    target: Target,
    params: Value,
) -> Operation {
    let RpcResult::Operation(accepted) = success(
        client
            .request(invoke_request(client, action, target, params))
            .await
            .unwrap(),
    ) else {
        panic!("Missing operation receipt");
    };
    wait_operation(client, &accepted.operation.operation_id).await
}

pub(super) async fn wait_operation(client: &HostClient, operation_id: &Id) -> Operation {
    let attachment = client.attachment();
    timeout(Duration::from_secs(8), async {
        loop {
            let target = Target {
                host_id: attachment.host_id.clone(),
                kind: ResourceKind::try_from("operation").unwrap(),
                id: operation_id.clone(),
                session_id: None,
                session_epoch: None,
            };
            let reply = client
                .request(RpcRequest::OperationGet(self::query(
                    attachment,
                    target,
                    "operation.get",
                    json!({"operationId": operation_id}),
                )))
                .await
                .unwrap();
            let RpcResult::Operation(receipt) = success(reply) else {
                panic!("Missing operation result");
            };
            match receipt.operation.state {
                OperationState::Queued
                | OperationState::Running
                | OperationState::CancelRequested => {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                _ => return receipt.operation,
            }
        }
    })
    .await
    .unwrap()
}

async fn read_takeover(operator: &HostClient) -> Option<BrowserTakeoverRequest> {
    let attachment = operator.attachment();
    let target = Target {
        host_id: attachment.host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: attachment.host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let RpcResult::Snapshot(snapshot) = success(
        operator
            .request(RpcRequest::StateSnapshot(query(
                attachment,
                target,
                "state.snapshot",
                json!({"scopeId":"host.activity"}),
            )))
            .await
            .unwrap(),
    ) else {
        panic!("Missing activity snapshot");
    };
    let snapshot: ActivitySnapshot =
        serde_json::from_value(serde_json::to_value(snapshot.state).unwrap()).unwrap();
    snapshot.pending_takeover
}

pub(super) async fn wait_takeover(
    operator: &HostClient,
    present: bool,
) -> Option<BrowserTakeoverRequest> {
    timeout(Duration::from_secs(8), async {
        loop {
            let state = read_takeover(operator).await;
            if state.is_some() == present {
                return state;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap()
}
