use super::*;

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
        execution_mode: (action == "capture.start").then_some(ExecutionMode::Independent),
        workspace_startup: None,
    })
}

fn accepted(reply: RpcReply) -> Operation {
    let RpcResult::Operation(value) = success(reply) else {
        panic!("Expected an operation");
    };
    value.operation
}

async fn submit(client: &HostClient, action: &str, target: &Target, params: Value) -> Operation {
    accepted(
        client
            .request(invoke(client.attachment(), action, target, params))
            .await
            .unwrap(),
    )
}

async fn wait_for(
    client: &HostClient,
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

async fn completed(client: &HostClient, operation: Operation) -> ActionResult {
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

#[tokio::test]
async fn paired_host_reads_only_the_explicitly_shared_capture_revision() {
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
    let host = Host::new(owner.store(), auth.clone()).await.unwrap();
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
        &target(attached, "device", "virtual:echo"),
        json!({"configuration":SerialConfiguration::default()}),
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
    };
    let shares = |shares| LanAccessParams::SetShares {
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
    let tx = accepted(
        remote_control
            .request(invoke(
                remote_attached,
                "session.tx",
                &session,
                json!({"bytesBase64":STANDARD.encode(bytes),"writeWaitMs":"1000"}),
            ))
            .await
            .unwrap(),
    );
    let raw_local = local.connect_raw().await.unwrap();
    let read_live = || {
        RpcRequest::Query(query(
            attached,
            "stream.read",
            &session,
            json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,"startEventSeq":"1","maxEvents":"100","maxBytes":"262144"}),
        ))
    };
    let live_raw = timeout(Duration::from_secs(6), async {
        loop {
            let page = raw_result(raw_local.request(read_live()).await.unwrap());
            let has_rx = page.events.iter().any(|event| matches!(&event.payload, RawPayload::Rx(rx) if STANDARD.decode(rx.bytes_base64.as_str()).unwrap() == bytes));
            let has_tx = page.events.iter().any(|event| matches!(&event.payload, RawPayload::Tx(r) if r.operation_id == tx.operation_id && r.outcome == TxOutcome::Accepted));
            if has_rx && has_tx { break page; }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    }).await.unwrap();
    wait_for(&local, &writer.operation_id, |op| {
        op.progress.as_ref().is_some_and(|p| p.completed.get() >= 3)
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
    assert_eq!(catalogue().await, [archive.clone()]);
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
            let ReplayRecord::Inline { record } = row else {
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
    assert_eq!(
        raw_result(raw_local.request(read_live()).await.unwrap()),
        live_raw
    );
    manage(&admin, shares(vec![session_share.clone()])).await;
    assert!(catalogue().await.is_empty());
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
    assert_eq!(catalogue().await, [revision_two.clone()]);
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
        "lan_recording fingerprint={} verified_records={} bytes_hex=00ff52580d0a instance_epoch={} session_epoch={} old_revision=1 new_revision=2 shared_replay_equals_owner_raw=true revoked_replay_denied=true",
        tail.source_fingerprint,
        tail.verified_prefix.get(),
        remote_attached.instance_epoch.get(),
        session.session_epoch.unwrap().get()
    );
    drop(remote_raw);
    drop(remote);
    stop.send(()).unwrap();
    timeout(Duration::from_secs(5), running)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}
