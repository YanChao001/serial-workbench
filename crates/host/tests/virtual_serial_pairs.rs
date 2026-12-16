use serde_json::json;
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::*;
use serial_workbench_host::{Host, auth::AuthenticatedActor, ipc::HostServer, storage::Store};
use serial_workbench_ipc::identity::new_request_id;
use std::{sync::Arc, time::Duration};
use tokio::sync::oneshot;

fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}

fn query(client: &HostClient, action: BuiltinAction, params: serde_json::Value) -> Query {
    let context = client.attachment();
    Query {
        protocol_version: context.protocol_version,
        host_id: context.host_id.clone(),
        instance_epoch: context.instance_epoch,
        actor_id: context.actor_id.clone(),
        request_id: new_request_id(),
        action_id: id(action.action_id()),
        target: Target {
            host_id: context.host_id.clone(),
            id: context.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            session_id: None,
            session_epoch: None,
        },
        params: serde_json::from_value(params).unwrap(),
        reveal_target: action.spec().reveal_target.clone(),
    }
}

fn call(client: &HostClient, query: Query) -> Call {
    Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id: query.request_id,
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        request_context: client.attachment().request_context.clone(),
        expected_revision: None,
        lease_id: None,
        execution_mode: None,
        workspace_startup: None,
    }
}

async fn list(client: &HostClient) -> VirtualSerialPairs {
    let reply = client
        .request(RpcRequest::Query(query(
            client,
            BuiltinAction::VirtualSerialPairList,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("pair list failed: {reply:?}")
    };
    let RpcResult::Query(QueryResult::VirtualSerialPairs(pairs)) = *result else {
        panic!("missing pair list")
    };
    pairs
}

async fn invoke(client: &HostClient, call: Call) -> Id {
    let reply = client.request(RpcRequest::Invoke(call)).await.unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("pair request failed: {reply:?}")
    };
    let RpcResult::Operation(result) = *result else {
        panic!("missing operation")
    };
    result.operation.operation_id
}

async fn terminal(store: &Store, actor: &AuthenticatedActor, operation_id: &Id) -> Operation {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let operation = store.get(actor, operation_id).unwrap();
            if operation.state.is_terminal() {
                return operation;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap()
}

#[cfg(unix)]
async fn verify_terminal_size(
    operator: &HostClient,
    guest: &HostClient,
    store: &Store,
    actor: &AuthenticatedActor,
    pair: &VirtualSerialPair,
) {
    use std::os::{fd::AsRawFd, unix::fs::OpenOptionsExt};

    let request = query(operator, BuiltinAction::DeviceRefresh, json!({}));
    let RpcReply::Success { result, .. } =
        operator.request(RpcRequest::Query(request)).await.unwrap()
    else {
        panic!("failed to refresh managed PTY devices");
    };
    let RpcResult::Query(QueryResult::Devices(list)) = *result else {
        panic!("missing device list");
    };
    assert!(!list.stale);
    let [local, peer] = pair.endpoints.each_ref().map(|path| {
        let descriptor = list
            .devices
            .iter()
            .find(|device| {
                &device.system_name == path
                    && device.fingerprint.transport == DeviceTransportKind::Pty
            })
            .expect("managed endpoint");
        Target {
            kind: ResourceKind::try_from("device").unwrap(),
            host_id: descriptor.host_id.clone(),
            id: descriptor.device_id.clone(),
            session_id: None,
            session_epoch: None,
        }
    });
    // Open both observers before the Host claims an exclusive handle.
    let [a, b] = pair.endpoints.each_ref().map(|path| {
        std::fs::File::options()
            .read(true)
            .custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK)
            .open(path)
            .unwrap()
    });
    let size = |file: &std::fs::File| {
        let mut size = libc::winsize {
            ws_row: 0,
            ws_col: 0,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        assert_eq!(
            unsafe { libc::ioctl(file.as_raw_fd(), libc::TIOCGWINSZ as _, &mut size) },
            0
        );
        TerminalSizeReceipt {
            cols: size.ws_col,
            rows: size.ws_row,
        }
    };
    let initial = [size(&a), size(&b)];
    let grant = async |targets: &[&Target]| {
        let params = json!({"clientId":guest.attachment().client_id,"permissions":["metadata.read","device.modify"],"targets":targets});
        let request = call(operator, query(operator, BuiltinAction::Authorize, params));
        let granted = terminal(store, actor, &invoke(operator, request).await).await;
        assert_eq!(granted.state, OperationState::Succeeded, "{granted:?}");
    };
    let run = async |target: &Target,
                     action: BuiltinAction,
                     params: serde_json::Value,
                     revision: Option<U64>| {
        let mut request = call(guest, query(guest, action, params));
        request.target = target.clone();
        request.expected_revision = revision;
        let result = match guest.request(RpcRequest::Invoke(request)).await.unwrap() {
            RpcReply::Failure { error, .. } => return Err(error),
            RpcReply::Success { result, .. } => result,
        };
        let RpcResult::Operation(accepted) = *result else {
            panic!("missing operation")
        };
        let done = terminal(store, actor, &accepted.operation.operation_id).await;
        if let Some(error) = done.error {
            return Err(error);
        }
        assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
        Ok(done.result)
    };
    let open = async |device: &Target| {
        let params = json!({"configuration": SerialConfiguration::default()});
        let Some(ActionResult::Opened(opened)) =
            run(device, BuiltinAction::DeviceOpen, params, None)
                .await
                .unwrap()
        else {
            panic!("missing PTY session");
        };
        let session = Target {
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id),
            session_epoch: Some(opened.session_epoch),
            ..device.clone()
        };
        (session, opened.revision)
    };
    grant(&[&local, &peer]).await;
    let (session, revision) = open(&local).await;
    let control = async |target: &Target, params: serde_json::Value| {
        run(
            target,
            BuiltinAction::SessionTerminalSize,
            params,
            Some(revision),
        )
        .await
    };
    let resize = json!({"kind":"resize","cols":103,"rows":38});
    assert_eq!(
        control(&session, resize.clone()).await.unwrap_err().code,
        "PERMISSION_DENIED"
    );
    let stale = Target {
        session_epoch: Some(session.session_epoch.unwrap().checked_next().unwrap()),
        ..session.clone()
    };
    // Grant both targets so that the Host has to check the session epoch itself.
    grant(&[&session, &stale]).await;
    assert_eq!(
        control(&stale, resize.clone()).await.unwrap_err().code,
        "EPOCH_MISMATCH"
    );
    assert_eq!(
        run(
            &session,
            BuiltinAction::SessionTerminalSize,
            resize.clone(),
            Some(revision.checked_next().unwrap()),
        )
        .await
        .unwrap_err()
        .code,
        "REVISION_CONFLICT"
    );
    assert_eq!(
        control(&session, json!({"kind":"probe"})).await.unwrap(),
        Some(ActionResult::TerminalSize(initial[1]))
    );
    assert_eq!([size(&a), size(&b)], initial);

    let expected = TerminalSizeReceipt {
        cols: 103,
        rows: 38,
    };
    assert_eq!(
        control(&session, resize).await.unwrap(),
        Some(ActionResult::TerminalSize(expected))
    );
    assert_eq!([size(&a), size(&b)], [initial[0], expected]);
    let (other, _) = open(&peer).await;
    grant(&[&other]).await;
    assert_eq!(
        control(&session, json!({"kind":"resize","cols":85,"rows":25}))
            .await
            .unwrap_err()
            .code,
        "DEVICE_BUSY"
    );
    assert_eq!([size(&a), size(&b)], [initial[0], expected]);
    for target in [&other, &session] {
        run(target, BuiltinAction::SessionClose, json!({}), None)
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn native_pair_management_requires_the_local_operator_and_returns_actual_terminal_state() {
    let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let mut server = HostServer::bind(profile.path()).await.unwrap();
    let store = server.store();
    let auth = server.auth();
    let credential = read_user_control_credential(profile.path()).unwrap();
    let actor = auth
        .authenticate_user_control(&id("operator"), &credential)
        .unwrap();
    let host = Host::new(store.clone(), auth).await.unwrap();
    let (stop, done) = oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = done.await;
            })
            .await
    });
    let guest = HostClient::connect(ConnectOptions::new(
        profile.path().into(),
        id("guest"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let denied = guest
        .request(RpcRequest::Invoke(call(
            &guest,
            query(&guest, BuiltinAction::VirtualSerialPairCreate, json!({})),
        )))
        .await
        .unwrap();
    let RpcReply::Failure { error, .. } = denied else {
        panic!("a regular attachment submitted a pair: {denied:?}")
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert_eq!(error.operation_id, None);

    let mut options = ConnectOptions::new(profile.path().into(), id("operator"), ClientKind::Cli);
    options.user_control_credential = Some(credential);
    let operator = HostClient::connect(options).await.unwrap();
    let before = list(&operator).await;
    assert_eq!(before.can_create_pty, cfg!(unix));
    assert!(before.pairs.is_empty());
    let request = call(
        &operator,
        query(&operator, BuiltinAction::VirtualSerialPairCreate, json!({})),
    );
    let operation_id = invoke(&operator, request.clone()).await;
    let result = terminal(&store, &actor, &operation_id).await;
    if before.can_create_pty {
        let Some(ActionResult::VirtualSerialPair(pair)) = result.result else {
            panic!("pair create did not complete: {result:?}")
        };
        assert_eq!(result.state, OperationState::Succeeded);
        assert!(pair.active);
        assert_ne!(pair.endpoints[0], pair.endpoints[1]);
        assert_eq!(invoke(&operator, request).await, operation_id);
        assert_eq!(list(&operator).await.pairs, std::slice::from_ref(&pair));
        #[cfg(unix)]
        verify_terminal_size(&operator, &guest, &store, &actor, &pair).await;
        let release = invoke(
            &operator,
            call(
                &operator,
                query(
                    &operator,
                    BuiltinAction::VirtualSerialPairRelease,
                    json!({"pairId":pair.pair_id}),
                ),
            ),
        )
        .await;
        let released = terminal(&store, &actor, &release).await;
        assert_eq!(released.state, OperationState::Succeeded);
        assert_eq!(
            released.result,
            Some(ActionResult::VirtualSerialPair(VirtualSerialPair {
                active: false,
                ..pair
            }))
        );
        assert!(list(&operator).await.pairs.is_empty());
    } else {
        assert_eq!(result.state, OperationState::Failed);
        assert_eq!(result.error.unwrap().code, "UNSUPPORTED_CAPABILITY");
        assert!(list(&operator).await.pairs.is_empty());
    }
    drop(guest);
    drop(operator);
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();
}
