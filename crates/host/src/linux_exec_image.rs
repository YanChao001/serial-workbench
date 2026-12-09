use std::{
    ffi::CStr,
    fs::File,
    io,
    os::fd::{AsRawFd, FromRawFd, RawFd},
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
    let descriptor = image.as_raw_fd();
    if unsafe { libc::fchmod(descriptor, 0o500) } < 0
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
