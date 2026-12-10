//! 官方 Espressif QEMU 的 UART 下载模式与独立 Flash 文件读回。
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout, Command},
    time::timeout,
};

pub(super) const FLASH_BYTES: usize = 4 * 1024 * 1024;
pub(super) const INITIAL_BYTE: u8 = 0x5a;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum DownloadMode {
    Rom,
    Stub,
}

impl DownloadMode {
    pub(super) fn label(self) -> &'static str {
        match self {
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
    pub(super) async fn start(directory: &Path, mode: DownloadMode) -> Self {
        let emulator = match mode {
            DownloadMode::Rom => "SWB_ESP32_QEMU",
            DownloadMode::Stub => "SWB_ESP32_QEMU_STUB",
        };
        let qemu = std::env::var_os(emulator).unwrap_or_else(|| panic!("{emulator} is required"));
        let flash = directory.join("flash.bin");
        fs::write(&flash, vec![INITIAL_BYTE; FLASH_BYTES]).unwrap();
        let log = directory.join("qemu.log");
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
                "serial,id=uart,path=/dev/tnt1,logfile=qemu-uart.log,logappend=off",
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
