//! Owns a pair of private OS terminals and bridges their masters in byte mode.
use serial_workbench_core::{
    BackendResult, HostError, HostResult, Id, TerminalSizeParams, TerminalSizeReceipt,
};
use std::{
    collections::VecDeque,
    ffi::{CStr, c_char},
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::AsRawFd,
        unix::{fs::OpenOptionsExt, net::UnixStream},
    },
    sync::{Arc, Mutex, Weak},
    thread::{self, JoinHandle},
};

const QUEUE_BYTES: usize = 16 * 1024;
const TTY_OPEN_FLAGS: i32 = libc::O_NOCTTY | libc::O_NONBLOCK;

pub(super) fn is_managed(device: &serial_workbench_core::DeviceDescriptor) -> bool {
    use serial_workbench_core::DeviceTransportKind;
    device.fingerprint.transport == DeviceTransportKind::Pty
        && device
            .fingerprint
            .topology_path
            .as_deref()
            .is_some_and(|path| path.starts_with("swb-pty:"))
}

pub(super) fn topology(pair: &serial_workbench_core::Id, side: usize) -> String {
    format!("swb-pty:{}:{side}", pair.as_str())
}

struct Terminal {
    master: File,
    // 保持从端存活，外部串口程序全部关闭后仍可重新打开。
    _slave: File,
}

pub(super) struct PtyPair {
    paths: [String; 2],
    terminals: Weak<[Terminal; 2]>,
    wake: Option<UnixStream>,
    worker: Option<JoinHandle<HostResult<()>>>,
}

pub(super) struct PtyPairGuard {
    terminals: Arc<[Terminal; 2]>,
}

// 仅在打开时按拓扑和路径解析一次。后续不能按可能复用的系统路径重开。
pub(super) struct Peer {
    pairs: Weak<Mutex<super::PtyPairs>>,
    id: Id,
    side: usize,
}

impl Peer {
    pub(super) fn new(pairs: &Arc<Mutex<super::PtyPairs>>, id: &Id, local: usize) -> Self {
        Self {
            pairs: Arc::downgrade(pairs),
            id: id.clone(),
            side: 1 - local,
        }
    }

    pub(super) fn size(
        &self,
        claims: &super::SerialClaims,
        params: TerminalSizeParams,
    ) -> BackendResult<TerminalSizeReceipt> {
        let ended = || HostError::new("DEVICE_NOT_FOUND", "Virtual serial pair instance has ended");
        let pairs = self.pairs.upgrade().ok_or_else(ended)?;
        let pairs = pairs.lock().map_err(|_| super::reservation_unavailable())?;
        let pair = pairs.entries.get(&self.id).ok_or_else(ended)?;
        let hold = pair.hold().ok_or_else(ended)?;
        // 与释放操作保持相同锁序，检查到读回期间对端不能被会话或工具接管。
        let claims = claims
            .lock()
            .map_err(|_| super::reservation_unavailable())?;
        let locator = super::SerialAddress::locator(pair.paths()[self.side].clone());
        if claims.values().flatten().any(|item| item == &locator) {
            return Err(super::device_busy().into());
        }
        let fd = hold.terminals[self.side].master.as_raw_fd();
        let mut size = read_size(fd)?;
        if let TerminalSizeParams::Resize { cols, rows } = params {
            if !(1..=4096).contains(&cols) || !(1..=2048).contains(&rows) {
                return Err(
                    HostError::new("INVALID_ARGUMENT", "Invalid terminal dimensions").into(),
                );
            }
            size.ws_col = cols;
            size.ws_row = rows;
            if unsafe { libc::ioctl(fd, libc::TIOCSWINSZ as _, &size) } < 0 {
                return Err(super::unix::last_error());
            }
            size = read_size(fd)?;
        }
        Ok(TerminalSizeReceipt {
            cols: size.ws_col,
            rows: size.ws_row,
        })
    }
}

fn read_size(fd: i32) -> BackendResult<libc::winsize> {
    let mut size = libc::winsize {
        ws_row: 0,
        ws_col: 0,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    if unsafe { libc::ioctl(fd, libc::TIOCGWINSZ as _, &mut size) } < 0 {
        return Err(super::unix::last_error());
    }
    Ok(size)
}

impl PtyPair {
    pub(super) fn start() -> HostResult<Self> {
        Self::start_with(allocate_terminal)
    }

    fn start_with(
        mut allocate: impl FnMut() -> HostResult<(String, Terminal)>,
    ) -> HostResult<Self> {
        let (first_path, first) = allocate()?;
        let (second_path, second) = allocate()?;
        let terminals = Arc::new([first, second]);
        let identity = Arc::downgrade(&terminals);
        let (wake, stop) = UnixStream::pair().map_err(pty_io)?;
        let worker = thread::Builder::new()
            .name("virtual-serial-pair".into())
            .spawn(move || bridge(&terminals, stop))
            .map_err(pty_io)?;
        Ok(Self {
            paths: [first_path, second_path],
            terminals: identity,
            wake: Some(wake),
            worker: Some(worker),
        })
    }

    pub(super) fn paths(&self) -> &[String; 2] {
        &self.paths
    }

    pub(super) fn is_running(&self) -> bool {
        self.worker
            .as_ref()
            .is_some_and(|worker| !worker.is_finished())
    }

    pub(super) fn hold(&self) -> Option<PtyPairGuard> {
        if !self.is_running() {
            return None;
        }
        self.terminals
            .upgrade()
            .map(|terminals| PtyPairGuard { terminals })
    }

    pub(super) fn stop(&mut self) -> HostResult<()> {
        drop(self.wake.take());
        if let Some(worker) = self.worker.take() {
            worker.join().map_err(|_| {
                HostError::new("PTY_PAIR_IO", "Virtual serial relay stopped unexpectedly")
            })??;
        }
        Ok(())
    }
}

impl Drop for PtyPair {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn terminal_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options
        .read(true)
        .write(true)
        .custom_flags(TTY_OPEN_FLAGS | libc::O_NOFOLLOW);
    options
}

fn allocate_terminal() -> HostResult<(String, Terminal)> {
    // Rust std 为 File 设置 close-on-exec，避免同时启动的工具继承端点。
    let master = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(TTY_OPEN_FLAGS)
        .open("/dev/ptmx")
        .map_err(pty_io)?;
    let fd = master.as_raw_fd();
    check(unsafe { libc::grantpt(fd) })?;
    check(unsafe { libc::unlockpt(fd) })?;
    let path = slave_path(fd)?;
    let slave = terminal_options().open(&path).map_err(pty_io)?;
    let fd = slave.as_raw_fd();
    check(unsafe { libc::fchmod(fd, 0o600) })?;

    let mut configured = std::mem::MaybeUninit::<libc::termios>::uninit();
    check(unsafe { libc::tcgetattr(fd, configured.as_mut_ptr()) })?;
    let mut configured = unsafe { configured.assume_init() };
    unsafe { libc::cfmakeraw(&mut configured) };
    check(unsafe { libc::tcsetattr(fd, libc::TCSANOW, &configured) })?;
    check(unsafe { libc::tcflush(fd, libc::TCIOFLUSH) })?;
    Ok((
        path,
        Terminal {
            master,
            _slave: slave,
        },
    ))
}

fn slave_path(fd: i32) -> HostResult<String> {
    let mut buffer = [0 as c_char; 256];
    #[cfg(target_os = "linux")]
    {
        let result = unsafe { libc::ptsname_r(fd, buffer.as_mut_ptr(), buffer.len()) };
        if result != 0 {
            return Err(pty_io(io::Error::from_raw_os_error(result)));
        }
    }
    #[cfg(target_os = "macos")]
    check(unsafe { libc::ioctl(fd, libc::TIOCPTYGNAME.into(), buffer.as_mut_ptr()) })?;
    // ptsname_r 与 TIOCPTYGNAME 从持有的主端返回设备名。
    if !buffer.contains(&0) {
        return Err(HostError::new(
            "PTY_PAIR_IO",
            "Unterminated virtual serial endpoint name",
        ));
    }
    let path = unsafe { CStr::from_ptr(buffer.as_ptr()) }
        .to_str()
        .ok()
        .filter(|path| path.starts_with("/dev/"))
        .ok_or_else(|| HostError::new("PTY_PAIR_IO", "Invalid virtual serial endpoint name"))?;
    Ok(path.into())
}

fn bridge(terminals: &[Terminal; 2], stop: UnixStream) -> HostResult<()> {
    let mut pending = [
        VecDeque::with_capacity(QUEUE_BYTES),
        VecDeque::with_capacity(QUEUE_BYTES),
    ];
    loop {
        let mut descriptors = [
            poll_terminal(&terminals[0], &pending[0], &pending[1]),
            poll_terminal(&terminals[1], &pending[1], &pending[0]),
            libc::pollfd {
                fd: stop.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            },
        ];
        if unsafe {
            libc::poll(
                descriptors.as_mut_ptr(),
                descriptors.len() as libc::nfds_t,
                -1,
            )
        } < 0
        {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return Err(pty_io(error));
        }
        if descriptors[2].revents != 0 {
            return Ok(());
        }
        for side in 0..2 {
            let events = descriptors[side].revents;
            if events & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL) != 0 {
                return Err(HostError::new(
                    "PTY_PAIR_IO",
                    "Virtual serial endpoint disconnected",
                ));
            }
            let mut master = &terminals[side].master;
            if events & libc::POLLOUT != 0 {
                write_ready(&mut master, &mut pending[1 - side])?;
            }
            if events & libc::POLLIN != 0 {
                read_ready(&mut master, &mut pending[side])?;
            }
        }
    }
}

fn poll_terminal(
    terminal: &Terminal,
    incoming: &VecDeque<u8>,
    outgoing: &VecDeque<u8>,
) -> libc::pollfd {
    let mut events = 0;
    if incoming.len() < QUEUE_BYTES {
        events |= libc::POLLIN;
    }
    if !outgoing.is_empty() {
        events |= libc::POLLOUT;
    }
    libc::pollfd {
        fd: terminal.master.as_raw_fd(),
        events,
        revents: 0,
    }
}

fn read_ready(master: &mut &File, pending: &mut VecDeque<u8>) -> HostResult<()> {
    let mut buffer = [0; 4096];
    let available = buffer.len().min(QUEUE_BYTES - pending.len());
    match master.read(&mut buffer[..available]) {
        Ok(0) => Err(HostError::new(
            "PTY_PAIR_IO",
            "Virtual serial endpoint reached EOF",
        )),
        Ok(read) => {
            pending.extend(&buffer[..read]);
            Ok(())
        }
        Err(error) => tolerate_wake_race(error),
    }
}

fn write_ready(master: &mut &File, pending: &mut VecDeque<u8>) -> HostResult<()> {
    if pending.is_empty() {
        return Ok(());
    }
    match master.write(pending.as_slices().0) {
        Ok(0) => Err(HostError::new(
            "PTY_PAIR_IO",
            "Virtual serial endpoint accepted no bytes",
        )),
        Ok(written) => {
            drop(pending.drain(..written));
            Ok(())
        }
        Err(error) => tolerate_wake_race(error),
    }
}

fn tolerate_wake_race(error: io::Error) -> HostResult<()> {
    match error.kind() {
        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted => Ok(()),
        _ => Err(pty_io(error)),
    }
}

fn check(result: i32) -> HostResult<()> {
    if result < 0 {
        Err(pty_io(io::Error::last_os_error()))
    } else {
        Ok(())
    }
}

fn pty_io(error: io::Error) -> HostError {
    *super::native_error(
        "PTY_PAIR_IO",
        error.raw_os_error().unwrap_or(libc::EIO) as u64,
    )
    .error
}

#[cfg(test)]
#[path = "pty_pair_tests.rs"]
mod tests;
