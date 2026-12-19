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

#[cfg(target_os = "linux")]
pub(super) fn read(fd: std::os::fd::RawFd) -> Option<DriverRs485> {
    let mut settings = SerialRs485::default();
    // SAFETY: the port owns fd throughout the call. The kernel writes eight u32 words.
    if unsafe { libc::ioctl(fd, libc::TIOCGRS485 as _, &mut settings) } != 0 {
        return None;
    }
    settings.active()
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
