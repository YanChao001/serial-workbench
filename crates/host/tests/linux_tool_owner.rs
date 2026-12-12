#![cfg(target_os = "linux")]

use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions, Permissions},
    io::{self, BufRead, BufReader, Read},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            fs::{PermissionsExt, symlink},
            process::CommandExt,
        },
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const NAMED_IMAGE: &str = "tool-image";
const REJECTED_SCRIPT: &str = "printf 'tool should not run\\n'";

enum ImageMode<'a> {
    Sealed,
    Named { size: u64, sha256: &'a str },
}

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
    spawn_image(
        script,
        &image,
        ImageMode::Sealed,
        Path::new("."),
        reservation,
    )
}

fn spawn_image(
    script: &str,
    image: &File,
    mode: ImageMode<'_>,
    directory: &Path,
    reservation: Option<&File>,
) -> Child {
    let fd = image.as_raw_fd();
    let reservation = reservation.map(File::as_raw_fd);
    let mut command = Command::new(env!("CARGO_BIN_EXE_serial-workbench-host"));
    command
        .arg("--internal-linux-tool-owner")
        .arg(fd.to_string());
    match mode {
        ImageMode::Sealed => {
            command.arg("sealed");
        }
        ImageMode::Named { size, sha256 } => {
            command.arg("named").arg(size.to_string()).arg(sha256);
        }
    }
    command
        .arg("")
        .arg(reservation.map(|fd| fd.to_string()).unwrap_or_default())
        .args(["sh", "-c", script])
        .current_dir(directory)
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

struct NamedFixture {
    directory: tempfile::TempDir,
    image: File,
    size: u64,
    sha256: String,
}

impl NamedFixture {
    fn new() -> Self {
        let directory = tempfile::Builder::new()
            .permissions(Permissions::from_mode(0o700))
            .tempdir()
            .unwrap();
        let source = fs::read("/bin/sh").unwrap();
        assert!(source.starts_with(b"\x7fELF"));
        let path = directory.path().join(NAMED_IMAGE);
        fs::write(&path, &source).unwrap();
        fs::set_permissions(&path, Permissions::from_mode(0o500)).unwrap();
        let image = File::open(&path).unwrap();
        Self {
            directory,
            image,
            size: source.len() as u64,
            sha256: format!("{:x}", Sha256::digest(&source)),
        }
    }

    fn path(&self) -> PathBuf {
        self.directory.path().join(NAMED_IMAGE)
    }

    fn launch(&self, script: &str, mode: ImageMode<'_>) -> Child {
        spawn_image(script, &self.image, mode, self.directory.path(), None)
    }

    fn named_mode(&self) -> ImageMode<'_> {
        ImageMode::Named {
            size: self.size,
            sha256: &self.sha256,
        }
    }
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

fn output(owner: &mut Child) -> String {
    let mut output = String::new();
    owner
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut output)
        .unwrap();
    output
}

fn assert_not_started(mut owner: Child) {
    assert_eq!(record(owner.stdout.as_mut().unwrap(), 3), 0);
    assert!(!owner.wait().unwrap().success());
    assert!(!output(&mut owner).contains("tool should not run"));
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
    assert_eq!(output(&mut owner), "output\nerror\n");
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
    assert_not_started(spawn(REJECTED_SCRIPT, false));
}

#[test]
fn named_tool_reads_its_real_executable_path() {
    let fixture = NamedFixture::new();
    let mut owner = fixture.launch(
        r#"image=$(readlink "/proc/$$/exe") || exit 11
           [ "$image" = "$(pwd -P)/tool-image" ] || exit 12
           cmp -s -- "$image" /bin/sh || exit 13
           printf 'verified named executable\n'"#,
        fixture.named_mode(),
    );
    let receipt = owner.stdout.as_mut().unwrap();
    assert_eq!(record(receipt, 1), 0);
    let status = record(receipt, 2);
    assert!(libc::WIFEXITED(status));
    assert!(owner.wait().unwrap().success());
    let tool_output = output(&mut owner);
    assert_eq!(libc::WEXITSTATUS(status), 0, "{tool_output}");
    assert_eq!(tool_output, "verified named executable\n");
}

#[test]
fn sealed_mode_rejects_a_valid_named_image() {
    let fixture = NamedFixture::new();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, ImageMode::Sealed));
}

#[test]
fn named_mode_rejects_wrong_size_and_sha256() {
    let fixture = NamedFixture::new();
    let wrong_digest = "0".repeat(64);
    let uppercase_digest = fixture.sha256.to_ascii_uppercase();
    for (size, sha256) in [
        (fixture.size + 1, fixture.sha256.as_str()),
        (fixture.size, wrong_digest.as_str()),
        (fixture.size, uppercase_digest.as_str()),
    ] {
        assert_not_started(fixture.launch(REJECTED_SCRIPT, ImageMode::Named { size, sha256 }));
    }
}

#[test]
fn named_mode_rejects_replaced_and_linked_images() {
    let fixture = NamedFixture::new();
    let path = fixture.path();
    let original = path.with_file_name("original-image");
    fs::rename(&path, &original).unwrap();
    fs::copy(&original, &path).unwrap();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, fixture.named_mode()));

    fs::remove_file(&path).unwrap();
    symlink(&original, &path).unwrap();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, fixture.named_mode()));

    fs::remove_file(&path).unwrap();
    fs::hard_link(&original, &path).unwrap();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, fixture.named_mode()));
}

#[test]
fn named_mode_requires_private_directory_and_executable_permissions() {
    let fixture = NamedFixture::new();
    fs::set_permissions(fixture.directory.path(), Permissions::from_mode(0o755)).unwrap();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, fixture.named_mode()));

    fs::set_permissions(fixture.directory.path(), Permissions::from_mode(0o700)).unwrap();
    fs::set_permissions(fixture.path(), Permissions::from_mode(0o700)).unwrap();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, fixture.named_mode()));
}

#[test]
fn named_mode_rejects_an_executable_with_an_open_writer() {
    let fixture = NamedFixture::new();
    let path = fixture.path();
    fs::set_permissions(&path, Permissions::from_mode(0o700)).unwrap();
    let writer = OpenOptions::new().write(true).open(&path).unwrap();
    fs::set_permissions(&path, Permissions::from_mode(0o500)).unwrap();
    assert_not_started(fixture.launch(REJECTED_SCRIPT, fixture.named_mode()));
    drop(writer);
}
