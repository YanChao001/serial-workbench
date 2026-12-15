//! Linux TIOCGICOUNT 只在串口 owner 采样。查询统计只读本代快照。
use serial_workbench_core::{LineErrorSource, U64};
use std::time::{Duration, Instant};

// linux/serial.h: serial_icounter_struct。按无符号位模式处理 32 位回绕。
#[repr(C)]
#[derive(Default, Clone, Copy)]
pub(super) struct Counters {
    modem: [u32; 4],
    rx: u32,
    tx: u32,
    framing: u32,
    overrun: u32,
    parity: u32,
    brk: u32,
    rx_overflow: u32,
    reserved: [u32; 9],
}

#[cfg(target_os = "linux")]
pub(super) fn read(fd: std::os::fd::RawFd) -> Option<Counters> {
    let mut counters = Counters::default();
    // SAFETY: fd 来自当前打开的端口，输出缓冲区与内核 ABI 同布局。
    let result = unsafe { libc::ioctl(fd, libc::TIOCGICOUNT as _, &mut counters) };
    (result == 0).then_some(counters)
}

const INTERVAL: Duration = Duration::from_millis(500);

pub(super) struct Monitor {
    previous: Counters,
    last: Instant,
    pub(super) reports: LineErrorSource,
}

impl Monitor {
    pub(super) fn new(previous: Counters, last: Instant) -> Self {
        Self {
            previous,
            last,
            reports: LineErrorSource::default(),
        }
    }

    pub(super) fn sample(&mut self, now: Instant, read: impl FnOnce() -> Option<Counters>) {
        if now.duration_since(self.last) >= INTERVAL {
            self.last = now;
            self.update(read());
        }
    }

    pub(super) fn update(&mut self, current: Option<Counters>) {
        let Some(current) = current else { return };
        let previous = std::mem::replace(&mut self.previous, current);
        let mut totals = self.reports.lock().unwrap_or_else(|e| e.into_inner());
        let add = |value: &mut U64, before: u32, after: u32| {
            let delta = after.wrapping_sub(before);
            // 半秒内超过半个计数空间视为驱动重置，重新取基线。
            if delta <= i32::MAX as u32 {
                *value = value.get().saturating_add(u64::from(delta)).into();
            }
        };
        add(&mut totals.framing, previous.framing, current.framing);
        add(&mut totals.overrun, previous.overrun, current.overrun);
        add(&mut totals.parity, previous.parity, current.parity);
        add(&mut totals.break_signal, previous.brk, current.brk);
        add(
            &mut totals.rx_overflow,
            previous.rx_overflow,
            current.rx_overflow,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serial_workbench_core::LineErrorReports;

    #[test]
    fn linux_line_reports_exclude_history_and_keep_independent_deltas() {
        assert_eq!(std::mem::size_of::<Counters>(), 80);
        assert_eq!(std::mem::offset_of!(Counters, framing), 24);
        assert_eq!(std::mem::offset_of!(Counters, rx_overflow), 40);
        let start = Instant::now();
        let baseline = Counters {
            framing: u32::MAX,
            parity: 17,
            overrun: 2,
            brk: 12,
            rx_overflow: 20,
            ..Counters::default()
        };
        let mut monitor = Monitor::new(baseline, start);
        let reports = monitor.reports.clone();
        assert_eq!(*reports.lock().unwrap(), LineErrorReports::default());
        monitor.sample(start + INTERVAL / 2, || panic!("sampled before deadline"));
        monitor.sample(start + INTERVAL, || None);
        monitor.sample(start + INTERVAL, || {
            panic!("retried failed ioctl immediately")
        });
        let next = Counters {
            framing: 1,
            parity: 19,
            overrun: 5,
            brk: 16,
            rx_overflow: 25,
            ..baseline
        };
        monitor.sample(start + INTERVAL * 2, || Some(next));
        monitor.update(Some(next));
        assert_eq!(
            *reports.lock().unwrap(),
            LineErrorReports {
                framing: 2.into(),
                parity: 2.into(),
                overrun: 3.into(),
                break_signal: 4.into(),
                rx_overflow: 5.into()
            }
        );
        monitor.update(Some(Counters::default()));
        monitor.update(Some(Counters {
            parity: 1,
            ..Counters::default()
        }));
        assert_eq!(reports.lock().unwrap().parity.get(), 3);
        drop(monitor);
        assert_eq!(reports.lock().unwrap().framing.get(), 2);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_line_reports_omit_unsupported_descriptors() {
        use std::os::fd::AsRawFd;
        let file = std::fs::File::open("/dev/null").unwrap();
        assert!(read(file.as_raw_fd()).is_none());
    }
}
