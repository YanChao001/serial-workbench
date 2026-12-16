//! 会话 owner 的后端边界；在途 TX/drain 轮询期间继续 RX，并保留部分写入证据。
use crate::*;
use std::{
    sync::{Arc, atomic::AtomicBool},
    time::Duration,
};

pub const MAX_CA_CERTIFICATE_BYTES: u64 = 32 * 1024;

pub type BackendResult<T> = Result<T, BackendError>;
/// 等待结果超时后仍由调用方持有的原生清理责任；poll 不阻塞。
pub trait BackendCleanup: std::fmt::Debug + Send + Sync {
    fn poll(&self) -> Option<HostResult<()>>;
}
#[derive(Debug, Clone)]
pub struct BackendError {
    pub error: Box<HostError>,
    pub accepted_ranges: Vec<ByteRange>,
    pub unknown_ranges: Vec<ByteRange>,
    pub cleanup: Option<Arc<dyn BackendCleanup>>,
}
impl From<HostError> for BackendError {
    fn from(error: HostError) -> Self {
        Self {
            error: Box::new(error),
            accepted_ranges: Vec::new(),
            unknown_ranges: Vec::new(),
            cleanup: None,
        }
    }
}
#[derive(Debug, Clone)]
pub struct ReadBlock {
    pub bytes: Arc<[u8]>,
    pub message: Option<MessageFragment>,
}
#[derive(Debug, Clone)]
pub struct BackendWrite {
    pub accepted_ranges: Vec<ByteRange>,
    pub unknown_ranges: Vec<ByteRange>,
    pub error: Option<HostError>,
}

/// 字节与其分配记账具有同一生命周期；未决原生任务必须保留整个载荷。
#[derive(Clone)]
pub struct WritePayload(WriteBytes);

#[derive(Clone)]
enum WriteBytes {
    Retained {
        bytes: Arc<[u8]>,
        _retention: Arc<dyn Send + Sync>,
    },
    Private(Arc<dyn AsRef<[u8]> + Send + Sync>),
}

impl WritePayload {
    pub fn owned(bytes: Arc<[u8]>) -> Self {
        Self::retained(bytes, Arc::new(()))
    }
    pub fn retained(bytes: Arc<[u8]>, retention: Arc<dyn Send + Sync>) -> Self {
        Self(WriteBytes::Retained {
            bytes,
            _retention: retention,
        })
    }
    /// 私有发送体沿用自身的析构，调用方无需把凭据复制成普通 Arc<[u8]>。
    pub fn private(bytes: impl AsRef<[u8]> + Send + Sync + 'static) -> Self {
        Self(WriteBytes::Private(Arc::new(bytes)))
    }
}
impl std::ops::Deref for WritePayload {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        match &self.0 {
            WriteBytes::Retained { bytes, .. } => bytes,
            WriteBytes::Private(bytes) => bytes.as_ref().as_ref(),
        }
    }
}
#[derive(Debug, Clone)]
pub struct ConfigApplication {
    pub fields: Vec<ConfigField>,
    pub readback: JsonObject,
}
#[derive(Debug, Clone)]
pub enum ControlCommand {
    TerminalSize(TerminalSizeParams),
    SetLine { line: ControlLine, value: bool },
    AssertBreak,
    ClearBreak,
    QueueStatus,
    ModemStatus,
    Purge { direction: PurgeDirection },
}
#[derive(Debug, Clone)]
pub enum ControlResult {
    TerminalSize(TerminalSizeReceipt),
    Line {
        line: ControlLine,
        value: bool,
    },
    LineUnknown {
        line: ControlLine,
        error: HostError,
    },
    Break {
        asserted: bool,
    },
    Queue {
        pending_bytes: U64,
    },
    Modem {
        cts: bool,
        dsr: bool,
        ring: bool,
        carrier: bool,
    },
    Drained {
        status: ControlStatus,
        error: Option<HostError>,
    },
    Purged {
        ranges: Vec<DirectionalRange>,
        unknown_extent: bool,
    },
}
#[derive(Debug, Clone)]
pub struct DrainRequest {
    pub wait: Duration,
    pub cancelled: Arc<AtomicBool>,
    pub closing: Arc<AtomicBool>,
}

/// poll 不阻塞 owner；未确认的原生工作在丢弃后仍须保留资源所有权。
pub trait PendingDrain: Send {
    fn poll(&mut self) -> Option<BackendResult<ControlResult>>;
}

pub trait PendingWrite: Send {
    /// 不阻塞 owner；已知前缀、在途未知区间与未提交尾部必须分别结算。
    fn poll(&mut self) -> Option<BackendResult<BackendWrite>>;
}

/// 非阻塞等待远程输出线的实际应答，继续让会话 owner 处理接收与关闭。
pub trait PendingLineControl: Send {
    fn poll(&mut self) -> Option<BackendResult<ControlResult>>;
}

pub type LineErrorSource = Arc<std::sync::Mutex<LineErrorReports>>;

pub trait Transport: Send {
    /// 返回本代连接的报告源，查询统计时不触发设备 I/O。
    fn line_error_reports(&self) -> Option<LineErrorSource> {
        None
    }
    fn capabilities(&self) -> TransportCapabilities;
    fn read(&mut self, limit: usize, wait: Duration) -> BackendResult<ReadBlock>;
    fn begin_write(
        &mut self,
        bytes: WritePayload,
        wait: Duration,
        cancelled: Arc<AtomicBool>,
        closing: Arc<AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>>;
    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication>;
    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult>;
    fn begin_line_control(
        &mut self,
        _line: ControlLine,
        _value: bool,
        _cancelled: Arc<AtomicBool>,
        _closing: Arc<AtomicBool>,
    ) -> Option<BackendResult<Box<dyn PendingLineControl>>> {
        None
    }
    fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>>;
    fn close(&mut self) -> BackendResult<()>;
}
