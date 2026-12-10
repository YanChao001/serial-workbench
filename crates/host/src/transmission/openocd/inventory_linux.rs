use super::MAX_ADAPTERS;
use crate::transmission::usb_identity::{decimal_byte, port_path, valid_serial};
use serial_workbench_core::{HostResult, NodeOpenOcdProbe, OpenOcdAdapter};
use std::{
    collections::HashSet,
    ffi::CStr,
    fs::{self, File, Metadata, OpenOptions},
    io::Read,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt},
    },
    path::Path,
};

const MAX_ENTRIES: usize = 16_384;
const MAX_ATTRIBUTE_BYTES: u64 = 256;
// OpenOCD 0.12.0 会截断 16 字节及以上的 USB 位置参数。
const MAX_LOCATION_BYTES: usize = 15;
const USB_DEVICE_MAJOR: u32 = 189;
const MAX_DEVICE_ADDRESS: u8 = 127;

pub(super) fn inventory(
    probe: &NodeOpenOcdProbe,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<(Vec<OpenOcdAdapter>, bool)> {
    inventory_at(
        probe,
        Path::new("/sys/bus/usb/devices"),
        check,
        can_open_usb,
    )
}

pub(super) fn location(adapter: &OpenOcdAdapter) -> HostResult<&str> {
    let invalid = || {
        super::error(
            "INVALID_ARGUMENT",
            "The selected probe has an invalid Linux USB identity",
        )
    };
    let [topology] = adapter.location_paths.as_slice() else {
        return Err(invalid());
    };
    let (instance_location, address, inode) = adapter
        .instance_id
        .strip_prefix("usb:")
        .and_then(|instance| instance.split_once(':'))
        .and_then(|(path, suffix)| {
            let (address, inode) = suffix.split_once(':')?;
            Some((path, device_address(address)?, inode.parse::<u64>().ok()?))
        })
        .ok_or_else(invalid)?;
    if !valid_location(topology)
        || !valid_serial(&adapter.serial_number)
        || topology != instance_location
        || inode == 0
        || adapter.instance_id != instance_id(topology, address, inode)
    {
        return Err(invalid());
    }
    Ok(topology)
}

fn inventory_at(
    probe: &NodeOpenOcdProbe,
    sysfs: &Path,
    check: impl Fn() -> HostResult<()>,
    mut can_open: impl FnMut(u8, u8) -> bool,
) -> HostResult<(Vec<OpenOcdAdapter>, bool)> {
    check()?;
    let entries = fs::read_dir(sysfs).map_err(|_| {
        super::error(
            "DEVICE_DISCOVERY_FAILED",
            "Cannot read the current Linux USB inventory",
        )
    })?;
    let mut adapters = Vec::new();
    let mut inaccessible = false;
    let mut serials = HashSet::new();
    let mut addresses = HashSet::new();
    for (index, entry) in entries.enumerate() {
        check()?;
        if index == MAX_ENTRIES {
            return Err(super::error(
                "LIMIT_EXCEEDED",
                "USB probe discovery exceeds its budget",
            ));
        }
        let Ok(entry) = entry else {
            inaccessible = true;
            continue;
        };
        let filename = entry.file_name();
        let Some(topology) = filename.to_str().filter(|name| physical_device(name)) else {
            continue;
        };
        let path = entry.path();
        // 设备目录固定到文件描述符。拔插时，后续属性读取不会解析到新目录。
        let Ok(device) = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY)
            .open(&path)
        else {
            inaccessible = true;
            continue;
        };
        let Some(vendor_id) = usb_id(&device, c"idVendor") else {
            inaccessible = true;
            continue;
        };
        if vendor_id != probe.vendor_id {
            continue;
        }
        let Some(product_id) = usb_id(&device, c"idProduct") else {
            inaccessible = true;
            continue;
        };
        if product_id != probe.product_id {
            continue;
        }
        let Some((serial, bus, address, identity)) = read_identity(&device, topology) else {
            inaccessible = true;
            continue;
        };
        if !serials.insert(serial.to_ascii_uppercase()) || !addresses.insert((bus, address)) {
            return Err(super::error(
                "AMBIGUOUS_DEVICE",
                "Multiple USB probes claim the same serial or device address",
            ));
        }
        if !can_open(bus, address)
            || !fs::metadata(path).is_ok_and(|current| same_directory(&identity, &current))
            || attribute(&device, c"devnum")
                .as_deref()
                .and_then(device_address)
                != Some(address)
        {
            inaccessible = true;
            continue;
        }
        if adapters.len() == MAX_ADAPTERS {
            return Err(super::error(
                "LIMIT_EXCEEDED",
                "USB probe discovery exceeds its budget",
            ));
        }
        adapters.push(OpenOcdAdapter {
            vendor_id,
            product_id,
            serial_number: serial,
            instance_id: instance_id(topology, address, identity.ino()),
            location_paths: vec![topology.to_owned()],
        });
    }
    check()?;
    adapters.sort_unstable_by(|a, b| a.instance_id.cmp(&b.instance_id));
    Ok((adapters, inaccessible))
}

fn physical_device(name: &str) -> bool {
    // 接口名带冒号，根集线器名以 usb 开头。先识别设备条目，再对匹配的探针验证完整路径。
    name.split_once('-').is_some_and(|(bus, ports)| {
        !bus.is_empty()
            && bus.bytes().all(|byte| byte.is_ascii_digit())
            && !ports.is_empty()
            && ports
                .bytes()
                .all(|byte| byte.is_ascii_digit() || byte == b'.')
    })
}

fn valid_location(value: &str) -> bool {
    value.len() <= MAX_LOCATION_BYTES && port_path(value)
}

fn read_identity(device: &File, topology: &str) -> Option<(String, u8, u8, Metadata)> {
    if !valid_location(topology) || attribute(device, c"authorized")?.as_str() != "1" {
        return None;
    }
    let bus = decimal_byte(&attribute(device, c"busnum")?)?;
    let address = device_address(&attribute(device, c"devnum")?)?;
    let serial = attribute(device, c"serial")?;
    let (path_bus, _) = topology.split_once('-')?;
    if decimal_byte(path_bus) != Some(bus) || !valid_serial(&serial) {
        return None;
    }
    Some((serial, bus, address, device.metadata().ok()?))
}

fn device_address(value: &str) -> Option<u8> {
    decimal_byte(value).filter(|address| (1..=MAX_DEVICE_ADDRESS).contains(address))
}

fn instance_id(topology: &str, address: u8, inode: u64) -> String {
    format!("usb:{topology}:{address}:{inode}")
}

fn same_directory(original: &Metadata, current: &Metadata) -> bool {
    current.is_dir() && original.dev() == current.dev() && original.ino() == current.ino()
}

fn usb_id(device: &File, property: &CStr) -> Option<u16> {
    let id = attribute(device, property)?;
    if id.len() != 4 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    u16::from_str_radix(&id, 16).ok()
}

fn attribute(device: &File, name: &CStr) -> Option<String> {
    let fd = unsafe {
        libc::openat(
            device.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return None;
    }
    let file = unsafe { File::from_raw_fd(fd) };
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut value = String::new();
    file.take(MAX_ATTRIBUTE_BYTES + 1)
        .read_to_string(&mut value)
        .ok()?;
    if value.len() as u64 > MAX_ATTRIBUTE_BYTES || value.pop() != Some('\n') {
        return None;
    }
    Some(value)
}

fn can_open_usb(bus: u8, address: u8) -> bool {
    let path = format!("/dev/bus/usb/{bus:03}/{address:03}");
    // usbcore 以每个总线 128 个地址计算 usbfs 的次设备号。
    let minor = (u32::from(bus) - 1) * 128 + u32::from(address) - 1;
    let matches_node = |metadata: Metadata| {
        metadata.file_type().is_char_device()
            && metadata.rdev() == libc::makedev(USB_DEVICE_MAJOR, minor)
    };
    fs::symlink_metadata(&path).is_ok_and(matches_node)
        && OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
            .and_then(|file| file.metadata())
            .is_ok_and(matches_node)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::unix::fs::symlink, path::PathBuf};

    fn probe() -> NodeOpenOcdProbe {
        NodeOpenOcdProbe {
            id: "target.openocd".try_into().unwrap(),
            tool_id: "tool.openocd".try_into().unwrap(),
            vendor_id: 0x0483,
            product_id: 0x374b,
            target_profile: None,
        }
    }

    fn device(root: &Path, topology: &str, address: u8, serial: &str) -> PathBuf {
        let path = root.join(topology);
        fs::create_dir(&path).unwrap();
        let (bus, _) = topology.split_once('-').unwrap();
        for (attribute, value) in [
            ("idVendor", "0483".to_owned()),
            ("idProduct", "374b".to_owned()),
            ("authorized", "1".to_owned()),
            ("busnum", bus.to_owned()),
            ("devnum", address.to_string()),
            ("serial", serial.to_owned()),
        ] {
            fs::write(path.join(attribute), format!("{value}\n")).unwrap();
        }
        path
    }

    #[test]
    fn distinguishes_usb_reconnection_at_the_same_location() {
        let sysfs = tempfile::tempdir().unwrap();
        let path = device(sysfs.path(), "1-10.2", 7, "probe-01");
        fs::create_dir(sysfs.path().join("1-10.2:1.0")).unwrap();
        let scan = |expected_address| {
            let (mut adapters, inaccessible) = inventory_at(
                &probe(),
                sysfs.path(),
                || Ok(()),
                |bus, address| (bus, address) == (1, expected_address),
            )
            .unwrap();
            assert!(!inaccessible);
            assert_eq!(adapters.len(), 1);
            adapters.pop().unwrap()
        };
        let original = scan(7);
        assert_eq!(location(&original).unwrap(), "1-10.2");

        fs::write(path.join("devnum"), "12\n").unwrap();
        let different_address = scan(12);
        assert_ne!(original.instance_id, different_address.instance_id);
        fs::rename(path, sysfs.path().join("removed")).unwrap();
        device(sysfs.path(), "1-10.2", 12, "probe-01");
        let replaced = scan(12);
        assert_ne!(different_address.instance_id, replaced.instance_id);
    }

    #[test]
    fn fails_closed_when_a_probe_disappears_during_access_check() {
        let sysfs = tempfile::tempdir().unwrap();
        let devices = tempfile::tempdir().unwrap();
        let original = device(devices.path(), "2-1", 4, "probe-02");
        let replacement = device(devices.path(), "2-2", 4, "probe-02");
        let link = sysfs.path().join("2-1");
        symlink(original, &link).unwrap();

        let (adapters, inaccessible) = inventory_at(
            &probe(),
            sysfs.path(),
            || Ok(()),
            |_, _| {
                let staged = sysfs.path().join("replacement");
                symlink(&replacement, &staged).unwrap();
                fs::rename(staged, &link).unwrap();
                true
            },
        )
        .unwrap();
        assert!(adapters.is_empty());
        assert!(inaccessible);
    }

    #[test]
    fn refuses_inaccessible_locations_and_ambiguous_serials() {
        let sysfs = tempfile::tempdir().unwrap();
        let first = device(sysfs.path(), "1-2", 5, "probe-05");
        let unrelated = device(sysfs.path(), "1-3", 6, "unrelated");
        fs::write(unrelated.join("idProduct"), "374c\n").unwrap();
        let long = device(sysfs.path(), "123-11.12.13.14.15", 7, "probe-07");
        let scan = |accessible| inventory_at(&probe(), sysfs.path(), || Ok(()), |_, _| accessible);

        assert_eq!(scan(false).unwrap(), (Vec::new(), true));
        let (adapters, inaccessible) = scan(true).unwrap();
        assert!(inaccessible);
        let [adapter] = adapters.as_slice() else {
            panic!("expected one accessible adapter");
        };
        let mut invalid = adapter.clone();
        invalid.location_paths[0] = long.file_name().unwrap().to_str().unwrap().into();
        assert!(location(&invalid).is_err());

        fs::write(first.join("serial"), "Case-Serial\n").unwrap();
        device(sysfs.path(), "1-4", 8, "case-serial");
        assert_eq!(scan(true).unwrap_err().code, "AMBIGUOUS_DEVICE");
    }
}
