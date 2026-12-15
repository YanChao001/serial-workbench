use super::*;
use futures_util::FutureExt;
use serial_workbench_host::{clock::SystemClock, device::serial::SerialProvider};
use std::{
    io::{Read, Write},
    os::fd::AsRawFd,
    panic::AssertUnwindSafe,
};
use tokio::io::{Interest, unix::AsyncFd};

#[tokio::test]
async fn pty_capture_replays_binary_exchange_with_independent_master() {
    const REQUEST: &[u8] = b"\x00\xff\r\n\x80";
    const RESPONSE: &[u8] = b"\x81\r\n\xff\x00";
    let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let capture = dir.path().join("pty.swb");
    let (master, slave, device) = super::pty_endpoint::open();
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
    let host = Fixture::with_device(
        false,
        None,
        Some((
            Arc::new(move |id, config| {
                assert_eq!(id, &device.device_id);
                provider.open(&device, config)
            }),
            Arc::new(SystemClock::new().unwrap()),
        )),
    )
    .await;
    let check = AssertUnwindSafe(async {
        let session = host.open_device(device_id.as_str()).await;
        drop(slave);
        let peer = async {
            let mut received = [0; REQUEST.len()];
            let mut remaining = &mut received[..];
            while !remaining.is_empty() {
                let n = master
                    .async_io(Interest::READABLE, |mut file| file.read(remaining))
                    .await
                    .unwrap();
                assert_ne!(n, 0, "Unexpected PTY EOF");
                remaining = &mut remaining[n..];
            }
            assert_eq!(received.as_slice(), REQUEST);
            let mut response = RESPONSE;
            while !response.is_empty() {
                let n = master
                    .async_io(Interest::WRITABLE, |mut file| file.write(response))
                    .await
                    .unwrap();
                assert_ne!(n, 0, "PTY master could not write");
                response = &response[n..];
            }
        };
        let recording = super::mapped_capture_browser::record_exchange(
            &host, &session, &capture, REQUEST, RESPONSE,
        );
        tokio::join!(recording, peer);
    })
    .catch_unwind();
    let result = tokio::time::timeout(Duration::from_secs(30), check).await;
    host.finish().await;
    result
        .expect("PTY recording and replay timed out")
        .unwrap_or_else(|failure| std::panic::resume_unwind(failure));
}
