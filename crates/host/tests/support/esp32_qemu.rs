//! 官方 Espressif QEMU 的 UART 下载模式与独立 Flash 文件读回。
use super::esp32_flash::{FLASH_BYTES, INITIAL_BYTE};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
#[cfg(target_os = "macos")]
use std::{
    io::{self, Read, Write},
    os::unix::fs::PermissionsExt,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
    time::timeout,
};
#[cfg(target_os = "macos")]
use tokio::{
    io::{AsyncReadExt, Interest, unix::AsyncFd},
    net::{UnixListener, UnixStream},
};

#[derive(Clone, Copy, PartialEq)]
pub(super) enum DownloadMode {
    #[cfg(target_os = "linux")]
    Rom,
    Stub,
}

impl DownloadMode {
    pub(super) fn label(self) -> &'static str {
        match self {
            #[cfg(target_os = "linux")]
            Self::Rom => "rom",
            Self::Stub => "stub",
        }
    }
}

pub(super) struct Esp32 {
    process: Child,
    monitor: BufReader<ChildStdout>,
    flash: PathBuf,
    log: PathBuf,
}

impl Esp32 {
    #[cfg(target_os = "linux")]
    pub(super) async fn start(directory: &Path, mode: DownloadMode) -> Self {
        Self::start_with_uart(directory, mode, "serial,id=uart,path=/dev/tnt1").await
    }

    #[cfg(target_os = "macos")]
    pub(super) async fn start_with_socket(
        directory: &Path,
        mode: DownloadMode,
    ) -> (Self, UnixStream) {
        // Keep the socket path short independently of the test profile directory.
        let socket_dir = tempfile::Builder::new()
            .prefix("swb-qemu-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in("/tmp")
            .expect("create private ESP32 QEMU socket directory");
        let socket = socket_dir.path().join("uart.sock");
        let listener = UnixListener::bind(&socket).expect("bind ESP32 QEMU UART socket");
        let chardev = format!("socket,id=uart,path={},server=off", socket.display());
        let machine = Self::start_with_uart(directory, mode, &chardev).await;
        let (stream, _) = timeout(Duration::from_secs(5), listener.accept())
            .await
            .expect("ESP32 QEMU did not connect to its UART socket")
            .expect("accept ESP32 QEMU UART connection");
        (machine, stream)
    }

    async fn start_with_uart(directory: &Path, mode: DownloadMode, chardev: &str) -> Self {
        let emulator = match mode {
            #[cfg(target_os = "linux")]
            DownloadMode::Rom => "SWB_ESP32_QEMU",
            DownloadMode::Stub => "SWB_ESP32_QEMU_STUB",
        };
        let qemu = std::env::var_os(emulator).unwrap_or_else(|| panic!("{emulator} is required"));
        let flash = directory.join("flash.bin");
        fs::write(&flash, vec![INITIAL_BYTE; FLASH_BYTES]).unwrap();
        let log = directory.join("qemu.log");
        let chardev = format!("{chardev},logfile=qemu-uart.log,logappend=off");
        let mut process = Command::new(qemu)
            .current_dir(directory)
            .args([
                "-machine",
                "esp32",
                "-display",
                "none",
                "-monitor",
                "none",
                "-nic",
                "none",
                "-drive",
                "file=flash.bin,if=mtd,format=raw,cache=writethrough",
                "-global",
                "driver=esp32.gpio,property=strap_mode,value=0x0f",
                "-chardev",
                &chardev,
                "-serial",
                "chardev:uart",
                "-qmp",
                "stdio",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::from(File::create(&log).unwrap()))
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let monitor = BufReader::new(process.stdout.take().unwrap());
        let mut machine = Self {
            process,
            monitor,
            flash,
            log,
        };
        assert!(machine.message().await.get("QMP").is_some());
        machine.execute("qmp_capabilities", None).await;
        machine
    }

    pub(super) async fn stop_and_read(mut self, mode: DownloadMode) -> Vec<u8> {
        self.execute("quit", None).await;
        assert!(
            timeout(Duration::from_secs(5), self.process.wait())
                .await
                .unwrap()
                .unwrap()
                .success()
        );
        // QEMU's character device logfile contains guest output only. Read the
        // whole byte stream to find the SLIP frame across QEMU writes.
        let uart = fs::read(self.log.with_file_name("qemu-uart.log")).unwrap();
        let flash = fs::read(self.flash).unwrap();
        if let Some(evidence) = std::env::var_os("SWB_ESP32_EVIDENCE") {
            let output = PathBuf::from(evidence).join(mode.label());
            fs::create_dir_all(&output).unwrap();
            fs::write(output.join("qemu-uart.log"), &uart).unwrap();
            fs::write(output.join("flash.bin"), &flash).unwrap();
        }
        let stub_ready = b"\xc0OHAI\xc0";
        assert_eq!(
            uart.windows(stub_ready.len())
                .any(|bytes| bytes == stub_ready),
            mode == DownloadMode::Stub,
            "unexpected ESP32 stub handshake"
        );
        flash
    }

    pub(super) async fn capture_stalled_download(&mut self) {
        self.execute("stop", None).await;
        let state = self.execute("query-status", None).await;
        let mut output = format!("{state}\n");
        for command in [
            "info registers -a",
            "x/16bx 0x400a8cf0",
            "x/16bx 0x3ffded74",
        ] {
            let response = self
                .execute(
                    "human-monitor-command",
                    Some(json!({"command-line": command})),
                )
                .await;
            output.push_str(command);
            output.push('\n');
            output.push_str(response.as_str().unwrap_or_default());
            output.push('\n');
            fs::write(self.log.with_file_name("qemu-monitor.log"), &output).unwrap();
        }
    }

    async fn message(&mut self) -> Value {
        let mut line = String::new();
        let received = timeout(Duration::from_secs(8), self.monitor.read_line(&mut line)).await;
        assert!(
            matches!(received, Ok(Ok(count)) if count > 0),
            "ESP32 QEMU monitor did not respond: {received:?}; {}",
            fs::read_to_string(&self.log).unwrap_or_default()
        );
        serde_json::from_str(&line).unwrap()
    }

    async fn execute(&mut self, name: &str, arguments: Option<Value>) -> Value {
        let mut command = json!({ "execute": name });
        if let Some(arguments) = arguments {
            command["arguments"] = arguments;
        }
        self.process
            .stdin
            .as_mut()
            .unwrap()
            .write_all(format!("{command}\n").as_bytes())
            .await
            .unwrap();
        loop {
            let reply = self.message().await;
            if reply.get("event").is_none() {
                return reply
                    .get("return")
                    .unwrap_or_else(|| panic!("ESP32 QEMU rejected {name}: {reply}"))
                    .clone();
            }
        }
    }
}

#[cfg(target_os = "macos")]
pub(super) async fn relay_uart(pty: &File, mut stream: UnixStream) -> io::Result<()> {
    let pty = pty.try_clone()?;
    // The PTY master is already nonblocking. Its File owns this descriptor until deregistration.
    let pty = unsafe { AsyncFd::register(pty)? };
    let (mut qemu_output, mut qemu_input) = stream.split();
    let to_qemu = async {
        let mut buffer = [0; 4096];
        loop {
            let count = pty
                .async_io(Interest::READABLE, |mut file| {
                    retry_interrupted(|| file.read(&mut buffer))
                })
                .await?;
            if count == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "PTY master closed",
                ));
            }
            qemu_input.write_all(&buffer[..count]).await?;
        }
    };
    let from_qemu = async {
        let mut buffer = [0; 4096];
        loop {
            let count = qemu_output.read(&mut buffer).await?;
            if count == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "QEMU UART closed",
                ));
            }
            let mut pending = &buffer[..count];
            while !pending.is_empty() {
                let count = pty
                    .async_io(Interest::WRITABLE, |mut file| {
                        retry_interrupted(|| file.write(pending))
                    })
                    .await?;
                if count == 0 {
                    return Err(io::Error::new(
                        io::ErrorKind::WriteZero,
                        "PTY master stopped writing",
                    ));
                }
                pending = &pending[count..];
            }
        }
    };
    tokio::select! {
        result = to_qemu => result,
        result = from_qemu => result,
    }
}

#[cfg(target_os = "macos")]
fn retry_interrupted<T>(mut operation: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    loop {
        match operation() {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            result => return result,
        }
    }
}
