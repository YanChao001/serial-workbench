use crate::{Id, Target};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SerialBridgeParams {
    Status {
        target: Target,
    },
    Start {
        target: Target,
        address: String,
        allowed_peers: Vec<String>,
        allow_write: bool,
    },
    Link {
        target: Target,
        peer: Target,
    },
    Stop {
        target: Target,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialBridgeStatus {
    pub target: Target,
    pub serial_bridge: SerialBridgeState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SerialBridgeState {
    Stopped {},
    Linked {
        peer: Target,
        stopping: bool,
    },
    Listening {
        address: String,
        allowed_peers: Vec<String>,
        allow_write: bool,
        peers: Vec<SerialBridgePeerStatus>,
    },
    Stopping {
        address: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialBridgePeerStatus {
    pub actor_id: Id,
    pub address: String,
    pub can_write: bool,
}
