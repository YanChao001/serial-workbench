use crate::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

pub const NODE_PROTOCOL_FILE_MAX_CHUNK_BYTES: usize = 4096;
pub const XMODEM_FILE_MAX_BYTES: u64 = 64 * 1024 * 1024;
pub const YMODEM_BATCH_MAX_FILES: usize = 32;
pub const YMODEM_BATCH_MAX_BYTES: u64 = 256 * 1024 * 1024;
pub const ASCII_MAX_BYTES_PER_SECOND: u64 = 65_536;
pub const ASCII_MAX_LINE_DELAY_MS: u64 = 5_000;
pub const KERMIT_FILE_NAME_MAX_BYTES: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum TransferDigestAlgorithm {
    Md5,
    Sha256,
    Crc32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransferReadbackParams {
    pub send_operation_id: Id,
    pub readback_operation_id: Id,
    pub algorithm: TransferDigestAlgorithm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum TransferReadbackOutcome {
    Matched,
    Mismatch,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransferDigestSummary {
    pub bytes: U64,
    pub digest: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransferReadbackResult {
    pub outcome: TransferReadbackOutcome,
    pub algorithm: TransferDigestAlgorithm,
    pub send_operation_id: Id,
    pub readback_operation_id: Id,
    pub offset: U64,
    pub original: TransferDigestSummary,
    pub readback: TransferDigestSummary,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransferReadbackRetryParams {
    pub comparison: TransferReadbackParams,
    pub overwrite_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum TransferReadbackRetryOutcome {
    NotNeeded,
    Blocked,
    Acknowledged { bytes: U64 },
    Failed { error_code: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransferReadbackRetryResult {
    pub comparison: TransferReadbackResult,
    pub retry: TransferReadbackRetryOutcome,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KermitSendParams {
    pub source_ref: ObjectRef,
    pub name: String,
    pub start_event_seq: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KermitReceiveParams {
    pub target_ref: ObjectRef,
    pub start_event_seq: U64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum AsciiLineEnding {
    Preserve,
    Lf,
    Cr,
    Crlf,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AsciiSendParams {
    pub source_ref: ObjectRef,
    pub line_ending: AsciiLineEnding,
    pub bytes_per_second: U64,
    pub inter_line_ms: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct YmodemSourceFile {
    pub source_ref: ObjectRef,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct YmodemSendParams {
    pub sources: Vec<YmodemSourceFile>,
    pub start_event_seq: U64,
    pub block_bytes: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct YmodemReceiveParams {
    pub directory_ref: ObjectRef,
    pub start_event_seq: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ZmodemSendParams {
    pub source_ref: ObjectRef,
    pub name: String,
    pub start_event_seq: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ZmodemReceiveParams {
    pub target_ref: ObjectRef,
    pub start_event_seq: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "ObjectRef")]
    #[specta(type=ObjectRef, optional)]
    pub prefix_ref: Option<ObjectRef>,
}

/// 已经实际发布的文件。后续文件取消或失败时仍保留这些回执。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProtocolBatchFiles {
    pub file_refs: Vec<ObjectRef>,
    pub bytes: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct XmodemSendParams {
    pub source_ref: ObjectRef,
    pub start_event_seq: U64,
    pub block_bytes: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct XmodemReceiveParams {
    pub target_ref: ObjectRef,
    pub start_event_seq: U64,
    pub maximum_bytes: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub expected_bytes: Option<U64>,
}

/// 数据调用只能访问根操作在接纳时绑定的文件。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum NodeProtocolFileRequest {
    Describe,
    ArmedCursor,
    PrepareReadbackRetry,
    Read {
        offset: U64,
        max_bytes: U64,
    },
    Append {
        offset: U64,
        bytes_base64: Bytes,
    },
    Publish {
        length: U64,
    },
    SelectSource {
        ordinal: U64,
    },
    DescribePrefix,
    ReadPrefix {
        offset: U64,
        max_bytes: U64,
    },
    OpenResumableDestination {
        resumed_from: U64,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::identity::non_null_option"
        )]
        #[schemars(with = "U64")]
        #[specta(type=U64, optional)]
        expected_bytes: Option<U64>,
    },
    OpenDestination {
        name: String,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::identity::non_null_option"
        )]
        #[schemars(with = "U64")]
        #[specta(type=U64, optional)]
        expected_bytes: Option<U64>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum NodeProtocolFileResult {
    ArmedCursor {
        start_event_seq: U64,
    },
    Source {
        length: U64,
    },
    ReadbackRetrySource {
        length: U64,
        name: String,
        start_event_seq: U64,
    },
    Destination {
        maximum_bytes: U64,
    },
    Batch {
        maximum_files: U64,
        maximum_file_bytes: U64,
        maximum_batch_bytes: U64,
    },
    Read {
        offset: U64,
        bytes_base64: Bytes,
    },
    Appended {
        length: U64,
    },
    Published {
        length: U64,
        file_ref: ObjectRef,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferParams {
    pub source_ref: ObjectRef,
    pub offset: U64,
    pub length: U64,
    #[serde(default = "default_chunk_bytes")]
    pub chunk_bytes: U64,
    pub bytes_per_second: U64,
    pub inter_chunk_ms: U64,
    pub write_wait_ms: DurationMs,
}
fn default_chunk_bytes() -> U64 {
    4096.into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PasteTransferParams {
    #[serde(deserialize_with = "crate::session::tx_bytes")]
    #[schemars(schema_with = "crate::session::tx_bytes_schema")]
    #[specta(type=Bytes)]
    pub bytes_base64: Bytes,
    /// Send one UTF-8 scalar per chunk, using interChunkMs between writes.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "bool")]
    #[specta(type=bool, optional)]
    pub utf8_characters: Option<bool>,
    /// Minimum delay after a UTF-8 line ending (CR, LF or CRLF).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub inter_line_ms: Option<U64>,
    #[serde(default = "default_chunk_bytes")]
    pub chunk_bytes: U64,
    pub bytes_per_second: U64,
    pub inter_chunk_ms: U64,
    pub write_wait_ms: DurationMs,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferResult {
    pub requested: U64,
    pub accepted: U64,
    pub unknown: U64,
    pub receipts_ref: ObjectRef,
    pub peer_acknowledged: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferReceipt {
    pub source_offset: U64,
    pub receipt: TxReceipt,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Vec<ReplayTransmitSpan>")]
    #[specta(type = Vec<ReplayTransmitSpan>, optional)]
    pub replay_spans: Option<Vec<ReplayTransmitSpan>>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferReceiptsParams {
    pub receipts_ref: ObjectRef,
    pub start_ordinal: U64,
    pub max_receipts: U64,
    pub max_bytes: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferReceiptsResult {
    pub receipts_ref: ObjectRef,
    pub count: U64,
    pub receipts: Vec<FileTransferReceipt>,
    pub next_ordinal: U64,
    pub has_more: bool,
    pub sealed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferReadProgressParams {
    pub receipts_ref: ObjectRef,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileTransferReadProgress {
    pub receipts_ref: ObjectRef,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type = U64, optional)]
    pub read: Option<U64>,
}
