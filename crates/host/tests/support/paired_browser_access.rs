use super::*;

pub(super) const CLIENT: &str = "controlled-mcp";

pub(super) async fn counters(f: &Fixture, target: &Target, accepted: u64) -> serde_json::Value {
    let QueryResult::SessionMetrics(m) = f.read(target, "session.metrics").await else {
        panic!("Expected session metrics");
    };
    assert_eq!(m.instance_epoch, f.client.attachment().instance_epoch);
    assert_eq!(m.session_id, target.id);
    assert_eq!(Some(m.session_epoch), target.session_epoch);
    assert_eq!(m.rx_bytes.get(), 29); // monitor-only\r\n + control-ready\r\n
    assert_eq!(m.tx_accepted_bytes.get(), accepted);
    assert_eq!(m.tx_unknown_bytes.get(), 0);
    json!({
        "rxBytes": m.rx_bytes.get(),
        "txAcceptedBytes": m.tx_accepted_bytes.get(),
        "txUnknownBytes": m.tx_unknown_bytes.get()
    })
}

async fn set_read_only(f: &Fixture, target: &Target, read_only: bool) -> SessionSnapshot {
    let before = snapshot(f, target).await;
    assert_ne!(before.read_only, read_only);
    let change = f
        .invoke(
            target,
            "session.setReadOnly",
            json!({"readOnly": read_only}),
            Some(before.revision),
        )
        .await;
    assert_eq!(change.state, OperationState::Succeeded);
    let Some(ActionResult::Session(after)) = change.result else {
        panic!("Missing read-only change receipt");
    };
    assert!(after.revision > before.revision);
    assert_eq!(after.read_only, read_only);
    assert_eq!(after, snapshot(f, target).await);
    after
}

fn tx(bytes: &[u8]) -> serde_json::Value {
    json!({"bytesBase64":STANDARD.encode(bytes), "writeWaitMs":"1000"})
}

async fn approve(operator: &HostClient, target: &Target, device: &Id) {
    let pending = ipc::wait_takeover(operator, true).await.unwrap();
    assert_eq!(&pending.target, target);
    assert_eq!(&pending.device_id, device);
    assert_eq!(pending.client_id, id(CLIENT));
    let request = RpcRequest::BrowserTakeover(BrowserTakeoverParams::Decide {
        takeover_id: pending.takeover_id,
        approve: true,
    });
    let RpcResult::Operation(accepted) = ipc::success(operator.request(request).await.unwrap())
    else {
        panic!("Missing takeover admission");
    };
    let result = ipc::wait_operation(operator, &accepted.operation.operation_id).await;
    assert_eq!(&result.target, target);
    assert_eq!(result.state, OperationState::Succeeded);
    assert!(matches!(result.result, Some(ActionResult::Takeover(_))));
}

pub(super) async fn exercise(
    f: &Fixture,
    target: &Target,
    peer: &PeerInput,
    probe: &Probe,
    operator: &HostClient,
    stages: &mut Lines<BufReader<ChildStdout>>,
) -> serde_json::Value {
    // 客户端只使用本次临时 Host 的 IPC 角色，授权范围限定在当前会话。
    let mcp = HostClient::connect(ConnectOptions::new(
        f._dir.path().to_path_buf(),
        id(CLIENT),
        ClientKind::Mcp,
    ))
    .await
    .unwrap();
    f.auth
        .authorize(
            &f.operator,
            AuthorizeParams {
                client_id: id(CLIENT),
                permissions: vec!["device.modify".into(), "content.read".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();

    stage(stages, "draft-ready").await;
    let locked = set_read_only(f, target, true).await;
    let blocked = ipc::invoke(&mcp, "session.tx", target.clone(), tx(b"LOCKED")).await;
    let Some(ActionResult::Tx(rejected)) = blocked.result else {
        panic!("Expected rejected TX receipt");
    };
    assert_eq!(rejected.outcome, TxOutcome::Rejected);
    assert!(rejected.accepted_ranges.is_empty());
    assert_eq!(rejected.backend_error.unwrap().code, "READ_ONLY");
    peer.try_send(Some(b"monitor-only\r\n")).unwrap();
    stage(stages, "monitor-visible").await;
    assert!(probe.writes.lock().unwrap().is_empty());

    let writable = set_read_only(f, target, false).await;
    stage(stages, "browser-written").await;
    let written = ipc::invoke(&mcp, "session.tx", target.clone(), tx(b"MCP")).await;
    assert_eq!(written.state, OperationState::Succeeded);
    assert_eq!(written.actor_id, mcp.attachment().actor_id);
    assert!(
        matches!(written.result, Some(ActionResult::Tx(receipt)) if receipt.outcome == TxOutcome::Accepted)
    );
    peer.try_send(Some(b"control-ready\r\n")).unwrap();
    stage(stages, "takeover-requested").await;
    approve(operator, target, &writable.device_id).await;
    stage(stages, "takeover-visible").await;

    // 接管只收回所选客户端的写权。读权限和原会话继续有效。
    let denied = ipc::invoke_request(&mcp, "session.tx", target.clone(), tx(b"DENIED"));
    assert!(matches!(mcp.request(denied).await.unwrap(),
        RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
    let read = ipc::query(mcp.attachment(), target.clone(), "session.get", json!({}));
    let RpcResult::Query(QueryResult::Session(observed)) =
        ipc::success(mcp.request(RpcRequest::Query(read)).await.unwrap())
    else {
        panic!("Selected client lost its session read permission");
    };
    assert_eq!(observed, snapshot(f, target).await);
    let before_revoke = counters(f, target, 6).await; // WEB + MCP
    let revoke = RpcRequest::BrowserAccess(BrowserAccessParams::Revoke {
        expected_revision: None,
    });
    assert!(matches!(
        ipc::success(operator.request(revoke).await.unwrap()),
        RpcResult::BrowserAccess(BrowserAccessResult {
            browser_access: BrowserAccessState::Disabled { .. }
        })
    ));
    stage(stages, "browser-revoked").await;
    let retained = f.invoke(target, "session.tx", tx(b"CLI"), None).await;
    assert_eq!(retained.state, OperationState::Succeeded);
    assert_eq!(retained.actor_id, f.client.attachment().actor_id);
    let current = snapshot(f, target).await;
    assert_eq!(current.state, SessionState::Open);
    assert!(!current.read_only);
    json!({
        "epoch": target.session_epoch,
        "beforeBrowserRevoke": before_revoke,
        "readOnlyRevision": locked.revision, "writableRevision": writable.revision,
        "readOnlyTx": rejected.outcome, "takeoverDeniedWrite": true, "retainedRead":true,
        "browserRevoked": true, "cliRoleTx":retained.state, "sameSessionOpen":true
    })
}
