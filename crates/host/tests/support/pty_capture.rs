use super::*;
use futures_util::FutureExt;
use serial_workbench_host::clock::SystemClock;
use std::panic::AssertUnwindSafe;

#[tokio::test]
async fn pty_capture_replays_binary_exchange_with_independent_master() {
    const REQUEST: &[u8] = b"\x00\xff\r\n\x80";
    const RESPONSE: &[u8] = b"\x81\r\n\xff\x00";
    let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let capture = dir.path().join("pty.swb");
    let mut endpoint = super::pty_exchange::PtyExchange::open();
    let host = Fixture::with_device(
        false,
        None,
        Some((
            endpoint.opener.clone(),
            Arc::new(SystemClock::new().unwrap()),
        )),
    )
    .await;
    let check = AssertUnwindSafe(async {
        let session = host.open_device(endpoint.device_id.as_str()).await;
        let peer = endpoint.respond(REQUEST, RESPONSE);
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
