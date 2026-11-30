//! Provenance of a specific confirmed send and its user-selected device readback.
use crate::{
    node_packages::{KERMIT_RECEIVE, KERMIT_SEND, is_known_file_protocol_archive},
    storage::Store,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serial_workbench_core::*;

pub(crate) struct ReadbackFiles {
    pub files: [ObjectRef; 2],
    pub lengths: [U64; 2],
    pub retry: Option<ReadbackRetry>,
}

pub(crate) struct ReadbackRetry {
    pub name: String,
    pub final_ack_operation: Id,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendReceipt {
    outcome: String,
    data_bytes: U64,
    peer_acknowledged: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadbackReceipt {
    outcome: String,
    data_bytes: U64,
    file_id: Id,
    name: String,
    final_ack_operation_id: Option<Id>,
}

pub(crate) fn bind(
    store: &Store,
    actor_id: &Id,
    target: &Target,
    params: TransferReadbackParams,
    overwrite_name: Option<String>,
) -> HostResult<ReadbackFiles> {
    if target.kind.as_str() != "session" || params.send_operation_id == params.readback_operation_id
    {
        return Err(unavailable());
    }
    let (sent, input) = retained(
        store,
        actor_id,
        target,
        &params.send_operation_id,
        KERMIT_SEND,
    )?;
    let (returned, _) = retained(
        store,
        actor_id,
        target,
        &params.readback_operation_id,
        KERMIT_RECEIVE,
    )?;
    let timestamp = |value: &Timestamp| {
        chrono::DateTime::parse_from_rfc3339(value.as_str()).map_err(|_| unavailable())
    };
    if timestamp(sent.settled_at.as_ref().ok_or_else(unavailable)?)?
        > timestamp(&returned.accepted_at)?
    {
        return Err(unavailable());
    }
    let input: KermitSendParams = decode(&input.ok_or_else(unavailable)?)?;
    let send: SendReceipt = receipt(store, &sent.operation_id)?;
    let readback: ReadbackReceipt = receipt(store, &returned.operation_id)?;
    if send.outcome != "completed" || !send.peer_acknowledged || readback.outcome != "completed" {
        return Err(unavailable());
    }
    let retry = overwrite_name
        .map(|name| {
            if input.name != name || readback.name != name {
                return Err(retry_unavailable());
            }
            Ok(ReadbackRetry {
                name,
                final_ack_operation: readback
                    .final_ack_operation_id
                    .ok_or_else(retry_unavailable)?,
            })
        })
        .transpose()?;
    let file = ObjectRef {
        host_id: returned.execution_host_id,
        kind: ResourceKind::try_from("file")?,
        id: readback.file_id,
        // The publication creates a new ReadFile record with a fixed revision of one.
        revision: Some(1.into()),
    };
    Ok(ReadbackFiles {
        files: [input.source_ref, file],
        lengths: [send.data_bytes, readback.data_bytes],
        retry,
    })
}

pub(crate) fn retry_unavailable() -> HostError {
    HostError::new(
        "READBACK_RETRY_UNAVAILABLE",
        "The device file name or the current channel state does not allow this retry",
    )
}

fn retained(
    store: &Store,
    actor_id: &Id,
    target: &Target,
    id: &Id,
    action: &str,
) -> HostResult<(Operation, Option<JsonObject>)> {
    let (operation, params) = store.retained_operation(id).map_err(|_| unavailable())?;
    if operation.target != *target
        || operation.execution_host_id != target.host_id
        || operation.actor_id != *actor_id
        || operation.action_id.as_str() != action
        || operation.state != OperationState::Succeeded
        || !matches!(&operation.result, Some(ActionResult::Reference(result))
            if result.result_ref.id == *id
                && result.result_ref.host_id == operation.execution_host_id
                && result.result_ref.kind.as_str() == "plugin_result")
    {
        return Err(unavailable());
    }
    let plugin = store.plugin_operation(id).map_err(|_| unavailable())?;
    if !is_known_file_protocol_archive(&plugin.package, &plugin.archive_sha256) {
        return Err(unavailable());
    }
    Ok((operation, params))
}

pub(crate) fn decode<T: serde::de::DeserializeOwned>(params: &JsonObject) -> HostResult<T> {
    serde_json::from_value(serde_json::to_value(params).map_err(|_| unavailable())?)
        .map_err(|_| unavailable())
}

fn receipt<T: serde::de::DeserializeOwned>(store: &Store, id: &Id) -> HostResult<T> {
    let saved = store.plugin_result(id).map_err(|_| unavailable())?;
    let bytes = STANDARD
        .decode(saved.bytes_base64.as_str())
        .map_err(|_| unavailable())?;
    serde_json::from_slice(&bytes).map_err(|_| unavailable())
}

fn unavailable() -> HostError {
    HostError::new(
        "READBACK_EVIDENCE_UNAVAILABLE",
        "Readback requires two completed signed Kermit transfers in order on the same session",
    )
}
