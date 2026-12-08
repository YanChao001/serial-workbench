//! 本机控制连接上的烧录查询、提交和回查。
use super::{DesktopHostBridge, local_request_id, reply_result};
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

fn host_target(attachment: &AttachResult) -> HostResult<Target> {
    Ok(Target {
        host_id: attachment.host_id.clone(),
        kind: ResourceKind::try_from("host")?,
        id: attachment.host_id.clone(),
        session_id: None,
        session_epoch: None,
    })
}

fn require_host_target(attachment: &AttachResult, target: &Target) -> HostResult<()> {
    if target != &host_target(attachment)? {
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
        request_id: local_request_id(),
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
    match reply_result(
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
    match reply_result(
        state
            .control_request_at_generation(window, generation, request)
            .await?,
    )? {
        RpcResult::Operation(result) => Ok(result.operation),
        _ => Err(invalid()),
    }
}

async fn host_firmware_query(
    window: &tauri::WebviewWindow,
    state: &DesktopHostBridge,
    generation: U64,
    target: Target,
    action: BuiltinAction,
    params: impl serde::Serialize,
) -> HostResult<QueryResult> {
    state.bind_window(window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    require_host_target(&attachment, &target)?;
    let request = query(&attachment, target, action, params)?;
    match reply_result(
        state
            .control_request_at_generation(window, generation, RpcRequest::Query(request))
            .await?,
    )? {
        RpcResult::Query(result) => Ok(result),
        _ => Err(invalid()),
    }
}

async fn start_host_firmware(
    window: &tauri::WebviewWindow,
    state: &DesktopHostBridge,
    generation: U64,
    target: Target,
    action: BuiltinAction,
    request_id: RequestId,
    params: impl serde::Serialize,
) -> HostResult<Operation> {
    state.bind_window(window)?;
    let window = window.label();
    let attachment = state
        .control_attachment_at_generation(window, generation)
        .await?;
    require_host_target(&attachment, &target)?;
    let prepared = query(&attachment, target, action, params)?;
    let request = RpcRequest::Invoke(call(&attachment, prepared, request_id));
    match reply_result(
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
pub(crate) async fn host_usb_dfu_profiles(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<UsbDfuProfileList> {
    match host_firmware_query(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::UsbDfuProfiles,
        EmptyParams {},
    )
    .await?
    {
        QueryResult::UsbDfuProfiles(value) => Ok(value),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_usb_dfu_targets(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    params: UsbDfuTargetsParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<UsbDfuTargetsResult> {
    match host_firmware_query(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::UsbDfuWritableTargets,
        params,
    )
    .await?
    {
        QueryResult::UsbDfuTargets(value) => Ok(value),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_open_ocd_profiles(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<OpenOcdProfileList> {
    match host_firmware_query(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::OpenOcdProfiles,
        EmptyParams {},
    )
    .await?
    {
        QueryResult::OpenOcdProfiles(value) => Ok(value),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_open_ocd_adapters(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    params: OpenOcdAdaptersParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<OpenOcdAdaptersResult> {
    match host_firmware_query(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::OpenOcdAdapters,
        params,
    )
    .await?
    {
        QueryResult::OpenOcdAdapters(value) => Ok(value),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_open_ocd_target(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    params: OpenOcdTargetParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<OpenOcdTargetResult> {
    match host_firmware_query(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::OpenOcdTarget,
        params,
    )
    .await?
    {
        QueryResult::OpenOcdTarget(value) => Ok(value),
        _ => Err(invalid()),
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_start_usb_dfu(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    request_id: RequestId,
    params: UsbDfuFlashParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    start_host_firmware(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::UsbDfuFlash,
        request_id,
        params,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_start_open_ocd(
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
    request_id: RequestId,
    params: OpenOcdFlashParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Operation> {
    start_host_firmware(
        &window,
        &state,
        generation,
        target,
        BuiltinAction::OpenOcdFlash,
        request_id,
        params,
    )
    .await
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
    let host = host_target(&attachment)?;
    let actions = if target.kind.as_str() == "host" {
        require_host_target(&attachment, &target)?;
        &[BuiltinAction::UsbDfuFlash, BuiltinAction::OpenOcdFlash][..]
    } else {
        session_target(&attachment, &target)?;
        &[BuiltinAction::ToolHandoff][..]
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
    let operation = match reply_result(
        state
            .control_request_at_generation(window, generation, RpcRequest::Query(lookup))
            .await?,
    ) {
        Ok(RpcResult::Query(QueryResult::Operation(result))) => result.operation,
        Err(error) if error.code == "NOT_FOUND" => return Ok(None),
        Err(error) => return Err(error),
        _ => return Err(invalid()),
    };
    if !actions
        .iter()
        .any(|action| operation.action_id.as_str() == action.action_id())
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
        match reply_result(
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
