//! Read the Linux driver's direction settings without changing the adapter.
use super::*;

#[repr(C)]
#[derive(Default)]
struct SerialRs485 {
    flags: u32,
    before_ms: u32,
    after_ms: u32,
    reserved: [u32; 5],
}

impl SerialRs485 {
    fn active(&self) -> Option<DriverRs485> {
        // Linux UAPI <linux/serial.h>, struct serial_rs485.
        (self.flags & 1 != 0).then_some(DriverRs485 {
            rs422: self.flags & (1 << 9) != 0,
            tx_rts: self.flags & (1 << 1) != 0,
            after_rts: self.flags & (1 << 2) != 0,
            rx_during_tx: self.flags & (1 << 4) != 0,
            before_ms: self.before_ms,
            after_ms: self.after_ms,
        })
    }
}

fn query(
    mut ioctl: impl FnMut(&mut SerialRs485) -> std::io::Result<()>,
) -> std::io::Result<Option<DriverRs485>> {
    let mut settings = SerialRs485::default();
    if let Err(error) = ioctl(&mut settings) {
        if error.kind() != std::io::ErrorKind::Interrupted {
            return Err(error);
        }
        // Retry once without delaying cancellation on repeated signals.
        settings = SerialRs485::default();
        ioctl(&mut settings)?;
    }
    Ok(settings.active())
}

#[cfg(target_os = "linux")]
pub(super) fn read(fd: std::os::fd::RawFd) -> BackendResult<Option<DriverRs485>> {
    let result = query(|settings| {
        // SAFETY: the port owns fd throughout the call. The kernel writes eight u32 words.
        if unsafe { libc::ioctl(fd, libc::TIOCGRS485 as _, settings as *mut SerialRs485) } < 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    });
    match result {
        Ok(settings) => Ok(settings),
        Err(error) => match error.raw_os_error() {
            Some(libc::ENOTTY | libc::EOPNOTSUPP) => Ok(None),
            code => Err(super::unix::os_error(code.unwrap_or(libc::EIO))),
        },
    }
}

pub(super) fn apply(caps: &mut TransportCapabilities, settings: Option<DriverRs485>) {
    if let Some(direction) = settings {
        caps.rts = false;
        caps.driver_rs485 = Some(direction);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_an_interrupted_query_once_but_never_assumes_failed_reads_are_inactive() {
        use std::io::ErrorKind::{Interrupted, PermissionDenied};
        let mut calls = 0;
        let active = query(|settings| {
            calls += 1;
            if calls == 1 {
                settings.flags = 0x201;
                return Err(Interrupted.into());
            }
            assert_eq!(settings.flags, 0);
            settings.flags = 1;
            Ok(())
        })
        .unwrap()
        .unwrap();
        assert!(!active.rs422);
        assert_eq!(calls, 2);
        for (kind, expected) in [(Interrupted, 2), (PermissionDenied, 1)] {
            let mut calls = 0;
            let error = query(|_| {
                calls += 1;
                Err(kind.into())
            })
            .unwrap_err();
            assert_eq!(error.kind(), kind);
            assert_eq!(calls, expected);
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn unsupported_ioctl_and_bad_descriptor_are_distinct() {
        use std::os::fd::AsRawFd;
        let file = std::fs::File::open("/dev/null").unwrap();
        assert!(read(file.as_raw_fd()).unwrap().is_none());
        assert_eq!(read(-1).unwrap_err().error.code, "BACKEND_DISCONNECTED");
    }

    #[test]
    fn disabled_or_unsupported_ports_keep_existing_capabilities() {
        assert_eq!(std::mem::size_of::<SerialRs485>(), 32);
        let disabled = SerialRs485 {
            flags: 0x16,
            ..Default::default()
        };
        for mut caps in [
            super::super::serial_capabilities(),
            TransportCapabilities {
                rts: false,
                ..super::super::serial_capabilities()
            },
        ] {
            let prior = caps.clone();
            apply(&mut caps, disabled.active());
            assert_eq!(caps, prior);
        }
    }

    #[test]
    fn reads_driver_flags_independently_without_clamping_delays() {
        for (flags, rs422, tx_rts, after_rts, rx_during_tx) in [
            (0x13, false, true, false, true),
            (0x05, false, false, true, false),
            (0x201, true, false, false, false),
        ] {
            let raw = SerialRs485 {
                flags,
                before_ms: 12,
                after_ms: 1500,
                ..Default::default()
            };
            let mut caps = super::super::serial_capabilities();
            apply(&mut caps, raw.active());
            assert!(!caps.rts);
            assert!(caps.dtr && caps.drain);
            assert_eq!(
                caps.driver_rs485,
                Some(DriverRs485 {
                    rs422,
                    tx_rts,
                    after_rts,
                    rx_during_tx,
                    before_ms: 12,
                    after_ms: 1500,
                })
            );
        }
    }
}
