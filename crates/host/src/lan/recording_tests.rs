use super::*;
use crate::{clock::SystemClock, device::DeviceService};
use serial_workbench_client::ControlConnection;
use tokio::net::TcpStream;
use tokio_rustls::client::TlsStream;

trait RecordingControl {
    fn attachment(&self) -> &AttachResult;
    async fn request(&self, request: RpcRequest) -> HostResult<RpcReply>;
}

impl RecordingControl for HostClient {
    fn attachment(&self) -> &AttachResult {
        self.attachment()
    }
    async fn request(&self, request: RpcRequest) -> HostResult<RpcReply> {
        self.request(request).await
    }
}

impl RecordingControl for ControlConnection<TlsStream<TcpStream>> {
    fn attachment(&self) -> &AttachResult {
        self.attachment()
    }
    async fn request(&self, request: RpcRequest) -> HostResult<RpcReply> {
        self.request(request).await
    }
}

fn target(attached: &AttachResult, kind: &str, name: &str) -> Target {
    Target {
        host_id: attached.host_id.clone(),
        kind: ResourceKind::try_from(kind).unwrap(),
        id: id(name),
        session_id: None,
        session_epoch: None,
    }
}

fn file_target(reference: &ObjectRef) -> Target {
    Target {
        host_id: reference.host_id.clone(),
        kind: reference.kind.clone(),
        id: reference.id.clone(),
        session_id: None,
        session_epoch: None,
    }
}

fn invoke(attached: &AttachResult, action: &str, target: &Target, params: Value) -> RpcRequest {
    let query = query(attached, action, target, params);
    RpcRequest::Invoke(Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id: query.request_id,
        request_context: attached.request_context.clone(),
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        expected_revision: None,
        lease_id: None,
        execution_mode: matches!(action, "capture.start" | "lan.recording.start")
            .then_some(ExecutionMode::Independent),
        workspace_startup: None,
    })
}

fn accepted(reply: RpcReply) -> Operation {
    let RpcResult::Operation(value) = success(reply) else {
        panic!("Expected an operation");
    };
    value.operation
}

async fn submit(
    client: &impl RecordingControl,
    action: &str,
    target: &Target,
    params: Value,
) -> Operation {
    accepted(
        client
            .request(invoke(client.attachment(), action, target, params))
            .await
            .unwrap(),
    )
}

async fn wait_for(
    client: &impl RecordingControl,
    operation_id: &Id,
    ready: impl Fn(&Operation) -> bool,
) -> Operation {
    let attached = client.attachment();
    let scope = target(attached, "operation", operation_id.as_str());
    timeout(Duration::from_secs(12), async {
        loop {
            let request = RpcRequest::OperationGet(query(
                attached,
                "operation.get",
                &scope,
                json!({"operationId":operation_id}),
            ));
            let op = accepted(client.request(request).await.unwrap());
            if ready(&op) {
                return op;
            }
            assert!(!op.state.is_terminal(), "{op:?}");
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .expect("Wait for local capture operation")
}

async fn completed(client: &impl RecordingControl, operation: Operation) -> ActionResult {
    let ended = wait_for(client, &operation.operation_id, |op| op.state.is_terminal()).await;
    assert_eq!(ended.state, OperationState::Succeeded, "{ended:?}");
    ended.result.unwrap()
}

fn denied(reply: RpcReply, code: &str) {
    let RpcReply::Failure { error, .. } = reply else {
        panic!("Expected {code}, got {reply:?}");
    };
    assert_eq!(error.code, code, "{error:?}");
}

async fn virtual_echo_host(owner: &HostServer) -> Host {
    Host::with_runtime(
        owner.store(),
        owner.auth(),
        Arc::new(SystemClock::new().unwrap()),
        DeviceService::virtual_opener(),
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn paired_host_reads_only_the_explicitly_shared_capture_revision() {
    check_shared_capture_revision(None).await;
}

#[cfg(windows)]
#[tokio::test]
#[ignore = "Requires an explicitly approved shorted COM port and an evidence directory"]
async fn paired_host_replays_physical_loopback_recording() {
    let port = std::env::var("SWB_TEST_LAN_LOOPBACK_PORT").expect("Approved shorted COM port");
    assert!(
        port.strip_prefix("COM")
            .and_then(|number| number.parse::<u32>().ok())
            .is_some_and(|number| number > 0),
        "Expected an explicit Windows COM port"
    );
    assert!(
        std::env::var_os("SWB_TEST_LAN_REPLAY_RECEIPT").is_some(),
        "Set a new receipt path in the evidence directory"
    );
    check_shared_capture_revision(Some(&port)).await;
}

async fn check_shared_capture_revision(loopback_port: Option<&str>) {
    let owner_profile = profile();
    let peer_profile = profile();
    let mut owner = HostServer::bind(owner_profile.path()).await.unwrap();
    let mut peer = HostServer::bind(peer_profile.path()).await.unwrap();
    let owner_endpoint = owner.lan_endpoint().unwrap();
    let peer_endpoint = peer.lan_endpoint().unwrap();
    let peer_id = peer_endpoint.peer();
    peer_endpoint
        .set_shares(&operator(&peer, &peer_profile), owner_endpoint.peer(), &[])
        .unwrap();
    let operator = super::operator(&owner, &owner_profile);
    let auth = owner.auth();
    let mut configuration = SerialConfiguration::default();
    let (host, physical_device) = if let Some(port) = loopback_port {
        let host = Host::new(owner.store(), auth.clone()).await.unwrap();
        let devices = host.devices().refresh().await.unwrap();
        assert!(!devices.stale);
        configuration.baud_rate = PositiveU64::try_from(U64::from(115_200)).unwrap();
        let mut ports = devices
            .devices
            .into_iter()
            .filter(|device| device.system_name == port);
        let device = ports.next().expect("Approved COM port is absent");
        assert!(ports.next().is_none(), "COM port is ambiguous");
        (host, Some(device))
    } else {
        (virtual_echo_host(&owner).await, None)
    };
    let device_id = physical_device
        .as_ref()
        .map_or("virtual:echo", |device| device.device_id.as_str());
    let (stop, closed) = oneshot::channel();
    let running = tokio::spawn(async move {
        owner
            .serve_until(Arc::new(host), async {
                let _ = closed.await;
            })
            .await
    });
    let mut options = ConnectOptions::new(
        owner_profile.path().into(),
        id("lan-archive-owner"),
        ClientKind::Cli,
    );
    options.user_control_credential =
        Some(read_user_control_credential(owner_profile.path()).unwrap());
    let admin = HostClient::connect(options).await.unwrap();
    let local = HostClient::connect(ConnectOptions::new(
        owner_profile.path().into(),
        id("lan-archive-owner"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let attached = local.attachment();
    let owner_host = target(attached, "host", attached.host_id.as_str());
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: attached.client_id.clone(),
            permissions: [
                "metadata.read",
                "content.read",
                "workspace.modify",
                "device.modify",
            ]
            .map(str::to_owned)
            .to_vec(),
            targets: vec![owner_host.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let opened = submit(
        &local,
        "device.open",
        &target(attached, "device", device_id),
        json!({"configuration":configuration}),
    )
    .await;
    let ActionResult::Opened(opened) = completed(&local, opened).await else {
        panic!("No live session")
    };
    let session = Target {
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
        ..target(attached, "session", opened.session_id.as_str())
    };
    if let Some(device) = &physical_device {
        let request = query(attached, "session.get", &session, json!({}));
        let RpcResult::Query(QueryResult::Session(opened)) =
            success(local.request(RpcRequest::Query(request)).await.unwrap())
        else {
            panic!("No physical session snapshot");
        };
        assert_eq!(opened.device_id, device.device_id);
        assert_eq!(opened.configuration, configuration);
        assert_eq!(opened.state, SessionState::Open);
    }
    let path = owner_profile
        .path()
        .canonicalize()
        .unwrap()
        .join("shared.swbr");
    let register = submit(
        &admin,
        "file.register",
        &owner_host,
        json!({"path":path,"purpose":"capture_target"}),
    )
    .await;
    let ActionResult::FileMetadata(location) = completed(&admin, register).await else {
        panic!("No local destination")
    };
    let location = location.file_ref;
    let source = json!({"sessionRefs":[session],"targetRef":location,"overflowPolicy":"stop"});
    let writer = submit(
        &local,
        "capture.start",
        &file_target(&location),
        source.clone(),
    )
    .await;
    let ready = wait_for(&local, &writer.operation_id, |op| op.result.is_some()).await;
    let Some(ActionResult::Reference(live)) = ready.result else {
        panic!("No live reference")
    };
    let live = live.result_ref;

    let state = manage(
        &admin,
        LanAccessParams::Enable {
            address: "127.0.0.1:0".into(),
        },
    )
    .await;
    let LanListenerState::Listening { address } = state.listener else {
        panic!("LAN is disabled")
    };
    let session_share = LanShare {
        target: session.clone(),
        access: LanShareAccess::Operate,
        capture_revision: None,
        recording: false,
    };
    let shares = |shares| LanAccessParams::SetShares {
        expected: None,
        peer: peer_id.clone(),
        shares,
    };
    manage(&admin, shares(vec![session_share.clone()])).await;
    let peer_actor = peer
        .auth()
        .authenticate(&id("lan-archive-reader"), None)
        .unwrap()
        .actor;
    let remote = peer_endpoint
        .connect_client(address.parse().unwrap(), &attached.host_id, &peer_actor)
        .await
        .unwrap();
    let remote_control = remote.control();
    let remote_attached = remote_control.attachment();
    let remote_raw = remote.connect_raw(&peer_endpoint).await.unwrap();
    let bytes = [0_u8, 0xff, b'R', b'X', b'\r', b'\n'];
    let raw_local = local.connect_raw().await.unwrap();
    let read_live = || {
        RpcRequest::Query(query(
            attached,
            "stream.read",
            &session,
            json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,"startEventSeq":"1","maxEvents":"100","maxBytes":"262144"}),
        ))
    };
    let mut live_raw = None;
    for writes in 1..=2 {
        let expected_rx = bytes.repeat(writes);
        let tx = submit(
            remote_control,
            "session.tx",
            &session,
            json!({"bytesBase64":STANDARD.encode(bytes),"writeWaitMs":"1000"}),
        )
        .await;
        live_raw = Some(
            timeout(Duration::from_secs(6), async {
                loop {
                    let page = raw_result(raw_local.request(read_live()).await.unwrap());
                    let mut observed_rx = Vec::new();
                    let mut has_tx = false;
                    for event in &page.events {
                        match &event.payload {
                            RawPayload::Rx(rx) => {
                                assert_eq!(rx.byte_start.get(), observed_rx.len() as u64);
                                STANDARD
                                    .decode_vec(rx.bytes_base64.as_str(), &mut observed_rx)
                                    .unwrap();
                                assert_eq!(rx.byte_end.get(), observed_rx.len() as u64);
                            }
                            RawPayload::Tx(receipt) if receipt.operation_id == tx.operation_id => {
                                assert!(!has_tx, "Duplicate TX receipt");
                                assert_eq!(receipt.outcome, TxOutcome::Accepted);
                                assert_eq!(
                                    receipt.byte_start.get(),
                                    ((writes - 1) * bytes.len()) as u64
                                );
                                assert_eq!(receipt.byte_end.get(), (writes * bytes.len()) as u64);
                                assert_eq!(
                                    STANDARD.decode(receipt.bytes_base64.as_str()).unwrap(),
                                    bytes
                                );
                                assert!(receipt.unknown_ranges.is_empty());
                                has_tx = true;
                            }
                            _ => {}
                        }
                    }
                    assert!(
                        expected_rx.starts_with(&observed_rx),
                        "Unexpected loopback RX"
                    );
                    if expected_rx == observed_rx && has_tx {
                        break page;
                    }
                    tokio::time::sleep(Duration::from_millis(30)).await;
                }
            })
            .await
            .unwrap(),
        );
    }
    let live_raw = live_raw.unwrap();
    let expected_records = live_raw
        .events
        .iter()
        .filter(|event| {
            matches!(
                event.payload,
                RawPayload::Rx(_) | RawPayload::Tx(_) | RawPayload::TxIntent(_)
            )
        })
        .count() as u64;
    wait_for(&local, &writer.operation_id, |op| {
        op.progress
            .as_ref()
            .is_some_and(|p| p.completed.get() >= expected_records)
    })
    .await;
    let sealed = submit(
        &local,
        "capture.stop",
        &file_target(&live),
        json!({"captureRef":live}),
    )
    .await;
    let ActionResult::CaptureStatus(sealed) = completed(&local, sealed).await else {
        panic!("No sealed archive")
    };
    let archive = sealed.capture_ref;
    assert_eq!(archive.revision, Some(1.into()));
    let capture_target = file_target(&archive);
    let read = |reference: &ObjectRef, max_bytes: &str| {
        RpcRequest::Query(query(
            remote_attached,
            "capture.tail",
            &capture_target,
            json!({"captureRef":reference,"maxRecords":"100","maxBytes":max_bytes}),
        ))
    };
    let catalogue = || async {
        let request = RpcRequest::Query(query(
            remote_attached,
            "lan.recordings",
            &owner_host,
            json!({}),
        ));
        let RpcResult::Query(QueryResult::LanRecordings(list)) =
            success(remote_control.request(request).await.unwrap())
        else {
            panic!("Expected the LAN recording directory");
        };
        list.recordings
    };
    assert!(catalogue().await.is_empty());
    denied(
        remote_raw.request(read(&archive, "262144")).await.unwrap(),
        "PERMISSION_DENIED",
    );
    let archive_share = LanShare {
        target: capture_target.clone(),
        access: LanShareAccess::ReadOnly,
        capture_revision: archive.revision,
        recording: false,
    };
    denied(
        admin
            .request(RpcRequest::LanAccess(shares(vec![LanShare {
                access: LanShareAccess::Operate,
                ..archive_share.clone()
            }])))
            .await
            .unwrap(),
        "INVALID_ARGUMENT",
    );
    denied(
        admin
            .request(RpcRequest::LanAccess(shares(vec![LanShare {
                capture_revision: Some(2.into()),
                ..archive_share.clone()
            }])))
            .await
            .unwrap(),
        "REVISION_CONFLICT",
    );
    let granted = manage(
        &admin,
        shares(vec![session_share.clone(), archive_share.clone()]),
    )
    .await;
    assert!(granted.peers[0].shares.contains(&archive_share));
    assert_eq!(catalogue().await.as_slice(), std::slice::from_ref(&archive));
    denied(
        remote_raw.request(read(&live, "262144")).await.unwrap(),
        "PERMISSION_DENIED",
    );
    let RpcResult::Query(QueryResult::CaptureTail(tail)) =
        success(remote_raw.request(read(&archive, "262144")).await.unwrap())
    else {
        panic!("No remote recording tail")
    };
    assert!(tail.container_complete && tail.source_continuous);
    assert_eq!(tail.capture_ref, archive);
    let archived_events: Vec<_> = tail
        .records
        .iter()
        .map(|row| {
            let ReplayRecord::Inline { record, .. } = row else {
                panic!("Expected inline record")
            };
            let CaptureEntry::Event(event) = &record.entry else {
                panic!("Unexpected capture gap")
            };
            (**event).clone()
        })
        .collect();
    let online_events: Vec<_> = live_raw
        .events
        .iter()
        .filter(|event| {
            matches!(
                event.payload,
                RawPayload::Rx(_) | RawPayload::Tx(_) | RawPayload::TxIntent(_)
            )
        })
        .cloned()
        .collect();
    assert_eq!(archived_events, online_events);
    let verify = accepted(
        remote_control
            .request(invoke(
                remote_attached,
                "capture.verify",
                &capture_target,
                json!({"captureRef":archive}),
            ))
            .await
            .unwrap(),
    );
    let ActionResult::CaptureVerification(verified) = completed(&local, verify).await else {
        panic!("No verification receipt")
    };
    assert_eq!(verified.source_fingerprint, tail.source_fingerprint);
    let replay = accepted(
        remote_control
            .request(invoke(
                remote_attached,
                "replay.open",
                &capture_target,
                json!({"captureRef":archive,"mode":"fastest"}),
            ))
            .await
            .unwrap(),
    );
    let ActionResult::Opened(replay) = completed(&local, replay).await else {
        panic!("No replay session")
    };
    let replay_target = Target {
        session_id: Some(replay.session_id.clone()),
        session_epoch: Some(replay.session_epoch),
        ..target(remote_attached, "session", replay.session_id.as_str())
    };
    let read_replay = || {
        RpcRequest::Query(query(
            remote_attached,
            "replay.read",
            &replay_target,
            json!({"sessionId":replay.session_id,"sessionEpoch":replay.session_epoch,"maxRecords":"100","maxBytes":"262144"}),
        ))
    };
    let RpcResult::Query(QueryResult::ReplayRead(replayed)) =
        success(remote_raw.request(read_replay()).await.unwrap())
    else {
        panic!("No replay data")
    };
    assert!(replayed.at_end);
    assert_eq!(replayed.records, tail.records);
    let local_open = submit(
        &local,
        "replay.open",
        &capture_target,
        json!({"captureRef":archive,"mode":"fastest"}),
    )
    .await;
    let ActionResult::Opened(local_replay) = completed(&local, local_open).await else {
        panic!("Expected owner's local replay");
    };
    let local_replay_target = Target {
        session_id: Some(local_replay.session_id.clone()),
        session_epoch: Some(local_replay.session_epoch),
        ..target(attached, "session", local_replay.session_id.as_str())
    };
    let RpcResult::Query(QueryResult::ReplayRead(local_page)) = success(
        raw_local
            .request(RpcRequest::Query(query(
                attached,
                "replay.read",
                &local_replay_target,
                json!({"sessionId":local_replay.session_id,"sessionEpoch":local_replay.session_epoch,
                    "maxRecords":"100","maxBytes":"262144"}),
            )))
            .await
            .unwrap(),
    ) else {
        panic!("No local replay data");
    };
    assert!(local_page.at_end);
    assert_eq!(local_page.mode, replayed.mode);
    assert_eq!(local_page.records, replayed.records);
    let rx_time = |start: u64| {
        archived_events
            .iter()
            .find(|event| matches!(&event.payload, RawPayload::Rx(rx) if rx.byte_start.get() == start))
            .expect("A write has no corresponding recorded RX")
            .time
            .source_mono_ns
            .get()
    };
    let elapsed_ns = rx_time(bytes.len() as u64).checked_sub(rx_time(0)).unwrap();
    assert!(elapsed_ns > 0);
    let receipt_path =
        std::env::var_os("SWB_TEST_LAN_REPLAY_RECEIPT").map(std::path::PathBuf::from);
    let sealed_archive_name = physical_device.as_ref().map(|_| {
        let destination = receipt_path.as_ref().unwrap().with_extension("swbr");
        std::fs::create_dir(&destination).expect("Use a fresh evidence directory");
        // 保存已核验的固定版本，后续继续用原容器检查追加和撤权。
        for entry in std::fs::read_dir(&path).unwrap() {
            let entry = entry.unwrap();
            assert!(entry.file_type().unwrap().is_file());
            std::fs::copy(entry.path(), destination.join(entry.file_name())).unwrap();
        }
        destination
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned()
    });
    let closed = submit(&local, "replay.close", &local_replay_target, json!({})).await;
    completed(&local, closed).await;
    let other_actor = peer
        .auth()
        .authenticate(&id("lan-other-replay-reader"), None)
        .unwrap()
        .actor;
    let other = peer_endpoint
        .connect_client(address.parse().unwrap(), &attached.host_id, &other_actor)
        .await
        .unwrap();
    let other_raw = other.connect_raw(&peer_endpoint).await.unwrap();
    denied(other_raw.request(RpcRequest::Query(query(
        other.control().attachment(), "replay.read", &replay_target,
        json!({"sessionId":replay.session_id,"sessionEpoch":replay.session_epoch,"maxRecords":"1","maxBytes":"65536"})
    ))).await.unwrap(), "PERMISSION_DENIED");
    drop(other_raw);
    drop(other);
    let seek = submit(
        remote_control, "replay.control", &replay_target,
        json!({"sessionId":replay.session_id,"sessionEpoch":replay.session_epoch,"paused":true,"seekRecord":"1"}),
    ).await;
    let seek_id = seek.operation_id.clone();
    let ActionResult::ReplayPosition(position) = completed(remote_control, seek).await else {
        panic!("No replay seek receipt")
    };
    assert_eq!(position.next_record, 1.into());
    assert!(position.records.is_empty());
    let RpcResult::Query(QueryResult::ReplayRead(stepped)) = success(
        remote_raw
            .request(RpcRequest::Query(query(
                remote_attached,
                "replay.read",
                &replay_target,
                json!({"sessionId":replay.session_id,"sessionEpoch":replay.session_epoch,
                "maxRecords":"1","maxBytes":"65536","singleStep":true,"reportPlayback":true}),
            )))
            .await
            .unwrap(),
    ) else {
        panic!("No single-step replay")
    };
    assert_eq!(stepped.records, tail.records[..1]);
    assert_eq!(stepped.next_record, 2.into());
    assert!(stepped.playback.expect("Playback status").paused);
    let search = RpcRequest::Query(query(
        remote_attached,
        "replay.search",
        &replay_target,
        json!({"sessionId":replay.session_id,"sessionEpoch":replay.session_epoch,
            "command":{"kind":"start","searchId":request_id(),"bytesBase64":"Ulg=","direction":"rx"}}),
    ));
    let RpcResult::Query(QueryResult::ReplaySearch(ReplaySearchResult::Page { result, .. })) =
        success(remote_raw.request(search).await.unwrap())
    else {
        panic!("No replay matches")
    };
    assert!(!result.hits.is_empty(), "Expected captured RX bytes");
    let inspect_seek = || {
        RpcRequest::OperationGet(query(
            remote_attached,
            "operation.get",
            &target(remote_attached, "operation", seek_id.as_str()),
            json!({"operationId":seek_id}),
        ))
    };

    assert_eq!(
        raw_result(raw_local.request(read_live()).await.unwrap()),
        live_raw
    );
    manage(&admin, shares(vec![session_share.clone()])).await;
    assert!(catalogue().await.is_empty());
    denied(
        remote_control.request(inspect_seek()).await.unwrap(),
        "PERMISSION_DENIED",
    );
    denied(
        remote_raw.request(read(&archive, "262144")).await.unwrap(),
        "PERMISSION_DENIED",
    );
    denied(
        remote_raw.request(read_replay()).await.unwrap(),
        "PERMISSION_DENIED",
    );
    manage(
        &admin,
        shares(vec![session_share.clone(), archive_share.clone()]),
    )
    .await;
    success(remote_raw.request(read(&archive, "262144")).await.unwrap());
    success(remote_control.request(inspect_seek()).await.unwrap());
    let mut append = source;
    append["writeMode"] = json!("append");
    let writer = submit(&local, "capture.start", &file_target(&location), append).await;
    let started = wait_for(&local, &writer.operation_id, |op| op.result.is_some()).await;
    let Some(ActionResult::Reference(resumed)) = started.result else {
        panic!("Expected resumed recording");
    };
    let stopped = submit(
        &local,
        "capture.stop",
        &capture_target,
        json!({"captureRef":resumed.result_ref}),
    )
    .await;
    let ActionResult::CaptureStatus(revision_two) = completed(&local, stopped).await else {
        panic!("Expected the new recording revision");
    };
    let revision_two = revision_two.capture_ref;
    assert_eq!(revision_two.id, archive.id);
    assert_eq!(revision_two.revision, Some(2.into()));
    assert!(catalogue().await.is_empty());
    denied(
        remote_raw.request(read(&archive, "262144")).await.unwrap(),
        "REVISION_CONFLICT",
    );
    denied(
        remote_raw
            .request(read(&revision_two, "262144"))
            .await
            .unwrap(),
        "PERMISSION_DENIED",
    );
    manage(
        &admin,
        shares(vec![
            session_share,
            LanShare {
                capture_revision: revision_two.revision,
                ..archive_share
            },
        ]),
    )
    .await;
    assert_eq!(
        catalogue().await.as_slice(),
        std::slice::from_ref(&revision_two)
    );
    denied(
        remote_control.request(inspect_seek()).await.unwrap(),
        "PERMISSION_DENIED",
    );
    success(
        remote_raw
            .request(read(&revision_two, "262144"))
            .await
            .unwrap(),
    );
    denied(
        remote_raw.request(read_replay()).await.unwrap(),
        "PERMISSION_DENIED",
    );
    assert_eq!(
        raw_result(raw_local.request(read_live()).await.unwrap()),
        live_raw
    );
    eprintln!(
        "lan_recording fingerprint={} verified_records={} bytes_hex=00ff52580d0a instance_epoch={} session_epoch={} old_revision=1 new_revision=2 shared_replay_equals_owner_raw=true local_replay_equal=true replay_rx_elapsed_ns={} revoked_replay_denied=true",
        tail.source_fingerprint,
        tail.verified_prefix.get(),
        remote_attached.instance_epoch.get(),
        session.session_epoch.unwrap().get(),
        elapsed_ns
    );
    if physical_device.is_some() {
        let close = submit(&local, "session.close", &session, json!({})).await;
        let ActionResult::Session(closed) = completed(&local, close).await else {
            panic!("No physical close receipt");
        };
        assert_eq!(closed.state, SessionState::Closed);
    }
    drop(remote_raw);
    drop(remote);
    stop.send(()).unwrap();
    timeout(Duration::from_secs(5), running)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    if let Some(path) = receipt_path {
        std::fs::write(
            path,
            serde_json::to_vec_pretty(&json!({
                "captureRef": archive,
                "sourceFingerprint": tail.source_fingerprint,
                "local": local_page,
                "lan": replayed,
                "elapsedNs": elapsed_ns.to_string(),
                "physicalLoopback": physical_device.as_ref().map(|device| json!({
                    "port": device.system_name,
                    "deviceId": device.device_id,
                    "driver": device.driver,
                    "configuration": configuration,
                    "sampleHex": "00ff52580d0a",
                    "writes": 2,
                    "sealedArchive": sealed_archive_name,
                    "portClosed": true,
                })),
            }))
            .unwrap(),
        )
        .unwrap();
    }
}

async fn recording_operations(client: &impl RecordingControl) -> Vec<Operation> {
    let attached = client.attachment();
    let host = target(attached, "host", attached.host_id.as_str());
    let RpcResult::Query(QueryResult::LanRecordingOperations(result)) = success(
        client
            .request(RpcRequest::Query(query(
                attached,
                "lan.recording.operations",
                &host,
                json!({}),
            )))
            .await
            .unwrap(),
    ) else {
        panic!("No recording operation catalogue")
    };
    result.operations
}

#[tokio::test]
async fn paired_client_starts_and_rejoins_an_owner_host_recording() {
    let owner_profile = profile();
    let peer_profile = profile();
    let mut owner = HostServer::bind(owner_profile.path()).await.unwrap();
    let mut peer = HostServer::bind(peer_profile.path()).await.unwrap();
    let owner_endpoint = owner.lan_endpoint().unwrap();
    let peer_endpoint = peer.lan_endpoint().unwrap();
    let owner_id = owner_endpoint.peer().host_id;
    let peer_id = peer_endpoint.peer();
    peer_endpoint
        .set_shares(&operator(&peer, &peer_profile), owner_endpoint.peer(), &[])
        .unwrap();
    let store = owner.store();
    let host = virtual_echo_host(&owner).await;
    let device = Target {
        host_id: owner_id.clone(),
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        session_id: None,
        session_epoch: None,
    };
    let opened = host
        .devices()
        .open(
            &device,
            OpenParams {
                transport_params: None,
                binding: None,
                configuration: SerialConfiguration::default(),
            },
        )
        .await
        .unwrap();
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    };
    let (stop, closed) = oneshot::channel();
    let running = tokio::spawn(async move {
        owner
            .serve_until(Arc::new(host), async {
                let _ = closed.await;
            })
            .await
    });
    let mut options = ConnectOptions::new(
        owner_profile.path().into(),
        id("lan-recorder-owner"),
        ClientKind::Cli,
    );
    options.user_control_credential =
        Some(read_user_control_credential(owner_profile.path()).unwrap());
    let admin = HostClient::connect(options).await.unwrap();
    let state = manage(
        &admin,
        LanAccessParams::Enable {
            address: "127.0.0.1:0".into(),
        },
    )
    .await;
    let LanListenerState::Listening { address } = state.listener else {
        panic!("LAN is disabled")
    };
    let address = address.parse().unwrap();
    let grant = |recording| LanAccessParams::SetShares {
        expected: None,
        peer: peer_id.clone(),
        shares: vec![LanShare {
            target: session.clone(),
            access: LanShareAccess::Operate,
            capture_revision: None,
            recording,
        }],
    };
    manage(&admin, grant(false)).await;
    let peer_auth = peer.auth();
    let initiator = peer_auth
        .authenticate(&id("lan-recorder"), None)
        .unwrap()
        .actor;
    let connect = || peer_endpoint.connect_client(address, &owner_id, &initiator);
    let remote = connect().await.unwrap();
    let control = remote.control();
    denied(
        control
            .request(invoke(
                control.attachment(),
                "lan.recording.start",
                &session,
                json!({}),
            ))
            .await
            .unwrap(),
        "PERMISSION_DENIED",
    );
    let status = manage(&admin, grant(true)).await;
    assert!(status.peers[0].shares[0].recording);
    let stale = Target {
        session_epoch: Some(opened.session_epoch.checked_next().unwrap()),
        ..session.clone()
    };
    denied(
        control
            .request(invoke(
                control.attachment(),
                "lan.recording.start",
                &stale,
                json!({}),
            ))
            .await
            .unwrap(),
        "PERMISSION_DENIED",
    );
    denied(
        control
            .request(invoke(
                control.attachment(),
                "lan.recording.start",
                &session,
                json!({"path":"from-a.swbr"}),
            ))
            .await
            .unwrap(),
        "INVALID_ARGUMENT",
    );
    let call = invoke(
        control.attachment(),
        "lan.recording.start",
        &session,
        json!({}),
    );
    let started = accepted(control.request(call.clone()).await.unwrap());
    let ready = wait_for(control, &started.operation_id, |op| op.result.is_some()).await;
    let Some(ActionResult::Reference(live)) = ready.result else {
        panic!("No live reference")
    };
    assert_eq!(ready.execution_host_id, owner_id);
    assert_eq!(live.result_ref.host_id, owner_id);
    assert_eq!(live.result_ref.revision, None);
    assert!(owner_profile.path().join("host-v0/lan-recordings").is_dir());
    let live = live.result_ref;
    control.close().await.unwrap();
    drop(remote);

    let remote = connect().await.unwrap();
    let control = remote.control();
    let replay = accepted(control.request(call).await.unwrap());
    assert_eq!(replay.operation_id, started.operation_id);
    assert_eq!(replay.state, OperationState::Running);
    let running_operations = recording_operations(control).await;
    assert_eq!(running_operations.len(), 1);
    assert_eq!(running_operations[0].operation_id, started.operation_id);
    assert_eq!(running_operations[0].state, OperationState::Running);

    let bytes = [0x00_u8, 0xff, b'R', b'X', 0x0d, 0x0a];
    let tx = submit(
        control,
        "session.tx",
        &session,
        json!({"bytesBase64":STANDARD.encode(bytes),"writeWaitMs":"1000"}),
    )
    .await;
    completed(control, tx).await;
    wait_for(control, &started.operation_id, |op| {
        op.progress
            .as_ref()
            .is_some_and(|progress| progress.completed.get() >= 3)
    })
    .await;
    let stopped = submit(
        control,
        "capture.stop",
        &file_target(&live),
        json!({"captureRef":live}),
    )
    .await;
    completed(control, stopped).await;
    let archive_path = owner_profile
        .path()
        .join("host-v0/lan-recordings")
        .join(format!("{}.swbr", started.operation_id));
    let ActionResult::CaptureStatus(result) = completed(control, started).await else {
        panic!("Capture did not publish a fixed version")
    };
    let fixed = result.capture_ref;
    assert_eq!(fixed.revision, Some(1.into()));
    assert_eq!(fixed.id, live.id);
    assert_eq!(fixed.host_id, owner_id);
    assert!(archive_path.join("manifest.json").is_file());

    let capture_target = file_target(&fixed);
    let own_replay = submit(
        control,
        "replay.open",
        &capture_target,
        json!({"captureRef":fixed,"mode":"fastest"}),
    )
    .await;
    let ActionResult::Opened(own_replay) = completed(control, own_replay).await else {
        panic!("No own replay")
    };
    let own_replay_target = Target {
        session_id: Some(own_replay.session_id.clone()),
        session_epoch: Some(own_replay.session_epoch),
        ..target(
            control.attachment(),
            "session",
            own_replay.session_id.as_str(),
        )
    };
    let pause = submit(control, "replay.control", &own_replay_target,
        json!({"sessionId":own_replay.session_id,"sessionEpoch":own_replay.session_epoch,"paused":true})).await;
    assert!(matches!(
        completed(control, pause).await,
        ActionResult::ReplayPosition(_)
    ));
    let close = submit(control, "replay.close", &own_replay_target, json!({})).await;
    let ActionResult::Session(closed) = completed(control, close).await else {
        panic!("No close receipt")
    };
    assert_eq!(closed.state, SessionState::Closed);
    let tail = |attached| {
        RpcRequest::Query(query(
            attached,
            "capture.tail",
            &capture_target,
            json!({"captureRef":fixed,"maxRecords":"100","maxBytes":"262144"}),
        ))
    };
    let raw = remote.connect_raw(&peer_endpoint).await.unwrap();
    let RpcResult::Query(QueryResult::CaptureTail(tail_result)) =
        success(raw.request(tail(control.attachment())).await.unwrap())
    else {
        panic!("No capture tail")
    };
    assert!(tail_result.container_complete && tail_result.source_continuous);
    let directions = tail_result
        .records
        .iter()
        .filter_map(|record| {
            let ReplayRecord::Inline { record, .. } = record else {
                return None;
            };
            let CaptureEntry::Event(event) = &record.entry else {
                return None;
            };
            assert_eq!(event.host_id, owner_id);
            assert_eq!(event.session_id, session.id);
            assert_eq!(Some(event.session_epoch), session.session_epoch);
            let (direction, data) = match &event.payload {
                RawPayload::Rx(rx) => (Direction::Rx, &rx.bytes_base64),
                RawPayload::Tx(tx) => (Direction::Tx, &tx.bytes_base64),
                _ => return None,
            };
            assert_eq!(STANDARD.decode(data.as_str()).unwrap(), bytes);
            Some(direction)
        })
        .collect::<Vec<_>>();
    assert_eq!(directions.len(), 2);
    assert!(directions.contains(&Direction::Rx));
    assert!(directions.contains(&Direction::Tx));
    let sibling = peer_auth
        .authenticate(&id("lan-recorder-sibling"), None)
        .unwrap()
        .actor;
    let sibling = peer_endpoint
        .connect_client(address, &owner_id, &sibling)
        .await
        .unwrap();
    let sibling_raw = sibling.connect_raw(&peer_endpoint).await.unwrap();
    denied(
        sibling_raw
            .request(tail(sibling.control().attachment()))
            .await
            .unwrap(),
        "PERMISSION_DENIED",
    );

    let sibling_control = sibling.control();
    assert!(recording_operations(sibling_control).await.is_empty());
    let completed_operations = recording_operations(control).await;
    assert_eq!(completed_operations[0].operation_id, replay.operation_id);
    assert_eq!(completed_operations[0].state, OperationState::Succeeded);
    denied(
        sibling_control
            .request(RpcRequest::OperationGet(query(
                sibling_control.attachment(),
                "operation.get",
                &target(
                    sibling_control.attachment(),
                    "operation",
                    replay.operation_id.as_str(),
                ),
                json!({"operationId": replay.operation_id}),
            )))
            .await
            .unwrap(),
        "PERMISSION_DENIED",
    );

    let revoked = submit(control, "lan.recording.start", &session, json!({})).await;
    wait_for(control, &revoked.operation_id, |op| op.result.is_some()).await;
    manage(&admin, grant(false)).await;
    denied(
        raw.request(tail(control.attachment())).await.unwrap(),
        "PERMISSION_DENIED",
    );
    let revoked_id = revoked.operation_id;
    let ended = timeout(Duration::from_secs(12), async {
        loop {
            let (operation, _) = store.retained_operation(&revoked_id).unwrap();
            if operation.state.is_terminal() {
                return operation;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(ended.state, OperationState::Failed);
    assert_eq!(ended.error.unwrap().code, "PERMISSION_DENIED");
    let tx = submit(
        control,
        "session.tx",
        &session,
        json!({"bytesBase64":STANDARD.encode(bytes),"writeWaitMs":"1000"}),
    )
    .await;
    completed(control, tx).await;
    let retained = recording_operations(control).await;
    assert_eq!(retained[0].state, OperationState::Failed);
    manage(
        &admin,
        LanAccessParams::SetShares {
            expected: None,
            peer: peer_id,
            shares: vec![],
        },
    )
    .await;
    assert!(recording_operations(control).await.is_empty());
    eprintln!(
        "lan_capture_remote_start owner={} sample_hex=00ff52580d0a exact_directions={} idempotent_reconnect=true sibling_denied=true revoked_capture_stopped=true session_tx_continued=true",
        fixed.host_id,
        directions.len()
    );
    drop(raw);
    drop(sibling_raw);
    drop(sibling);
    drop(remote);
    stop.send(()).unwrap();
    timeout(Duration::from_secs(5), running)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}
