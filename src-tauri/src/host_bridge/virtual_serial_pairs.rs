use super::{
    DesktopHostBridge,
    local_control::{call, host_target, query},
    reply_result,
};
use serial_workbench_core::*;
use std::time::Duration;

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum LocalVirtualPairChange {
    Create {},
    Release { pair_id: Id },
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_list_virtual_serial_pairs(
    window: tauri::WebviewWindow,
    generation: U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<VirtualSerialPairs> {
    state.bind_window(&window)?;
    let window = window.label();
    let attached = state
        .control_attachment_at_generation(window, generation)
        .await?;
    let request = query(
        &attached,
        host_target(&attached)?,
        BuiltinAction::VirtualSerialPairList,
        EmptyParams {},
    )?;
    match reply_result(
        state
            .control_request_at_generation(window, generation, RpcRequest::Query(request))
            .await?,
    )? {
        RpcResult::Query(QueryResult::VirtualSerialPairs(pairs)) => Ok(pairs),
        _ => Err(unexpected_response()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_change_virtual_serial_pair(
    window: tauri::WebviewWindow,
    generation: U64,
    change: LocalVirtualPairChange,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    state.bind_window(&window)?;
    let window = window.label();
    let attached = state
        .control_attachment_at_generation(window, generation)
        .await?;
    let target = host_target(&attached)?;
    let request = match change {
        LocalVirtualPairChange::Create {} => query(
            &attached,
            target,
            BuiltinAction::VirtualSerialPairCreate,
            EmptyParams {},
        )?,
        LocalVirtualPairChange::Release { pair_id } => query(
            &attached,
            target,
            BuiltinAction::VirtualSerialPairRelease,
            VirtualSerialPairRelease { pair_id },
        )?,
    };
    let request_id = request.request_id.clone();
    let call = call(&attached, request, request_id);
    let result = state
        .control_request_at_generation(window, generation, RpcRequest::Invoke(call.clone()))
        .await?;
    let mut operation = check_operation(reply_result(result)?, &call, None)?;
    let duration = tokio::time::Instant::now() + Duration::from_secs(5);
    let operation_id = operation.operation_id.clone();
    while !operation.state.is_terminal() {
        let target = Target {
            id: operation_id.clone(),
            kind: ResourceKind::try_from("operation")?,
            ..host_target(&attached)?
        };
        let request = query(
            &attached,
            target,
            BuiltinAction::OperationGet,
            OperationGetParams::ById {
                operation_id: operation_id.clone(),
                request_context: None,
            },
        )?;
        let next = tokio::time::timeout_at(duration, async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            state
                .control_request_at_generation(
                    window,
                    generation,
                    RpcRequest::OperationGet(request),
                )
                .await
        })
        .await;
        match next {
            Ok(result) => {
                operation = check_operation(reply_result(result?)?, &call, Some(&operation_id))?
            }
            Err(_) => break,
        }
    }
    Ok(operation)
}

fn check_operation(result: RpcResult, call: &Call, id: Option<&Id>) -> HostResult<Operation> {
    let RpcResult::Operation(value) = result else {
        return Err(unexpected_response());
    };
    let operation = value.operation;
    if id.is_some_and(|id| id != &operation.operation_id)
        || operation.action_id != call.action_id
        || operation.actor_id != call.actor_id
        || operation.request_id != call.request_id
        || operation.execution_host_id != call.host_id
        || operation.target != call.target
    {
        return Err(unexpected_response());
    }
    Ok(operation)
}

fn unexpected_response() -> HostError {
    HostError::new("INTERNAL", "Invalid virtual serial pair response")
}
