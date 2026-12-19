use serial_workbench_core::*;
use std::{
    ffi::CString,
    os::fd::{AsRawFd, FromRawFd, IntoRawFd, OwnedFd},
    sync::{Arc, OnceLock},
    thread::JoinHandle,
    time::{Duration, Instant},
};

pub(super) fn os_error(errno: i32) -> BackendError {
    let code = match errno {
        libc::ENOENT => "DEVICE_NOT_FOUND",
        libc::EIO | libc::ENODEV | libc::ENXIO | libc::EBADF => "BACKEND_DISCONNECTED",
        libc::EACCES | libc::EPERM => "ACCESS_DENIED",
        libc::EBUSY => "DEVICE_BUSY",
        libc::EINVAL | libc::ENOTTY | libc::ENOSYS => "UNSUPPORTED_CAPABILITY",
        libc::EINTR => "CANCELLED",
        _ => "BACKEND_IO",
    };
    super::native_error(code, errno as u64)
}
pub(super) fn last_error() -> BackendError {
    os_error(
        std::io::Error::last_os_error()
            .raw_os_error()
            .unwrap_or(libc::EIO),
    )
}

struct PortResource {
    fd: Option<OwnedFd>,
    claim: super::SerialClaim,
    clear_exclusive: bool,
    closed: Arc<PortClosed>,
}
#[derive(Debug, Default)]
struct PortClosed {
    result: std::sync::Mutex<Option<HostResult<()>>>,
}
impl BackendCleanup for PortClosed {
    fn poll(&self) -> Option<HostResult<()>> {
        self.result.lock().ok()?.clone()
    }
}
impl PortResource {
    fn new(fd: OwnedFd, claim: super::SerialClaim, clear_exclusive: bool) -> Self {
        Self {
            fd: Some(fd),
            claim,
            clear_exclusive,
            closed: Arc::new(PortClosed::default()),
        }
    }
    fn raw(&self) -> i32 {
        self.fd
            .as_ref()
            .expect("live serial descriptor")
            .as_raw_fd()
    }
}
impl Drop for PortResource {
    fn drop(&mut self) {
        let Some(fd) = self.fd.take() else {
            return;
        };
        // PTY 可能由独立资源保持存活，关闭某次会话时需去掉独占标志。
        let unlock = if self.clear_exclusive
            && unsafe { libc::ioctl(fd.as_raw_fd(), libc::TIOCNXCL as _) } < 0
        {
            Err(*last_error().error)
        } else {
            Ok(())
        };
        // close 失败也不重试 fd；编号可能已经被系统重用。
        let result = if unsafe { libc::close(fd.into_raw_fd()) } < 0 {
            let error = last_error();
            self.claim
                .isolated
                .store(true, std::sync::atomic::Ordering::SeqCst);
            Err(*error.error)
        } else {
            self.claim.confirm_release().and(unlock)
        };
        if let Ok(mut closed) = self.closed.result.lock() {
            *closed = Some(result);
        }
    }
}
struct UnixPort {
    peer: Option<super::pty_pair::Peer>,
    #[cfg(target_os = "linux")]
    line_errors: Option<super::linux_line_errors::Monitor>,
    port: Option<Arc<PortResource>>,
    configuration: SerialConfiguration,
    capabilities: TransportCapabilities,
}
pub(super) fn open(
    device: &DeviceDescriptor,
    config: &SerialConfiguration,
    claim: super::SerialClaim,
    peer: Option<super::pty_pair::Peer>,
) -> BackendResult<Box<dyn super::NativePort>> {
    let path = CString::new(device.system_name.as_bytes())
        .map_err(|_| super::unsupported("Invalid discovered serial locator"))?;
    let flags = libc::O_RDWR | libc::O_NOCTTY | libc::O_NONBLOCK | libc::O_CLOEXEC;
    #[cfg(all(target_os = "macos", debug_assertions, feature = "firmware-e2e"))]
    let fixture_pty = super::macos_test_provider::is_fixture_descriptor(device);
    #[cfg(not(all(target_os = "macos", debug_assertions, feature = "firmware-e2e")))]
    let fixture_pty = false;
    let flags = if fixture_pty {
        flags | libc::O_NOFOLLOW
    } else {
        flags
    };
    let fd = unsafe { libc::open(path.as_ptr(), flags) };
    if fd < 0 {
        return Err(last_error());
    }
    let owned = unsafe { OwnedFd::from_raw_fd(fd) };
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(fd, stat.as_mut_ptr()) } < 0 {
        return Err(last_error());
    }
    let stat = unsafe { stat.assume_init() };
    if stat.st_mode & libc::S_IFMT != libc::S_IFCHR {
        return Err(super::unsupported(
            "Discovered locator is not a character device",
        ));
    }
    #[cfg(all(target_os = "macos", debug_assertions, feature = "firmware-e2e"))]
    if fixture_pty {
        super::macos_test_provider::confirm_open(device, &stat)?;
    }
    let clear_exclusive = fixture_pty || super::pty_pair::is_managed(device);
    let capabilities = if clear_exclusive {
        super::pty_capabilities()
    } else {
        super::serial_capabilities()
    };
    #[cfg(target_os = "linux")]
    let capabilities =
        super::linux::tty0tty_capabilities_at_open(device, stat.st_rdev)?.unwrap_or(capabilities);
    if unsafe { libc::ioctl(fd, libc::TIOCEXCL as _) } < 0 {
        return Err(last_error());
    }
    let mut port = UnixPort {
        peer,
        #[cfg(target_os = "linux")]
        line_errors: None,
        port: Some(Arc::new(PortResource::new(owned, claim, clear_exclusive))),
        configuration: config.clone(),
        capabilities,
    };
    #[cfg(target_os = "linux")]
    if !clear_exclusive {
        // The snapshot is optional for ordinary I/O. RTS changes require a fresh read below.
        if let Ok(settings) = super::linux_rs485::read(fd) {
            super::linux_rs485::apply(&mut port.capabilities, settings);
        }
    }
    let application = super::NativePort::configure(&mut port, config)?;
    super::require_applied(&application)?;
    #[cfg(target_os = "linux")]
    if !clear_exclusive {
        port.line_errors = super::linux_line_errors::read(fd)
            .map(|initial| super::linux_line_errors::Monitor::new(initial, Instant::now()));
    }
    Ok(Box::new(port))
}
impl UnixPort {
    #[cfg(target_os = "linux")]
    fn require_free_rts(&self) -> BackendResult<()> {
        if self.capabilities.driver_rs485.is_some()
            || super::linux_rs485::read(self.fd()?)?.is_some()
        {
            return Err(
                HostError::new("CONTROL_CONFLICT", "Driver manages serial direction").into(),
            );
        }
        Ok(())
    }
    fn resource(&self) -> BackendResult<&Arc<PortResource>> {
        self.port
            .as_ref()
            .ok_or_else(|| HostError::new("BACKEND_DISCONNECTED", "Serial port is closed").into())
    }
    fn fd(&self) -> BackendResult<i32> {
        Ok(self.resource()?.raw())
    }
}
fn ready(fd: i32, event: i16, wait: Duration) -> BackendResult<bool> {
    let deadline = Instant::now() + wait;
    loop {
        let mut poll = libc::pollfd {
            fd,
            events: event,
            revents: 0,
        };
        let remaining = deadline.saturating_duration_since(Instant::now());
        let millis = remaining.as_millis().min(i32::MAX as u128) as i32;
        let result = unsafe { libc::poll(&mut poll, 1, millis) };
        if result < 0 {
            let errno = std::io::Error::last_os_error()
                .raw_os_error()
                .unwrap_or(libc::EIO);
            if errno == libc::EINTR && Instant::now() < deadline {
                continue;
            }
            return Err(os_error(errno));
        }
        if result == 0 {
            return Ok(false);
        }
        if poll.revents & event != 0 {
            return Ok(true);
        }
        if poll.revents & (libc::POLLHUP | libc::POLLERR | libc::POLLNVAL) != 0 {
            return Err(os_error(libc::EIO));
        }
        if Instant::now() >= deadline {
            return Ok(false);
        }
    }
}
impl super::NativePort for UnixPort {
    #[cfg(target_os = "linux")]
    fn line_error_reports(&self) -> Option<LineErrorSource> {
        self.line_errors
            .as_ref()
            .map(|monitor| monitor.reports.clone())
    }
    fn capabilities(&self) -> TransportCapabilities {
        self.capabilities.clone()
    }
    fn read(&mut self, limit: usize, wait: Duration) -> BackendResult<ReadBlock> {
        let fd = self.fd()?;
        #[cfg(target_os = "linux")]
        if let Some(monitor) = &mut self.line_errors {
            monitor.sample(Instant::now(), || super::linux_line_errors::read(fd));
        }
        if limit == 0 || !ready(fd, libc::POLLIN, wait)? {
            return Ok(ReadBlock {
                bytes: Arc::from([]),
                message: None,
            });
        }
        let mut bytes = vec![0u8; limit.min(16384)];
        let count = unsafe { libc::read(fd, bytes.as_mut_ptr().cast(), bytes.len()) };
        if count < 0 {
            let errno = std::io::Error::last_os_error()
                .raw_os_error()
                .unwrap_or(libc::EIO);
            if matches!(errno, libc::EAGAIN | libc::EINTR) {
                return Ok(ReadBlock {
                    bytes: Arc::from([]),
                    message: None,
                });
            }
            return Err(os_error(errno));
        }
        if count == 0 {
            return Err(os_error(libc::EIO));
        }
        bytes.truncate(count as usize);
        Ok(ReadBlock {
            bytes: bytes.into(),
            message: None,
        })
    }
    fn begin_write(
        &mut self,
        bytes: WritePayload,
        wait: Duration,
        cancelled: Arc<std::sync::atomic::AtomicBool>,
        closing: Arc<std::sync::atomic::AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        let resource = self.resource()?.clone();
        let isolated = resource.claim.isolated.clone();
        Ok(super::start_write_job(
            bytes,
            wait,
            cancelled,
            closing,
            isolated,
            move |bytes, deadline, signals, progress| {
                prepare_cancel_signal();
                let fd = resource.raw();
                Ok(write_remaining(
                    &bytes,
                    deadline,
                    &signals,
                    &progress,
                    |bytes| {
                        let count = unsafe { libc::write(fd, bytes.as_ptr().cast(), bytes.len()) };
                        // 立即读取 write 的 errno，避免后续互斥锁或 poll 调用覆盖。
                        if count < 0 {
                            Err(std::io::Error::last_os_error()
                                .raw_os_error()
                                .unwrap_or(libc::EIO))
                        } else {
                            Ok(count as usize)
                        }
                    },
                    |wait| ready(fd, libc::POLLOUT, wait),
                ))
            },
        ))
    }
    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        #[cfg(target_os = "linux")]
        if config.flow_control == FlowControl::RtsCts {
            self.require_free_rts()?;
        }
        #[cfg(target_os = "linux")]
        let application = super::linux::configure(self.fd()?, config)?;
        #[cfg(target_os = "macos")]
        let application = super::macos::configure(self.fd()?, config)?;
        self.configuration = serde_json::from_value(
            serde_json::to_value(&application.readback)
                .map_err(|_| super::unsupported("Invalid configuration readback"))?,
        )
        .map_err(|_| super::unsupported("Invalid configuration readback"))?;
        Ok(application)
    }
    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
        let fd = self.fd()?;
        match command {
            ControlCommand::TerminalSize(params) => self
                .peer
                .as_ref()
                .ok_or_else(|| super::unsupported("A managed PTY pair is required"))?
                .size(&self.resource()?.claim.claims, params)
                .map(ControlResult::TerminalSize),
            ControlCommand::SetLine { line, value } => {
                super::check_line(&self.configuration, line)?;
                #[cfg(target_os = "linux")]
                if line == ControlLine::Rts {
                    self.require_free_rts()?;
                }
                let bits = match line {
                    ControlLine::Dtr => libc::TIOCM_DTR,
                    ControlLine::Rts => libc::TIOCM_RTS,
                };
                let command = if value {
                    libc::TIOCMBIS
                } else {
                    libc::TIOCMBIC
                };
                if unsafe { libc::ioctl(fd, command as _, &bits) } < 0 {
                    return Err(last_error());
                }
                let mut actual = 0;
                if unsafe { libc::ioctl(fd, libc::TIOCMGET as _, &mut actual) } < 0 {
                    return Err(last_error());
                }
                Ok(ControlResult::Line {
                    line,
                    value: actual & bits != 0,
                })
            }
            ControlCommand::AssertBreak | ControlCommand::ClearBreak => {
                let asserted = matches!(command, ControlCommand::AssertBreak);
                let request = if asserted {
                    libc::TIOCSBRK
                } else {
                    libc::TIOCCBRK
                };
                if unsafe { libc::ioctl(fd, request as _) } < 0 {
                    return Err(last_error());
                }
                Ok(ControlResult::Break { asserted })
            }
            ControlCommand::QueueStatus => {
                let mut count: libc::c_int = 0;
                if unsafe { libc::ioctl(fd, libc::TIOCOUTQ as _, &mut count) } < 0 {
                    return Err(last_error());
                }
                Ok(ControlResult::Queue {
                    pending_bytes: u64::try_from(count)
                        .map_err(|_| super::unsupported("Driver returned a negative queue count"))?
                        .into(),
                })
            }
            ControlCommand::ModemStatus => {
                let mut bits = 0;
                if unsafe { libc::ioctl(fd, libc::TIOCMGET as _, &mut bits) } < 0 {
                    return Err(last_error());
                }
                Ok(ControlResult::Modem {
                    cts: bits & libc::TIOCM_CTS != 0,
                    dsr: bits & libc::TIOCM_DSR != 0,
                    ring: bits & libc::TIOCM_RI != 0,
                    carrier: bits & libc::TIOCM_CD != 0,
                })
            }
            ControlCommand::Purge { direction } => {
                let queue = match direction {
                    PurgeDirection::Rx => libc::TCIFLUSH,
                    PurgeDirection::Tx => libc::TCOFLUSH,
                    PurgeDirection::Both => libc::TCIOFLUSH,
                };
                if unsafe { libc::tcflush(fd, queue) } < 0 {
                    return Err(last_error());
                }
                Ok(ControlResult::Purged {
                    ranges: vec![],
                    unknown_extent: true,
                })
            }
        }
    }
    fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        let resource = self.resource()?.clone();
        let isolated = resource.claim.isolated.clone();
        Ok(super::start_drain_job(request, isolated, move || {
            prepare_cancel_signal();
            if unsafe { libc::tcdrain(resource.raw()) } < 0 {
                Err(last_error())
            } else {
                Ok(())
            }
        }))
    }
    fn close(&mut self) -> BackendResult<()> {
        let Some(resource) = self.port.take() else {
            return Ok(());
        };
        #[cfg(target_os = "linux")]
        if let Some(mut monitor) = self.line_errors.take() {
            monitor.update(super::linux_line_errors::read(resource.raw()));
        }
        let closed = resource.closed.clone();
        resource
            .claim
            .isolated
            .store(true, std::sync::atomic::Ordering::SeqCst);
        drop(resource);
        match closed.poll() {
            Some(Ok(())) => Ok(()),
            result => {
                let mut error =
                    BackendError::from(result.and_then(Result::err).unwrap_or_else(|| {
                        HostError::new(
                            "CONTROL_UNKNOWN",
                            "Native I/O still owns the serial descriptor",
                        )
                    }));
                error.cleanup = Some(closed);
                Err(error)
            }
        }
    }
}
fn write_remaining(
    bytes: &[u8],
    deadline: Instant,
    signals: &super::WriteSignals,
    progress: &Arc<std::sync::Mutex<super::WriteProgress>>,
    mut submit: impl FnMut(&[u8]) -> Result<usize, i32>,
    mut wait_ready: impl FnMut(Duration) -> BackendResult<bool>,
) -> BackendWrite {
    let mut accepted = 0;
    while accepted < bytes.len() {
        if accepted > 0 && Instant::now() >= deadline {
            return write_receipt(
                accepted,
                Some(HostError::new("WRITE_TIMEOUT", "Serial write wait expired")),
            );
        }
        if !super::publish_write_submission(progress, signals, bytes.len()) {
            return write_receipt(
                accepted,
                Some(HostError::new(
                    "CANCELLED",
                    "Remaining serial bytes were not submitted",
                )),
            );
        }
        let errno = match submit(&bytes[accepted..]) {
            Ok(written) if written > 0 => {
                accepted += written;
                let mut progress = progress.lock().unwrap_or_else(|e| e.into_inner());
                progress.accepted = accepted;
                progress.submitted_end = accepted;
                continue;
            }
            Ok(_) => libc::EAGAIN,
            Err(errno) => errno,
        };
        progress
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .submitted_end = accepted;
        if !matches!(errno, libc::EAGAIN | libc::EINTR) {
            return write_receipt(accepted, Some(*os_error(errno).error));
        }
        if Instant::now() >= deadline {
            return write_receipt(
                accepted,
                Some(HostError::new("WRITE_TIMEOUT", "Serial write wait expired")),
            );
        }
        if let Err(error) = wait_ready(
            deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(5)),
        ) {
            return write_receipt(accepted, Some(*error.error));
        }
    }
    write_receipt(accepted, None)
}

fn write_receipt(accepted: usize, error: Option<HostError>) -> BackendWrite {
    BackendWrite {
        accepted_ranges: if accepted == 0 {
            vec![]
        } else {
            vec![super::range(0, accepted)]
        },
        unknown_ranges: vec![],
        error,
    }
}

static CANCEL_SIGNAL: OnceLock<bool> = OnceLock::new();
extern "C" fn interrupt_handler(_: libc::c_int) {}
fn prepare_cancel_signal() {
    let installed = *CANCEL_SIGNAL.get_or_init(|| unsafe {
        let mut previous = std::mem::MaybeUninit::<libc::sigaction>::uninit();
        if libc::sigaction(libc::SIGUSR2, std::ptr::null(), previous.as_mut_ptr()) < 0
            || previous.assume_init().sa_sigaction != libc::SIG_DFL
        {
            return false;
        }
        let mut action: libc::sigaction = std::mem::zeroed();
        action.sa_sigaction = interrupt_handler as *const () as usize;
        libc::sigemptyset(&mut action.sa_mask);
        action.sa_flags = 0;
        libc::sigaction(libc::SIGUSR2, &action, std::ptr::null_mut()) == 0
    });
    if installed {
        unsafe {
            let mut set = std::mem::zeroed();
            libc::sigemptyset(&mut set);
            libc::sigaddset(&mut set, libc::SIGUSR2);
            libc::pthread_sigmask(libc::SIG_UNBLOCK, &set, std::ptr::null_mut());
        }
    }
}
pub(super) fn interrupt_thread(join: &JoinHandle<()>) {
    use std::os::unix::thread::JoinHandleExt;
    // 发送方持有结果锁；worker 发布结果前不会退出，pthread_t 不会失效。
    if CANCEL_SIGNAL.get() == Some(&true) {
        unsafe {
            libc::pthread_kill(join.as_pthread_t(), libc::SIGUSR2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    type TestClaims = super::super::SerialClaims;
    fn isolated_descriptor() -> (UnixPort, TestClaims) {
        let id = Id::try_from("isolated-test-descriptor").unwrap();
        let claims = Arc::new(std::sync::Mutex::new(std::collections::HashMap::from([(
            super::super::SerialOwner::Native(id.clone()),
            vec![super::super::SerialAddress::locator("test-fd".to_owned())],
        )])));
        let resource = Arc::new(PortResource::new(
            tempfile::tempfile().unwrap().into(),
            super::super::SerialClaim {
                id,
                claims: claims.clone(),
                isolated: Arc::new(std::sync::atomic::AtomicBool::new(true)),
                released: false,
            },
            false,
        ));
        (
            UnixPort {
                peer: None,
                #[cfg(target_os = "linux")]
                line_errors: None,
                port: Some(resource),
                configuration: SerialConfiguration::default(),
                capabilities: super::super::serial_capabilities(),
            },
            claims,
        )
    }
    #[test]
    fn isolated_descriptor_releases_claim_after_confirmed_close() {
        let (mut port, claims) = isolated_descriptor();
        super::super::NativePort::close(&mut port).unwrap();
        assert!(claims.lock().unwrap().is_empty());
    }
    #[test]
    fn held_io_descriptor_retains_its_claim_until_actual_close() {
        let (mut port, claims) = isolated_descriptor();
        let held = port.port.as_ref().unwrap().clone();
        let error = super::super::NativePort::close(&mut port).unwrap_err();
        let completion = error.cleanup.expect("retained descriptor completion");
        assert_eq!(error.error.code, "CONTROL_UNKNOWN");
        assert!(completion.poll().is_none());
        assert!(!claims.lock().unwrap().is_empty());
        drop(held);
        assert_eq!(completion.poll(), Some(Ok(())));
        assert!(claims.lock().unwrap().is_empty());
    }
    fn signals() -> super::super::WriteSignals {
        super::super::WriteSignals {
            cancelled: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            closing: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            abandoned: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            isolated: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }
    #[test]
    fn deadline_after_a_short_write_keeps_the_prefix_and_never_submits_the_tail() {
        let mut calls = 0;
        let result = write_remaining(
            &[1, 2, 3],
            Instant::now(),
            &signals(),
            &Arc::new(std::sync::Mutex::new(super::super::WriteProgress::default())),
            |_| {
                calls += 1;
                Ok(1)
            },
            |_| panic!("positive short writes do not poll"),
        );
        assert_eq!(calls, 1);
        assert_eq!(result.accepted_ranges, [super::super::range(0, 1)]);
        assert!(result.unknown_ranges.is_empty());
        assert_eq!(result.error.unwrap().code, "WRITE_TIMEOUT");
    }
    #[test]
    fn io_failure_after_a_short_write_preserves_the_known_prefix() {
        for errno in [libc::EIO, libc::ENODEV] {
            let mut calls = 0;
            let result = write_remaining(
                &[1, 2, 3],
                Instant::now() + Duration::from_secs(1),
                &signals(),
                &Arc::new(std::sync::Mutex::new(super::super::WriteProgress::default())),
                |_| {
                    calls += 1;
                    if calls == 1 { Ok(1) } else { Err(errno) }
                },
                |_| panic!("disconnection does not poll"),
            );
            assert_eq!(result.accepted_ranges, [super::super::range(0, 1)]);
            assert!(result.unknown_ranges.is_empty());
            assert_eq!(result.error.unwrap().code, "BACKEND_DISCONNECTED");
        }
    }
    #[test]
    fn eio_and_enodev_are_disconnects_without_fabricated_write_acceptance() {
        for errno in [libc::EIO, libc::ENODEV] {
            let error = os_error(errno);
            assert_eq!(error.error.code, "BACKEND_DISCONNECTED");
            assert!(error.accepted_ranges.is_empty());
            assert!(error.unknown_ranges.is_empty());
        }
    }
}
