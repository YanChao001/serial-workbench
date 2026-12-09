use super::{NAMED_ESPTOOL_IMAGE, control_closed, invalid_launch};
use crate::{
    linux_exec_image,
    reference_esptool::{LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256},
};
use serial_workbench_core::{Digest, HostError};
use std::{
    fs::{self, File, OpenOptions},
    io,
    os::{
        fd::{AsRawFd, RawFd},
        unix::{
            fs::{MetadataExt, OpenOptionsExt},
            process::CommandExt,
        },
    },
    process::Command,
};

pub(super) struct NamedImage {
    file: File,
    signal_mask: libc::sigset_t,
}

impl NamedImage {
    pub(super) fn verify(descriptor: RawFd, control: RawFd) -> io::Result<Self> {
        // Reopening gives the monitor its own file description and lease lifetime.
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(format!("/proc/self/fd/{descriptor}"))?;
        verify_path(&file)?;
        let signal_mask = block_lease_signal()?;
        let fd = file.as_raw_fd();
        if unsafe { libc::fcntl(fd, libc::F_SETLEASE, libc::F_RDLCK) } < 0 {
            return Err(io::Error::last_os_error());
        }
        let digest = Digest::try_from(LINUX_IMAGE_SHA256).map_err(|_| invalid_launch())?;
        linux_exec_image::copy_verified(&file, LINUX_IMAGE_BYTES, &digest, &mut io::sink(), || {
            if matches!(control_closed(control, 0), Ok(false)) && lease_intact(fd) {
                Ok(())
            } else {
                Err(HostError::new(
                    "TOOL_START_FAILED",
                    "Tool start was interrupted",
                ))
            }
        })
        .map_err(|_| invalid_launch())?;
        verify_path(&file)?;
        Ok(Self { file, signal_mask })
    }

    pub(super) fn prepare_child(&self, tool: &mut Command) {
        let fd = self.as_raw_fd();
        let mask = self.signal_mask;
        // The parent keeps the lease until spawn confirms exec. The kernel then denies writes
        // to the running executable, including the archive reopened by the bootloader.
        unsafe {
            tool.pre_exec(move || {
                if libc::sigprocmask(libc::SIG_SETMASK, &mask, std::ptr::null_mut()) < 0 {
                    return Err(io::Error::last_os_error());
                }
                if !lease_intact(fd) {
                    return Err(io::Error::from_raw_os_error(libc::EBUSY));
                }
                Ok(())
            });
        }
    }
}

impl AsRawFd for NamedImage {
    fn as_raw_fd(&self) -> RawFd {
        self.file.as_raw_fd()
    }
}

fn verify_path(file: &File) -> io::Result<()> {
    let opened = file.metadata()?;
    let named = fs::symlink_metadata(NAMED_ESPTOOL_IMAGE)?;
    if !opened.is_file()
        || opened.len() != LINUX_IMAGE_BYTES
        || opened.mode() & 0o7777 != 0o500
        || !named.is_file()
        || (opened.dev(), opened.ino()) != (named.dev(), named.ino())
    {
        return Err(invalid_launch());
    }
    Ok(())
}

fn lease_intact(fd: RawFd) -> bool {
    (unsafe { libc::fcntl(fd, libc::F_GETLEASE) }) == libc::F_RDLCK
}

fn block_lease_signal() -> io::Result<libc::sigset_t> {
    // The isolated supervisor has one thread and can keep SIGIO blocked until it exits.
    let mut signals = std::mem::MaybeUninit::uninit();
    let mut previous = std::mem::MaybeUninit::uninit();
    if unsafe {
        libc::sigemptyset(signals.as_mut_ptr()) < 0
            || libc::sigaddset(signals.as_mut_ptr(), libc::SIGIO) < 0
            || libc::sigprocmask(libc::SIG_BLOCK, signals.as_ptr(), previous.as_mut_ptr()) < 0
    } {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { previous.assume_init() })
}
