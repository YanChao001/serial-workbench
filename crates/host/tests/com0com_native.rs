//! 独立 Windows 环境中指定的标准 COM 双端验收。
#![cfg(windows)]

use serial_workbench_core::*;
use serial_workbench_host::device::serial::SerialProvider;
use std::{
    process::Stdio,
    sync::{Arc, atomic::AtomicBool},
    time::{Duration, Instant},
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

const WAIT: Duration = Duration::from_secs(10);
const COM0COM_PORTS: [&str; 2] = ["SWB_COM0COM_PORT", "SWB_COM0COM_PEER"];
const REQUEST: [u8; 6] = [0x00, 0x0a, 0xff, 0x0d, 0x11, 0x13];
const REPLY: [u8; 7] = [0xff, 0x00, 0x13, 0x0d, 0x0a, 0x11, 0xfe];
const PEER: &str = r#"
$ErrorActionPreference = 'Stop'
$bulk = $env:SWB_COM_TEST_BULK -eq '1'
$baud = if ($bulk) { 115200 } else { 9600 }
$port = [System.IO.Ports.SerialPort]::new($env:SWB_COM_PAIR_PEER, $baud)
$port.ReadTimeout = 5000
$port.WriteTimeout = 5000
try {
    $port.Open()
    [Console]::WriteLine('COM peer ready')
    [Console]::Out.Flush()
    $tail = if ($bulk) { 4099 } else { 0 }
    $bytes = [byte[]]::new(6 + $tail)
    $received = 0
    while ($received -lt $bytes.Length) {
        $received += $port.Read($bytes, $received, $bytes.Length - $received)
    }
    if ([BitConverter]::ToString($bytes, 0, 6) -ne '00-0A-FF-0D-11-13') {
        throw 'Independent COM peer received different bytes'
    }
    $reply = [byte[]](0xff, 0x00, 0x13, 0x0d, 0x0a, 0x11, 0xfe)
    if ($bulk) {
        $response = [byte[]]::new($reply.Length + $tail)
        $reply.CopyTo($response, 0)
        for ($i = 0; $i -lt $tail; $i++) {
            $value = (37 * $i + ($i -shr 8)) -band 255
            if ($bytes[6 + $i] -ne $value) { throw "COM request mismatch at offset $i" }
            $response[$response.Length - 1 - $i] = $value
        }
        $reply = $response
    }
    $port.Write($reply, 0, $reply.Length)
    if ([Console]::ReadLine() -ne 'release') { throw 'Missing end-of-exchange acknowledgement' }
} finally {
    $port.Dispose()
}
"#;

fn port_names(keys: [&str; 2]) -> [String; 2] {
    let ports = keys.map(|key| {
        let value = std::env::var(key).unwrap_or_else(|_| panic!("Missing {key}"));
        let number = value
            .strip_prefix("COM")
            .and_then(|v| v.parse::<u16>().ok());
        assert!(
            number.is_some_and(|n| n > 0 && value == format!("COM{n}")),
            "Invalid COM fixture name"
        );
        value
    });
    assert_ne!(ports[0], ports[1]);
    ports
}

fn provider() -> SerialProvider {
    SerialProvider::new(Id::try_from("windows-pair-acceptance").unwrap())
}

#[tokio::test]
#[ignore = "Requires an isolated Windows VM with a provisioned com0com pair"]
async fn com0com_transfers_and_releases_standard_ports() {
    verify_standard_pair(port_names(COM0COM_PORTS), None).await;
}

#[tokio::test]
#[ignore = "Requires an isolated Windows VM with two explicitly paired USB serial ports"]
async fn usb_serial_pair_transfers_and_releases_standard_ports() {
    assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    assert_eq!(
        std::env::var("RUNNER_ENVIRONMENT").as_deref(),
        Ok("github-hosted")
    );
    let ids = ["SWB_COM_PAIR_SERIAL", "SWB_COM_PEER_SERIAL"].map(|key| {
        let id = std::env::var(key).unwrap();
        assert!(
            id.strip_prefix("SL")
                .is_some_and(|s| s.len() == 10 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        );
        id
    });
    assert_ne!(ids[0], ids[1]);
    verify_standard_pair(
        port_names(["SWB_COM_PAIR_PORT", "SWB_COM_PAIR_PEER"]),
        Some(ids),
    )
    .await;
}

fn pair_devices(
    provider: &SerialProvider,
    ports: &[String; 2],
    serials: Option<&[String; 2]>,
) -> [DeviceDescriptor; 2] {
    let listed = provider.enumerate().unwrap();
    let devices = [0, 1].map(|i| {
        let name = &ports[i];
        let mut matches = listed.iter().filter(|device| device.system_name == *name);
        let device = matches.next().unwrap_or_else(|| panic!("Missing {name}"));
        assert!(matches.next().is_none(), "Duplicate Windows port {name}");
        assert_eq!(device.fingerprint.transport, DeviceTransportKind::Serial);
        if let Some(ids) = serials {
            assert_eq!(
                device.fingerprint.serial_number.as_ref(),
                Some(&ids[i]),
                "Unexpected owner of {name}"
            );
        }
        device.clone()
    });
    assert_ne!(devices[0].device_id, devices[1].device_id);
    devices
}

async fn verify_standard_pair(ports: [String; 2], serials: Option<[String; 2]>) {
    let provider = provider();
    let [left, right] = &pair_devices(&provider, &ports, serials.as_ref());
    let configuration = SerialConfiguration::default();
    let mut local = provider.open(left, &configuration).unwrap();
    // 同一 Host 的独立提供者不共享占用表，第二次打开必须由 Windows 拒绝。
    let interferer = SerialProvider::new(left.host_id.clone());
    let error = interferer
        .open(left, &configuration)
        .err()
        .expect("COM handle must be exclusive");
    assert!(matches!(
        error.error.code.as_str(),
        "ACCESS_DENIED" | "DEVICE_BUSY"
    ));
    let bulk = serials.is_some();
    let mut configuration = configuration;
    let mut request = REQUEST.to_vec();
    let mut reply = REPLY.to_vec();
    if bulk {
        // 先按默认 9600 打开，再在线换参。尾部跨越 4 KiB，反序应答能排除本地回显。
        configuration.baud_rate = PositiveU64::try_from(U64::from(115_200)).unwrap();
        request.extend((0..4099).map(|i| (37 * i + (i >> 8)) as u8));
        reply.extend(request[REQUEST.len()..].iter().rev());
    }
    let observed = local.configure(&configuration).unwrap();
    let readback: SerialConfiguration =
        serde_json::from_value(serde_json::to_value(observed.readback).unwrap()).unwrap();
    assert_eq!(readback, configuration);

    let start = Instant::now();
    println!("configuration read back; starting independent .NET peer");
    let mut peer = tokio::process::Command::new("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", PEER])
        .env("SWB_COM_PAIR_PEER", &right.system_name)
        .env("SWB_COM_TEST_BULK", if bulk { "1" } else { "0" })
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut readiness = BufReader::new(peer.stdout.take().unwrap()).lines();
    // 冷启动独立进程不占用串口的收发预算。
    let event = tokio::time::timeout(Duration::from_secs(30), readiness.next_line())
        .await
        .expect("PowerShell peer did not report readiness")
        .unwrap();
    assert_eq!(event.as_deref(), Some("COM peer ready"));
    println!("COM peer ready after {:?}", start.elapsed());
    let sent = request.len();
    let mut write = local
        .begin_write(
            WritePayload::owned(Arc::from(request)),
            WAIT,
            Arc::new(AtomicBool::new(false)),
            Arc::new(AtomicBool::new(false)),
        )
        .unwrap();
    let deadline = Instant::now() + WAIT;
    let result = loop {
        if let Some(result) = write.poll() {
            break result.unwrap();
        }
        assert!(Instant::now() < deadline, "COM write deadline exceeded");
        tokio::time::sleep(Duration::from_millis(1)).await;
    };
    assert_eq!(
        result.accepted_ranges,
        [ByteRange {
            start: 0.into(),
            end: (sent as u64).into()
        }]
    );
    assert!(result.unknown_ranges.is_empty() && result.error.is_none());
    println!("accepted {sent} COM bytes after {:?}", start.elapsed());
    let mut received = Vec::new();
    while received.len() < reply.len() {
        assert!(
            Instant::now() < deadline,
            "COM receive deadline exceeded after {} of {} bytes",
            received.len(),
            reply.len()
        );
        received.extend_from_slice(&local.read(64, Duration::from_millis(20)).unwrap().bytes);
    }
    assert_eq!(received, reply);
    println!("reply matched after {:?}", start.elapsed());

    tokio::time::timeout(WAIT, peer.stdin.take().unwrap().write_all(b"release\n"))
        .await
        .unwrap()
        .unwrap();
    assert!(
        tokio::time::timeout(WAIT, peer.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    local.close().unwrap();
    for device in &pair_devices(&provider, &ports, serials.as_ref()) {
        provider
            .open(device, &configuration)
            .unwrap()
            .close()
            .unwrap();
    }
    println!(
        "verified Windows COM configuration, native exclusion, bidirectional bytes and endpoint reopen; request={sent} reply={}",
        reply.len()
    );
}

#[test]
#[ignore = "Requires the verified com0com pair to have been removed in the isolated VM"]
fn removed_com0com_pair_is_absent() {
    let ports = port_names(COM0COM_PORTS);
    let devices = provider().enumerate().unwrap();
    assert!(
        devices
            .iter()
            .all(|device| !ports.contains(&device.system_name))
    );
}
