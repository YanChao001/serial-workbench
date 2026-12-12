//! 单独运行的 Linux 工具监护，接收已验证映像及 Host 私有管道。
use crate::tool_process::unix_owner::{
    EXITED, NOT_STARTED, POLL_MS, STARTED, control_closed, is_pipe, report,
};
use serial_workbench_core::Digest;
use std::{
    ffi::{OsStr, OsString},
    fs, io,
    os::fd::{AsFd, AsRawFd, FromRawFd, OwnedFd, RawFd},
    process::{Command, ExitCode, Stdio},
};

const CHILDREN: &str = "/proc/thread-self/children";
const ARGUMENT: &str = "--internal-linux-tool-owner";
pub(crate) const NAMED_TOOL_IMAGE: &str = "tool-image";

mod client;
mod named_image;
pub(crate) use client::{ToolCommand, ToolImage};

pub(crate) struct NamedImageProof {
    pub(crate) size: u64,
    pub(crate) sha256: Digest,
}

impl NamedImageProof {
    fn parse(args: &mut impl Iterator<Item = OsString>) -> io::Result<Self> {
        let size = args.next().ok_or_else(invalid_launch)?;
        let size = size.to_str().ok_or_else(invalid_launch)?;
        let bytes = size
            .parse::<u64>()
            .ok()
            .filter(|&bytes| bytes != 0 && bytes.to_string() == size)
            .ok_or_else(invalid_launch)?;
        let digest = args.next().ok_or_else(invalid_launch)?;
        let sha256 = Digest::try_from(digest.to_str().ok_or_else(invalid_launch)?)
            .map_err(|_| invalid_launch())?;
        Ok(Self {
            size: bytes,
            sha256,
        })
    }
}

pub(crate) fn available() -> bool {
    fs::metadata(CHILDREN).is_ok() && fs::metadata("/proc/self/exe").is_ok()
}

/// 供同一个 Host 二进制在初始化异步运行时前进入监护模式。
pub fn supervise(mut args: impl Iterator<Item = OsString>) -> ExitCode {
    match run(&mut args, &mut io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Linux tool supervisor failed: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run(
    args: &mut impl Iterator<Item = OsString>,
    receipt: &mut io::StdoutLock<'_>,
) -> io::Result<()> {
    let (leader, control, reservation) = match spawn_tool(args, receipt) {
        Ok(process) => process,
        Err(error) => {
            if is_pipe(receipt.as_raw_fd()).unwrap_or(false) {
                let _ = report(&mut *receipt, NOT_STARTED, 0);
            }
            return Err(error);
        }
    };
    let mut stopping = report(&mut *receipt, STARTED, 0).is_err();
    let mut leader_status = None;
    loop {
        if reap(leader, &mut leader_status)? {
            if let Some(status) = leader_status {
                // 收据发出后 Host 可以释放自己的预约并立即接纳同一设备的下一次操作。
                drop(reservation);
                let _ = report(receipt, EXITED, status);
                return Ok(());
            }
            return Err(io::Error::other("tool exit status was not collected"));
        }
        if !stopping {
            stopping = control_closed(control, POLL_MS).unwrap_or(true);
        }
        if stopping {
            stop_adopted_children();
            std::thread::sleep(std::time::Duration::from_millis(POLL_MS as u64));
        }
    }
}

fn spawn_tool(
    args: &mut impl Iterator<Item = OsString>,
    receipt: &io::StdoutLock<'_>,
) -> io::Result<(libc::pid_t, RawFd, Option<OwnedFd>)> {
    let descriptor = args
        .next()
        .and_then(|value| value.to_str()?.parse::<RawFd>().ok())
        .filter(|&fd| fd > libc::STDERR_FILENO)
        .ok_or_else(invalid_launch)?;
    let proof = match args.next().as_deref().and_then(OsStr::to_str) {
        Some("sealed") => None,
        Some("named") => Some(NamedImageProof::parse(args)?),
        _ => return Err(invalid_launch()),
    };
    let inputs = args.next().ok_or_else(invalid_launch)?;
    let inputs = inputs.to_str().ok_or_else(invalid_launch)?;
    let mut seen = vec![descriptor];
    for input in inputs.split(',').filter(|value| !value.is_empty()) {
        let fd = input.parse::<RawFd>().map_err(|_| invalid_launch())?;
        if fd <= libc::STDERR_FILENO
            || seen.len() > 2
            || seen.contains(&fd)
            || !crate::linux_exec_image::is_sealed(fd)?
        {
            return Err(invalid_launch());
        }
        seen.push(fd);
    }
    let reservation = args.next().ok_or_else(invalid_launch)?;
    let reservation = if reservation.is_empty() {
        None
    } else {
        let fd = reservation
            .to_str()
            .and_then(|value| value.parse::<RawFd>().ok())
            .filter(|fd| *fd > libc::STDERR_FILENO && !seen.contains(fd))
            .ok_or_else(invalid_launch)?;
        // 监护进程接管从 Host 继承的预约描述符，外部工具不会继承它。
        crate::linux_exec_image::close_on_exec(fd, true)?;
        Some(unsafe { OwnedFd::from_raw_fd(fd) })
    };
    let name = args.next().ok_or_else(invalid_launch)?;
    let control = io::stdin().as_raw_fd();
    let output = io::stderr();
    for fd in [control, receipt.as_raw_fd(), output.as_raw_fd()] {
        if !is_pipe(fd)? {
            return Err(invalid_launch());
        }
    }
    crate::linux_exec_image::close_on_exec(descriptor, true)?;
    fs::metadata(CHILDREN)?;
    setup_child_wait()?;
    let named = match proof {
        Some(proof) => Some(named_image::NamedImage::verify(
            descriptor, control, &proof,
        )?),
        None => {
            if !crate::linux_exec_image::is_sealed(descriptor)? {
                return Err(invalid_launch());
            }
            None
        }
    };
    if control_closed(control, 0)? {
        return Err(invalid_launch());
    }

    use std::os::unix::process::CommandExt;
    let image = named.as_ref().map_or(descriptor, AsRawFd::as_raw_fd);
    let mut tool = Command::new(format!("/proc/self/fd/{image}"));
    tool.arg0(name)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::from(output.as_fd().try_clone_to_owned()?))
        .stderr(Stdio::inherit());
    if let Some(named) = &named {
        named.prepare_child(&mut tool);
    }
    let tool = tool.spawn()?;
    let leader = tool.id() as libc::pid_t;
    // 由这个独立进程的 waitpid 收取直接子进程及被接管的后代。
    drop(tool);
    Ok((leader, control, reservation))
}

fn invalid_launch() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        "invalid tool supervisor launch",
    )
}

fn setup_child_wait() -> io::Result<()> {
    // exec 保留 SIG_IGN。恢复默认动作，确保已退出子进程保有可等待的 PID。
    let mut action: libc::sigaction = unsafe { std::mem::zeroed() };
    action.sa_sigaction = libc::SIG_DFL;
    if unsafe { libc::sigaction(libc::SIGCHLD, &action, std::ptr::null_mut()) } < 0
        || unsafe { libc::prctl(libc::PR_SET_CHILD_SUBREAPER, 1 as libc::c_ulong, 0, 0, 0) } < 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// 只有 ECHILD 能确认整个监护范围已经退出。
fn reap(leader: libc::pid_t, leader_status: &mut Option<i32>) -> io::Result<bool> {
    loop {
        let mut status = 0;
        let pid = unsafe { libc::waitpid(-1, &mut status, libc::WNOHANG | libc::__WALL) };
        if pid > 0 {
            if pid == leader
                && leader_status.is_none()
                && (libc::WIFEXITED(status) || libc::WIFSIGNALED(status))
            {
                *leader_status = Some(status);
            }
        } else if pid == 0 {
            return Ok(false);
        } else {
            let error = io::Error::last_os_error();
            match error.raw_os_error() {
                Some(libc::ECHILD) => return Ok(true),
                Some(libc::EINTR) => {}
                _ => return Err(error),
            }
        }
    }
}

fn stop_adopted_children() {
    let Ok(children) = fs::read_to_string(CHILDREN) else {
        return;
    };
    for pid in children
        .split_ascii_whitespace()
        .filter_map(|entry| entry.parse::<libc::pid_t>().ok())
        .filter(|&pid| pid > 0)
    {
        let mut status = std::mem::MaybeUninit::<libc::siginfo_t>::zeroed();
        // 目录可以漏掉正在退出的子进程。用 waitid 证明仍是自有子进程。
        // 本进程只有一个收取者，WNOWAIT 保证信号发送前不会回收并重用 PID。
        let found = unsafe {
            libc::waitid(
                libc::P_PID,
                pid as libc::id_t,
                status.as_mut_ptr(),
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT | libc::__WALL,
            )
        };
        if found == 0 {
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
    }
}
