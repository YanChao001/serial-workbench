//! 原生监护进程持有单个已验证、禁止创建子进程的 macOS 工具。

use crate::{
    macos_tool_image, node_runtime,
    tool_process::{
        ToolOutput, start_failed, stop_reason,
        unix_owner::{
            DEADLINE_EXITED, EXITED, NOT_STARTED, Owner, POLL_MS, STARTED, control_closed, is_pipe,
            report,
        },
    },
};
use serial_workbench_core::HostResult;
use std::{
    ffi::{OsStr, OsString},
    fmt::Write as _,
    io,
    os::fd::{AsFd, AsRawFd},
    path::{Path, PathBuf},
    process::{Child, Command, ExitCode, Stdio},
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

const ARGUMENT: &str = "--internal-macos-tool-owner";
const LAUNCH_PROOF_BUDGET: Duration = Duration::from_secs(1);

pub(crate) fn run(
    image: &Path,
    cdhash: &[u8; 20],
    directory: &Path,
    args: &[&OsStr],
    observe: &mut dyn FnMut(ToolOutput<'_>),
    deadline: Instant,
    cancel: &AtomicBool,
) -> HostResult<u32> {
    if let Some(error) = stop_reason(deadline, cancel) {
        return Err(error);
    }
    check_identity().map_err(|_| start_failed())?;
    let clock = ContinuousClock::new().map_err(|_| start_failed())?;
    let now = clock.now_ns();
    let remaining = deadline
        .saturating_duration_since(Instant::now())
        .as_nanos();
    let owner_deadline = now.checked_add(remaining).ok_or_else(start_failed)?;
    let mut encoded = String::with_capacity(40);
    for byte in cdhash {
        write!(encoded, "{byte:02x}").expect("writing a String cannot fail");
    }
    let executable = std::env::current_exe().map_err(|_| start_failed())?;
    let child = Command::new(executable)
        .arg(ARGUMENT)
        .arg(image)
        .arg(encoded)
        .arg(owner_deadline.to_string())
        .args(args)
        .current_dir(directory)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| start_failed())?;
    Owner::new(child).watch(observe, deadline, cancel)
}

/// 通过 Host 内部入口调用，先于异步运行时初始化。
pub fn supervise(mut args: impl Iterator<Item = OsString>) -> ExitCode {
    let result = supervise_tool(&mut args, &mut io::stdout().lock());
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("macOS tool supervisor failed: {error}");
            ExitCode::FAILURE
        }
    }
}

fn supervise_tool(
    args: &mut impl Iterator<Item = OsString>,
    receipt: &mut io::StdoutLock<'_>,
) -> io::Result<()> {
    let control = io::stdin().as_raw_fd();
    let output = io::stderr();
    for fd in [control, receipt.as_raw_fd(), output.as_raw_fd()] {
        if !is_pipe(fd)? {
            return Err(invalid_launch());
        }
    }
    let (mut tool, cdhash, clock, deadline) = match prepare(args, control) {
        Ok(prepared) => prepared,
        Err(error) => {
            let _ = report(&mut *receipt, NOT_STARTED, 0);
            return Err(error);
        }
    };

    match resume_verified(&mut tool, &cdhash, control, &clock, deadline) {
        Ok(None) => {}
        Ok(Some(tag)) => {
            let status = tool.stop_and_reap()?;
            let _ = report(receipt, tag, if tag == NOT_STARTED { 0 } else { status });
            return Ok(());
        }
        Err(error) => {
            if tool.pid.is_some() {
                tool.stop_and_reap()?;
            } else if error.raw_os_error() == Some(libc::ECHILD) {
                return Err(error);
            }
            let _ = report(receipt, NOT_STARTED, 0);
            return Err(error);
        }
    }

    if report(&mut *receipt, STARTED, 0).is_err() {
        tool.stop_and_reap()?;
        return Ok(());
    }
    let (tag, status) = loop {
        if let Some(status) = tool.wait(libc::WNOHANG)? {
            break (EXITED, status);
        }
        if clock.now_ns() >= deadline {
            break (DEADLINE_EXITED, tool.stop_and_reap()?);
        }
        if control_closed(control, POLL_MS).unwrap_or(true) {
            break (EXITED, tool.stop_and_reap()?);
        }
    };
    let _ = report(receipt, tag, status);
    Ok(())
}

fn resume_verified(
    tool: &mut Tool,
    cdhash: &[u8; 20],
    control: libc::c_int,
    clock: &ContinuousClock,
    deadline: u128,
) -> io::Result<Option<u8>> {
    let pid = tool.pid.ok_or_else(invalid_launch)?;
    let proof_deadline = clock.now_ns() + LAUNCH_PROOF_BUDGET.as_nanos();
    let mut interval = 0;
    loop {
        if tool.wait(libc::WNOHANG)?.is_some() {
            return Err(io::Error::other("macOS tool exited before resume"));
        }
        if control_closed(control, interval)? {
            return Ok(Some(NOT_STARTED));
        }
        let now = clock.now_ns();
        if now >= deadline {
            return Ok(Some(DEADLINE_EXITED));
        }
        // XNU 在完成映像和签名安装前就可能关闭 exec-error 管道。
        // 等待内核报告暂停、正确身份和预期签名，期间始终监视控制与截止时间。
        match verify_suspended(pid, cdhash) {
            Ok(()) => {
                if control_closed(control, 0)? {
                    return Ok(Some(NOT_STARTED));
                }
                if clock.now_ns() >= deadline {
                    return Ok(Some(DEADLINE_EXITED));
                }
                tool.signal(libc::SIGCONT)?;
                return Ok(None);
            }
            Err(error) if now >= proof_deadline => return Err(error),
            Err(_) => interval = POLL_MS,
        }
    }
}

fn verify_suspended(pid: libc::pid_t, cdhash: &[u8; 20]) -> io::Result<()> {
    let mut info: libc::proc_bsdshortinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of_val(&info) as libc::c_int;
    let count = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDT_SHORTBSDINFO,
            0,
            (&mut info as *mut libc::proc_bsdshortinfo).cast(),
            size,
        )
    };
    if count != size {
        return Err(io::Error::other("Cannot inspect the macOS tool process"));
    }
    let uid = unsafe { libc::getuid() };
    let gid = unsafe { libc::getgid() };
    let owner = unsafe { libc::getpid() } as u32;
    if info.pbsi_pid != pid as u32
        || info.pbsi_ppid != owner
        || info.pbsi_pgid != owner
        || info.pbsi_status != libc::SSTOP
        || [info.pbsi_uid, info.pbsi_ruid, info.pbsi_svuid] != [uid; 3]
        || [info.pbsi_gid, info.pbsi_rgid, info.pbsi_svgid] != [gid; 3]
    {
        return Err(io::Error::other(
            "macOS tool lacks the required suspended process identity",
        ));
    }
    macos_tool_image::authenticate(pid as u32, cdhash)
}

fn prepare(
    args: &mut impl Iterator<Item = OsString>,
    control: libc::c_int,
) -> io::Result<(Tool, [u8; 20], ContinuousClock, u128)> {
    check_identity()?;
    reset_signals()?;
    // 已处于独立会话，Host 退出不会触发 SIGHUP/SIGCONT 提前唤醒暂停映像。
    if unsafe { libc::setsid() } < 0 {
        return Err(io::Error::last_os_error());
    }
    let image = PathBuf::from(args.next().ok_or_else(invalid_launch)?);
    if !image.is_absolute() {
        return Err(invalid_launch());
    }
    let mut cdhash = [0; 20];
    let encoded = args.next().ok_or_else(invalid_launch)?;
    let encoded = encoded.to_str().ok_or_else(invalid_launch)?;
    if encoded.len() != 2 * cdhash.len() {
        return Err(invalid_launch());
    }
    for (byte, pair) in cdhash.iter_mut().zip(encoded.as_bytes().as_chunks::<2>().0) {
        *byte = std::str::from_utf8(pair)
            .ok()
            .and_then(|pair| u8::from_str_radix(pair, 16).ok())
            .ok_or_else(invalid_launch)?;
    }
    let deadline = args.next().ok_or_else(invalid_launch)?;
    let deadline = deadline
        .to_str()
        .and_then(|value| value.parse().ok())
        .ok_or_else(invalid_launch)?;
    let clock = ContinuousClock::new()?;
    if control_closed(control, 0)? {
        return Err(invalid_launch());
    }
    let tool_output = io::stderr().as_fd().try_clone_to_owned()?;
    let mut command = Command::new(image);
    command
        .args(args)
        .env_clear()
        .envs([("LC_ALL", "C"), ("NO_COLOR", "1")])
        .stdin(Stdio::null())
        .stdout(Stdio::from(tool_output))
        .stderr(Stdio::inherit());
    node_runtime::configure_suspended_tool(&mut command)?;
    Ok((Tool::new(command.spawn()?), cdhash, clock, deadline))
}

fn invalid_launch() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        "invalid macOS tool supervisor launch",
    )
}

pub(crate) fn check_identity() -> io::Result<()> {
    let uid = unsafe { libc::getuid() };
    if uid == 0 || unsafe { libc::geteuid() } != uid || unsafe { libc::issetugid() } != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "macOS tools require an unprivileged identity",
        ));
    }
    Ok(())
}

fn reset_signals() -> io::Result<()> {
    let mut action: libc::sigaction = unsafe { std::mem::zeroed() };
    let mut mask: libc::sigset_t = unsafe { std::mem::zeroed() };
    if unsafe { libc::sigemptyset(&mut action.sa_mask) } < 0
        || unsafe { libc::sigemptyset(&mut mask) } < 0
        || unsafe { libc::sigprocmask(libc::SIG_SETMASK, &mask, std::ptr::null_mut()) } < 0
    {
        return Err(io::Error::last_os_error());
    }
    // 即使启动方忽略 SIGCHLD，也要保留直接子进程供 waitpid 回收。
    action.sa_sigaction = libc::SIG_DFL;
    for signal in [
        libc::SIGCHLD,
        libc::SIGINT,
        libc::SIGQUIT,
        libc::SIGHUP,
        libc::SIGTERM,
    ] {
        if unsafe { libc::sigaction(signal, &action, std::ptr::null_mut()) } < 0 {
            return Err(io::Error::last_os_error());
        }
    }
    action.sa_sigaction = libc::SIG_IGN;
    if unsafe { libc::sigaction(libc::SIGPIPE, &action, std::ptr::null_mut()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

struct Tool {
    pid: Option<libc::pid_t>,
}

impl Tool {
    fn new(child: Child) -> Self {
        // std Child 不会在析构时等待，由此独立监护进程独占 waitpid。
        Self {
            pid: Some(child.id() as libc::pid_t),
        }
    }

    fn wait(&mut self, options: libc::c_int) -> io::Result<Option<i32>> {
        let pid = self.pid.ok_or_else(invalid_launch)?;
        loop {
            let mut status = 0;
            match unsafe { libc::waitpid(pid, &mut status, options) } {
                0 => return Ok(None),
                waited if waited == pid => {
                    if libc::WIFEXITED(status) || libc::WIFSIGNALED(status) {
                        self.pid = None;
                        return Ok(Some(status));
                    }
                    // 跟踪停止等非终态即使没有 WUNTRACED 也可能被报告。
                }
                _ => {
                    let error = io::Error::last_os_error();
                    match error.raw_os_error() {
                        Some(libc::EINTR) => continue,
                        Some(libc::ECHILD) => self.pid = None,
                        _ => {}
                    }
                    return Err(error);
                }
            }
        }
    }

    fn signal(&self, signal: libc::c_int) -> io::Result<()> {
        // 只在仍持有尚未回收的直接子进程时发信号，回收后不再使用 PID。
        let pid = self.pid.ok_or_else(invalid_launch)?;
        if unsafe { libc::kill(pid, signal) } < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn stop_and_reap(&mut self) -> io::Result<i32> {
        if let Some(status) = self.wait(libc::WNOHANG)? {
            return Ok(status);
        }
        if let Err(error) = self.signal(libc::SIGKILL)
            && error.raw_os_error() != Some(libc::ESRCH)
        {
            return Err(error);
        }
        self.wait(0)?
            .ok_or_else(|| io::Error::other("macOS tool exit status was not collected"))
    }
}

impl Drop for Tool {
    fn drop(&mut self) {
        if self.pid.is_some() {
            let _ = self.stop_and_reap();
        }
    }
}

#[repr(C)]
struct ContinuousClock {
    numerator: u32,
    denominator: u32,
}

unsafe extern "C" {
    fn mach_continuous_time() -> u64;
    fn mach_timebase_info(info: *mut ContinuousClock) -> libc::c_int;
}

impl ContinuousClock {
    fn new() -> io::Result<Self> {
        let mut clock = Self {
            numerator: 0,
            denominator: 0,
        };
        if unsafe { mach_timebase_info(&mut clock) } != 0
            || clock.numerator == 0
            || clock.denominator == 0
        {
            return Err(io::Error::other(
                "macOS tool supervisor clock is unavailable",
            ));
        }
        Ok(clock)
    }

    fn now_ns(&self) -> u128 {
        u128::from(unsafe { mach_continuous_time() }) * u128::from(self.numerator)
            / u128::from(self.denominator)
    }
}
