use super::{query, success};
use serde_json::{Value, json};
use serial_workbench_core::*;
use serial_workbench_host::{Host, ipc::HostServer};
use std::{sync::Arc, time::Duration};
use tokio::time::timeout;

struct VirtualOnly;

impl serial_workbench_host::device::DeviceProvider for VirtualOnly {
    fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
        Ok(vec![])
    }

    fn open(
        &self,
        _: &DeviceDescriptor,
        _: &SerialConfiguration,
    ) -> BackendResult<Box<dyn Transport>> {
        panic!("only Virtual Echo is available")
    }
}

pub(super) async fn virtual_host(server: &HostServer) -> Arc<Host> {
    Arc::new(
        Host::with_device_provider(
            server.store(),
            server.auth(),
            Arc::new(serial_workbench_host::clock::SystemClock::new().unwrap()),
            Arc::new(VirtualOnly),
        )
        .await
        .unwrap(),
    )
}

pub(super) fn call(attachment: &AttachResult, target: Target, action: &str, params: Value) -> Call {
    let query = query(attachment, target, action, params);
    Call {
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
    }
}

#[track_caller]
pub(super) fn operation(reply: RpcReply) -> Operation {
    let RpcResult::Operation(result) = success(reply) else {
        panic!("Host operation receipt expected");
    };
    result.operation
}

fn operation_query(attachment: &AttachResult, operation_id: &Id) -> Query {
    query(
        attachment,
        Target {
            kind: ResourceKind::try_from("operation").unwrap(),
            id: operation_id.clone(),
            host_id: attachment.host_id.clone(),
            session_id: None,
            session_epoch: None,
        },
        "operation.get",
        json!({"operationId": operation_id}),
    )
}

pub(super) async fn wait_for(
    send: &mut impl AsyncFnMut(RequestId, RpcRequest) -> RpcReply,
    actor: &AttachResult,
    operation_id: &Id,
    until_lease: bool,
) -> Operation {
    timeout(Duration::from_secs(5), async {
        loop {
            let query = operation_query(actor, operation_id);
            let state =
                operation(send(query.request_id.clone(), RpcRequest::OperationGet(query)).await);
            if state.state.is_terminal()
                || (until_lease && matches!(state.result, Some(ActionResult::Lease(_))))
            {
                break state;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("operation did not reach the expected state")
}

pub(super) async fn cancel_lease(
    send: &mut impl AsyncFnMut(RequestId, RpcRequest) -> RpcReply,
    actor: &AttachResult,
    target: &Target,
) -> Operation {
    let acquire = call(
        actor,
        target.clone(),
        "lease.acquire",
        json!({"kind":"exclusive","ttlMs":"30000"}),
    );
    let lease = operation(send(acquire.request_id.clone(), RpcRequest::Invoke(acquire)).await);
    let held = wait_for(send, actor, &lease.operation_id, true).await;
    assert_eq!(held.state, OperationState::Running, "{:?}", held.error);
    let Some(ActionResult::Lease(active)) = held.result else {
        panic!("expected a running lease");
    };
    assert_eq!(active.state, LeaseState::Active);
    assert_eq!(active.owner_operation_id, lease.operation_id);
    let cancel = call(
        actor,
        operation_query(actor, &lease.operation_id).target,
        "operation.cancel",
        json!({"reason":"user"}),
    );
    let cancel_id = cancel.request_id.clone();
    let receipt = operation(send(cancel_id.clone(), RpcRequest::OperationCancel(cancel)).await);
    assert_ne!(receipt.operation_id, lease.operation_id);
    let cancelled = wait_for(send, actor, &receipt.operation_id, false).await;
    assert_eq!(
        cancelled.state,
        OperationState::Succeeded,
        "{:?}",
        cancelled.error
    );
    assert_eq!(cancelled.request_id, cancel_id);
    let stopped = wait_for(send, actor, &lease.operation_id, false).await;
    assert_eq!(stopped.state, OperationState::Cancelled);
    assert_eq!(stopped.actor_id, actor.actor_id);
    assert_eq!(&stopped.target, target);
    let Some(ActionResult::Lease(expired)) = &stopped.result else {
        panic!("expected the cancelled lease");
    };
    assert_eq!(expired.lease_id, active.lease_id);
    assert_eq!(expired.state, LeaseState::Expired);
    stopped
}
