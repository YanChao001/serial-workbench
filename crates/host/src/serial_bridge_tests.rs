use super::*;
use crate::{
    ipc::HostServer,
    storage::Store,
    test_support::{Profile, id},
};
use serde_json::json;
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use tokio::{sync::oneshot, time::timeout};

const DEADLINE: Duration = Duration::from_secs(6);

async fn manage(client: &HostClient, params: SerialBridgeParams) -> SerialBridgeState {
    let response = client
        .request(RpcRequest::SerialBridge(params))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = response else {
        panic!("Bridge request failed: {response:?}")
    };
    let RpcResult::SerialBridge(result) = *result else {
        panic!("Expected serial bridge status")
    };
    result.serial_bridge
}

async fn call(
    host: &Host,
    store: &Store,
    actor: &AuthenticatedActor,
    target: &Target,
    action: BuiltinAction,
    params: serde_json::Value,
    lease_id: Option<Id>,
) -> Operation {
    let identity = store.identity().unwrap();
    host.invoke(
        actor,
        Call {
            protocol_version: ProtocolVersion::CURRENT,
            host_id: target.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            action_id: id(action.action_id()),
            request_id: new_request_id(),
            request_context: store.issue_context(actor).unwrap().token,
            target: target.clone(),
            params: object(params).unwrap(),
            reveal_target: action_reveal(action, target),
            execution_mode: Some(ExecutionMode::Independent),
            lease_id,
            expected_revision: None,
            workspace_startup: None,
        },
    )
    .await
    .unwrap()
}

async fn settled(store: &Store, actor: &AuthenticatedActor, id: &Id) -> Operation {
    timeout(DEADLINE, async {
        loop {
            let operation = store.get(actor, id).unwrap();
            if operation.state.is_terminal() {
                return operation;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("operation did not settle")
}

async fn acquire(host: &Host, store: &Store, actor: &AuthenticatedActor, target: &Target) -> Lease {
    let operation = call(
        host,
        store,
        actor,
        target,
        BuiltinAction::LeaseAcquire,
        json!({"kind":"exclusive", "ttlMs":"15000"}),
        None,
    )
    .await;
    timeout(DEADLINE, async {
        loop {
            if let Some(lease) = host.devices().snapshot(target).await.unwrap().lease
                && lease.owner_operation_id == operation.operation_id
            {
                assert_eq!(lease.state, LeaseState::Active);
                return lease;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("exclusive lease did not become active")
}

async fn queued_peer_write(
    host: &Host,
    store: &Store,
    operator: &AuthenticatedActor,
    reader: &AuthenticatedActor,
    target: &Target,
    bytes: &[u8],
) -> Operation {
    let encoded = STANDARD.encode(bytes);
    timeout(DEADLINE, async {
        loop {
            let (page, _) = host
                .streams()
                .read_prepared(
                    reader,
                    StreamReadParams {
                        session_id: target.id.clone(),
                        session_epoch: target.session_epoch.unwrap(),
                        start_event_seq: 1.into(),
                        max_events: 100.into(),
                        max_bytes: 262144.into(),
                    },
                )
                .await
                .unwrap()
                .into_parts();
            if let Some(operation) = page.events.iter().find_map(|event| {
                if let RawPayload::TxIntent(intent) = &event.payload
                    && intent.bytes_base64.as_str() == encoded
                {
                    return Some(&intent.operation_id);
                }
                None
            }) {
                let receipt = store.get(operator, operation).unwrap();
                assert_eq!(receipt.state, OperationState::Queued);
                return receipt;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("network writer did not enter the serial queue")
}

async fn echo(socket: &mut TcpStream, expected: &[u8]) {
    let mut received = vec![0; expected.len()];
    timeout(DEADLINE, socket.read_exact(&mut received))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(received, expected);
}

async fn release(
    host: &Host,
    store: &Store,
    actor: &AuthenticatedActor,
    target: &Target,
    lease: Lease,
) {
    let released = call(
        host,
        store,
        actor,
        target,
        BuiltinAction::LeaseRelease,
        json!({"leaseId":lease.lease_id}),
        None,
    )
    .await;
    assert!(
        matches!(settled(store, actor, &released.operation_id).await.result, Some(ActionResult::Lease(lease)) if lease.state == LeaseState::Released)
    );
}

#[test]
fn listener_requires_an_explicit_peer_list_outside_loopback() {
    let lan = "0.0.0.0:7000".parse().unwrap();
    assert_eq!(
        peer_addresses(lan, vec![]).unwrap_err().code,
        "INVALID_ARGUMENT"
    );
    assert!(peer_addresses(lan, vec!["example.org".into()]).is_err());
    assert!(peer_addresses(lan, vec!["224.0.0.1".into()]).is_err());
    let allowed = peer_addresses(lan, vec!["::ffff:192.0.2.1".into(), "192.0.2.1".into()]).unwrap();
    assert_eq!(allowed, HashSet::from(["192.0.2.1".parse().unwrap()]));
}

#[tokio::test]
async fn serial_bridge_tcp_clients_share_rx_and_use_host_write_arbitration() {
    let profile = Profile::isolated("serial-bridge-");
    let mut server = HostServer::bind(profile.path()).await.unwrap();
    let auth = server.auth();
    let store = server.store();
    let host = Host::new(store.clone(), auth.clone()).await.unwrap();
    let device = Target {
        host_id: server.identity().host_id.clone(),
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
    let target = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    };
    let secret = read_user_control_credential(profile.path()).unwrap();
    let operator = auth
        .authenticate_user_control(&id("bridge-operator"), &secret)
        .unwrap();
    let listener = host.clone();
    let (stop_host, stopped) = oneshot::channel();
    let job = tokio::spawn(async move {
        server
            .serve_until(Arc::new(listener), async {
                let _ = stopped.await;
            })
            .await
    });
    let options = ConnectOptions::new(
        profile.path().to_path_buf(),
        id("bridge-local-client"),
        ClientKind::Cli,
    );
    let unprivileged = HostClient::connect(options.clone()).await.unwrap();
    assert!(matches!(
        unprivileged.request(RpcRequest::SerialBridge(SerialBridgeParams::Status { target: target.clone() })).await.unwrap(),
        RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"
    ));
    let mut control_options = options;
    control_options.user_control_credential = Some(secret);
    let control = HostClient::connect(control_options).await.unwrap();
    let local = auth
        .authenticate(&id("bridge-lease-owner"), None)
        .unwrap()
        .actor;
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: local.client_id().clone(),
            permissions: vec!["content.read".into(), "device.modify".into()],
            targets: vec![target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let status = || SerialBridgeParams::Status {
        target: target.clone(),
    };
    let SerialBridgeState::Listening { address, .. } = manage(
        &control,
        SerialBridgeParams::Start {
            target: target.clone(),
            address: "127.0.0.1:0".into(),
            allowed_peers: vec!["127.0.0.1".into()],
            allow_write: true,
        },
    )
    .await
    else {
        panic!("Expected listening address")
    };
    let mut first = TcpStream::connect(&address).await.unwrap();
    let mut second = TcpStream::connect(&address).await.unwrap();
    let selected_addr = first.local_addr().unwrap().to_string();
    let independent_addr = second.local_addr().unwrap().to_string();
    let (selected, other) = timeout(DEADLINE, async {
        loop {
            let SerialBridgeState::Listening { peers, .. } = manage(&control, status()).await
            else {
                panic!("Listener ended")
            };
            if peers.len() == 2 {
                let selected = peers
                    .iter()
                    .find(|peer| peer.address == selected_addr)
                    .unwrap();
                let other = peers
                    .iter()
                    .find(|peer| peer.address == independent_addr)
                    .unwrap();
                assert!(selected.can_write && other.can_write);
                assert_ne!(selected.actor_id, other.actor_id);
                break (selected.actor_id.clone(), other.actor_id.clone());
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();

    let lease = acquire(&host, &store, &local, &target).await;
    let queued = b"q\0\xff\r\n";
    first.write_all(queued).await.unwrap();
    let waiting = queued_peer_write(&host, &store, &operator, &local, &target, queued).await;
    assert_eq!(waiting.actor_id, selected);
    let leased = b"L\r\xff\0";
    let local_tx = call(
        &host,
        &store,
        &local,
        &target,
        BuiltinAction::SessionTx,
        json!({"bytesBase64":STANDARD.encode(leased),"writeWaitMs":"1000"}),
        Some(lease.lease_id.clone()),
    )
    .await;
    assert!(
        matches!(settled(&store, &local, &local_tx.operation_id).await.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Accepted)
    );
    echo(&mut first, leased).await;
    echo(&mut second, leased).await;
    assert_eq!(
        store.get(&operator, &waiting.operation_id).unwrap().state,
        OperationState::Queued
    );
    release(&host, &store, &local, &target, lease).await;
    echo(&mut first, queued).await;
    echo(&mut second, queued).await;

    let takeover = call(
        &host,
        &store,
        &operator,
        &target,
        BuiltinAction::SessionTakeover,
        json!({"actorId":selected,"reason":"user"}),
        None,
    )
    .await;
    let receipt = settled(&store, &operator, &takeover.operation_id).await;
    assert_eq!(receipt.state, OperationState::Succeeded, "{receipt:?}");
    let SerialBridgeState::Listening { peers, .. } = manage(&control, status()).await else {
        panic!("Listener ended after takeover")
    };
    assert!(
        peers
            .iter()
            .any(|peer| peer.actor_id == selected && !peer.can_write)
    );
    assert!(
        peers
            .iter()
            .any(|peer| peer.actor_id == other && peer.can_write)
    );
    first.write_all(b"not permitted").await.unwrap();
    second.write_all(b"B\0\xff").await.unwrap();
    echo(&mut first, b"B\0\xff").await;
    echo(&mut second, b"B\0\xff").await;
    assert!(
        timeout(Duration::from_millis(150), first.read_u8())
            .await
            .is_err()
    );

    let lease = acquire(&host, &store, &local, &target).await;
    let to_cancel = b"cancel on stop";
    second.write_all(to_cancel).await.unwrap();
    let waiting = queued_peer_write(&host, &store, &operator, &local, &target, to_cancel).await;
    assert_eq!(waiting.actor_id, other);
    assert_eq!(
        timeout(
            DEADLINE,
            manage(
                &control,
                SerialBridgeParams::Stop {
                    target: target.clone()
                }
            )
        )
        .await
        .unwrap(),
        SerialBridgeState::Stopped {}
    );
    let receipt = settled(&store, &operator, &waiting.operation_id).await;
    assert!(
        matches!(receipt.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Rejected && tx.accepted_ranges.is_empty() && tx.unknown_ranges.is_empty())
    );
    assert!(TcpStream::connect(address).await.is_err());
    assert_eq!(
        host.devices().snapshot(&target).await.unwrap().state,
        SessionState::Open
    );
    release(&host, &store, &local, &target, lease).await;
    let SerialBridgeState::Listening { address, .. } = manage(
        &control,
        SerialBridgeParams::Start {
            target: target.clone(),
            address: "[::1]:0".into(),
            allowed_peers: vec![],
            allow_write: false,
        },
    )
    .await
    else {
        panic!("Expected IPv6 loopback listener")
    };
    let mut viewer = TcpStream::connect(&address).await.unwrap();
    timeout(DEADLINE, async {
        loop {
            let SerialBridgeState::Listening { peers, .. } = manage(&control, status()).await
            else {
                panic!("IPv6 listener ended")
            };
            if let [viewer] = peers.as_slice() {
                assert!(!viewer.can_write);
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    viewer
        .write_all(b"must not become a TX intent")
        .await
        .unwrap();
    let visible_rx = b"IPv6\0\xff";
    let written = call(
        &host,
        &store,
        &local,
        &target,
        BuiltinAction::SessionTx,
        json!({"bytesBase64":STANDARD.encode(visible_rx),"writeWaitMs":"1000"}),
        None,
    )
    .await;
    assert!(
        matches!(settled(&store, &local, &written.operation_id).await.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Accepted)
    );
    echo(&mut viewer, visible_rx).await;
    let closed = call(
        &host,
        &store,
        &local,
        &target,
        BuiltinAction::SessionClose,
        json!({}),
        None,
    )
    .await;
    assert_eq!(
        settled(&store, &local, &closed.operation_id).await.state,
        OperationState::Succeeded
    );
    timeout(DEADLINE, async {
        while manage(&control, status()).await != (SerialBridgeState::Stopped {}) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(TcpStream::connect(address).await.is_err());
    println!(
        "Serial bridge: two TCP readers, own write actors, exclusive queue and takeover, zero bytes from queued write at stop, IPv6 read-only listener follows session closure"
    );
    stop_host.send(()).unwrap();
    timeout(DEADLINE, job).await.unwrap().unwrap().unwrap();
}

#[tokio::test]
async fn session_link_forwards_complete_rx_in_both_directions_and_owns_both_endpoints() {
    use crate::test_support::{Harness, until};

    let h = Harness::new().await;
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    let stream = h.open("bridge-stream").await;
    let messages = h.open("bridge-messages").await;
    let devices = h.host.devices();
    let serial = devices.session(&stream).unwrap();
    let broker = devices.session(&messages).unwrap();
    // The scripted backend records writes without echo. Inject message fragments at the ring.
    broker.snapshot.lock().unwrap().capabilities.semantics = TransportSemantics::Message;

    let link = |target: &Target, peer: &Target| SerialBridgeParams::Link {
        target: target.clone(),
        peer: peer.clone(),
    };
    let manage = |params| h.host.manage_serial_bridge(&operator, params);
    let status = |target: &Target| SerialBridgeParams::Status {
        target: target.clone(),
    };
    assert_eq!(
        h.host
            .manage_serial_bridge(&h.actor, link(&stream, &messages))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    assert_eq!(
        manage(link(&stream, &stream)).await.unwrap_err().code,
        "INVALID_ARGUMENT"
    );
    assert_eq!(
        manage(link(&stream, &messages))
            .await
            .unwrap()
            .serial_bridge,
        SerialBridgeState::Linked {
            peer: messages.clone(),
            stopping: false
        }
    );
    assert_eq!(
        manage(status(&messages)).await.unwrap().serial_bridge,
        SerialBridgeState::Linked {
            peer: stream.clone(),
            stopping: false
        }
    );
    assert_eq!(
        manage(link(&messages, &stream)).await.unwrap_err().code,
        "SERIAL_BRIDGE_ACTIVE"
    );

    let payload: Arc<[u8]> = vec![0xa5; 20_001].into();
    for (name, message) in [
        ("first", payload.clone()),
        ("empty", Arc::<[u8]>::from([])),
        ("second", payload.clone()),
    ] {
        broker
            .source
            .append_rx(
                devices.meta(&broker).unwrap(),
                message.clone(),
                Some(MessageFragment {
                    message_id: id(name),
                    fragment_offset: 0.into(),
                    message_length: (message.len() as u64).into(),
                    message_type: "binary".into(),
                }),
            )
            .unwrap();
    }
    until(|| h.write_count() >= 2).await;
    serial
        .source
        .append_rx(
            devices.meta(&serial).unwrap(),
            Arc::from([0, 255, 42]),
            None,
        )
        .unwrap();
    until(|| h.write_count() >= 3).await;
    assert_eq!(
        timeout(
            DEADLINE,
            manage(SerialBridgeParams::Stop {
                target: messages.clone()
            })
        )
        .await
        .unwrap()
        .unwrap()
        .serial_bridge,
        SerialBridgeState::Stopped {}
    );
    assert_eq!(
        manage(status(&stream)).await.unwrap().serial_bridge,
        SerialBridgeState::Stopped {}
    );
    {
        let writes = h.probe.writes.lock().unwrap();
        assert_eq!(writes.len(), 3);
        for (target, bytes, _) in &writes[..2] {
            assert_eq!(target, "bridge-stream");
            assert_eq!(bytes.as_slice(), payload.as_ref());
        }
        assert_eq!(writes[2].0, "bridge-messages");
        assert_eq!(writes[2].1, [0, 255, 42]);
    }

    manage(link(&messages, &stream)).await.unwrap();
    assert_eq!(
        h.action(&stream, "session.close", json!({})).await.state,
        OperationState::Succeeded
    );
    timeout(DEADLINE, async {
        while manage(status(&messages)).await.unwrap().serial_bridge
            != (SerialBridgeState::Stopped {})
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(manage(link(&messages, &stream)).await.is_err());
    assert_eq!(broker.snapshot().unwrap().state, SessionState::Open);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn session_link_distinguishes_normal_source_end_from_backend_failure_before_owner_exit() {
    use crate::test_support::Harness;

    for fault in [false, true] {
        let h = Harness::new().await;
        let operator = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let stream = h.open("stream-end").await;
        let messages = h.open("message-end").await;
        let devices = h.host.devices();
        let source = devices.session(&stream).unwrap();
        let other = devices.session(&messages).unwrap();
        other.snapshot.lock().unwrap().capabilities.semantics = TransportSemantics::Message;
        let link = Link::start(&h.host, &operator, &stream, &messages)
            .await
            .unwrap();
        // End Raw first. Keep both owners live so the termination branch cannot win the race.
        if fault {
            source
                .source
                .fail_backend(HostError::new("EPOCH_MISMATCH", "Device lost"))
                .unwrap();
        } else {
            source.source.close().unwrap();
        }
        let mut done = link.done.clone();
        timeout(DEADLINE, done.wait_for(Option::is_some))
            .await
            .unwrap()
            .unwrap();
        let status = done.borrow().clone().unwrap();
        if fault {
            assert_eq!(status.unwrap_err().code, "EPOCH_MISMATCH");
        } else {
            status.unwrap();
        }
        assert_eq!(other.snapshot().unwrap().state, SessionState::Open);
        assert_eq!(h.write_count(), 0);
        h.host.shutdown().await.unwrap();
    }
}

#[tokio::test]
async fn bridge_failure_is_reported_once_to_each_endpoint_even_after_an_unrelated_start() {
    let h = crate::test_support::Harness::new().await;
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    let stream = h.open("bridge-wire").await;
    let messages = h.open("bridge-messages").await;
    let other = h.open("bridge-other").await;
    let broker = h.host.devices().session(&messages).unwrap();
    broker.snapshot.lock().unwrap().capabilities.semantics = TransportSemantics::Message;
    let manage = |params| h.host.manage_serial_bridge(&operator, params);
    let status = |target: &Target| SerialBridgeParams::Status {
        target: target.clone(),
    };
    manage(SerialBridgeParams::Link {
        target: stream.clone(),
        peer: messages.clone(),
    })
    .await
    .unwrap();
    let mut done = h.host.inner.serial_bridges.0.lock().await.links[0]
        .done
        .clone();
    broker
        .source
        .fail_backend(HostError::new(
            "BACKEND_DISCONNECTED",
            "Broker disconnected",
        ))
        .unwrap();
    timeout(DEADLINE, done.wait_for(Option::is_some))
        .await
        .unwrap()
        .unwrap();
    let start = |target: &Target| SerialBridgeParams::Start {
        target: target.clone(),
        address: "127.0.0.1:0".into(),
        allowed_peers: vec![],
        allow_write: false,
    };
    manage(start(&other)).await.unwrap();
    let newer = Target {
        session_epoch: Some((stream.session_epoch.unwrap().get() + 1).into()),
        ..stream.clone()
    };
    assert_eq!(
        manage(status(&newer)).await.unwrap().serial_bridge,
        SerialBridgeState::Stopped {}
    );
    for target in [&messages, &stream] {
        assert_eq!(
            manage(status(target)).await.unwrap_err().code,
            "BACKEND_DISCONNECTED"
        );
        assert_eq!(
            manage(status(target)).await.unwrap().serial_bridge,
            SerialBridgeState::Stopped {}
        );
    }
    assert!(matches!(
        manage(start(&stream)).await.unwrap().serial_bridge,
        SerialBridgeState::Listening { .. }
    ));
    assert_eq!(h.write_count(), 0);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn bridge_failure_does_not_lock_the_tcp_listener_panel() {
    let h = crate::test_support::Harness::new().await;
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    let target = h.open("listener").await;
    let status = || SerialBridgeParams::Status {
        target: target.clone(),
    };
    let (stop, _) = watch::channel(false);
    let (_, done) = watch::channel(Some(Err(settlement_error())));
    h.host.inner.serial_bridges.0.lock().await.listeners.insert(
        target.id.clone(),
        Listener {
            target: target.clone(),
            address: "127.0.0.1:1".parse().unwrap(),
            allowed_peers: vec![],
            allow_write: false,
            peers: Arc::default(),
            stop,
            done,
        },
    );
    let manage = |params| h.host.manage_serial_bridge(&operator, params);
    assert_eq!(
        manage(status()).await.unwrap_err().code,
        "SERIAL_BRIDGE_SETTLEMENT"
    );
    assert_eq!(
        manage(status()).await.unwrap().serial_bridge,
        SerialBridgeState::Stopped {}
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn revoking_one_link_endpoint_fences_both_owners_before_queue_release() {
    let h = crate::test_support::Harness::new().await;
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    let stream = h.open("stream-owner").await;
    let message = h.open("message-owner").await;
    let [left, right] = h
        .auth
        .register_serial_link(&operator, stream.clone(), message.clone())
        .unwrap();
    let independent = h
        .auth
        .register_serial_bridge_peer(&operator, &stream, true)
        .unwrap();
    assert_ne!(left.id(), right.id());
    assert!(h.auth.require(&left, "device.modify", &message).is_err());
    assert!(h.auth.require(&right, "content.read", &stream).is_err());
    let revoke = |actor: &Id, target: &Target| {
        h.auth.revoke(
            &operator,
            RevokeParams {
                actor_id: actor.clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
            },
        )
    };
    assert!(revoke(left.id(), &message).is_err());
    assert!(can_write(&left) && can_write(&right));
    revoke(left.id(), &stream).unwrap();
    // No yield or async cancellation between revocation and the opposite owner's begin.
    for actor in [&left, &right] {
        assert_eq!(
            actor
                .serial_bridge()
                .unwrap()
                .begin_write::<()>(|| panic!("revoked write started"))
                .unwrap_err()
                .code,
            "PERMISSION_DENIED"
        );
    }
    assert!(can_write(&independent));
    h.auth.retire_serial_bridge_peer(&independent).unwrap();

    let devices = h.host.devices();
    let serial = devices.session(&stream).unwrap();
    let broker = devices.session(&message).unwrap();
    broker.snapshot.lock().unwrap().capabilities.semantics = TransportSemantics::Message;
    let a = acquire(&h.host, &h.store, &h.actor, &stream).await;
    let b = acquire(&h.host, &h.store, &h.actor, &message).await;
    h.host
        .manage_serial_bridge(
            &operator,
            SerialBridgeParams::Link {
                target: stream.clone(),
                peer: message.clone(),
            },
        )
        .await
        .unwrap();
    serial
        .source
        .append_rx(devices.meta(&serial).unwrap(), Arc::from([1]), None)
        .unwrap();
    broker
        .source
        .append_rx(
            devices.meta(&broker).unwrap(),
            Arc::from([2]),
            Some(MessageFragment {
                message_id: id("queued"),
                fragment_offset: 0.into(),
                message_length: 1.into(),
                message_type: "binary".into(),
            }),
        )
        .unwrap();
    let one = queued_peer_write(&h.host, &h.store, &operator, &h.actor, &stream, &[2]).await;
    let two = queued_peer_write(&h.host, &h.store, &operator, &h.actor, &message, &[1]).await;
    revoke(&two.actor_id, &message).unwrap();
    release(&h.host, &h.store, &h.actor, &stream, a).await;
    release(&h.host, &h.store, &h.actor, &message, b).await;
    for queued in [one, two] {
        let receipt = settled(&h.store, &operator, &queued.operation_id).await;
        assert!(
            matches!(&receipt.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Rejected && tx.accepted_ranges.is_empty() && tx.unknown_ranges.is_empty()),
            "{receipt:?}"
        );
    }
    assert_eq!(h.write_count(), 0);
    h.host.shutdown().await.unwrap();
}
