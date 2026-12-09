use super::{ARGUMENT, EXITED, NOT_STARTED, POLL_MS, STARTED};
use crate::{
    linux_exec_image,
    tool_process::{ToolOutput, exit_unconfirmed, start_failed, stop_reason},
};
use serial_workbench_core::{HostError, HostResult};
use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io::{self, Read},
    os::{
        fd::{AsRawFd, RawFd},
        unix::process::CommandExt,
    },
    path::Path,
    process::{Child, Command, Stdio},
    sync::atomic::AtomicBool,
    thread,
    time::{Duration, Instant},
};

const CLEANUP_BUDGET: Duration = Duration::from_secs(5);

pub(crate) struct ToolCommand<'a> {
    pub(crate) image: &'a File,
    pub(crate) name: &'a OsStr,
    pub(crate) inputs: &'a [File],
    pub(crate) reservation: Option<&'a File>,
    pub(crate) directory: &'a Path,
    pub(crate) environment: &'a [(String, OsString)],
}

impl ToolCommand<'_> {
    pub(crate) fn run(
        &self,
        args: &[&OsStr],
        observe: &mut dyn FnMut(ToolOutput<'_>),
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        if let Some(error) = stop_reason(deadline, cancel) {
            return Err(error);
        }
        let mut owner = self.spawn(args).map_err(|_| start_failed())?;
        owner.watch(observe, deadline, cancel)
    }

    fn spawn(&self, args: &[&OsStr]) -> io::Result<Owner> {
        let image = self.image.as_raw_fd();
        let reservation = self.reservation.map(File::as_raw_fd);
        let inputs = self.inputs.iter().map(File::as_raw_fd).collect::<Vec<_>>();
        let list = inputs
            .iter()
            .map(RawFd::to_string)
            .collect::<Vec<_>>()
            .join(",");
        // 复用当前正在运行的 Host 映像。升级替换磁盘路径时仍调用同一版本。
        let mut command = Command::new("/proc/self/exe");
        command
            .arg(ARGUMENT)
            .arg(image.to_string())
            .arg(list)
            .arg(reservation.map(|fd| fd.to_string()).unwrap_or_default())
            .arg(self.name)
            .args(args)
            .current_dir(self.directory)
            .process_group(0)
            .env_clear()
            .envs(self.environment.iter().map(|(key, value)| (key, value)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        unsafe {
            command.pre_exec(move || {
                for descriptor in std::iter::once(image)
                    .chain(inputs.iter().copied())
                    .chain(reservation)
                {
                    linux_exec_image::close_on_exec(descriptor, false)?;
                }
                Ok(())
            });
        }
        Ok(Owner(Some(command.spawn()?)))
    }
}

struct Owner(Option<Child>);

impl Owner {
    fn watch(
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
                    drain_output(output, observe, usize::MAX).map_err(|_| {
                        HostError::new("TOOL_RESULT_UNAVAILABLE", "Cannot read the tool output")
                    })?;
                    return interpret_exit(status, stop.map(|(_, reason)| reason));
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
            // 超时或收据损坏时继续等待监护自身。直接结束监护会丢失尚未收取的后代。
            drop(child.stdout.take());
            drop(child.stderr.take());
            let _ = thread::Builder::new().spawn(move || {
                let _ = child.wait();
            });
        }
    }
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
