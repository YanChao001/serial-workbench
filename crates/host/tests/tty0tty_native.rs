//! 实际 Linux tty0tty 驱动的独立端点验收。
#![cfg(target_os = "linux")]

use serial_workbench_core::*;
use serial_workbench_host::device::serial::SerialProvider;
use std::{
    fs::OpenOptions,
    io::{Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::Path,
    process::Stdio,
    sync::{Arc, atomic::AtomicBool},
    time::{Duration, Instant},
};
use tokio::io::{AsyncBufReadExt, BufReader};

const HOST_PORT: &str = "/dev/tnt0";
const PEER_PORT: &str = "/dev/tnt1";
const DEADLINE: Duration = Duration::from_secs(5);
const LINE_STATES: [(bool, bool); 3] = [(false, false), (true, false), (false, true)];
const SENT: [[u8; 5]; 3] = [
    [0x00, 0x0a, 0xff, 0x01, 0x13],
    [0xff, 0x0d, 0x00, 0x02, 0x11],
    [0x11, 0x00, 0x0a, 0x03, 0xff],
];
const REPLIED: [[u8; 6]; 3] = [
    [0x00, 0xff, 0x0a, 0x00, 0x13, 0x01],
    [0xff, 0x00, 0x0d, 0x00, 0x11, 0x02],
    [0x0a, 0xff, 0x00, 0x11, 0x00, 0x03],
];

fn provider() -> SerialProvider {
    SerialProvider::new(Id::try_from("tty0tty-acceptance").unwrap())
}

fn endpoint(provider: &SerialProvider, path: &str) -> DeviceDescriptor {
    let device = provider
        .enumerate()
        .unwrap()
        .into_iter()
        .find(|device| device.system_name == path)
        .unwrap_or_else(|| panic!("Missing tty0tty endpoint {path}"));
    assert_eq!(device.driver.as_deref(), Some("tty0tty"));
    assert_eq!(device.fingerprint.transport, DeviceTransportKind::Serial);
    assert_eq!(device.fingerprint.evidence, IdentityEvidence::Topology);
    assert_eq!(
        device.fingerprint.topology_path.as_deref(),
        Some(format!("/sys/devices/virtual/tty/{}", &path[5..]).as_str())
    );
    device
}

#[test]
#[ignore = "Requires an isolated Linux runner with the tty0tty endpoints absent"]
fn tty0tty_absent_from_directory() {
    let devices = provider().enumerate().unwrap();
    for port in [HOST_PORT, PEER_PORT] {
        assert!(!Path::new(port).exists());
        assert!(!devices.iter().any(|device| device.system_name == port));
    }
}

#[test]
#[ignore = "Requires an isolated Linux runner with tty0tty and mode 000 on the first endpoint"]
fn tty0tty_obeys_native_permissions() {
    assert_eq!(std::fs::metadata(HOST_PORT).unwrap().mode() & 0o777, 0);
    let provider = provider();
    let device = endpoint(&provider, HOST_PORT);
    let error = provider
        .open(&device, &SerialConfiguration::default())
        .err()
        .expect("An ordinary process must not open a restricted character device");
    assert_eq!(error.error.code, "ACCESS_DENIED");
}

#[test]
#[ignore = "Child process of tty0tty_transfers_and_releases_native_endpoints"]
fn tty0tty_native_peer() {
    assert_eq!(std::env::var("SWB_TEST_TTY0TTY_PEER").as_deref(), Ok("1"));
    let mut port = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOCTTY)
        .open(PEER_PORT)
        .unwrap();
    let fd = port.as_raw_fd();
    let mut settings = std::mem::MaybeUninit::<libc::termios>::uninit();
    assert_eq!(unsafe { libc::tcgetattr(fd, settings.as_mut_ptr()) }, 0);
    let mut settings = unsafe { settings.assume_init() };
    unsafe { libc::cfmakeraw(&mut settings) };
    settings.c_cflag |= libc::CLOCAL | libc::CREAD;
    settings.c_cc[libc::VTIME] = 30;
    settings.c_cc[libc::VMIN] = 0;
    assert_eq!(unsafe { libc::tcsetattr(fd, libc::TCSANOW, &settings) }, 0);
    println!("tty0tty peer ready");
    std::io::stdout().flush().unwrap();

    for (index, (dtr, rts)) in LINE_STATES.into_iter().enumerate() {
        let mut bytes = [0; 5];
        port.read_exact(&mut bytes).unwrap();
        assert_eq!(bytes, SENT[index]);
        let mut bits = 0;
        assert_eq!(unsafe { libc::ioctl(fd, libc::TIOCMGET, &mut bits) }, 0);
        assert_eq!(bits & libc::TIOCM_CTS != 0, rts);
        assert_eq!(bits & libc::TIOCM_DSR != 0, dtr);
        assert_eq!(bits & libc::TIOCM_CD != 0, dtr);
        port.write_all(&REPLIED[index]).unwrap();
    }
}

#[tokio::test]
#[ignore = "Requires an isolated Linux runner with both tty0tty endpoints available"]
async fn tty0tty_transfers_and_releases_native_endpoints() {
    let provider = provider();
    let left = endpoint(&provider, HOST_PORT);
    let right = endpoint(&provider, PEER_PORT);
    assert_ne!(left.fingerprint, right.fingerprint);
    let configuration = SerialConfiguration::default();
    let mut local = provider.open(&left, &configuration).unwrap();
    let caps = local.capabilities();
    assert!(caps.dtr && caps.rts && !caps.finite_break);
    let observed = local.configure(&configuration).unwrap();
    let config_readback: SerialConfiguration =
        serde_json::from_value(serde_json::to_value(observed.readback).unwrap()).unwrap();
    assert_eq!(config_readback, configuration);

    let mut peer = tokio::process::Command::new(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", "tty0tty_native_peer", "--nocapture"])
        .env("SWB_TEST_TTY0TTY_PEER", "1")
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(peer.stdout.take().unwrap()).lines();
    tokio::time::timeout(DEADLINE, async {
        loop {
            let line = lines
                .next_line()
                .await
                .unwrap()
                .expect("Peer exited before opening");
            if line.contains("tty0tty peer ready") {
                break;
            }
        }
    })
    .await
    .expect("Peer open deadline");

    for (index, (dtr, rts)) in LINE_STATES.into_iter().enumerate() {
        for (line, value) in [(ControlLine::Dtr, dtr), (ControlLine::Rts, rts)] {
            let readback = local
                .control(ControlCommand::SetLine { line, value })
                .unwrap();
            assert!(
                matches!(readback, ControlResult::Line { line: read, value: actual } if read == line && actual == value)
            );
        }
        let mut write = local
            .begin_write(
                WritePayload::owned(Arc::from(SENT[index])),
                DEADLINE,
                Arc::new(AtomicBool::new(false)),
                Arc::new(AtomicBool::new(false)),
            )
            .unwrap();
        let until = Instant::now() + DEADLINE;
        let result = loop {
            if let Some(outcome) = write.poll() {
                break outcome.unwrap();
            }
            assert!(Instant::now() < until, "Native write deadline");
            tokio::time::sleep(Duration::from_millis(1)).await;
        };
        assert_eq!(
            result.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: (SENT[index].len() as u64).into()
            }]
        );
        assert!(result.unknown_ranges.is_empty() && result.error.is_none());
        let mut received = Vec::new();
        while received.len() < REPLIED[index].len() {
            assert!(Instant::now() < until, "Native receive deadline");
            received.extend_from_slice(&local.read(64, Duration::from_millis(20)).unwrap().bytes);
        }
        assert_eq!(received, REPLIED[index]);
    }

    assert!(
        tokio::time::timeout(DEADLINE, peer.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    local.close().unwrap();
    for endpoint in [left, right] {
        provider
            .open(&endpoint, &configuration)
            .unwrap()
            .close()
            .unwrap();
    }
    println!("verified full-duplex bytes, DTR/DSR/carrier, RTS/CTS, and endpoint reopen");
}
