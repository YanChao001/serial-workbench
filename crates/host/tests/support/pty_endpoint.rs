//! 仅使用 openpty 新建的主从端，保留从端防止打开前系统路径被复用。
use serial_workbench_core::*;
use std::{
    fs::File,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
};

pub(super) fn open() -> (File, OwnedFd, DeviceDescriptor) {
    let mut master = -1;
    let mut slave = -1;
    let mut name = [0 as libc::c_char; 256];
    assert_eq!(
        unsafe {
            libc::openpty(
                &mut master,
                &mut slave,
                name.as_mut_ptr(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        },
        0
    );
    let master = unsafe { File::from_raw_fd(master) };
    let slave = unsafe { OwnedFd::from_raw_fd(slave) };
    for fd in [master.as_raw_fd(), slave.as_raw_fd()] {
        assert_eq!(
            unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) },
            0
        );
    }
    let locator = unsafe { std::ffi::CStr::from_ptr(name.as_ptr()) }
        .to_str()
        .unwrap()
        .to_owned();
    let host_id = Id::try_from("pty-test-host").unwrap();
    let device = DeviceDescriptor {
        device_id: Id::try_from("pty-fixture").unwrap(),
        host_id,
        system_name: locator,
        description: None,
        manufacturer: None,
        driver: None,
        fingerprint: DeviceFingerprint {
            transport: DeviceTransportKind::Pty,
            vid: None,
            pid: None,
            serial_number: None,
            topology_path: None,
            evidence: IdentityEvidence::Unreliable,
        },
        capabilities: serial_workbench_host::device::virtual_backend::VirtualTransport::new(
            SerialConfiguration::default(),
        )
        .capabilities(),
    };
    (master, slave, device)
}
