#![cfg(target_os = "linux")]

use std::{
    fs::{self, File},
    io::{self, BufRead, BufReader, Read},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::process::CommandExt,
    },
    path::Path,
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

fn spawn(script: &str, seal: bool) -> Child {
    spawn_with_reservation(script, seal, None)
}

fn spawn_with_reservation(script: &str, seal: bool, reservation: Option<&File>) -> Child {
    let fd = unsafe {
        libc::memfd_create(
            c"serial-tool-test".as_ptr(),
            libc::MFD_CLOEXEC | libc::MFD_ALLOW_SEALING,
        )
    };
    assert!(fd >= 0, "{}", io::Error::last_os_error());
    let mut image = unsafe { File::from_raw_fd(fd) };
    io::copy(&mut File::open("/bin/sh").unwrap(), &mut image).unwrap();
    let fd = image.as_raw_fd();
    assert_eq!(unsafe { libc::fchmod(fd, 0o500) }, 0);
    if seal {
        let seals =
            libc::F_SEAL_WRITE | libc::F_SEAL_GROW | libc::F_SEAL_SHRINK | libc::F_SEAL_SEAL;
        assert_eq!(unsafe { libc::fcntl(fd, libc::F_ADD_SEALS, seals) }, 0);
    }
    let reservation = reservation.map(File::as_raw_fd);
    let mut command = Command::new(env!("CARGO_BIN_EXE_serial-workbench-host"));
    command
        .arg("--internal-linux-tool-owner")
        .arg(fd.to_string())
        .arg("")
        .arg(reservation.map(|fd| fd.to_string()).unwrap_or_default())
        .args(["sh", "-c", script])
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    unsafe {
        command.pre_exec(move || {
            for fd in std::iter::once(fd).chain(reservation) {
                if libc::fcntl(fd, libc::F_SETFD, 0) < 0 {
                    return Err(io::Error::last_os_error());
                }
            }
            Ok(())
        });
    }
    command.spawn().unwrap()
}

fn readable(pipe: &impl AsRawFd) {
    let mut poll = libc::pollfd {
        fd: pipe.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    assert_eq!(
        unsafe { libc::poll(&mut poll, 1, 5000) },
        1,
        "tool receipt or output did not arrive"
    );
}

fn record(pipe: &mut (impl Read + AsRawFd), kind: u8) -> i32 {
    readable(pipe);
    let mut record = [0; 5];
    pipe.read_exact(&mut record).unwrap();
    assert_eq!(record[0], kind);
    i32::from_le_bytes(record[1..].try_into().unwrap())
}

fn output_pid(child: &mut Child) -> libc::pid_t {
    let output = child.stderr.as_mut().unwrap();
    readable(output);
    let mut line = String::new();
    BufReader::new(output).read_line(&mut line).unwrap();
    line.trim().parse().unwrap()
}

fn wait_until(mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !condition() {
        assert!(Instant::now() < deadline, "tool state did not settle");
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn retains_the_real_exit_and_keeps_output_off_the_receipt_pipe() {
    let mut owner = spawn("printf 'output\\n'; printf 'error\\n' >&2; exit 17", true);
    let receipt = owner.stdout.as_mut().unwrap();
    assert_eq!(record(receipt, 1), 0);
    let status = record(receipt, 2);
    assert!(libc::WIFEXITED(status));
    assert_eq!(libc::WEXITSTATUS(status), 17);
    assert!(owner.wait().unwrap().success());
    let mut output = String::new();
    owner
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut output)
        .unwrap();
    assert_eq!(output, "output\nerror\n");
}

#[test]
fn control_pipe_eof_reaps_a_detached_descendant_before_reporting_exit() {
    let reservation = tempfile::NamedTempFile::new().unwrap();
    let contender = reservation.reopen().unwrap();
    let reserve = |file: &File| {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    };
    reserve(reservation.as_file()).unwrap();
    let mut owner = spawn_with_reservation(
        r#"setsid /bin/sh -c 'printf "%s\n" "$$"; exec /bin/sleep 60' & exit 7"#,
        true,
        Some(reservation.as_file()),
    );
    assert_eq!(record(owner.stdout.as_mut().unwrap(), 1), 0);
    let detached = output_pid(&mut owner);
    let stat = format!("/proc/{detached}/status");
    let parent = format!("PPid:\t{}", owner.id());
    wait_until(|| fs::read_to_string(&stat).is_ok_and(|text| text.lines().any(|s| s == parent)));
    assert_eq!(unsafe { libc::getsid(detached) }, detached);
    assert!(owner.try_wait().unwrap().is_none());
    drop(reservation);
    assert_eq!(
        reserve(&contender).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );

    drop(owner.stdin.take());
    let status = record(owner.stdout.as_mut().unwrap(), 2);
    assert!(libc::WIFEXITED(status));
    assert_eq!(libc::WEXITSTATUS(status), 7);
    assert!(!Path::new(&stat).exists());
    reserve(&contender).expect("exit receipt must release the reservation before supervisor exit");
    assert!(owner.wait().unwrap().success());
}

#[test]
fn control_pipe_eof_reaps_the_running_tool_and_reports_its_signal() {
    let mut owner = spawn(r#"printf "%s\n" "$$"; exec /bin/sleep 60"#, true);
    assert_eq!(record(owner.stdout.as_mut().unwrap(), 1), 0);
    let tool = output_pid(&mut owner);

    drop(owner.stdin.take());
    let status = record(owner.stdout.as_mut().unwrap(), 2);
    assert!(libc::WIFSIGNALED(status));
    assert_eq!(libc::WTERMSIG(status), libc::SIGKILL);
    assert!(!Path::new(&format!("/proc/{tool}/status")).exists());
    assert!(owner.wait().unwrap().success());
}

#[test]
fn rejects_an_unsealed_executable_before_starting_it() {
    let mut owner = spawn("printf 'should not run'; exit 0", false);
    let receipt = owner.stdout.as_mut().unwrap();
    assert_eq!(record(receipt, 3), 0);
    assert!(!owner.wait().unwrap().success());
    let mut output = String::new();
    owner
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut output)
        .unwrap();
    assert!(!output.contains("should not run"));
}
