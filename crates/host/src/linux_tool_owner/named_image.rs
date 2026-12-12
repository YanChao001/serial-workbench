use super::{NAMED_TOOL_IMAGE, NamedImageProof, control_closed, invalid_launch};
use crate::linux_exec_image;
use serial_workbench_core::HostError;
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
    pub(super) fn verify(
        descriptor: RawFd,
        control: RawFd,
        proof: &NamedImageProof,
    ) -> io::Result<Self> {
        let flags = unsafe { libc::fcntl(descriptor, libc::F_GETFL) };
        if flags < 0 {
            return Err(io::Error::last_os_error());
        }
        if flags & (libc::O_ACCMODE | libc::O_PATH) != libc::O_RDONLY {
            return Err(invalid_launch());
        }
        // Reopening gives the monitor its own file description and lease lifetime.
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(format!("/proc/self/fd/{descriptor}"))?;
        verify_path(&file, proof.size)?;
        let signal_mask = block_lease_signal()?;
        let fd = file.as_raw_fd();
        if unsafe { libc::fcntl(fd, libc::F_SETLEASE, libc::F_RDLCK) } < 0 {
            return Err(io::Error::last_os_error());
        }
        linux_exec_image::copy_verified(&file, proof.size, &proof.sha256, &mut io::sink(), || {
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
        verify_path(&file, proof.size)?;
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

fn verify_path(file: &File, size: u64) -> io::Result<()> {
    let uid = unsafe { libc::geteuid() };
    let directory = fs::metadata(".")?;
    let opened = file.metadata()?;
    let named = fs::symlink_metadata(NAMED_TOOL_IMAGE)?;
    if !directory.is_dir()
        || directory.uid() != uid
        || directory.mode() & 0o7777 != 0o700
        || !opened.is_file()
        || opened.uid() != uid
        || opened.nlink() != 1
        || opened.len() != size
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
