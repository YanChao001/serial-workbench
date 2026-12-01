//! 本机控制连接上的烧录查询、提交和回查。
use super::{DesktopHostBridge, local_request_id};
use crate::file_resource_commands::reply;
use serial_workbench_core::*;

fn session_target(attachment: &AttachResult, target: &Target) -> HostResult<()> {
    target.validate()?;
    if target.host_id != attachment.host_id {
        return Err(HostError::new(
            "HOST_ID_MISMATCH",
            "Session belongs to another Host",
        ));
    }
    if target.kind.as_str() != "session"
        || target.session_id.as_ref() != Some(&target.id)
        || target.session_epoch.is_none()
    {
        return Err(invalid());
    }
    Ok(())
}

fn invalid() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid local firmware request")
}

fn query(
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
        request_id: local_request_id()?,
        action_id: spec.action_id.clone(),
        target,
        params: serde_json::to_value(params)
            .and_then(serde_json::from_value)
            .map_err(|_| invalid())?,
        reveal_target: spec.reveal_target.clone(),
    })
}

fn call(attachment: &AttachResult, query: Query, request_id: RequestId) -> Call {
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

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_firmware_recipes(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<SerialToolRecipeList> {
    state.bind_window(&window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    session_target(&attachment, &target)?;
    let request = query(
        &attachment,
        target,
        BuiltinAction::SerialToolRecipes,
        EmptyParams {},
    )?;
    match reply(
        state
            .control_request_at_generation(window, generation, RpcRequest::Query(request))
            .await?,
    )? {
        RpcResult::Query(QueryResult::SerialToolRecipes(recipes)) => Ok(recipes),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_start_firmware(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    request_id: RequestId,
    params: ToolHandoffParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    state.bind_window(&window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    session_target(&attachment, &target)?;
    if params.recipe.is_none() || params.esptool.is_some() {
        return Err(invalid());
    }
    let prepare = query(&attachment, target, BuiltinAction::ToolHandoff, params)?;
    let request = RpcRequest::Invoke(call(&attachment, prepare, request_id));
    match reply(
        state
            .control_request_at_generation(window, generation, request)
            .await?,
    )? {
        RpcResult::Operation(result) => Ok(result.operation),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_firmware_operation(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    request_id: RequestId,
    cancel: bool,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Option<Operation>> {
    state.bind_window(&window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    session_target(&attachment, &target)?;
    let host = Target {
        host_id: attachment.host_id.clone(),
        kind: ResourceKind::try_from("host")?,
        id: attachment.host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let lookup = query(
        &attachment,
        host,
        BuiltinAction::OperationGet,
        OperationGetParams::ByRequest {
            actor_id: attachment.actor_id.clone(),
            request_id: request_id.clone(),
            request_context: attachment.request_context.clone(),
        },
    )?;
    let operation = match reply(
        state
            .control_request_at_generation(window, generation, RpcRequest::Query(lookup))
            .await?,
    ) {
        Ok(RpcResult::Query(QueryResult::Operation(result))) => result.operation,
        Err(error) if error.code == "NOT_FOUND" => return Ok(None),
        Err(error) => return Err(error),
        _ => return Err(invalid()),
    };
    if operation.action_id.as_str() != BuiltinAction::ToolHandoff.action_id()
        || operation.target != target
        || operation.request_id != request_id
    {
        return Err(invalid());
    }
    if cancel && !operation.state.is_terminal() {
        let operation_target = Target {
            host_id: attachment.host_id.clone(),
            kind: ResourceKind::try_from("operation")?,
            id: operation.operation_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let prepared = query(
            &attachment,
            operation_target,
            BuiltinAction::OperationCancel,
            OperationCancelParams {
                reason: CancelReason::User,
            },
        )?;
        let id = prepared.request_id.clone();
        let request = RpcRequest::Invoke(call(&attachment, prepared, id));
        match reply(
            state
                .control_request_at_generation(window, generation, request)
                .await?,
        )? {
            RpcResult::Operation(_) => {}
            _ => return Err(invalid()),
        }
    }
    Ok(Some(operation))
}
