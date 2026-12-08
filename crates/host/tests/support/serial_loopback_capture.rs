use super::*;
use serial_workbench_client::RawConnection;
use std::{fs, path::PathBuf, time::Instant};

const CAPTURE: &str = "serial-loopback.swbr";
const CHUNK_BYTES: usize = 2048;
const ACTIVE_SECONDS: u64 = 120;

#[tokio::test]
#[ignore = "Requires an approved Windows COM port with a physical TX/RX short"]
async fn windows_serial_loopback_records_sustained_bytes_and_receipts() {
    verify_serial_loopback(
        "SWB_TEST_LOG01_LOOPBACK_PORT",
        "SWB_TEST_LOG01_OUTPUT",
        Duration::from_secs(ACTIVE_SECONDS),
    )
    .await;
}

#[tokio::test]
#[ignore = "Requires an approved Windows COM port with a physical TX/RX short"]
async fn windows_serial_loopback_preserves_capture_provenance() {
    verify_serial_loopback(
        "SWB_TEST_LOG13_LOOPBACK_PORT",
        "SWB_TEST_LOG13_OUTPUT",
        Duration::ZERO,
    )
    .await;
}

async fn verify_serial_loopback(port_variable: &str, output_variable: &str, duration: Duration) {
    let port = approved_port(port_variable);
    let output =
        PathBuf::from(std::env::var_os(output_variable).expect("Set a new evidence directory"));
    assert!(output.is_absolute());
    fs::create_dir(&output).expect("Evidence directory must be new and its parent must exist");

    let host = Fixture::new().await;
    let (session, configuration, device_id) = open_loopback(&host, &port).await;

    let raw = host.user.connect_raw().await.unwrap();
    let destination = host.register(CAPTURE).await;
    let (owner, live) = host.start(&host.user, &session, &destination).await;
    let mut next_seq = 1;
    let mut recorded_events = Vec::new();
    let mut expected_digest = sha2::Sha256::new();
    let mut received = Vec::new();
    let mut chunks = 0_u64;
    let start = Instant::now();
    while chunks < 2 || start.elapsed() < duration {
        let offset = chunks * CHUNK_BYTES as u64;
        let bytes: Vec<u8> = (offset / 32..(offset + CHUNK_BYTES as u64) / 32)
            .flat_map(|block| sha2::Sha256::digest(block.to_le_bytes()))
            .collect();
        let encoded = STANDARD.encode(&bytes);
        let tx = host
            .action(
                &host.user,
                "session.tx",
                session.clone(),
                json!({"bytesBase64": encoded, "writeWaitMs": "2000"}),
            )
            .await;
        assert_eq!(tx.state, OperationState::Succeeded, "{:?}", tx.error);
        let Some(ActionResult::Tx(receipt)) = tx.result else {
            panic!("Missing terminal TX receipt");
        };
        assert_eq!(receipt.operation_id, tx.operation_id);
        assert_eq!(Some(&receipt.session_id), session.session_id.as_ref());
        assert_eq!(Some(receipt.session_epoch), session.session_epoch);
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(receipt.bytes_base64.as_str(), encoded);
        assert_eq!(receipt.byte_start.get(), offset);
        assert_eq!(receipt.byte_end.get(), offset + CHUNK_BYTES as u64);
        assert_eq!(
            receipt.accepted_ranges,
            vec![ByteRange {
                start: 0.into(),
                end: (CHUNK_BYTES as u64).into(),
            }]
        );
        assert!(receipt.unknown_ranges.is_empty());
        assert!(receipt.backend_error.is_none());

        let mut saw_intent = false;
        let mut saw_receipt = false;
        let expected_end = offset as usize + bytes.len();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                for event in read_page(&host, &raw, &session, &mut next_seq).await.events {
                    assert_eq!(event.host_id, session.host_id);
                    assert_eq!(event.instance_epoch, host.user.attachment().instance_epoch);
                    assert_eq!(Some(&event.session_id), session.session_id.as_ref());
                    assert_eq!(Some(event.session_epoch), session.session_epoch);
                    match &event.payload {
                        RawPayload::Rx(rx) => {
                            assert_eq!(rx.byte_start.get(), received.len() as u64);
                            STANDARD
                                .decode_vec(rx.bytes_base64.as_str(), &mut received)
                                .unwrap();
                            assert_eq!(rx.byte_end.get(), received.len() as u64);
                            let received_chunk = &received[offset as usize..];
                            assert!(
                                bytes.starts_with(received_chunk),
                                "COM loopback diverged at chunk {chunks}, RX byte {}, event {} (expected chunk {} bytes, received {} bytes)",
                                offset as usize + bytes.iter().zip(received_chunk).take_while(|(a, b)| a == b).count(),
                                event.event_seq,
                                bytes.len(),
                                received_chunk.len()
                            );
                        }
                        RawPayload::TxIntent(intent) => {
                            assert!(!saw_intent, "Duplicate TX intent");
                            assert_eq!(intent.operation_id, tx.operation_id);
                            assert_eq!(intent.bytes_base64, receipt.bytes_base64);
                            assert_eq!(intent.byte_start, receipt.byte_start);
                            assert_eq!(intent.byte_end, receipt.byte_end);
                            saw_intent = true;
                        }
                        RawPayload::Tx(raw_receipt) => {
                            assert!(saw_intent && !saw_receipt, "Unexpected TX settlement");
                            assert_eq!(raw_receipt.as_ref(), &receipt);
                            saw_receipt = true;
                        }
                        RawPayload::Gap(gap) => panic!("Physical source gap: {gap:?}"),
                        _ => continue,
                    }
                    recorded_events.push(event);
                }
                if saw_receipt && received.len() == expected_end {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap_or_else(|_| {
            panic!(
                "Loopback stalled at chunk {chunks}, RX offset {}",
                received.len()
            )
        });
        expected_digest.update(bytes);
        chunks += 1;
        if chunks.is_multiple_of(100) {
            eprintln!(
                "COM loopback: {chunks} settled writes, {} bytes in each direction",
                received.len()
            );
        }
    }
    let workload = start.elapsed();
    assert!(chunks > 1);
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert!(
        read_page(&host, &raw, &session, &mut next_seq)
            .await
            .events
            .is_empty()
    );
    let rx_digest = sha2::Sha256::digest(&received);
    assert_eq!(rx_digest, expected_digest.finalize());
    host.wait_written(&live, recorded_events.len() as u64).await;
    let capture = host.stop_capture(&owner, &live).await;
    assert_eq!(capture.summary.state, CaptureState::Complete);
    let watermarks = capture.summary.watermarks;
    let fixed = capture.capture_ref;
    assert!(fixed.revision.is_some());
    let closed = host
        .action(&host.user, "session.close", session.clone(), json!({}))
        .await;
    assert_eq!(
        closed.state,
        OperationState::Succeeded,
        "{:?}",
        closed.error
    );

    let verified = host
        .action(
            &host.user,
            "capture.verify",
            host.reference_target(&fixed),
            json!({"captureRef": fixed}),
        )
        .await;
    let Some(ActionResult::CaptureVerification(report)) = verified.result else {
        panic!("Sealed capture did not verify: {:?}", verified.error);
    };
    assert!(report.container_complete && report.source_continuous);
    assert!(report.unsettled_operations.is_empty());
    let (record_count, replayed_events) = read_replay(&host, &raw, &fixed, &device_id).await;
    assert_eq!(report.verified_prefix.get(), record_count);
    assert_eq!(
        watermarks,
        CaptureWatermarks {
            written: record_count.into(),
            flushed: record_count.into(),
            synced: record_count.into(),
            verified: record_count.into(),
        },
    );
    assert_eq!(replayed_events.len(), recorded_events.len());
    for (observed, replayed) in recorded_events.iter().zip(&replayed_events) {
        assert_eq!(observed.time.precision.source, TimeSource::HostRead);
        assert_eq!(
            replayed,
            observed,
            "Source event {}",
            observed.event_seq.get()
        );
    }

    let archive = output.join(CAPTURE);
    fs::create_dir(&archive).unwrap();
    let mut file_digests = std::collections::BTreeMap::new();
    for item in fs::read_dir(host.dir.path().join(CAPTURE)).unwrap() {
        let item = item.unwrap();
        assert!(item.file_type().unwrap().is_file());
        let name = item.file_name();
        let copy = archive.join(&name);
        fs::copy(item.path(), &copy).unwrap();
        let digest = sha2::Sha256::digest(fs::read(copy).unwrap());
        file_digests.insert(name.into_string().unwrap(), format!("{digest:x}"));
    }
    assert!(file_digests.contains_key("manifest.json"));
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(archive.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["formatVersion"], "0.5");
    assert_eq!(manifest["streams"][0]["deviceId"], json!(device_id));

    let exported = output.join("provenance.jsonl");
    serial_workbench_host::capture::text_export::export_text(&archive, &exported).unwrap();
    let export_bytes = fs::read(&exported).unwrap();
    let mut directions = std::collections::BTreeSet::new();
    for line in export_bytes
        .split(|byte| *byte == b'\n')
        .filter(|line| !line.is_empty())
    {
        let row: serde_json::Value = serde_json::from_slice(line).unwrap();
        assert_eq!(row["deviceId"], json!(device_id));
        if let Some(direction) = row["direction"].as_str()
            && !row["eventTime"].is_null()
        {
            assert_eq!(row["eventTime"]["precision"]["source"], "host_read");
            assert!(row["configurationRevision"].is_string());
            assert!(row["eventSeq"].is_string());
            assert!(row["recorderMonoNs"].is_string());
            directions.insert(direction.to_owned());
        }
    }
    assert_eq!(
        directions,
        ["rx".to_owned(), "tx".to_owned()].into_iter().collect()
    );

    let receipt = json!({
        "transport": "Windows native serial, physical TX/RX loopback",
        "port": port,
        "configuration": configuration,
        "source": session,
        "deviceId": device_id,
        "observedClockSource": "host_read",
        "exportedDirections": directions,
        "provenanceExportSha256": format!("{:x}", sha2::Sha256::digest(export_bytes)),
        "capture": fixed,
        "recordingOperation": owner.operation_id,
        "milliseconds": workload.as_millis() as u64,
        "bytesPerDirection": received.len(),
        "payloadSha256": format!("{rx_digest:x}"),
        "terminalTxReceipts": chunks,
        "matchingRawByteEvents": recorded_events.len(),
        "firstByteEventSeq": recorded_events.first().unwrap().event_seq,
        "lastByteEventSeq": recorded_events.last().unwrap().event_seq,
        "verification": report,
        "watermarks": watermarks,
        "archiveSha256": file_digests,
    });
    fs::write(
        output.join("receipt.json"),
        serde_json::to_vec_pretty(&receipt).unwrap(),
    )
    .unwrap();
    eprintln!("{receipt}");
    host.finish().await;
}

pub(super) fn approved_port(variable: &str) -> String {
    let port = std::env::var(variable).expect("Set the approved COM port");
    assert!(
        port.strip_prefix("COM")
            .and_then(|number| number.parse::<u16>().ok())
            .is_some_and(|number| number != 0 && port == format!("COM{number}")),
        "Expected a canonical COM port name"
    );
    port
}

pub(super) async fn open_loopback(host: &Fixture, port: &str) -> (Target, SerialConfiguration, Id) {
    let discovery = host.query(&host.user, "device.refresh", host.host(), json!({}));
    let RpcResult::Query(QueryResult::Devices(devices)) = success(
        host.user
            .request(RpcRequest::Query(discovery))
            .await
            .unwrap(),
    ) else {
        panic!("Expected device discovery");
    };
    let mut matching = devices.devices.into_iter().filter(|device| {
        device.system_name == port && device.fingerprint.transport == DeviceTransportKind::Serial
    });
    let device = matching.next().expect("Approved serial port is absent");
    assert!(matching.next().is_none(), "Ambiguous COM port");
    let configuration = SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(115_200)).unwrap(),
        data_bits: DataBits::Eight,
        parity: Parity::None,
        stop_bits: StopBits::One,
        flow_control: FlowControl::None,
        ..SerialConfiguration::default()
    };
    let opened = host
        .action(
            &host.user,
            "device.open",
            host.target("device", device.device_id.as_str()),
            json!({"configuration": configuration}),
        )
        .await;
    let Some(ActionResult::Opened(session)) = opened.result else {
        panic!("Approved COM port did not open: {:?}", opened.error);
    };
    let session = Target {
        session_id: Some(session.session_id.clone()),
        session_epoch: Some(session.session_epoch),
        ..host.target("session", session.session_id.as_str())
    };
    let snapshot = host.query(&host.user, "session.get", session.clone(), json!({}));
    let RpcResult::Query(QueryResult::Session(actual)) = success(
        host.user
            .request(RpcRequest::Query(snapshot))
            .await
            .unwrap(),
    ) else {
        panic!("Expected a serial session snapshot");
    };
    assert_eq!(actual.state, SessionState::Open);
    assert_eq!(actual.device_id, device.device_id);
    assert_eq!(actual.configuration, configuration);
    (session, configuration, device.device_id)
}

pub(super) async fn read_page(
    host: &Fixture,
    raw: &RawConnection,
    session: &Target,
    next_seq: &mut u64,
) -> StreamReadResult {
    let query = host.query(
        &host.user,
        "stream.read",
        session.clone(),
        json!({
            "sessionId": session.id, "sessionEpoch": session.session_epoch,
            "startEventSeq": next_seq.to_string(), "maxEvents": "100", "maxBytes": "262144",
        }),
    );
    let RpcResult::Query(QueryResult::StreamRead(page)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected live Raw events");
    };
    for event in &page.events {
        assert_eq!(
            event.event_seq.get(),
            *next_seq,
            "Non-contiguous Raw events"
        );
        *next_seq += 1;
    }
    assert_eq!(page.next_event_seq.get(), *next_seq);
    page
}

async fn read_replay(
    host: &Fixture,
    raw: &RawConnection,
    fixed: &ObjectRef,
    device: &Id,
) -> (u64, Vec<RawEvent>) {
    let replay = host
        .action(
            &host.user,
            "replay.open",
            host.reference_target(fixed),
            json!({"captureRef": fixed, "mode": "fastest"}),
        )
        .await;
    let Some(ActionResult::Opened(opened)) = replay.result else {
        panic!("Replay did not open: {:?}", replay.error);
    };
    let replay = Target {
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
        ..host.target("session", opened.session_id.as_str())
    };
    let mut count = 0;
    let mut events = Vec::new();
    loop {
        let query = host.query(
            &host.user,
            "replay.read",
            replay.clone(),
            json!({
                "sessionId": replay.id, "sessionEpoch": replay.session_epoch,
                "maxRecords": "100", "maxBytes": "262144",
            }),
        );
        let RpcResult::Query(QueryResult::ReplayRead(page)) =
            success(raw.request(RpcRequest::Query(query)).await.unwrap())
        else {
            panic!("Expected replay records");
        };
        assert_eq!(page.mode, CaptureMode::Raw);
        assert!(
            page.at_end || !page.records.is_empty(),
            "Replay did not advance"
        );
        for record in page.records {
            let ReplayRecord::Inline { record, device_id } = record else {
                panic!("Expected an inline record in this workload");
            };
            assert_eq!(device_id.as_ref(), Some(device));
            count += 1;
            assert_eq!(record.record_ordinal.get(), count);
            let CaptureEntry::Event(event) = record.entry else {
                panic!(
                    "Unexpected entry in the continuous Raw archive: {:?}",
                    record.entry
                );
            };
            match event.payload {
                RawPayload::Rx(_) | RawPayload::TxIntent(_) | RawPayload::Tx(_) => {
                    events.push(*event)
                }
                RawPayload::Gap(ref gap) => panic!("Source gap in sealed archive: {gap:?}"),
                _ => {}
            }
        }
        if page.at_end {
            break;
        }
    }
    (count, events)
}
