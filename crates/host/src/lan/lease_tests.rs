use super::*;
use crate::test_support::ManualClock;
use serial_workbench_client::RawConnection;
use std::path::Path;
use tokio::task::JoinHandle;

fn serve(mut server: HostServer, host: Host) -> (oneshot::Sender<()>, JoinHandle<HostResult<()>>) {
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    (stop, task)
}

async fn stop((signal, task): (oneshot::Sender<()>, JoinHandle<HostResult<()>>)) {
    signal.send(()).unwrap();
    timeout(Duration::from_secs(10), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

async fn admin(profile: &Path) -> HostClient {
    let mut options = ConnectOptions::new(
        profile.to_path_buf(),
        id("lease-local-user"),
        ClientKind::Cli,
    );
    options.user_control_credential = Some(read_user_control_credential(profile).unwrap());
    HostClient::connect(options).await.unwrap()
}

fn call(
    client: &HostClient,
    action: &str,
    target: &Target,
    params: Value,
    execution: ExecutionMode,
    lease_id: Option<Id>,
) -> Call {
    let attachment = client.attachment();
    let query = query(attachment, action, target, params);
    Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        action_id: query.action_id,
        request_id: query.request_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        request_context: attachment.request_context.clone(),
        execution_mode: Some(execution),
        workspace_startup: None,
        expected_revision: None,
        lease_id,
    }
}

fn tx(
    client: &HostClient,
    target: &Target,
    bytes: &[u8],
    execution: ExecutionMode,
    lease: Option<Id>,
) -> Call {
    call(
        client,
        "session.tx",
        target,
        json!({
            "bytesBase64": STANDARD.encode(bytes), "writeWaitMs": "1000", "queueWaitMs": "30000"
        }),
        execution,
        lease,
    )
}

async fn submit(client: &HostClient, call: Call) -> Operation {
    let RpcResult::Operation(result) =
        success(client.request(RpcRequest::Invoke(call)).await.unwrap())
    else {
        panic!("Expected an operation receipt");
    };
    result.operation
}

fn operation_target(accepted: &Operation) -> Target {
    Target {
        host_id: accepted.execution_host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: accepted.operation_id.clone(),
        session_id: None,
        session_epoch: None,
    }
}

async fn operation(client: &HostClient, accepted: &Operation) -> Operation {
    let target = operation_target(accepted);
    let request = query(
        client.attachment(),
        "operation.get",
        &target,
        json!({"operationId": target.id}),
    );
    let RpcResult::Operation(receipt) = success(
        client
            .request(RpcRequest::OperationGet(request))
            .await
            .unwrap(),
    ) else {
        panic!("Expected a stored operation");
    };
    receipt.operation
}

async fn settled(client: &HostClient, accepted: &Operation) -> Operation {
    timeout(Duration::from_secs(5), async {
        loop {
            let receipt = operation(client, accepted).await;
            if receipt.state.is_terminal() {
                return receipt;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("operation failed to settle")
}

async fn active_lease(owner: &Host, session: &Target, request: &Operation) -> Lease {
    timeout(Duration::from_secs(5), async {
        loop {
            if let Some(lease) = owner.devices().snapshot(session).await.unwrap().lease
                && lease.state == LeaseState::Active
                && lease.owner_operation_id == request.operation_id
            {
                assert_eq!(lease.actor_id, request.actor_id);
                return lease;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the requested lease was not activated")
}

fn assert_rejected_without_write(receipt: Operation) {
    assert!(matches!(
        receipt.state,
        OperationState::Cancelled | OperationState::Interrupted
    ));
    assert!(matches!(receipt.result, Some(ActionResult::Tx(result))
        if result.outcome == TxOutcome::Rejected
            && result.accepted_ranges.is_empty() && result.unknown_ranges.is_empty()));
}

async fn route_client(
    profile: &Path,
    name: &str,
    auth: &crate::auth::AuthService,
    operator: &crate::auth::AuthenticatedActor,
    host_id: &Id,
    route: &LanRoute,
) -> HostClient {
    let mut options = ConnectOptions::new(profile.to_path_buf(), id(name), ClientKind::Cli);
    let local = HostClient::connect(options.clone()).await.unwrap();
    auth.authorize(
        operator,
        AuthorizeParams {
            client_id: local.attachment().client_id.clone(),
            permissions: vec![LAN_CONNECT_PERMISSION.into()],
            targets: vec![route.authorization_target(host_id)],
            expires_at: None,
        },
    )
    .unwrap();
    options.lan_route = Some(route.clone());
    HostClient::connect(options).await.unwrap()
}

async fn expect_write_denied(client: &HostClient, session: &Target) {
    let reply = client
        .request(RpcRequest::Invoke(tx(
            client,
            session,
            b"must not reach the serial port",
            ExecutionMode::Independent,
            None,
        )))
        .await
        .unwrap();
    assert!(matches!(reply, RpcReply::Failure {error, ..} if error.code == "PERMISSION_DENIED"));
}

struct SharedReader<'a> {
    client: &'a HostClient,
    session: &'a Target,
    raw: RawConnection,
    subscription: Id,
    cursor: Cursor,
}

impl<'a> SharedReader<'a> {
    async fn attach(client: &'a HostClient, session: &'a Target) -> Self {
        let raw = client.connect_raw().await.unwrap();
        let RpcResult::Query(QueryResult::StreamCursor(current)) = success(
            raw.request(RpcRequest::Query(query(
                client.attachment(),
                "stream.cursor",
                session,
                json!({}),
            )))
            .await
            .unwrap(),
        ) else {
            panic!("Expected the shared session cursor")
        };
        let RpcResult::Subscription(subscription) = success(
            raw.request(RpcRequest::StreamSubscribe(query(
                client.attachment(), "stream.subscribe", session,
                json!({"scopeId":current.cursor.scope_id,"after":current.cursor,
                    "queueBytes":"65536","initialCreditBytes":"0","overflowPolicy":"drop_with_gap"}),
            ))).await.unwrap(),
        ) else { panic!("Expected an independent shared Raw subscription") };
        Self {
            client,
            session,
            raw,
            subscription: subscription.subscription_id,
            cursor: current.cursor,
        }
    }

    async fn acknowledge_and_grant_credit(&self) -> StreamCreditResult {
        let RpcResult::StreamCredit(result) = success(
            self.raw.request(RpcRequest::StreamCredit(query(
                self.client.attachment(), "stream.credit", self.session,
                json!({"subscriptionId":self.subscription,"ackCursor":self.cursor,"grantedBytesTotal":"65536"}),
            ))).await.unwrap(),
        ) else { panic!("Expected credit for this Raw reader") };
        assert_eq!(result.ack_cursor, self.cursor);
        assert_eq!(result.granted_bytes_total.get(), 65_536);
        result
    }

    async fn close_subscription(&self) {
        let reply = self
            .raw
            .request(RpcRequest::SubscriptionClose(query(
                self.client.attachment(),
                "subscription.close",
                self.session,
                json!({"subscriptionId": self.subscription}),
            )))
            .await
            .unwrap();
        assert!(matches!(success(reply), RpcResult::Closed(_)));
    }

    async fn read_echo(&mut self, expected: &[u8]) -> Vec<RawEvent> {
        timeout(Duration::from_secs(5), async {
            let mut observed = Vec::new();
            let mut sources = Vec::new();
            while observed.len() < expected.len() {
                let frame = self.raw.next_event().await.unwrap().unwrap();
                let IpcMessage::RawBatch { batch } = frame.body else {
                    panic!("Expected Raw delivery: {frame:?}")
                };
                assert_eq!(batch.subscription_id, self.subscription);
                assert_eq!(batch.previous_cursor, self.cursor);
                self.cursor = batch.cursor;
                for item in batch.items {
                    let StreamItem::Source { event } = item else {
                        panic!("Unexpected gap on the shared Raw stream")
                    };
                    assert_eq!(event.session_id, self.session.id);
                    assert_eq!(Some(event.session_epoch), self.session.session_epoch);
                    if let RawPayload::Rx(rx) = &event.payload {
                        observed.extend(STANDARD.decode(rx.bytes_base64.as_str()).unwrap());
                        sources.push(*event);
                    }
                }
                // Credit is cumulative, while each cursor acknowledgement frees
                // the retained frame before the next delivery needs its budget.
                self.acknowledge_and_grant_credit().await;
            }
            assert_eq!(observed, expected);
            sources
        })
        .await
        .unwrap_or_else(|error| {
            panic!(
                "Raw reader {} timed out at cursor {:?} waiting for {expected:?}: {error}",
                self.client.attachment().actor_id,
                self.cursor,
            )
        })
    }
}

async fn verify_independent_readers_and_exclusive_lease<'a>(
    owner: &Host,
    selected: &'a HostClient,
    sibling: &HostClient,
    session: &'a Target,
) -> SharedReader<'a> {
    let mut paused = SharedReader::attach(selected, session).await;
    let mut flowing = SharedReader::attach(sibling, session).await;
    assert_eq!(paused.cursor, flowing.cursor);
    assert_eq!(
        flowing
            .acknowledge_and_grant_credit()
            .await
            .sent_bytes_total
            .get(),
        0
    );

    let acquired = submit(
        sibling,
        call(
            sibling,
            "lease.acquire",
            session,
            json!({"kind":"exclusive","ttlMs":"10000"}),
            ExecutionMode::Interactive,
            None,
        ),
    )
    .await;
    let lease = active_lease(owner, session, &acquired).await;
    assert_eq!(lease.kind, LeaseKind::Exclusive);
    assert_eq!(lease.actor_id, sibling.attachment().actor_id);
    let withdrawn = submit(
        selected,
        tx(
            selected,
            session,
            b"withdrawn",
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    assert_eq!(
        operation(selected, &withdrawn).await.state,
        OperationState::Queued
    );
    let mut cancel = call(
        selected,
        "operation.cancel",
        &operation_target(&withdrawn),
        json!({"reason":"user"}),
        ExecutionMode::Interactive,
        None,
    );
    cancel.execution_mode = None;
    let RpcResult::Operation(accepted) = success(
        selected
            .request(RpcRequest::OperationCancel(cancel))
            .await
            .unwrap(),
    ) else {
        panic!("Expected a cancellation receipt");
    };
    assert_ne!(accepted.operation.operation_id, withdrawn.operation_id);
    assert_eq!(
        settled(selected, &accepted.operation).await.state,
        OperationState::Succeeded
    );
    let stopped = settled(selected, &withdrawn).await;
    let other_query = query(
        sibling.attachment(),
        "operation.get",
        &operation_target(&accepted.operation),
        json!({"operationId":accepted.operation.operation_id}),
    );
    assert!(matches!(
        sibling.request(RpcRequest::OperationGet(other_query)).await.unwrap(),
        RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"
    ));
    assert_eq!(stopped.state, OperationState::Cancelled);
    assert_eq!(stopped.target, *session);
    assert_eq!(stopped.actor_id, selected.attachment().actor_id);

    let waiting_frame = b"queued\0\xff\n";
    let waiting = submit(
        selected,
        tx(
            selected,
            session,
            waiting_frame,
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    let protected_frame = b"leased\0\xff\r";
    let protected = submit(
        sibling,
        tx(
            sibling,
            session,
            protected_frame,
            ExecutionMode::Interactive,
            Some(lease.lease_id.clone()),
        ),
    )
    .await;
    let protected = settled(sibling, &protected).await;
    assert_eq!(protected.actor_id, lease.actor_id);
    assert!(
        matches!(protected.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted)
    );
    let delivered = flowing.read_echo(protected_frame).await;
    assert_eq!(
        operation(selected, &waiting).await.state,
        OperationState::Queued
    );
    assert!(
        timeout(Duration::from_millis(100), paused.raw.next_event())
            .await
            .is_err()
    );
    assert_eq!(
        paused
            .acknowledge_and_grant_credit()
            .await
            .sent_bytes_total
            .get(),
        0
    );
    assert_eq!(paused.read_echo(protected_frame).await, delivered);

    let released = submit(
        sibling,
        call(
            sibling,
            "lease.release",
            session,
            json!({"leaseId":lease.lease_id}),
            ExecutionMode::Interactive,
            None,
        ),
    )
    .await;
    let released = settled(sibling, &released).await;
    assert_eq!(released.actor_id, lease.actor_id);
    assert!(
        matches!(released.result, Some(ActionResult::Lease(lease)) if lease.state == LeaseState::Released)
    );
    let waiting = settled(selected, &waiting).await;
    assert_eq!(waiting.actor_id, selected.attachment().actor_id);
    assert!(
        matches!(waiting.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted)
    );
    assert_eq!(
        paused.read_echo(waiting_frame).await,
        flowing.read_echo(waiting_frame).await
    );
    assert_eq!(operation(selected, &withdrawn).await, stopped);
    paused.close_subscription().await;
    flowing.close_subscription().await;
    println!(
        "LAN write arbitration: independent Raw credit and identical echo; exclusive owner wrote before the queued actor; release confirmed"
    );
    paused
}

async fn assert_live_access(admin: &HostClient, session: &Target, read_only: u32, operate: u32) {
    let status = manage(admin, LanAccessParams::Status {}).await;
    let peer = &status.peers[0];
    assert_eq!(peer.connected_actors.len(), 2);
    let [counts] = peer.session_clients.as_slice() else {
        panic!("expected one active session")
    };
    assert_eq!(counts.session_id, session.id);
    assert_eq!(Some(counts.session_epoch), session.session_epoch);
    assert_eq!((counts.read_only, counts.operate), (read_only, operate));
    assert_eq!(counts.clients.len(), 2);
    assert_eq!(
        counts
            .clients
            .iter()
            .filter(|client| client.can_operate)
            .count(),
        operate as usize
    );
    for client in &counts.clients {
        assert!(peer.connected_actors.contains(&client.actor_id));
        assert_eq!(client.can_operate, client.restriction_revision.is_none());
    }
}

async fn restore_request(
    admin: &HostClient,
    session: &Target,
    selected: &HostClient,
) -> LanAccessParams {
    let status = manage(admin, LanAccessParams::Status {}).await;
    let peer = &status.peers[0];
    let actor_id = &selected.attachment().actor_id;
    let restriction = peer
        .session_clients
        .iter()
        .find(|counts| {
            counts.session_id == session.id && Some(counts.session_epoch) == session.session_epoch
        })
        .unwrap()
        .clients
        .iter()
        .find(|client| &client.actor_id == actor_id)
        .unwrap();
    assert!(!restriction.can_operate);
    LanAccessParams::RestoreWrite {
        peer: peer.peer.clone(),
        target: session.clone(),
        actor_id: actor_id.clone(),
        revision: restriction.restriction_revision.unwrap(),
    }
}

async fn reject_restore(admin: &HostClient, request: LanAccessParams) {
    let result = admin.request(RpcRequest::LanAccess(request)).await.unwrap();
    assert!(matches!(result,RpcReply::Failure{error,..} if error.code=="PERMISSION_DENIED"));
}

async fn take_again(admin: &HostClient, session: &Target, selected: &HostClient) {
    let operation = submit(
        admin,
        call(
            admin,
            "session.takeover",
            session,
            json!({"actorId":selected.attachment().actor_id,"reason":"user"}),
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    let receipt = settled(admin, &operation).await;
    assert_eq!(receipt.state, OperationState::Succeeded, "{receipt:?}");
}

async fn verify_shared_annotation(
    writer: &HostClient,
    observer: &HostClient,
    session: &Target,
    event_seq: U64,
) {
    let text = "确认回环响应";
    let annotate = |client| {
        call(
            client,
            "session.annotate",
            session,
            json!({"eventSeq": event_seq, "text": text}),
            ExecutionMode::Independent,
            None,
        )
    };
    let request = annotate(writer);
    let accepted = submit(writer, request.clone()).await;
    let receipt = settled(writer, &accepted).await;
    assert_eq!(receipt.state, OperationState::Succeeded, "{receipt:?}");
    assert!(!serde_json::to_string(&receipt).unwrap().contains(text));
    assert_eq!(submit(writer, request).await, receipt);
    let denied = observer
        .request(RpcRequest::Invoke(annotate(observer)))
        .await
        .unwrap();
    assert!(matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
    let list = query(
        observer.attachment(),
        "session.annotations",
        session,
        json!({}),
    );
    let RpcResult::Query(QueryResult::SessionAnnotations(annotations)) =
        success(observer.request(RpcRequest::Query(list)).await.unwrap())
    else {
        panic!("Expected annotations visible to the read-only client");
    };
    assert_eq!(
        annotations.items,
        vec![SessionAnnotation {
            event_seq,
            actor_id: writer.attachment().actor_id.clone(),
            text: text.into(),
        }]
    );
}

async fn verify_takeover(
    owner: &Host,
    auth: &crate::auth::AuthService,
    admin: &HostClient,
    local: &HostClient,
    sibling: &HostClient,
    existing_reader: SharedReader<'_>,
) {
    let selected = existing_reader.client;
    let session = existing_reader.session;
    assert_live_access(admin, session, 0, 2).await;
    assert_ne!(
        selected.attachment().actor_id,
        sibling.attachment().actor_id
    );
    // Reuse the established lane. Dropping a local Raw handle does not wait
    // for its remote listener to finish processing EOF.
    let raw = &existing_reader.raw;
    let (held, release) = owner.hold_next_session_dispatch();
    let stale_call = tx(
        selected,
        session,
        b"selected write held before backend",
        ExecutionMode::Independent,
        None,
    );
    let stale = submit(selected, stale_call.clone()).await;
    timeout(Duration::from_secs(5), held)
        .await
        .unwrap()
        .unwrap();
    let sibling_tx = submit(
        sibling,
        tx(
            sibling,
            session,
            b"sibling data",
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    let local_tx = submit(
        local,
        tx(
            local,
            session,
            b"local data",
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    let mut changes = auth.subscribe_changes();
    let takeover = submit(
        admin,
        call(
            admin,
            "session.takeover",
            session,
            json!({"actorId": selected.attachment().actor_id, "reason": "user"}),
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    timeout(Duration::from_secs(5), changes.changed())
        .await
        .expect("B never revoked the selected LAN writer")
        .unwrap();
    expect_write_denied(selected, session).await;
    assert!(!operation(admin, &takeover).await.state.is_terminal());
    release.send(()).unwrap();

    let takeover = settled(admin, &takeover).await;
    assert_eq!(takeover.state, OperationState::Succeeded, "{takeover:?}");
    assert_eq!(takeover.actor_id, admin.attachment().actor_id);
    assert!(
        matches!(takeover.result, Some(ActionResult::Takeover(receipt))
        if receipt.affected_operation_ids == [stale.operation_id.clone()])
    );
    let original = settled(selected, &stale).await;
    assert_rejected_without_write(original.clone());
    for (client, tx) in [(sibling, sibling_tx), (local, local_tx)] {
        let receipt = settled(client, &tx).await;
        assert_eq!(receipt.state, OperationState::Succeeded, "{receipt:?}");
        assert!(
            matches!(receipt.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Accepted)
        );
    }
    let page = raw_result(
        raw.request(RpcRequest::Query(query(
            selected.attachment(),
            "stream.read",
            session,
            json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,
                "startEventSeq":"1","maxEvents":"100","maxBytes":"262144"}),
        )))
        .await
        .unwrap(),
    );
    let received = page
        .events
        .iter()
        .find(|event| matches!(&event.payload, RawPayload::Rx(_)))
        .expect("RX from virtual echo");

    let reattached = selected.reconnect().await.unwrap();
    assert_eq!(
        reattached.attachment().actor_id,
        selected.attachment().actor_id
    );
    expect_write_denied(&reattached, session).await;
    assert_live_access(admin, session, 1, 1).await;
    verify_shared_annotation(sibling, &reattached, session, received.event_seq).await;
    let restore = restore_request(admin, session, &reattached).await;
    let mut wrong = restore.clone();
    if let LanAccessParams::RestoreWrite { actor_id, .. } = &mut wrong {
        *actor_id = sibling.attachment().actor_id.clone();
    }
    reject_restore(admin, wrong).await;
    let mut old = restore.clone();
    if let LanAccessParams::RestoreWrite { target, .. } = &mut old {
        target.session_epoch = Some(session.session_epoch.unwrap().checked_next().unwrap());
    }
    reject_restore(admin, old).await;
    expect_write_denied(&reattached, session).await;
    manage(admin, restore.clone()).await;
    assert_live_access(admin, session, 0, 2).await;
    reject_restore(admin, restore.clone()).await;
    take_again(admin, session, &reattached).await;
    reject_restore(admin, restore).await;
    expect_write_denied(&reattached, session).await;
    let host_target = Target {
        host_id: session.host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: session.host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let grant = submit(
        admin,
        call(
            admin,
            "auth.authorize",
            &host_target,
            json!({"clientId": reattached.attachment().client_id, "permissions":["device.modify"],
                "targets":[session]}),
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    let grant = settled(admin, &grant).await;
    assert_eq!(grant.state, OperationState::Succeeded, "{grant:?}");
    assert_live_access(admin, session, 0, 2).await;
    assert_eq!(submit(&reattached, stale_call).await, original);
    let fresh = submit(
        &reattached,
        tx(
            &reattached,
            session,
            b"new approved write",
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    assert_eq!(
        settled(&reattached, &fresh).await.state,
        OperationState::Succeeded
    );
    println!(
        "B took over one client; the sibling and local writer continued, reconnect stayed read-only, and explicit authorization accepted only a new TX"
    );
}

#[tokio::test]
async fn stopped_caller_host_loses_its_interactive_lease_but_owner_settles_independent_tx() {
    let owner_profile = profile();
    let caller_profile = profile();
    let mut owner_server = HostServer::bind(owner_profile.path()).await.unwrap();
    let mut caller_server = HostServer::bind(caller_profile.path()).await.unwrap();
    let clock = Arc::new(ManualClock(0.into()));
    let owner =
        Host::with_virtual_test_clock(owner_server.store(), owner_server.auth(), clock.clone())
            .await
            .unwrap();
    let caller = Host::with_virtual_test_clock(
        caller_server.store(),
        caller_server.auth(),
        Arc::new(crate::clock::SystemClock::new().unwrap()),
    )
    .await
    .unwrap();
    let owner_endpoint = owner_server.lan_endpoint().unwrap();
    let caller_endpoint = caller_server.lan_endpoint().unwrap();
    let owner_peer = owner_endpoint.peer();
    let caller_peer = caller_endpoint.peer();
    let device = Target {
        host_id: owner_peer.host_id.clone(),
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        session_id: None,
        session_epoch: None,
    };
    let owner_operator = operator(&owner_server, &owner_profile);
    let owner_auth = owner_server.auth();
    owner_endpoint
        .set_shares(
            &owner_operator,
            caller_peer.clone(),
            &[LanShare {
                target: device.clone(),
                access: LanShareAccess::Operate,
                capture_revision: None,
                recording: false,
            }],
        )
        .unwrap();
    let caller_operator = operator(&caller_server, &caller_profile);
    caller_endpoint
        .set_shares(&caller_operator, owner_peer.clone(), &[])
        .unwrap();
    let caller_auth = caller_server.auth();
    let owner_task = serve(owner_server, owner.clone());
    let caller_task = serve(caller_server, caller);
    let owner_control = admin(owner_profile.path()).await;
    let local = HostClient::connect(ConnectOptions::new(
        owner_profile.path().to_path_buf(),
        id("lease-owner-writer"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let listener = manage(
        &owner_control,
        LanAccessParams::Enable {
            address: "127.0.0.1:0".into(),
        },
    )
    .await;
    let LanListenerState::Listening { address } = listener.listener else {
        panic!("Expected a listener");
    };
    let route = LanRoute {
        host_id: owner_peer.host_id,
        address,
    };
    let remote = route_client(
        caller_profile.path(),
        "lease-remote-peer",
        &caller_auth,
        &caller_operator,
        &caller_endpoint.peer().host_id,
        &route,
    )
    .await;
    let sibling = route_client(
        caller_profile.path(),
        "lease-remote-sibling",
        &caller_auth,
        &caller_operator,
        &caller_endpoint.peer().host_id,
        &route,
    )
    .await;
    let requested_open = submit(
        &remote,
        call(
            &remote,
            "device.open",
            &device,
            json!({"configuration": SerialConfiguration::default()}),
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    let opened = settled(&remote, &requested_open).await;
    assert_eq!(opened.state, OperationState::Succeeded, "{opened:?}");
    let Some(ActionResult::Opened(opened)) = opened.result else {
        panic!("Expected B to open the shared device");
    };
    let session = Target {
        id: opened.session_id.clone(),
        kind: ResourceKind::try_from("session").unwrap(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device.clone()
    };
    let scopes = success(
        remote
            .request(RpcRequest::Query(query(
                remote.attachment(),
                "state.scopes",
                &Target {
                    host_id: device.host_id.clone(),
                    id: device.host_id.clone(),
                    kind: ResourceKind::try_from("host").unwrap(),
                    session_id: None,
                    session_epoch: None,
                },
                json!({}),
            )))
            .await
            .unwrap(),
    );
    let RpcResult::Query(QueryResult::Scopes(scopes)) = scopes else {
        panic!("Expected the shared scopes");
    };
    assert!(scopes.scopes.iter().any(|scope| scope.target == session));
    owner_auth
        .authorize(
            &owner_operator,
            AuthorizeParams {
                client_id: local.attachment().client_id.clone(),
                permissions: vec![
                    "metadata.read".into(),
                    "content.read".into(),
                    "device.modify".into(),
                ],
                targets: vec![session.clone()],
                expires_at: None,
            },
        )
        .unwrap();
    let controller = local.connect_raw().await.unwrap();

    let lease_request = submit(
        &remote,
        call(
            &remote,
            "lease.acquire",
            &session,
            json!({"kind":"transaction", "ttlMs":"15000"}),
            ExecutionMode::Interactive,
            None,
        ),
    )
    .await;
    let lease = active_lease(&owner, &session, &lease_request).await;
    assert_eq!(lease.actor_id, remote.attachment().actor_id);
    assert_eq!(lease.owner_operation_id, lease_request.operation_id);

    let (held, release) = owner.hold_next_session_dispatch();
    let held_call = tx(
        &remote,
        &session,
        b"obsolete held",
        ExecutionMode::Interactive,
        Some(lease.lease_id.clone()),
    );
    let pending = submit(&remote, held_call.clone()).await;
    timeout(Duration::from_secs(5), held)
        .await
        .unwrap()
        .unwrap();
    let queued = submit(
        &remote,
        tx(
            &remote,
            &session,
            b"obsolete queued",
            ExecutionMode::Interactive,
            Some(lease.lease_id.clone()),
        ),
    )
    .await;
    let caller_frame = b"A\0\r\nframe";
    let owner_frame = b"B\0\r\nframe";
    let independent_call = tx(
        &remote,
        &session,
        caller_frame,
        ExecutionMode::Independent,
        None,
    );
    let independent = submit(&remote, independent_call.clone()).await;
    let local_tx = submit(
        &local,
        tx(
            &local,
            &session,
            owner_frame,
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    for accepted in [&pending, &queued, &independent, &local_tx] {
        assert_eq!(
            operation(&local, accepted).await.state,
            OperationState::Queued
        );
    }
    let read = json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,
        "startEventSeq":"1","maxEvents":"100","maxBytes":"262144"});
    let read_raw = || async {
        raw_result(
            controller
                .request(RpcRequest::Query(query(
                    local.attachment(),
                    "stream.read",
                    &session,
                    read.clone(),
                )))
                .await
                .unwrap(),
        )
    };
    timeout(Duration::from_secs(5), async {
        loop {
            let page = read_raw().await;
            assert!(page.events.iter().all(|event| !matches!(event.payload, RawPayload::Rx(_))));
            if [&pending, &queued, &independent, &local_tx].iter().all(|accepted|
                page.events.iter().any(|event|
                    matches!(&event.payload, RawPayload::TxIntent(intent) if intent.operation_id == accepted.operation_id)
                )
            ) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("all four TX intents are queued behind the lease or active writer");

    stop(caller_task).await;
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();
    assert_eq!(
        owner
            .devices()
            .snapshot(&session)
            .await
            .unwrap()
            .lease
            .unwrap()
            .state,
        LeaseState::Active
    );
    clock.advance_ms(15001);
    timeout(Duration::from_secs(5), async {
        loop {
            if owner
                .devices()
                .snapshot(&session)
                .await
                .unwrap()
                .lease
                .is_some_and(|lease| lease.state == LeaseState::Revoking)
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("B never started lease revocation");
    release.send(()).unwrap();

    let expired = settled(&local, &lease_request).await;
    assert!(
        matches!(expired.result, Some(ActionResult::Lease(lease)) if lease.state == LeaseState::Expired)
    );
    for stale in [&pending, &queued] {
        assert_rejected_without_write(settled(&local, stale).await);
    }
    let original = settled(&local, &independent).await;
    let local_done = settled(&local, &local_tx).await;
    assert_eq!(original.state, OperationState::Succeeded);
    assert_eq!(local_done.state, OperationState::Succeeded);
    assert_ne!(original.actor_id, local_done.actor_id);

    let restarted_server = HostServer::bind(caller_profile.path()).await.unwrap();
    let restarted_host = Host::with_virtual_test_clock(
        restarted_server.store(),
        restarted_server.auth(),
        Arc::new(crate::clock::SystemClock::new().unwrap()),
    )
    .await
    .unwrap();
    let restarted = serve(restarted_server, restarted_host);
    let restored = remote.reconnect().await.unwrap();
    assert_eq!(restored.attachment().actor_id, remote.attachment().actor_id);
    assert_eq!(operation(&restored, &independent).await, original);
    assert_eq!(submit(&restored, independent_call).await, original);
    assert_eq!(
        submit(&restored, held_call).await,
        settled(&local, &pending).await
    );

    let (result, received) = timeout(Duration::from_secs(5), async {
        loop {
            let page = read_raw().await;
            let received: Vec<u8> = page
                .events
                .iter()
                .filter_map(|item| match &item.payload {
                    RawPayload::Rx(rx) => Some(STANDARD.decode(rx.bytes_base64.as_str()).unwrap()),
                    _ => None,
                })
                .flatten()
                .collect();
            if received.len() >= caller_frame.len() + owner_frame.len() {
                break (page, received);
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("expected both surviving replies");
    assert!(
        received == [caller_frame.as_slice(), owner_frame.as_slice()].concat()
            || received == [owner_frame.as_slice(), caller_frame.as_slice()].concat(),
        "TX frames were interleaved, dropped, or repeated: {received:?}"
    );
    let actual_tx_count = result
        .events
        .iter()
        .filter(
            |item| matches!(&item.payload, RawPayload::Tx(v) if v.outcome == TxOutcome::Accepted),
        )
        .count();
    assert_eq!(actual_tx_count, 2);
    assert_eq!(
        owner.devices().snapshot(&session).await.unwrap().state,
        SessionState::Open
    );
    let sibling = sibling.reconnect().await.unwrap();
    let existing_reader =
        verify_independent_readers_and_exclusive_lease(&owner, &restored, &sibling, &session).await;
    verify_takeover(
        &owner,
        &owner_auth,
        &owner_control,
        &local,
        &sibling,
        existing_reader,
    )
    .await;

    take_again(&owner_control, &session, &sibling).await;
    let revoked_restore = restore_request(&owner_control, &session, &sibling).await;
    // Shared authority can also be revoked after an independent task is admitted.
    let (waiting, allow_dispatch) = owner.hold_next_session_dispatch();
    let revoke_candidate = submit(
        &restored,
        tx(
            &restored,
            &session,
            b"revoked A task",
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    timeout(Duration::from_secs(5), waiting)
        .await
        .unwrap()
        .unwrap();
    let continuing_local = submit(
        &local,
        tx(
            &local,
            &session,
            b"continuing B task",
            ExecutionMode::Independent,
            None,
        ),
    )
    .await;
    manage(
        &owner_control,
        LanAccessParams::SetShares {
            expected: None,
            peer: caller_peer,
            shares: vec![],
        },
    )
    .await;
    reject_restore(&owner_control, revoked_restore).await;
    let denied = restored
        .request(RpcRequest::Invoke(tx(
            &restored,
            &session,
            b"new A request",
            ExecutionMode::Independent,
            None,
        )))
        .await
        .unwrap();
    assert!(matches!(denied, RpcReply::Failure {error, ..} if error.code == "PERMISSION_DENIED"));
    allow_dispatch.send(()).unwrap();
    assert_rejected_without_write(settled(&local, &revoke_candidate).await);
    let continuing_local = settled(&local, &continuing_local).await;
    assert_eq!(continuing_local.state, OperationState::Succeeded);
    assert!(
        matches!(continuing_local.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted)
    );
    println!(
        "B revoked A's admitted independent TX before backend dispatch and completed B's own TX"
    );
    println!(
        "Interactive lease expired; 2 obsolete TX rejected without payload; 2 independent TX completed in whole frames; A reattached to original receipts"
    );
    stop(restarted).await;
    stop(owner_task).await;
}
