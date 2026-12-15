use serial_workbench_core::Id;
use serial_workbench_host::device::{TransportOpener, serial::SerialProvider};
use std::{
    fs::File,
    io::{Read, Write},
    os::fd::{AsRawFd, OwnedFd},
    sync::Arc,
};
use tokio::io::{Interest, unix::AsyncFd};

#[path = "pty_endpoint.rs"]
mod pty_endpoint;

pub(super) struct PtyExchange {
    pub device_id: Id,
    pub opener: TransportOpener,
    master: AsyncFd<File>,
    slave: Option<OwnedFd>,
}
impl PtyExchange {
    pub fn open() -> Self {
        let (master, slave, device) = pty_endpoint::open();
        let fd = master.as_raw_fd();
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        assert!(flags >= 0);
        assert_eq!(
            unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) },
            0
        );
        // SAFETY: 唯一持有非阻塞主端，录制回读和 Host 退出前不替换或关闭描述符。
        let master = unsafe { AsyncFd::register(master) }.unwrap();
        let provider = SerialProvider::new(device.host_id.clone());
        let device_id = device.device_id.clone();

        let opener: TransportOpener = Arc::new(move |id, config| {
            assert_eq!(id, &device.device_id);
            provider.open(&device, config)
        });
        Self {
            device_id,
            opener,
            master,
            slave: Some(slave),
        }
    }
    pub async fn respond(&mut self, request: &[u8], reply: &[u8]) {
        // Host 已打开从端，此时才释放 openpty 留下的占位句柄。
        drop(self.slave.take());
        let master = &self.master;
        let mut received = vec![0; request.len()];
        let mut remaining = &mut received[..];
        while !remaining.is_empty() {
            let n = master
                .async_io(Interest::READABLE, |mut file| file.read(remaining))
                .await
                .unwrap();
            assert_ne!(n, 0, "Unexpected PTY EOF");
            remaining = &mut remaining[n..];
        }
        assert_eq!(received.as_slice(), request);
        let mut response = reply;
        while !response.is_empty() {
            let n = master
                .async_io(Interest::WRITABLE, |mut file| file.write(response))
                .await
                .unwrap();
            assert_ne!(n, 0, "PTY master could not write");
            response = &response[n..];
        }
    }
}
