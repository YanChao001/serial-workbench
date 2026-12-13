use super::*;
use serial_workbench_host::{
    capture::replay::ReplayReader, clock::SystemClock, device::virtual_backend::VirtualTransport,
};
use std::sync::atomic::AtomicBool;

// 与 send-panel.test.tsx 共用的预览样本。ABC 编码为 UTF-16LE，追加 CRLF 后对 [2, 10) 求 Sum-8。
const TEXT: &[u8] = b"A\0B\0C\0\r\0\n\0\x9c";
const HEX: &[u8] = &[1, 2, 3, 4, 5];

struct EchoPeer(VirtualTransport);

fn range(start: u64, end: u64) -> ByteRange {
    ByteRange {
        start: start.into(),
        end: end.into(),
    }
}

impl Transport for EchoPeer {
    fn capabilities(&self) -> TransportCapabilities {
        self.0.capabilities()
    }

    fn read(&mut self, limit: usize, wait: Duration) -> BackendResult<ReadBlock> {
        self.0.read(limit, wait)
    }

    fn begin_write(
        &mut self,
        bytes: WritePayload,
        wait: Duration,
        cancelled: Arc<AtomicBool>,
        closing: Arc<AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        let mut error = BackendError::from(HostError::new(
            "WRITE_TIMEOUT",
            "Missing write acknowledgement",
        ));
        let delivered = match &*bytes {
            b"\r\n" => {
                error.accepted_ranges = vec![range(0, 1)];
                vec![bytes[0]]
            }
            HEX => {
                // 对端确实收到第三个字节，但发送端没有它的接纳证据。
                error.accepted_ranges = vec![range(3, 4), range(0, 1)];
                error.unknown_ranges = vec![range(2, 3)];
                vec![bytes[0], bytes[2], bytes[3]]
            }
            _ => return self.0.begin_write(bytes, wait, cancelled, closing),
        };
        let mut echo = self.0.begin_write(
            WritePayload::owned(delivered.into()),
            wait,
            cancelled,
            closing,
        )?;
        echo.poll().expect("synchronous virtual echo")?;
        Err(error)
    }

    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        self.0.configure(config)
    }

    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
        self.0.control(command)
    }

    fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        self.0.begin_drain(request)
    }

    fn close(&mut self) -> BackendResult<()> {
        self.0.close()
    }
}

async fn fixture() -> Fixture {
    Fixture::with_device(
        false,
        None,
        Some((
            Arc::new(|_, config| Ok(Box::new(EchoPeer(VirtualTransport::new(config.clone()))))),
            Arc::new(SystemClock::new().unwrap()),
        )),
    )
    .await
}

async fn send(host: &Fixture, target: &Target, bytes: &[u8]) -> TxReceipt {
    let op = host
        .action(
            &host.user,
            "session.tx",
            target.clone(),
            json!({
                "bytesBase64": STANDARD.encode(bytes), "writeWaitMs":"1000"
            }),
        )
        .await;
    let receipt = support::receipt(&op);
    assert_eq!(receipt.operation_id, op.operation_id);
    assert_eq!(receipt.bytes_base64.as_str(), STANDARD.encode(bytes));
    assert_eq!(receipt.peer_acknowledged, False);
    receipt.clone()
}

#[tokio::test]
async fn immediate_write_error_closes_tx_only_when_delivery_is_unknown() {
    let host = fixture().await;
    let target = host.open().await;
    assert_eq!(
        send(&host, &target, b"\r\n").await.outcome,
        TxOutcome::Partial
    );
    assert_eq!(send(&host, &target, HEX).await.outcome, TxOutcome::Unknown);
    let blocked = send(&host, &target, TEXT).await;
    assert_eq!(blocked.outcome, TxOutcome::Rejected);
    assert_eq!(blocked.backend_error.unwrap().code, "CONTROL_UNKNOWN");
    host.finish().await;
}

#[tokio::test]
async fn capture_keeps_final_tx_bytes_and_previews_only_confirmed_ranges() {
    let host = fixture().await;
    let session = host.open().await;
    let destination = host.register("tx-evidence").await;
    let (recording, live) = host.start(&host.user, &session, &destination).await;
    for invalid in ["", "AQI"] {
        let error = host
            .rejected_action(
                "session.tx",
                session.clone(),
                json!({
                    "bytesBase64":invalid, "writeWaitMs":"1000"
                }),
            )
            .await;
        assert_eq!(error.code, "INVALID_ARGUMENT");
    }
    let mut receipts = Vec::new();
    for (bytes, outcome, start, end) in [
        (TEXT, TxOutcome::Accepted, 0, 11),
        (b"\r\n" as &[u8], TxOutcome::Partial, 11, 13),
        (HEX, TxOutcome::Unknown, 13, 18),
    ] {
        let receipt = send(&host, &session, bytes).await;
        assert_eq!(receipt.outcome, outcome);
        assert_eq!(
            (receipt.byte_start.get(), receipt.byte_end.get()),
            (start, end)
        );
        receipts.push(receipt);
        host.wait_written(&live, receipts.len() as u64 * 3).await;
    }
    assert_eq!(receipts[0].accepted_ranges, [range(0, 11)]);
    assert_eq!(receipts[1].accepted_ranges, [range(0, 1)]);
    assert!(receipts[1].unknown_ranges.is_empty());
    assert_eq!(receipts[2].accepted_ranges, [range(3, 4), range(0, 1)]);
    assert_eq!(receipts[2].unknown_ranges, [range(2, 3)]);
    let source = host.stop_capture(&recording, &live).await.capture_ref;
    let raw = host.user.connect_raw().await.unwrap();
    let page = live_raw(&host, &raw, &session).await;
    assert!(!page.has_more);
    let events: Vec<_> = page
        .events
        .iter()
        .filter(|event| !matches!(event.payload, RawPayload::Lifecycle(_)))
        .collect();
    assert_eq!(events.len(), 9);
    let archive = ReplayReader::open(&host.dir.path().join("tx-evidence"), ReplayMode::Fastest)
        .unwrap()
        .read(32, 0)
        .unwrap();
    assert!(archive.at_end);
    assert_eq!(archive.records.len(), events.len());
    let mut rx = Vec::new();
    let mut intents = Vec::new();
    let mut settlements = Vec::new();
    for (event, replay) in events.into_iter().zip(&archive.records) {
        let ReplayRecord::Inline { record, .. } = replay else {
            panic!("missing record")
        };
        let CaptureEntry::Event(archived) = &record.entry else {
            panic!("missing raw event")
        };
        assert_eq!(archived.as_ref(), event);
        assert_eq!(event.session_id, session.id);
        assert_eq!(Some(event.session_epoch), session.session_epoch);
        assert_eq!(event.configuration_revision, 1.into());
        assert_eq!(event.time.precision.source, TimeSource::HostRead);
        match &event.payload {
            RawPayload::Rx(payload) => STANDARD
                .decode_vec(payload.bytes_base64.as_str(), &mut rx)
                .unwrap(),
            RawPayload::TxIntent(intent) => intents.push(intent),
            RawPayload::Tx(receipt) => settlements.push(receipt.as_ref()),
            _ => panic!("unexpected raw event"),
        }
    }
    assert!(settlements.into_iter().eq(&receipts));
    assert_eq!(intents.len(), receipts.len());
    for (intent, receipt) in intents.iter().zip(&receipts) {
        assert_eq!(intent.operation_id, receipt.operation_id);
        assert_eq!(intent.bytes_base64, receipt.bytes_base64);
        assert_eq!(intent.byte_start, receipt.byte_start);
        assert_eq!(intent.byte_end, receipt.byte_end);
    }
    assert_eq!(rx, [TEXT, b"\r\x01\x03\x04"].concat());

    // 原会话存在未知写入，只在另一受控会话预览，不提交回放。
    let target = host.open_device("virtual:preview").await;
    let request = host.query(
        &host.user,
        "replay.transmit.preview",
        target,
        json!({
            "captureRef":source, "direction":"tx", "bytesPerSecond":"1024"
        }),
    );
    let RpcResult::Query(QueryResult::ReplayTransmitPreview(preview)) =
        success(host.user.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("expected confirmed recording preview")
    };
    assert_eq!(
        STANDARD.decode(preview.bytes_base64.as_str()).unwrap(),
        [TEXT, b"\r\x01\x04"].concat()
    );
    host.finish().await;
}
