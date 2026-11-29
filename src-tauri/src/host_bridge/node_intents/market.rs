//! 控制身份只用于当前本机窗口的市场查询和已接纳市场安装的取消。
use super::{DesktopHostBridge, document_request_id, params};
use serial_workbench_core::*;

fn query(
    attachment: &AttachResult,
    action: BuiltinAction,
    target: Target,
    value: impl serde::Serialize,
) -> HostResult<Query> {
    let spec = action.spec();
    Ok(Query {
        protocol_version: attachment.protocol_version.clone(),
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: document_request_id()?,
        action_id: spec.action_id.clone(),
        target,
        params: params(value)?,
        reveal_target: spec.reveal_target.clone(),
    })
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_search_node_market(
    window: tauri::WebviewWindow,
    generation: U64,
    params: NodeMarketSearchParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<NodeMarketSearchResult> {
    state.bind_window(&window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    let target = Target {
        host_id: attachment.host_id.clone(),
        kind: ResourceKind::try_from("host")?,
        id: attachment.host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let query = query(&attachment, BuiltinAction::NodeMarketSearch, target, params)?;
    let reply = state
        .control_request_at_generation(window, generation, RpcRequest::Query(query))
        .await?;
    match reply {
        RpcReply::Success { result, .. } => match *result {
            RpcResult::Query(QueryResult::NodeMarketSearch(page)) => Ok(page),
            _ => Err(HostError::new("INTERNAL", "Invalid market search response")),
        },
        RpcReply::Failure { error, .. } => Err(error),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_cancel_node_market_install(
    window: tauri::WebviewWindow,
    generation: U64,
    operation_id: Id,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    state.bind_window(&window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    let target = Target {
        host_id: attachment.host_id.clone(),
        kind: ResourceKind::try_from("operation")?,
        id: operation_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let read = query(
        &attachment,
        BuiltinAction::OperationGet,
        target.clone(),
        OperationGetParams::ById {
            operation_id,
            request_context: None,
        },
    )?;
    let reply = state
        .control_request_at_generation(window, generation, RpcRequest::OperationGet(read))
        .await?;
    match reply {
        RpcReply::Success { result, .. } if matches!(*result, RpcResult::Operation(ref operation) if operation.operation.action_id.as_str() == "node.market.install") =>
            {}
        RpcReply::Success { .. } => {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Operation is not a market installation",
            ));
        }
        RpcReply::Failure { error, .. } => return Err(error),
    }
    let action = BuiltinAction::OperationCancel.spec();
    let call = Call {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id,
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id,
        request_context: attachment.request_context,
        request_id: document_request_id()?,
        action_id: action.action_id.clone(),
        target,
        params: params(OperationCancelParams {
            reason: CancelReason::User,
        })?,
        reveal_target: action.reveal_target.clone(),
        expected_revision: None,
        lease_id: None,
        execution_mode: Some(ExecutionMode::Independent),
        workspace_startup: None,
    };
    let reply = state
        .control_request_at_generation(window, generation, RpcRequest::OperationCancel(call))
        .await?;
    match reply {
        RpcReply::Success { result, .. } => match *result {
            RpcResult::Operation(result) => Ok(result.operation),
            _ => Err(HostError::new(
                "INTERNAL",
                "Invalid market cancellation response",
            )),
        },
        RpcReply::Failure { error, .. } => Err(error),
    }
}
