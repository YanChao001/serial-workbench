use serial_workbench_core::*;
use std::{
    fs,
    os::unix::fs::{FileTypeExt, MetadataExt},
    path::{Path, PathBuf},
};

const TTY0TTY_DRIVER: &str = "tty0tty";

fn encode_termios2(
    mut actual: libc::termios2,
    requested: &SerialConfiguration,
) -> BackendResult<libc::termios2> {
    if requested.flow_control == FlowControl::DsrDtr
        || requested.stop_bits == StopBits::OnePointFive
        || (requested.data_bits == DataBits::Five && requested.stop_bits == StopBits::Two)
    {
        return Err(super::unsupported(
            "Linux termios cannot represent the requested handshake or stop width",
        ));
    }
    let baud: u32 = requested
        .baud_rate
        .get()
        .try_into()
        .map_err(|_| super::unsupported("Baud rate exceeds the Linux driver representation"))?;
    actual.c_iflag = if requested.flow_control == FlowControl::XonXoff {
        libc::IXON | libc::IXOFF
    } else {
        0
    };
    actual.c_oflag = 0;
    actual.c_lflag = 0;
    actual.c_cflag &= !(libc::CSIZE
        | libc::PARENB
        | libc::PARODD
        | libc::CMSPAR
        | libc::CSTOPB
        | libc::CRTSCTS
        | libc::CBAUD
        | libc::CIBAUD);
    actual.c_cflag |= libc::CREAD | libc::CLOCAL | libc::BOTHER;
    actual.c_cflag |= match requested.data_bits {
        DataBits::Five => libc::CS5,
        DataBits::Six => libc::CS6,
        DataBits::Seven => libc::CS7,
        DataBits::Eight => libc::CS8,
    };
    actual.c_cflag |= match requested.parity {
        Parity::None => 0,
        Parity::Even => libc::PARENB,
        Parity::Odd => libc::PARENB | libc::PARODD,
        Parity::Mark => libc::PARENB | libc::CMSPAR | libc::PARODD,
        Parity::Space => libc::PARENB | libc::CMSPAR,
    };
    if requested.stop_bits == StopBits::Two {
        actual.c_cflag |= libc::CSTOPB;
    }
    if requested.flow_control == FlowControl::RtsCts {
        actual.c_cflag |= libc::CRTSCTS;
    }
    actual.c_ispeed = baud;
    actual.c_ospeed = baud;
    actual.c_cc[libc::VMIN] = 0;
    actual.c_cc[libc::VTIME] = 0;
    actual.c_cc[libc::VSTART] = super::XON;
    actual.c_cc[libc::VSTOP] = super::XOFF;
    Ok(actual)
}

pub(super) fn configure(
    fd: i32,
    requested: &SerialConfiguration,
) -> BackendResult<ConfigApplication> {
    let mut actual = std::mem::MaybeUninit::<libc::termios2>::uninit();
    if unsafe { libc::ioctl(fd, libc::TCGETS2, actual.as_mut_ptr()) } < 0 {
        return Err(super::unix::last_error());
    }
    let encoded = encode_termios2(unsafe { actual.assume_init() }, requested)?;
    if unsafe { libc::ioctl(fd, libc::TCSETS2, &encoded) } < 0 {
        return Err(super::unix::last_error());
    }
    if unsafe { libc::ioctl(fd, libc::TCGETS2, actual.as_mut_ptr()) } < 0 {
        return Err(super::unix::last_error());
    }
    let observed = decode_termios2(&unsafe { actual.assume_init() }, requested)?;
    super::configuration_receipt(requested, &observed)
}

fn decode_termios2(
    actual: &libc::termios2,
    policy: &SerialConfiguration,
) -> BackendResult<SerialConfiguration> {
    let mut observed = policy.clone();
    observed.baud_rate =
        PositiveU64::try_from(U64::from(u64::from(actual.c_ospeed))).map_err(BackendError::from)?;
    if actual.c_ispeed != actual.c_ospeed
        || actual.c_cflag & (libc::CREAD | libc::CLOCAL) != libc::CREAD | libc::CLOCAL
        || actual.c_iflag & !(libc::IXON | libc::IXOFF) != 0
        || actual.c_oflag != 0
        || actual.c_lflag != 0
    {
        return Err(super::unsupported(
            "Driver returned asymmetric speeds or byte conversion",
        ));
    }
    observed.data_bits = match actual.c_cflag & libc::CSIZE {
        libc::CS5 => DataBits::Five,
        libc::CS6 => DataBits::Six,
        libc::CS7 => DataBits::Seven,
        libc::CS8 => DataBits::Eight,
        _ => return Err(super::unsupported("Unknown driver data width")),
    };
    observed.parity = if actual.c_cflag & libc::PARENB == 0 {
        Parity::None
    } else {
        match (
            actual.c_cflag & libc::CMSPAR != 0,
            actual.c_cflag & libc::PARODD != 0,
        ) {
            (true, true) => Parity::Mark,
            (true, false) => Parity::Space,
            (false, true) => Parity::Odd,
            (false, false) => Parity::Even,
        }
    };
    observed.stop_bits = if actual.c_cflag & libc::CSTOPB == 0 {
        StopBits::One
    } else if observed.data_bits == DataBits::Five {
        return Err(super::unsupported("Five-bit stop width cannot be verified"));
    } else {
        StopBits::Two
    };
    observed.flow_control = match (
        actual.c_cflag & libc::CRTSCTS != 0,
        actual.c_iflag & (libc::IXON | libc::IXOFF),
    ) {
        (false, 0) => FlowControl::None,
        (true, 0) => FlowControl::RtsCts,
        (false, value) if value == libc::IXON | libc::IXOFF => {
            super::decode_xon_xoff(actual.c_cc[libc::VSTART], actual.c_cc[libc::VSTOP])?
        }
        _ => {
            return Err(super::unsupported(
                "Driver returned mixed or one-direction flow control",
            ));
        }
    };
    Ok(observed)
}

pub(super) fn enumerate(host_id: &Id) -> HostResult<Vec<DeviceDescriptor>> {
    let directory = fs::read_dir("/sys/class/tty")
        .map_err(|_| HostError::new("BACKEND_ENUMERATION", "System serial enumeration failed"))?;
    let mut devices = Vec::new();
    let tty_drivers = fs::read_to_string("/proc/tty/drivers").unwrap_or_default();
    for entry in directory {
        let entry = entry.map_err(|_| {
            HostError::new(
                "BACKEND_ENUMERATION",
                "System serial enumeration changed during read",
            )
        })?;
        let device_node = Path::new("/dev").join(entry.file_name());
        if !device_node.exists() {
            continue;
        }
        let (path, tty0tty) = match entry.path().join("device").canonicalize() {
            Ok(path) => (path, false),
            Err(_) => {
                let Some((path, _)) = tty0tty_endpoint(&device_node, &tty_drivers) else {
                    continue;
                };
                (path, true)
            }
        };
        let mut vid = None;
        let mut pid = None;
        let mut serial_number = None;
        let mut manufacturer = None;
        let mut description = None;
        let mut driver = tty0tty.then(|| TTY0TTY_DRIVER.to_owned());
        for ancestor in path.ancestors().take(16) {
            if driver.is_none() {
                driver = driver_label(ancestor);
            }
            if let (Some(vendor), Some(product)) = (
                property(ancestor, "idVendor"),
                property(ancestor, "idProduct"),
            ) {
                vid = u16::from_str_radix(&vendor, 16).ok();
                pid = u16::from_str_radix(&product, 16).ok();
                serial_number = property(ancestor, "serial");
                manufacturer = property(ancestor, "manufacturer");
                description = property(ancestor, "product");
                break;
            }
        }
        let evidence = if serial_number.is_some() {
            IdentityEvidence::SerialNumber
        } else {
            IdentityEvidence::Topology
        };
        devices.push(DeviceDescriptor {
            device_id: Id::try_from(uuid::Uuid::new_v4().to_string().as_str())?,
            host_id: host_id.clone(),
            system_name: device_node.to_string_lossy().into_owned(),
            description,
            manufacturer,
            driver,
            fingerprint: DeviceFingerprint {
                transport: DeviceTransportKind::Serial,
                vid,
                pid,
                serial_number,
                topology_path: Some(path.to_string_lossy().into_owned()),
                evidence,
            },
            capabilities: if tty0tty {
                tty0tty_capabilities()
            } else {
                super::serial_capabilities()
            },
        });
        if devices.len() > 4096 {
            return Err(HostError::new(
                "LIMIT_EXCEEDED",
                "OS serial enumeration exceeds its capacity",
            ));
        }
    }
    Ok(devices)
}
fn tty0tty_endpoint(node: &Path, drivers: &str) -> Option<(PathBuf, libc::dev_t)> {
    let name = node.file_name()?.to_str()?;
    let index = name.strip_prefix("tnt")?;
    if index.is_empty() || !index.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let path = Path::new("/sys/class/tty").join(name).canonicalize().ok()?;
    if path != Path::new("/sys/devices/virtual/tty").join(name) {
        return None;
    }
    let node = fs::symlink_metadata(node).ok()?;
    if !node.file_type().is_char_device() {
        return None;
    }
    let device = node.rdev();
    let major = libc::major(device);
    let minor = libc::minor(device);
    let number = property(&path, "dev")?;
    (number == format!("{major}:{minor}") && tty0tty_registered(drivers, major, minor))
        .then_some((path, device))
}

fn tty0tty_registered(drivers: &str, major: u32, minor: u32) -> bool {
    drivers.lines().any(|line| {
        let mut column = line.split_ascii_whitespace();
        let (Some(TTY0TTY_DRIVER), Some("/dev/tnt"), Some(device), Some(interval), Some("serial")) = (
            column.next(), column.next(), column.next(), column.next(), column.next(),
        ) else {
            return false;
        };
        let (start, end) = interval.split_once('-').unwrap_or((interval, interval));
        device.parse() == Ok(major)
            && start.parse::<u32>().is_ok_and(|start| start <= minor)
            && end.parse::<u32>().is_ok_and(|end| minor <= end)
    })
}

pub(super) fn tty0tty_capabilities_at_open(
    device: &DeviceDescriptor,
    opened_device: libc::dev_t,
) -> BackendResult<Option<TransportCapabilities>> {
    if device.driver.as_deref() != Some(TTY0TTY_DRIVER) {
        return Ok(None);
    }
    let node = Path::new(&device.system_name);
    let drivers = fs::read_to_string("/proc/tty/drivers").unwrap_or_default();
    let still_same = tty0tty_endpoint(node, &drivers).is_some_and(|(path, number)| {
        number == opened_device && path.to_str() == device.fingerprint.topology_path.as_deref()
    });
    if !still_same {
        return Err(HostError::new(
            "BACKEND_DISCONNECTED",
            "tty0tty endpoint changed before opening",
        )
        .into());
    }
    Ok(Some(tty0tty_capabilities()))
}

fn tty0tty_capabilities() -> TransportCapabilities {
    TransportCapabilities {
        finite_break: false,
        ..super::serial_capabilities()
    }
}

fn driver_label(device: &Path) -> Option<String> {
    let link = fs::read_link(device.join("driver")).ok()?;
    let name = link.file_name()?.to_string_lossy();
    // 只取该驱动所属模块的版本。内核版本、源码校验值和设备固件版本含义不同。
    let module = device.join(&link).join("module");
    Some(match property(&module, "version") {
        Some(version) => format!("{name} {version}"),
        None => name.into_owned(),
    })
}

fn property(path: &Path, name: &str) -> Option<String> {
    fs::read_to_string(path.join(name))
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn serial_driver_version_comes_only_from_the_linked_module() {
        use std::os::unix::fs::symlink;
        let tree = tempfile::tempdir().unwrap();
        let root = tree.path();
        let device = root.join("ttyUSB0");
        let driver = root.join("usb_serial");
        let module = root.join("adapter");
        for dir in [&device, &driver, &module] {
            fs::create_dir(dir).unwrap();
        }
        assert_eq!(driver_label(&device), None);
        symlink("../usb_serial", device.join("driver")).unwrap();
        assert_eq!(driver_label(&device).as_deref(), Some("usb_serial"));
        symlink(&module, driver.join("module")).unwrap();
        fs::write(module.join("srcversion"), "ABCD").unwrap();
        fs::write(module.join("version"), "  \n").unwrap();
        assert_eq!(driver_label(&device).as_deref(), Some("usb_serial"));
        fs::write(module.join("version"), "2.1-beta\n").unwrap();
        assert_eq!(
            driver_label(&device).as_deref(),
            Some("usb_serial 2.1-beta")
        );
        fs::remove_file(device.join("driver")).unwrap();
        assert_eq!(driver_label(&device), None);
    }

    #[test]
    fn tty0tty_requires_the_registered_driver_node_class_and_range() {
        let drivers = "serial /dev/ttyS 4 64-111 serial\ntty0tty /dev/tnt 240 0-7 serial\n";
        assert!(tty0tty_registered(drivers, 240, 0));
        assert!(tty0tty_registered(drivers, 240, 7));
        assert!(!tty0tty_registered(drivers, 240, 8));
        assert!(!tty0tty_registered(drivers, 4, 64));
        for row in [
            "dummy /dev/tnt 240 0-7 serial",
            "tty0tty /dev/ttyS 240 0-7 serial",
            "tty0tty /dev/tnt 240 0-7 console",
            "tty0tty /dev/tnt 240 seven serial",
        ] {
            assert!(!tty0tty_registered(row, 240, 0), "{row}");
        }
        assert!(tty0tty_registered("tty0tty /dev/tnt 240 0 serial", 240, 0));
    }
    #[test]
    fn readback_does_not_confirm_disabled_receive_or_carrier_gating() {
        let config = SerialConfiguration::default();
        let actual = encode_termios2(unsafe { std::mem::zeroed() }, &config).unwrap();
        assert!(decode_termios2(&actual, &config).is_ok());
        for flag in [libc::CREAD, libc::CLOCAL] {
            let mut changed = actual;
            changed.c_cflag &= !flag;
            assert_eq!(
                decode_termios2(&changed, &config).err().unwrap().error.code,
                "UNSUPPORTED_CAPABILITY"
            );
        }
    }
    #[test]
    fn readback_checks_control_characters_only_for_software_flow() {
        let config = SerialConfiguration {
            flow_control: FlowControl::XonXoff,
            ..Default::default()
        };
        let actual = encode_termios2(unsafe { std::mem::zeroed() }, &config).unwrap();
        assert_eq!(decode_termios2(&actual, &config).unwrap(), config);
        for index in [libc::VSTART, libc::VSTOP] {
            let mut changed = actual;
            changed.c_cc[index] = 0x12;
            assert_eq!(
                decode_termios2(&changed, &config).unwrap_err().error.code,
                "UNSUPPORTED_CAPABILITY"
            );
            changed.c_iflag = 0;
            assert_eq!(
                decode_termios2(&changed, &config).unwrap().flow_control,
                FlowControl::None
            );
        }
    }
    #[test]
    fn arbitrary_baud_and_mark_space_are_encoded_without_truncation() {
        for (parity, odd) in [(Parity::Mark, true), (Parity::Space, false)] {
            let config = SerialConfiguration {
                baud_rate: PositiveU64::try_from(U64::from(123457)).unwrap(),
                parity,
                ..Default::default()
            };
            // termios2 的全零结构是有效的编码基线，没有有效 fd 或内核引用。
            let baseline = unsafe { std::mem::zeroed() };
            let encoded = encode_termios2(baseline, &config).unwrap();
            assert_eq!(encoded.c_ospeed, 123457);
            assert_eq!(encoded.c_ispeed, 123457);
            assert_eq!(encoded.c_cflag & libc::CBAUD, libc::BOTHER);
            assert_ne!(encoded.c_cflag & libc::CMSPAR, 0);
            assert_ne!(encoded.c_cflag & libc::PARENB, 0);
            assert_eq!(encoded.c_cflag & libc::PARODD != 0, odd);
        }
    }

    #[test]
    fn linux_rejects_unrepresentable_handshake_and_half_stop() {
        for config in [
            SerialConfiguration {
                flow_control: FlowControl::DsrDtr,
                ..Default::default()
            },
            SerialConfiguration {
                data_bits: DataBits::Five,
                stop_bits: StopBits::OnePointFive,
                ..Default::default()
            },
            SerialConfiguration {
                data_bits: DataBits::Five,
                stop_bits: StopBits::Two,
                ..Default::default()
            },
        ] {
            let baseline = unsafe { std::mem::zeroed() };
            assert_eq!(
                encode_termios2(baseline, &config).err().unwrap().error.code,
                "UNSUPPORTED_CAPABILITY"
            );
        }
    }
}
