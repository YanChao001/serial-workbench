use serial_workbench_core::{Digest, HostError, HostResult};
use sha2::{Digest as _, Sha256};
use std::{
    ffi::CStr,
    fs::File,
    io::{self, Write},
    os::{
        fd::{AsRawFd, FromRawFd, RawFd},
        unix::fs::FileExt,
    },
};

const SEALS: libc::c_int =
    libc::F_SEAL_WRITE | libc::F_SEAL_GROW | libc::F_SEAL_SHRINK | libc::F_SEAL_SEAL;

pub(crate) fn create(name: &CStr) -> io::Result<File> {
    let flags = libc::MFD_CLOEXEC | libc::MFD_ALLOW_SEALING;
    let mut descriptor = unsafe { libc::memfd_create(name.as_ptr(), flags | libc::MFD_EXEC) };
    if descriptor < 0 && io::Error::last_os_error().raw_os_error() == Some(libc::EINVAL) {
        // Ubuntu 22.04 的原始内核尚无 MFD_EXEC，旧接口默认创建可执行 memfd。
        descriptor = unsafe { libc::memfd_create(name.as_ptr(), flags) };
    }
    if descriptor < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(descriptor) })
}

pub(crate) fn seal(image: &File) -> io::Result<()> {
    seal_with_mode(image, 0o500)
}

pub(crate) fn seal_data(image: &File) -> io::Result<()> {
    seal_with_mode(image, 0o400)
}

fn seal_with_mode(image: &File, mode: libc::mode_t) -> io::Result<()> {
    let descriptor = image.as_raw_fd();
    if unsafe { libc::fchmod(descriptor, mode) } < 0
        || unsafe { libc::fcntl(descriptor, libc::F_ADD_SEALS, SEALS) } < 0
    {
        return Err(io::Error::last_os_error());
    }
    if !is_sealed(descriptor)? {
        return Err(io::Error::other("executable image is not sealed"));
    }
    Ok(())
}

pub(crate) fn is_sealed(fd: RawFd) -> io::Result<bool> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GET_SEALS) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(flags & SEALS == SEALS)
}

pub(crate) fn close_on_exec(fd: RawFd, enabled: bool) -> io::Result<()> {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFD) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    let desired = if enabled {
        flags | libc::FD_CLOEXEC
    } else {
        flags & !libc::FD_CLOEXEC
    };
    if unsafe { libc::fcntl(fd, libc::F_SETFD, desired) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(crate) enum SnapshotFailure {
    Create,
    Read,
    Size,
    Write,
    Digest,
    Seal,
    Stop(HostError),
}

pub(crate) fn tool_snapshot_error(error: SnapshotFailure) -> HostError {
    match error {
        SnapshotFailure::Stop(error) => error,
        SnapshotFailure::Size | SnapshotFailure::Digest => HostError::new(
            "INTEGRITY_FAILED",
            "The staged tool input does not match its signed file",
        ),
        _ => HostError::new(
            "TOOL_STAGING_FAILED",
            "Cannot prepare the external tool input",
        ),
    }
}

pub(crate) fn verified_copy(
    input: &File,
    size: u64,
    digest: &Digest,
    name: &CStr,
    check: impl Fn() -> HostResult<()>,
) -> Result<File, SnapshotFailure> {
    check().map_err(SnapshotFailure::Stop)?;
    let mut snapshot = create(name).map_err(|_| SnapshotFailure::Create)?;
    copy_verified(input, size, digest, &mut snapshot, &check)?;
    seal(&snapshot).map_err(|_| SnapshotFailure::Seal)?;
    check().map_err(SnapshotFailure::Stop)?;
    Ok(snapshot)
}

pub(crate) fn copy_verified(
    input: &File,
    size: u64,
    digest: &Digest,
    output: &mut impl Write,
    check: impl Fn() -> HostResult<()>,
) -> Result<(), SnapshotFailure> {
    let mut offset = 0;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        check().map_err(SnapshotFailure::Stop)?;
        let count = match input.read_at(&mut buffer, offset) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            result => result.map_err(|_| SnapshotFailure::Read)?,
        };
        if count == 0 {
            break;
        }
        offset += count as u64;
        if offset > size {
            return Err(SnapshotFailure::Size);
        }
        hash.update(&buffer[..count]);
        output
            .write_all(&buffer[..count])
            .map_err(|_| SnapshotFailure::Write)?;
    }
    if offset != size || format!("{:x}", hash.finalize()) != digest.as_str() {
        return Err(SnapshotFailure::Digest);
    }
    Ok(())
}
