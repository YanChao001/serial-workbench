//! 官方 Espressif QEMU 的 UART 下载模式与独立 Flash 文件读回。
use serde_json::Value;
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
    process::{Child, Command},
    time::{sleep, timeout},
};

pub(super) const FLASH_BYTES: usize = 4 * 1024 * 1024;
pub(super) const INITIAL_BYTE: u8 = 0x5a;

pub(super) struct Esp32 {
    process: Child,
    monitor: BufReader<UnixStream>,
    flash: PathBuf,
}

impl Esp32 {
    pub(super) async fn start(directory: &Path) -> Self {
        let qemu = std::env::var_os("SWB_ESP32_QEMU").expect("pinned Espressif QEMU is required");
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
                "-serial",
                "/dev/tnt1",
                "-qmp",
                "unix:qmp.sock,server=on,wait=off",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::from(File::create(&log).unwrap()))
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let socket = timeout(Duration::from_secs(5), async {
            loop {
                if let Ok(socket) = UnixStream::connect(directory.join("qmp.sock")).await {
                    break socket;
                }
                if let Some(status) = process.try_wait().unwrap() {
                    panic!(
                        "ESP32 QEMU exited: {status}; {}",
                        fs::read_to_string(&log).unwrap_or_default()
                    );
                }
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("ESP32 QEMU monitor did not open");
        let mut machine = Self {
            process,
            monitor: BufReader::new(socket),
            flash,
        };
        assert!(machine.message().await.get("QMP").is_some());
        machine.execute("qmp_capabilities").await;
        machine
    }

    pub(super) async fn stop_and_read(mut self) -> Vec<u8> {
        self.execute("quit").await;
        assert!(
            timeout(Duration::from_secs(5), self.process.wait())
                .await
                .unwrap()
                .unwrap()
                .success()
        );
        fs::read(self.flash).unwrap()
    }

    async fn message(&mut self) -> Value {
        let mut line = String::new();
        let count = timeout(Duration::from_secs(3), self.monitor.read_line(&mut line))
            .await
            .unwrap()
            .unwrap();
        assert!(count > 0, "ESP32 QEMU monitor closed");
        serde_json::from_str(&line).unwrap()
    }

    async fn execute(&mut self, name: &str) {
        self.monitor
            .get_mut()
            .write_all(format!("{{\"execute\":\"{name}\"}}\n").as_bytes())
            .await
            .unwrap();
        loop {
            let reply = self.message().await;
            if reply.get("event").is_none() {
                assert!(
                    reply.get("return").is_some(),
                    "ESP32 QEMU rejected {name}: {reply}"
                );
                break;
            }
        }
    }
}
