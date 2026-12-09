use std::{
    fs::{File, OpenOptions},
    io,
    os::{fd::AsRawFd, unix::fs::OpenOptionsExt},
};

pub(super) fn open(path: &str, flags: libc::c_int) -> io::Result<File> {
    let port = OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(libc::O_NOCTTY | flags)
        .open(path)?;
    let fd = port.as_raw_fd();
    let mut settings = std::mem::MaybeUninit::<libc::termios>::uninit();
    if unsafe { libc::tcgetattr(fd, settings.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let mut settings = unsafe { settings.assume_init() };
    unsafe { libc::cfmakeraw(&mut settings) };
    settings.c_cflag |= libc::CLOCAL | libc::CREAD;
    settings.c_cc[libc::VTIME] = 30;
    settings.c_cc[libc::VMIN] = 0;
    if unsafe { libc::tcsetattr(fd, libc::TCSANOW, &settings) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(port)
}
