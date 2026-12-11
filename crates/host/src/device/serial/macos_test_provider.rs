//! 隔离固件验收用的原生 PTY 目录。主端由测试进程持有。
use serial_workbench_core::{
    BackendResult, DeviceDescriptor, DeviceFingerprint, DeviceTransportKind, HostError, HostResult,
    Id, IdentityEvidence,
};
use std::{
    ffi::OsStr,
    fs,
    os::unix::fs::{FileTypeExt, MetadataExt},
};

pub(crate) const ENVIRONMENT_KEY: &str = "SWB_FIRMWARE_E2E_MACOS_PTY";
const DRIVER: &str = "macos-firmware-pty";
const TARGET_SERIAL: &str = "SWB-MACOS-PTY-FIRMWARE";
const UNRELATED_SERIAL: &str = "SWB-MACOS-PTY-UNRELATED";
const DUE_PREFIX: &str = "arduino-due:";

#[derive(Clone)]
pub(super) struct Fixture([Endpoint; 2]);

#[derive(Clone)]
struct Endpoint {
    locator: String,
    serial: &'static str,
    identity: NodeIdentity,
    usb_id: Option<(u16, u16)>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct NodeIdentity {
    volume: u64,
    inode: u64,
    device: u64,
}

impl Fixture {
    pub(super) fn parse(paths: &OsStr) -> HostResult<Self> {
        let [target, unrelated] = paths
            .to_str()
            .filter(|_| isolated_runner())
            .and_then(parse_pair)
            .ok_or_else(invalid_fixture)?;
        let mut pair = [
            Endpoint::new(target, TARGET_SERIAL)?,
            Endpoint::new(unrelated, UNRELATED_SERIAL)?,
        ];
        if paths
            .to_str()
            .is_some_and(|value| value.starts_with(DUE_PREFIX))
        {
            pair[0].usb_id = Some((0x2341, 0x003d));
        }
        if pair[0].identity.device == pair[1].identity.device {
            return Err(invalid_fixture());
        }
        Ok(Self(pair))
    }

    pub(super) fn enumerate(&self, host_id: &Id) -> Vec<DeviceDescriptor> {
        self.0
            .iter()
            .filter(|endpoint| NodeIdentity::observe(&endpoint.locator) == Some(endpoint.identity))
            .map(|endpoint| DeviceDescriptor {
                device_id: crate::device::sessions::new_id(),
                host_id: host_id.clone(),
                system_name: endpoint.locator.clone(),
                description: None,
                manufacturer: None,
                driver: Some(DRIVER.into()),
                fingerprint: DeviceFingerprint {
                    transport: DeviceTransportKind::Serial,
                    vid: endpoint.usb_id.map(|(vid, _)| vid),
                    pid: endpoint.usb_id.map(|(_, pid)| pid),
                    serial_number: Some(endpoint.serial.into()),
                    topology_path: Some(endpoint.identity.topology()),
                    evidence: IdentityEvidence::SerialNumber,
                },
                capabilities: super::pty_capabilities(),
            })
            .collect()
    }
}

impl Endpoint {
    fn new(locator: &str, serial: &'static str) -> HostResult<Self> {
        Ok(Self {
            locator: locator.into(),
            serial,
            identity: NodeIdentity::observe(locator).ok_or_else(invalid_fixture)?,
            usb_id: None,
        })
    }
}

impl NodeIdentity {
    fn observe(locator: &str) -> Option<Self> {
        let node = fs::symlink_metadata(locator).ok()?;
        if !node.file_type().is_char_device() || node.uid() != unsafe { libc::geteuid() } {
            return None;
        }
        Some(Self {
            volume: node.dev(),
            inode: node.ino(),
            device: node.rdev(),
        })
    }

    fn topology(self) -> String {
        format!("{DRIVER}:{}:{}:{}", self.volume, self.inode, self.device)
    }
}

fn isolated_runner() -> bool {
    std::env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
        && std::env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
        && unsafe { libc::geteuid() } != 0
}

fn slave_path(locator: &str) -> bool {
    locator
        .strip_prefix("/dev/ttys")
        .is_some_and(|index| index.len() == 3 && index.bytes().all(|byte| byte.is_ascii_digit()))
}

fn parse_pair(value: &str) -> Option<[&str; 2]> {
    let value = value.strip_prefix(DUE_PREFIX).unwrap_or(value);
    let (target, unrelated) = value.split_once(',')?;
    (target != unrelated && slave_path(target) && slave_path(unrelated))
        .then_some([target, unrelated])
}

#[cfg(test)]
mod tests {
    use super::parse_pair;

    #[test]
    fn fixture_mode_keeps_two_exact_distinct_native_slaves() {
        for value in [
            "/dev/ttys001,/dev/ttys002",
            "arduino-due:/dev/ttys001,/dev/ttys002",
        ] {
            assert_eq!(parse_pair(value), Some(["/dev/ttys001", "/dev/ttys002"]));
        }
        for value in [
            "arduino-due:/dev/ttys001,/dev/ttys001",
            "arduino-due:/dev/ttys001,/dev/ttys002,/dev/ttys003",
            "arduino-due:/dev/ttys001,arduino-due:/dev/ttys002",
            "other:/dev/ttys001,/dev/ttys002",
            "arduino-due:/dev/ttys001/../ttys002,/dev/ttys003",
        ] {
            assert_eq!(parse_pair(value), None, "{value}");
        }
    }
}

pub(crate) fn configured_locator(locator: &str) -> bool {
    isolated_runner()
        && std::env::var(ENVIRONMENT_KEY)
            .is_ok_and(|value| parse_pair(&value).is_some_and(|pair| pair.contains(&locator)))
}

pub(super) fn is_fixture_descriptor(device: &DeviceDescriptor) -> bool {
    device.driver.as_deref() == Some(DRIVER)
}

pub(super) fn confirm_open(device: &DeviceDescriptor, stat: &libc::stat) -> BackendResult<()> {
    let actual = NodeIdentity {
        volume: stat.st_dev as u64,
        inode: stat.st_ino,
        device: stat.st_rdev as u64,
    };
    if !configured_locator(&device.system_name)
        || stat.st_uid != unsafe { libc::geteuid() }
        || device.fingerprint.topology_path.as_deref() != Some(actual.topology().as_str())
    {
        return Err(
            HostError::new("DEVICE_NOT_FOUND", "The isolated PTY instance has ended").into(),
        );
    }
    Ok(())
}

fn invalid_fixture() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "The macOS firmware fixture requires two live, distinct PTYs on an isolated runner",
    )
}
