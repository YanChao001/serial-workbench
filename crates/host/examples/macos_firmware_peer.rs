//! Owned PTYs and independent Flash evidence for the isolated macOS workbench.
#[cfg(target_os = "macos")]
#[path = "../tests/support/firmware_peer.rs"]
mod firmware_peer;
#[cfg(target_os = "macos")]
#[path = "../tests/support/macos_pty.rs"]
mod macos_pty;
#[cfg(target_os = "macos")]
#[path = "../tests/support/optiboot_peer.rs"]
mod optiboot_peer;
#[cfg(target_os = "macos")]
#[path = "../tests/support/sam_ba_peer.rs"]
mod sam_ba_peer;

#[cfg(target_os = "macos")]
mod acceptance {
    use super::{
        firmware_peer::{self, Scenario, Tool},
        macos_pty::Terminal,
    };
    use serde::Deserialize;
    use serde_json::json;
    use std::{
        fs::{self, File, OpenOptions},
        io::{self, Read, Write},
        os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
        path::{Path, PathBuf},
        time::Duration,
    };

    pub(super) fn directory() -> io::Result<PathBuf> {
        if !cfg!(debug_assertions)
            || std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
            || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted")
            || unsafe { libc::getuid() } == 0
            || unsafe { libc::getuid() } != unsafe { libc::geteuid() }
        {
            return Err(io::Error::other(
                "Use the isolated ordinary-user macOS desktop runner",
            ));
        }
        let [directory] = <[PathBuf; 1]>::try_from(
            std::env::args_os()
                .skip(1)
                .map(PathBuf::from)
                .collect::<Vec<_>>(),
        )
        .map_err(|_| io::Error::other("Expected the owned private evidence directory"))?;
        let metadata = fs::symlink_metadata(&directory)?;
        if !directory.is_absolute()
            || !metadata.is_dir()
            || metadata.uid() != unsafe { libc::geteuid() }
            || metadata.permissions().mode() & 0o777 != 0o700
        {
            return Err(io::Error::other(
                "The evidence directory must be private and owned",
            ));
        }
        directory.canonicalize()
    }

    pub(super) fn publish(
        directory: &Path,
        name: &str,
        value: &serde_json::Value,
    ) -> io::Result<()> {
        let pending = directory.join(format!(".{name}.pending"));
        let destination = directory.join(format!("{name}.json"));
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&pending)?;
        file.write_all(&serde_json::to_vec(value)?)?;
        drop(file);
        fs::hard_link(&pending, destination)?;
        fs::remove_file(pending)
    }

    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Request {
        job: String,
        payload: String,
    }

    async fn request(directory: &Path, job: &str, phase: &str) -> io::Result<String> {
        let path = directory.join(format!("{job}-{phase}.json"));
        tokio::time::timeout(Duration::from_secs(180), async {
            loop {
                match OpenOptions::new()
                    .read(true)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
                    .open(&path)
                {
                    Ok(mut file) => {
                        if !file.metadata()?.is_file() {
                            return Err(io::Error::other("Invalid fixture request"));
                        }
                        let mut bytes = Vec::new();
                        Read::by_ref(&mut file).take(4097).read_to_end(&mut bytes)?;
                        if bytes.len() > 4096 {
                            return Err(io::Error::other("Oversized fixture request"));
                        }
                        let request: Request = serde_json::from_slice(&bytes)?;
                        let expected = format!("FW-HANDOFF-macos-{job}");
                        if request.job != job || request.payload != expected {
                            return Err(io::Error::other(
                                "The request belongs to another firmware case",
                            ));
                        }
                        return Ok(request.payload);
                    }
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {
                        tokio::time::sleep(Duration::from_millis(20)).await
                    }
                    Err(error) => return Err(error),
                }
            }
        })
        .await
        .map_err(io::Error::other)?
    }

    pub(super) async fn parent_closed() -> io::Result<()> {
        loop {
            let mut control = libc::pollfd {
                fd: 0,
                events: libc::POLLIN | libc::POLLHUP,
                revents: 0,
            };
            match unsafe { libc::poll(&raw mut control, 1, 0) } {
                result if result > 0 => return Ok(()),
                -1 if io::Error::last_os_error().kind() != io::ErrorKind::Interrupted => {
                    return Err(io::Error::last_os_error());
                }
                _ => tokio::time::sleep(Duration::from_millis(20)).await,
            }
        }
    }

    // Darwin 的 PTY 两端共用终端输入队列，tcflush 会删掉尚未交付给 Host 的回显。
    // 这里只读取 master 方向的工具尾部，写回后不再清空队列。
    fn discard_tool_tail(port: &mut File) -> io::Result<usize> {
        let mut total = 0;
        let mut bytes = [0; 1024];
        loop {
            match port.read(&mut bytes) {
                Ok(0) => return Ok(total),
                Ok(count) => {
                    total += count;
                    if total > 64 * 1024 {
                        return Err(io::Error::other("Unexpected pending tool output"));
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(total),
                Err(error) => return Err(error),
            }
        }
    }

    #[test]
    fn discarding_tool_tail_preserves_unread_echo() {
        use std::os::fd::AsRawFd;
        let mut terminal = Terminal::allocate();
        let mut slave = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&terminal.path)
            .unwrap();
        let mut settings = std::mem::MaybeUninit::<libc::termios>::uninit();
        assert_eq!(
            unsafe { libc::tcgetattr(slave.as_raw_fd(), settings.as_mut_ptr()) },
            0
        );
        let mut settings = unsafe { settings.assume_init() };
        unsafe { libc::cfmakeraw(&mut settings) };
        assert_eq!(
            unsafe { libc::tcsetattr(slave.as_raw_fd(), libc::TCSANOW, &settings) },
            0
        );
        let tail = b"tool tail";
        slave.write_all(tail).unwrap();
        assert_eq!(discard_tool_tail(&mut terminal.master).unwrap(), tail.len());
        let echo = b"returned session echo";
        terminal.master.write_all(echo).unwrap();
        assert_eq!(discard_tool_tail(&mut terminal.master).unwrap(), 0);
        let mut received = vec![0; echo.len()];
        slave.read_exact(&mut received).unwrap();
        assert_eq!(received, echo);
    }

    pub(super) async fn run(directory: &Path) -> io::Result<()> {
        let mut primary = Terminal::allocate();
        let unrelated = Terminal::allocate();
        publish(
            directory,
            "ready",
            &json!({
                "event": "ready", "pid": std::process::id(),
                "primary": primary.path, "unrelated": unrelated.path,
                "roster": format!("arduino-due:{},{}", primary.path, unrelated.path),
            }),
        )?;
        for tool in [Tool::Avrdude, Tool::Bossac] {
            for (mode, scenario) in [
                ("success", Scenario::Write),
                ("failure", Scenario::Corrupt),
                ("cancel", Scenario::Cancel),
            ] {
                let job = format!("{}-{mode}", tool.name());
                let payload = request(directory, &job, "request").await?;
                publish(
                    directory,
                    &format!("{job}-ready"),
                    &json!({"event":"ready", "job":job}),
                )?;
                let proof = tokio::time::timeout(
                    Duration::from_secs(75),
                    firmware_peer::program(&mut primary.master, tool, scenario),
                )
                .await
                .map_err(io::Error::other)?;
                let written = proof.check(scenario, &tool.image());
                let hex: String = written.iter().map(|byte| format!("{byte:02x}")).collect();
                publish(
                    directory,
                    &format!("{job}-written"),
                    &json!({"event":"written", "job":job, "hex":hex, "eraseEnd":tool.erase_end()}),
                )?;
                request(directory, &job, "resume-request").await?;
                let discarded = discard_tool_tail(&mut primary.master)?;
                publish(
                    directory,
                    &format!("{job}-resumed"),
                    &json!({"event":"resumed", "job":job, "discardedToolBytes":discarded}),
                )?;
                let mut resumed = vec![0; payload.len()];
                tokio::time::timeout(Duration::from_secs(40), primary.read(&mut resumed))
                    .await
                    .map_err(io::Error::other)??;
                if resumed != payload.as_bytes() {
                    return Err(io::Error::other(
                        "The returned session sent different bytes",
                    ));
                }
                primary.master.write_all(&resumed)?;
                publish(
                    directory,
                    &format!("{job}-returned"),
                    &json!({"event":"returned", "job":job, "payload":payload}),
                )?;
            }
        }
        std::future::pending().await
    }
}

#[cfg(target_os = "macos")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    use std::{io, time::Duration};
    let directory = acceptance::directory()?;
    let task_directory = directory.clone();
    let outcome = tokio::spawn(async move {
        tokio::select! {
            biased;
            result = acceptance::parent_closed() => result,
            result = tokio::time::timeout(Duration::from_secs(20 * 60), acceptance::run(&task_directory)) => result.map_err(io::Error::other)?,
        }
    }).await.map_err(io::Error::other).and_then(|result| result);
    if let Err(error) = outcome {
        let message: String = error.to_string().chars().take(4096).collect();
        acceptance::publish(
            &directory,
            "error",
            &serde_json::json!({"event":"error", "message":message}),
        )?;
        return Err(error.into());
    }
    acceptance::publish(
        &directory,
        "stopped",
        &serde_json::json!({"event":"stopped", "pid":std::process::id(), "controlClosed":true}),
    )?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    Err("The firmware peer requires the isolated macOS desktop".into())
}
