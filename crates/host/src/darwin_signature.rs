use std::{io, mem::size_of};

pub(crate) struct ProcessSignature {
    pub(crate) flags: io::Result<u32>,
    pub(crate) cdhash: io::Result<[u8; 20]>,
}

pub(crate) fn hardened_process(flags: u32) -> bool {
    const REQUIRED: u32 = 0x1 | 0x100 | 0x200 | 0x10000; // VALID / HARD / KILL / RUNTIME
    const PROHIBITED: u32 = 0x4 | 0x20 | 0x10000000; // GET_TASK_ALLOW / INVALID_ALLOWED / DEBUGGED
    flags & REQUIRED == REQUIRED && flags & PROHIBITED == 0
}

pub(crate) fn process_signature(pid: u32) -> io::Result<ProcessSignature> {
    let pid = libc::pid_t::try_from(pid)
        .ok()
        .filter(|&pid| pid > 1)
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "Invalid macOS process identity",
            )
        })?;
    let mut flags: u32 = 0;
    let mut cdhash = [0; 20];
    // XNU reads the executable vnode and its slice offset for this process.
    let flags = if unsafe { csops(pid, 0, (&mut flags as *mut u32).cast(), size_of::<u32>()) } == 0
    {
        Ok(flags)
    } else {
        Err(io::Error::last_os_error())
    };
    let cdhash = if unsafe { csops(pid, 5, cdhash.as_mut_ptr().cast(), cdhash.len()) } == 0 {
        Ok(cdhash)
    } else {
        Err(io::Error::last_os_error())
    };
    Ok(ProcessSignature { flags, cdhash })
}

unsafe extern "C" {
    fn csops(
        pid: libc::pid_t,
        operation: u32,
        address: *mut libc::c_void,
        size: usize,
    ) -> libc::c_int;
}
