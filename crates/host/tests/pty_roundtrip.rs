//! 真 PTY 与独立子进程覆盖字节、purge、断连；不把即时 drain 记为阻塞取消证据。
#![cfg(unix)]
#[path = "support/pty_endpoint.rs"]
mod pty_endpoint;

use serial_workbench_core::*;
use serial_workbench_host::device::serial::SerialProvider;
use sha2::{Digest as _, Sha256};
use std::{
    io::{BufRead, Read, Write},
    os::fd::{AsRawFd, FromRawFd},
    process::{Command, Stdio},
    sync::{Arc, atomic::AtomicBool},
    time::{Duration, Instant},
};

fn payload() -> Vec<u8> {
    (0..65536).map(|index| ((index * 31) % 256) as u8).collect()
}
fn request(cancelled: bool) -> DrainRequest {
    DrainRequest {
        wait: Duration::from_secs(1),
        cancelled: Arc::new(AtomicBool::new(cancelled)),
        closing: Arc::new(AtomicBool::new(false)),
    }
}

fn begin_write(port: &mut dyn Transport, bytes: &[u8]) -> Box<dyn PendingWrite> {
    port.begin_write(
        WritePayload::owned(Arc::from(bytes)),
        Duration::from_secs(2),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    )
    .unwrap()
}

fn assert_written(mut writing: Box<dyn PendingWrite>, length: usize) {
    let deadline = Instant::now() + Duration::from_secs(3);
    let result = loop {
        if let Some(result) = writing.poll() {
            break result.unwrap();
        }
        assert!(Instant::now() < deadline, "PTY write deadline exceeded");
        std::thread::yield_now();
    };
    assert!(result.error.is_none(), "{:?}", result.error);
    assert_eq!(
        result.accepted_ranges,
        [ByteRange {
            start: 0.into(),
            end: (length as u64).into()
        }]
    );
    assert!(result.unknown_ranges.is_empty());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "Requires the disposable QEMU guest and its separate console and UART peers"]
fn linux_qemu_uart_sends_xoff_and_xon() {
    assert!(
        std::fs::read_to_string("/proc/cmdline")
            .unwrap()
            .split_ascii_whitespace()
            .any(|arg| arg == "swb.uart_test=1"),
        "requires the isolated QEMU UART guest"
    );
    // 固定的第二个模拟 16550 端口。仅构造描述符，不扫描系统设备。
    let device = DeviceDescriptor {
        device_id: Id::try_from("qemu-uart").unwrap(),
        host_id: Id::try_from("qemu-guest").unwrap(),
        system_name: "/dev/ttyS1".into(),
        description: None,
        manufacturer: None,
        driver: None,
        fingerprint: DeviceFingerprint {
            transport: DeviceTransportKind::Serial,
            vid: None,
            pid: None,
            serial_number: None,
            topology_path: None,
            evidence: IdentityEvidence::Unreliable,
        },
        capabilities: TransportCapabilities {
            semantics: TransportSemantics::Stream,
            configuration: true,
            dtr: true,
            rts: true,
            finite_break: true,
            queue_status: true,
            drain: true,
            purge_rx: true,
            purge_tx: true,
            driver_rs485: None,
        },
    };
    let configuration = SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(115_200)).unwrap(),
        flow_control: FlowControl::XonXoff,
        ..Default::default()
    };
    let provider = SerialProvider::new(device.host_id.clone());
    let mut port = provider.open(&device, &configuration).unwrap();
    let ready = b"READY";
    assert_written(begin_write(port.as_mut(), ready), ready.len());

    // 对端在 ttyS1 看到内核发出的 XOFF 后，才经独立的 ttyS0 允许读取。
    let mut command = String::new();
    std::io::stdin().read_line(&mut command).unwrap();
    assert_eq!(command.trim_end_matches(['\r', '\n']), "drain");

    // 消费积压触发内核发送 XON。对端确认收到后才发送 OK。
    let mut expected = vec![b'A'; 4000];
    expected.extend_from_slice(b"OK");
    let deadline = Instant::now() + Duration::from_secs(30);
    let mut received = 0;
    while received < expected.len() {
        assert!(
            Instant::now() < deadline,
            "UART stalled after {received} bytes"
        );
        let block = port
            .read(expected.len() - received, Duration::from_millis(100))
            .unwrap();
        for &byte in block.bytes.iter() {
            assert_eq!(byte, expected[received], "UART byte {received}");
            received += 1;
        }
    }
    port.close().unwrap();
    println!("swb_uart_rx_bytes=4000 tail=OK");
}

#[cfg(target_os = "linux")]
#[test]
fn linux_pty_reports_kernel_baud_and_rejected_framing_fields() {
    let (_master, slave, device) = pty_endpoint::open();
    // 从 openpty 保留的独立描述符核对内核参数，不使用后端的解码结果作预期值。
    let kernel = || {
        let mut settings = std::mem::MaybeUninit::<libc::termios2>::uninit();
        assert_eq!(
            unsafe { libc::ioctl(slave.as_raw_fd(), libc::TCGETS2, settings.as_mut_ptr()) },
            0
        );
        let settings = unsafe { settings.assume_init() };
        (
            settings.c_ispeed,
            settings.c_ospeed,
            settings.c_cflag & (libc::CSIZE | libc::PARENB | libc::CSTOPB),
        )
    };
    let initial = SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(250_000)).unwrap(),
        ..Default::default()
    };
    let provider = SerialProvider::new(device.host_id.clone());
    let mut port = provider.open(&device, &initial).unwrap();
    assert_eq!(kernel(), (250_000, 250_000, libc::CS8));

    // Linux PTY 保留速率和停止位，强制使用 8 位数据、无校验。
    let requested = SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(1_500_000)).unwrap(),
        data_bits: DataBits::Seven,
        parity: Parity::Even,
        stop_bits: StopBits::Two,
        ..initial.clone()
    };
    let result = port.configure(&requested).unwrap();
    let observed = (1_500_000, 1_500_000, libc::CS8 | libc::CSTOPB);
    assert_eq!(kernel(), observed);
    let actual = SerialConfiguration {
        baud_rate: requested.baud_rate,
        stop_bits: StopBits::Two,
        ..initial
    };
    assert_eq!(
        serde_json::json!(result.readback),
        serde_json::json!(actual)
    );
    for (key, status) in [
        ("baudRate", FieldStatus::Applied),
        ("stopBits", FieldStatus::Applied),
        ("dataBits", FieldStatus::Rejected),
        ("parity", FieldStatus::Rejected),
    ] {
        let field = result
            .fields
            .iter()
            .find(|field| field.field == key)
            .unwrap();
        assert_eq!(field.status, status, "{key}");
        assert_eq!(field.actual.as_ref(), result.readback.get(key), "{key}");
    }
    let confirmed = port.configure(&actual).unwrap();
    assert!(
        confirmed
            .fields
            .iter()
            .all(|field| field.status == FieldStatus::Applied)
    );
    assert_eq!(confirmed.readback, result.readback);

    // 无法表示的组合应在设置前拒绝，不能把新速率单独写入内核。
    let invalid = SerialConfiguration {
        data_bits: DataBits::Five,
        stop_bits: StopBits::OnePointFive,
        ..Default::default()
    };
    assert_eq!(
        port.configure(&invalid).unwrap_err().error.code,
        "UNSUPPORTED_CAPABILITY"
    );
    assert_eq!(kernel(), observed);
    port.close().unwrap();
}

#[cfg(target_os = "linux")]
#[test]
fn linux_pty_xoff_holds_pending_output_until_xon() {
    use std::{fs::File, io::ErrorKind, mem::MaybeUninit};

    fn command(master: &mut File, port: &mut dyn Transport, control: u8, marker: u8) {
        // 收到紧随控制字符的普通字节，才能确认行规程已处理该命令。
        master.write_all(&[control, marker]).unwrap();
        let deadline = Instant::now() + Duration::from_secs(1);
        loop {
            let input = port.read(2, Duration::from_millis(20)).unwrap();
            if !input.bytes.is_empty() {
                assert_eq!(input.bytes.as_ref(), &[marker]);
                return;
            }
            assert!(
                Instant::now() < deadline,
                "missing marker after {control:#x}"
            );
        }
    }

    let (mut master, slave, device) = pty_endpoint::open();
    let mut slave = File::from(slave);
    for fd in [master.as_raw_fd(), slave.as_raw_fd()] {
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        assert!(flags >= 0);
        assert_eq!(
            unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) },
            0
        );
    }
    let provider = SerialProvider::new(device.host_id.clone());
    let mut port = provider
        .open(
            &device,
            &SerialConfiguration {
                flow_control: FlowControl::XonXoff,
                ..Default::default()
            },
        )
        .unwrap();
    let mut settings = MaybeUninit::uninit();
    assert_eq!(
        unsafe { libc::tcgetattr(slave.as_raw_fd(), settings.as_mut_ptr()) },
        0
    );
    let settings = unsafe { settings.assume_init() };
    assert_eq!(
        settings.c_iflag & (libc::IXON | libc::IXOFF | libc::IXANY),
        libc::IXON | libc::IXOFF
    );
    assert_eq!(settings.c_cc[libc::VSTOP], 0x13);
    assert_eq!(settings.c_cc[libc::VSTART], 0x11);

    command(&mut master, port.as_mut(), 0x13, b'S');
    // 由独立从端直接探测内核背压，避免把写线程尚未调度误当成暂停。
    assert_eq!(slave.write(b"!").unwrap_err().kind(), ErrorKind::WouldBlock);
    let payload = b"OK\r\n";
    let mut writing = begin_write(port.as_mut(), payload);
    // 原生写任务首次 poll 才允许工作线程提交。
    assert!(writing.poll().is_none());
    let mut ready = libc::pollfd {
        fd: master.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    assert_eq!(
        unsafe { libc::poll(&mut ready, 1, 30) },
        0,
        "output before XON"
    );
    assert!(writing.poll().is_none());

    command(&mut master, port.as_mut(), 0x11, b'R');
    assert_written(writing, payload.len());
    let mut observed = [0u8; 8];
    let mut used = 0;
    while used < payload.len() {
        assert_eq!(
            unsafe { libc::poll(&mut ready, 1, 1000) },
            1,
            "missing PTY bytes after XON"
        );
        assert_ne!(ready.revents & libc::POLLIN, 0);
        let count = master.read(&mut observed[used..]).unwrap();
        assert_ne!(count, 0);
        used += count;
    }
    assert_eq!(&observed[..used], payload);
    port.close().unwrap();
}

#[test]
fn pty_peer_process() {
    let Ok(fd) = std::env::var("SERIAL_TEST_MASTER_FD") else {
        return;
    };
    let fd: i32 = fd.parse().unwrap();
    let mut master = unsafe { std::fs::File::from_raw_fd(fd) };
    let mut received = vec![0; 65536];
    master.read_exact(&mut received).unwrap();
    assert_eq!(received, payload());
    for chunk in received.chunks(113) {
        master.write_all(chunk).unwrap();
    }
    let mut command = [0];
    std::io::stdin().read_exact(&mut command).unwrap();
    assert_eq!(command, [b'p']);
    master.write_all(b"discard-before-next-read").unwrap();
    println!("purge-ready");
    std::io::stdout().flush().unwrap();
    std::io::stdin().read_exact(&mut command).unwrap();
    assert_eq!(command, [b'x']);
}

#[test]
fn pty_roundtrip_preserves_arbitrary_chunks_between_processes() {
    let (master, slave_owner, device) = pty_endpoint::open();
    let slave = slave_owner.as_raw_fd();
    let provider = SerialProvider::new(device.host_id.clone());
    let mut port = provider
        .open(&device, &SerialConfiguration::default())
        .unwrap();
    assert_eq!(
        unsafe { libc::fcntl(master.as_raw_fd(), libc::F_SETFD, 0) },
        0
    );
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "pty_peer_process", "--nocapture"])
        .env("SERIAL_TEST_MASTER_FD", master.as_raw_fd().to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    drop(master);
    let expected = payload();
    for chunk in expected.chunks(257) {
        assert_written(begin_write(port.as_mut(), chunk), chunk.len());
    }
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut received = Vec::new();
    while received.len() < expected.len() {
        assert!(Instant::now() < deadline, "PTY receive deadline exceeded");
        received.extend_from_slice(&port.read(179, Duration::from_millis(20)).unwrap().bytes);
    }
    assert_eq!(Sha256::digest(&received), Sha256::digest(&expected));
    assert_eq!(
        port.begin_drain(request(true)).err().unwrap().error.code,
        "CANCELLED"
    );
    let mut drain = port.begin_drain(request(false)).unwrap();
    let result = loop {
        if let Some(result) = drain.poll() {
            break result.unwrap();
        }
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    };
    assert!(matches!(
        result,
        ControlResult::Drained {
            status: ControlStatus::Confirmed,
            ..
        }
    ));
    child.stdin.as_mut().unwrap().write_all(b"p").unwrap();
    let mut output = std::io::BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    loop {
        assert_ne!(output.read_line(&mut line).unwrap(), 0);
        if line.contains("purge-ready") {
            break;
        }
        line.clear();
    }
    // 子进程 write 返回只表示 master 接纳；确认 marker 已进入 slave 队列再 purge。
    let purge_deadline = Instant::now() + Duration::from_secs(1);
    loop {
        let mut available: libc::c_int = 0;
        assert_eq!(
            unsafe { libc::ioctl(slave, libc::FIONREAD, &mut available) },
            0
        );
        if available as usize == b"discard-before-next-read".len() {
            break;
        }
        assert!(
            Instant::now() < purge_deadline,
            "PTY marker did not reach RX queue"
        );
        std::thread::yield_now();
    }
    port.control(ControlCommand::Purge {
        direction: PurgeDirection::Rx,
    })
    .unwrap();
    assert!(
        port.read(128, Duration::from_millis(20))
            .unwrap()
            .bytes
            .is_empty()
    );
    drop(slave_owner);
    child.stdin.as_mut().unwrap().write_all(b"x").unwrap();
    assert!(child.wait().unwrap().success());
    assert_eq!(
        port.read(1, Duration::from_millis(20))
            .unwrap_err()
            .error
            .code,
        "BACKEND_DISCONNECTED"
    );
    port.close().unwrap();
}
