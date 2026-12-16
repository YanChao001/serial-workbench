use super::*;
use crate::device::serial::SerialProvider;
use serial_workbench_core::{ControlCommand, ControlResult, SerialConfiguration};
use std::{
    os::unix::fs::PermissionsExt,
    process::Command,
    time::{Duration, Instant},
};

fn payload() -> Vec<u8> {
    (0..131_072).map(|index| (index * 17) as u8).collect()
}

fn transfer(size: usize, mut action: impl FnMut(usize) -> io::Result<usize>) {
    let until = Instant::now() + Duration::from_secs(10);
    let mut completed = 0;
    while completed < size {
        assert!(
            Instant::now() < until,
            "PTY exchange timed out at {completed}"
        );
        match action(completed) {
            Ok(count) if count > 0 => completed += count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => (),
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(1));
            }
            other => panic!("PTY exchange failed: {other:?}"),
        }
    }
}

#[test]
fn pty_pair_external_peer() {
    let Some(peer) = std::env::var_os("SWB_TEST_VIRTUAL_PAIR_PEER") else {
        return;
    };
    let mut endpoint = terminal_options().open(peer).unwrap();
    let mut received = vec![0; payload().len()];
    transfer(received.len(), |offset| {
        endpoint.read(&mut received[offset..])
    });
    assert_eq!(received, payload());
    received.reverse();
    transfer(received.len(), |offset| endpoint.write(&received[offset..]));
}

#[test]
fn native_pair_exchanges_bytes_with_an_independent_process_and_releases_both_paths() {
    let mut pair = PtyPair::start().unwrap();
    let [first, second] = pair.paths().clone();
    assert_ne!(first, second);
    for path in pair.paths() {
        assert_eq!(
            std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "device::serial::pty_pair::tests::pty_pair_external_peer",
        ])
        .env("SWB_TEST_VIRTUAL_PAIR_PEER", &second)
        .spawn()
        .unwrap();
    let mut endpoint = terminal_options().open(&first).unwrap();
    let mut sent = payload();
    transfer(sent.len(), |offset| endpoint.write(&sent[offset..]));
    let mut received = vec![0; sent.len()];
    transfer(received.len(), |offset| {
        endpoint.read(&mut received[offset..])
    });
    sent.reverse();
    assert_eq!(received, sent);
    assert!(child.wait().unwrap().success());
    drop(endpoint);
    pair.stop().unwrap();
    assert!(!pair.is_running());
    for path in [&first, &second] {
        assert!(terminal_options().open(path).is_err());
    }
}

#[test]
fn failed_second_allocation_releases_the_first_terminal() {
    let mut name = None;
    let error = PtyPair::start_with(|| {
        if name.is_some() {
            return Err(HostError::new("PTY_TEST", "Second allocation failed"));
        }
        let (path, terminal) = allocate_terminal()?;
        name = Some(path.clone());
        Ok((path, terminal))
    })
    .err()
    .unwrap();
    assert_eq!(error.code, "PTY_TEST");
    assert!(terminal_options().open(name.unwrap()).is_err());
}

#[test]
fn managed_endpoint_reopens_and_old_descriptor_cannot_open_a_new_pair() {
    let provider = SerialProvider::new(Id::try_from("test-pty-host").unwrap());
    let pair = provider.create_pty_pair().unwrap();
    let devices = provider.enumerate().unwrap();
    let [descriptor, other] = pair.endpoints.each_ref().map(|path| {
        devices
            .iter()
            .find(|device| &device.system_name == path)
            .unwrap()
            .clone()
    });
    let mut endpoints = pair
        .endpoints
        .each_ref()
        .map(|path| terminal_options().open(path).unwrap());
    let dimensions = |file: &File| {
        let size = read_size(file.as_raw_fd()).unwrap();
        (size.ws_col, size.ws_row)
    };
    let local = dimensions(&endpoints[0]);
    let mut port = provider
        .open(&descriptor, &SerialConfiguration::default())
        .unwrap();
    assert!(!port.capabilities().dtr);
    let probe = || ControlCommand::TerminalSize(TerminalSizeParams::Probe {});
    let resize =
        |cols, rows| ControlCommand::TerminalSize(TerminalSizeParams::Resize { cols, rows });
    let initial = dimensions(&endpoints[1]);
    let ControlResult::TerminalSize(value) = port.control(probe()).unwrap() else {
        panic!("Missing PTY dimensions");
    };
    assert_eq!((value.cols, value.rows), initial);
    assert_eq!(
        port.control(resize(0, 30)).unwrap_err().error.code,
        "INVALID_ARGUMENT"
    );
    assert_eq!(dimensions(&endpoints[1]), initial);
    assert!(matches!(
        port.control(resize(102, 36)).unwrap(),
        ControlResult::TerminalSize(TerminalSizeReceipt {
            cols: 102,
            rows: 36
        })
    ));
    assert_eq!(dimensions(&endpoints[0]), local);
    assert_eq!(dimensions(&endpoints[1]), (102, 36));
    let mut remote = provider
        .open(&other, &SerialConfiguration::default())
        .unwrap();
    assert_eq!(
        port.control(resize(150, 40)).unwrap_err().error.code,
        "DEVICE_BUSY"
    );
    assert_eq!(dimensions(&endpoints[1]), (102, 36));
    assert_eq!(
        provider.release_pty_pair(&pair.pair_id).unwrap_err().code,
        "DEVICE_BUSY"
    );
    port.close().unwrap();
    remote.control(resize(93, 29)).unwrap();
    assert_eq!(dimensions(&endpoints[0]), (93, 29));
    assert_eq!(dimensions(&endpoints[1]), (102, 36));
    for endpoint in &mut endpoints {
        match endpoint.read(&mut [0]) {
            Ok(0) => {} // VMIN=0, VTIME=0
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {}
            result => panic!("Unexpected data after PTY resize: {result:?}"),
        }
    }
    remote.close().unwrap();
    drop(endpoints);
    let mut reopened = provider
        .open(&descriptor, &SerialConfiguration::default())
        .unwrap();
    reopened.close().unwrap();
    assert!(!provider.release_pty_pair(&pair.pair_id).unwrap().active);
    let second = provider.create_pty_pair().unwrap();
    assert_ne!(second.pair_id, pair.pair_id);
    let error = provider
        .open(&descriptor, &SerialConfiguration::default())
        .err()
        .unwrap();
    assert_eq!(error.error.code, "DEVICE_NOT_FOUND");
    let stale = Peer::new(&provider.pty_pairs, &second.pair_id, 0);
    provider.stop_pty_pairs();
    assert_eq!(
        stale
            .size(&provider.claims, TerminalSizeParams::Probe {})
            .unwrap_err()
            .error
            .code,
        "DEVICE_NOT_FOUND"
    );
    assert!(provider.virtual_pairs().unwrap().pairs.is_empty());
    assert_eq!(provider.create_pty_pair().unwrap_err().code, "HOST_CLOSING");
}
