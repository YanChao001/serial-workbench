use super::{ToolOutput, deadline_exceeded, exit_unconfirmed, start_failed, stop_reason};
use serial_workbench_core::{HostError, HostResult};
use std::{
    io::{self, Read, Write},
    os::fd::{AsRawFd, RawFd},
    process::Child,
    sync::atomic::AtomicBool,
    thread,
    time::{Duration, Instant},
};

pub(crate) const POLL_MS: libc::c_int = 20;
pub(crate) const STARTED: u8 = 1;
pub(crate) const EXITED: u8 = 2;
pub(crate) const NOT_STARTED: u8 = 3;
// macOS 监护在 Host 暂停时也执行超时清理。
pub(crate) const DEADLINE_EXITED: u8 = 4;
const CLEANUP_BUDGET: Duration = Duration::from_secs(5);

pub(crate) struct Owner(Option<Child>);

impl Owner {
    pub(crate) fn new(child: Child) -> Self {
        Self(Some(child))
    }

    pub(crate) fn watch(
        &mut self,
        observe: &mut dyn FnMut(ToolOutput<'_>),
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        let child = self.0.as_mut().unwrap();
        let receipt = child.stdout.as_mut().unwrap();
        let output = child.stderr.as_mut().unwrap();
        nonblocking(receipt.as_raw_fd()).map_err(|_| exit_unconfirmed())?;
        nonblocking(output.as_raw_fd()).map_err(|_| exit_unconfirmed())?;
        let mut stop: Option<(Instant, HostError)> = None;
        let mut record = [0; 5];
        let mut filled = 0;
        let mut started = false;
        loop {
            match read_record(receipt, &mut record, &mut filled).map_err(|_| exit_unconfirmed())? {
                Some((STARTED, 0)) if !started => {
                    started = true;
                    observe(ToolOutput::Started);
                    continue;
                }
                Some((EXITED, status)) if started => {
                    drain_terminal_output(output, observe)?;
                    return interpret_exit(status, stop.map(|(_, reason)| reason));
                }
                Some((DEADLINE_EXITED, status)) if cfg!(target_os = "macos") => {
                    if started {
                        drain_terminal_output(output, observe)?;
                        return interpret_exit(status, Some(deadline_exceeded()));
                    }
                    return Err(if libc::WIFEXITED(status) || libc::WIFSIGNALED(status) {
                        deadline_exceeded()
                    } else {
                        exit_unconfirmed()
                    });
                }
                Some((NOT_STARTED, 0)) if !started => {
                    return Err(stop.map(|(_, reason)| reason).unwrap_or_else(start_failed));
                }
                Some(_) => return Err(exit_unconfirmed()),
                None => {}
            }
            if started {
                drain_output(output, observe, 64).map_err(|_| exit_unconfirmed())?;
            }
            if let Some((until, _)) = &stop {
                if Instant::now() >= *until {
                    return Err(exit_unconfirmed());
                }
            } else if let Some(reason) = stop_reason(deadline, cancel) {
                drop(child.stdin.take());
                stop = Some((Instant::now() + CLEANUP_BUDGET, reason));
            }
            thread::sleep(Duration::from_millis(POLL_MS as u64));
        }
    }
}

impl Drop for Owner {
    fn drop(&mut self) {
        let Some(mut child) = self.0.take() else {
            return;
        };
        drop(child.stdin.take());
        if !matches!(child.try_wait(), Ok(Some(_))) {
            // Closing control requests cleanup. The monitor must stay alive to reap its tool.
            drop(child.stdout.take());
            drop(child.stderr.take());
            let _ = thread::Builder::new().spawn(move || {
                let _ = child.wait();
            });
        }
    }
}

pub(crate) fn is_pipe(fd: RawFd) -> io::Result<bool> {
    let mut status = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(fd, status.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let status = unsafe { status.assume_init() };
    Ok(status.st_mode & libc::S_IFMT == libc::S_IFIFO)
}

pub(crate) fn control_closed(fd: RawFd, timeout: libc::c_int) -> io::Result<bool> {
    let mut control = libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    };
    match unsafe { libc::poll(&mut control, 1, timeout) } {
        result if result >= 0 => Ok(result != 0),
        _ => {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::Interrupted {
                Ok(false)
            } else {
                Err(error)
            }
        }
    }
}

pub(crate) fn report(mut receipt: impl Write, kind: u8, status: i32) -> io::Result<()> {
    let mut message = [kind; 5];
    message[1..].copy_from_slice(&status.to_le_bytes());
    receipt.write_all(&message)?;
    receipt.flush()
}

fn nonblocking(fd: RawFd) -> io::Result<()> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn read_record(
    input: &mut impl Read,
    record: &mut [u8; 5],
    filled: &mut usize,
) -> io::Result<Option<(u8, i32)>> {
    while *filled < record.len() {
        match input.read(&mut record[*filled..]) {
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(amount) => *filled += amount,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(None),
            Err(error) => return Err(error),
        }
    }
    *filled = 0;
    Ok(Some((
        record[0],
        i32::from_le_bytes(record[1..].try_into().unwrap()),
    )))
}

fn drain_terminal_output(
    output: &mut impl Read,
    observe: &mut dyn FnMut(ToolOutput<'_>),
) -> HostResult<()> {
    drain_output(output, observe, usize::MAX)
        .map_err(|_| HostError::new("TOOL_RESULT_UNAVAILABLE", "Cannot read the tool output"))
}

fn drain_output(
    input: &mut impl Read,
    observe: &mut dyn FnMut(ToolOutput<'_>),
    budget: usize,
) -> io::Result<()> {
    let mut buffer = [0; 4096];
    for _ in 0..budget {
        match input.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => observe(ToolOutput::Bytes(&buffer[..count])),
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => break,
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn interpret_exit(status: i32, stop: Option<HostError>) -> HostResult<u32> {
    if libc::WIFEXITED(status) {
        return Ok(libc::WEXITSTATUS(status) as u32);
    }
    if libc::WIFSIGNALED(status) {
        return match stop {
            Some(reason) if libc::WTERMSIG(status) == libc::SIGKILL => Err(reason),
            _ => Ok(128 + libc::WTERMSIG(status) as u32),
        };
    }
    Err(exit_unconfirmed())
}
