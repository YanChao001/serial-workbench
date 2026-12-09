use super::{busy, unavailable};
use serial_workbench_core::HostResult;
use sha2::{Digest as _, Sha256};
use std::{
    ffi::CString,
    fs::{DirBuilder, File, OpenOptions},
    io,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    },
};

pub(super) struct Reservation {
    pub(super) file: File,
}

impl Reservation {
    pub(super) fn acquire(namespace: &str, identity: &str) -> HostResult<Self> {
        let uid = unsafe { libc::geteuid() };
        // 同一账户的各个 Host 必须使用同一个目录。
        let directory = format!("/tmp/serial-workbench-usb-{uid}");
        match DirBuilder::new().mode(0o700).create(&directory) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(unavailable()),
        }
        let directory = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(directory)
            .map_err(|_| unavailable())?;
        let info = directory.metadata().map_err(|_| unavailable())?;
        if info.uid() != uid || info.mode() & 0o777 != 0o700 {
            return Err(unavailable());
        }
        let name = CString::new(format!(
            "{namespace}-{:x}",
            Sha256::digest(identity.as_bytes())
        ))
        .map_err(|_| unavailable())?;
        let flags =
            libc::O_RDWR | libc::O_CREAT | libc::O_CLOEXEC | libc::O_NONBLOCK | libc::O_NOFOLLOW;
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                name.as_ptr(),
                flags,
                0o600 as libc::mode_t,
            )
        };
        if fd < 0 {
            return Err(unavailable());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        let info = file.metadata().map_err(|_| unavailable())?;
        if !info.is_file() || info.uid() != uid || info.mode() & 0o777 != 0o600 || info.nlink() != 1
        {
            return Err(unavailable());
        }
        if unsafe { libc::flock(fd, libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err(
                if io::Error::last_os_error().kind() == io::ErrorKind::WouldBlock {
                    busy()
                } else {
                    unavailable()
                },
            );
        }
        // 监护进程可能还持有同一打开文件。随描述符关闭释放锁，路径保留以维持互斥。
        Ok(Self { file })
    }
}
