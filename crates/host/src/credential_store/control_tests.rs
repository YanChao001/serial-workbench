use super::fixtures::{TestCredential, assert_missing};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::*;
use zeroize::Zeroizing;

fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}

#[tokio::test]
#[cfg_attr(
    not(windows),
    ignore = "requires an isolated platform credential store"
)]
async fn native_system_credential_control_saves_and_sends() {
    #[cfg(target_os = "macos")]
    assert_eq!(
        std::env::var("SWB_TEST_ISOLATED_KEYCHAIN").as_deref(),
        Ok("1")
    );
    #[cfg(target_os = "linux")]
    assert_eq!(
        std::env::var("SWB_TEST_ISOLATED_SECRET_SERVICE").as_deref(),
        Ok("1")
    );
    use crate::{
        Host,
        ipc::HostServer,
        test_support::{ManualClock, Probe, Profile, scripted_opener},
    };
    use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
    use std::sync::{Arc, atomic::AtomicU64};

    let profile = Profile::isolated("credential-control-rpc-");
    let mut server = HostServer::bind(profile.path()).await.unwrap();
    let store = server.store();
    let auth = server.auth();
    let host_id = server.identity().host_id.clone();
    let native_token = read_user_control_credential(profile.path()).unwrap();
    let operator_id = id("credential-control-rpc-user");
    let client_id = id("credential-control-rpc-window");
    let operator = auth
        .authenticate_user_control(&operator_id, &native_token)
        .unwrap();
    let clock = Arc::new(ManualClock(AtomicU64::new(0)));
    let probe = Arc::new(Probe::default());
    let host = Host::with_runtime(
        store.clone(),
        auth.clone(),
        clock.clone(),
        scripted_opener(probe.clone(), clock),
    )
    .await
    .unwrap();
    let opened = host
        .devices()
        .open(
            &Target {
                host_id: host_id.clone(),
                kind: ResourceKind::try_from("device").unwrap(),
                id: id("credential-rpc-port"),
                session_id: None,
                session_epoch: None,
            },
            OpenParams {
                configuration: SerialConfiguration::default(),
                binding: None,
                transport_params: None,
            },
        )
        .await
        .unwrap();
    let target = Target {
        host_id: host_id.clone(),
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
    };
    let state = host.devices().session(&target).unwrap().snapshot().unwrap();
    let (stop, stopping) = tokio::sync::oneshot::channel();
    let _serve = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopping.await;
            })
            .await
    });
    let client = HostClient::connect(ConnectOptions::new(
        profile.path().to_path_buf(),
        client_id.clone(),
        ClientKind::Desktop,
    ))
    .await
    .unwrap();
    let mut options = ConnectOptions::new(
        profile.path().to_path_buf(),
        operator_id,
        ClientKind::Desktop,
    );
    options.user_control_credential = Some(native_token);
    let control = HostClient::connect(options).await.unwrap();
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: client_id.clone(),
            permissions: vec!["device.modify".into(), "content.read".into()],
            targets: vec![target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let attachment = client.attachment();
    let name = id(&format!("rpc-fixture-{}", uuid::Uuid::new_v4()));
    let _fixture = TestCredential(WorkspaceCredentialReference {
        host_id: host_id.clone(),
        reference_id: name.clone(),
        slot: name.clone(),
    });
    let sample = Zeroizing::new([0x00_u8, 0xff, 0xd3, 0x86]);
    let save = |host_id: Id, instance_epoch: U64, hex: &str| {
        RpcRequest::SaveLocalCredential(LocalCredentialSaveRequest {
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            host_id,
            instance_epoch,
            name: name.clone(),
            hex: hex.into(),
        })
    };
    let save_local = || save(host_id.clone(), attachment.instance_epoch, "00 FF D3 86");
    assert!(!format!("{:?}", save_local()).contains("00 FF D3 86"));
    let refused = [
        (
            client.request(save_local()).await.unwrap(),
            "PERMISSION_DENIED",
        ),
        (
            control
                .request(save(
                    id("wrong-host"),
                    attachment.instance_epoch,
                    "00 FF D3 86",
                ))
                .await
                .unwrap(),
            "HOST_ID_MISMATCH",
        ),
        (
            control
                .request(save(host_id.clone(), U64::from(0), "00 FF D3 86"))
                .await
                .unwrap(),
            "EPOCH_MISMATCH",
        ),
    ];
    for (reply, expected) in refused {
        assert!(matches!(reply, RpcReply::Failure { error, .. } if error.code == expected));
    }
    assert_missing(host_id.clone(), name.clone()).await;
    let reference = match control.request(save_local()).await.unwrap() {
        RpcReply::Success { result, .. } => match *result {
            RpcResult::CredentialSaved(saved) => saved.credential,
            _ => panic!("expected a credential reference"),
        },
        _ => panic!("local credential save was rejected"),
    };
    assert_eq!(reference.host_id, host_id);
    assert_eq!(reference.reference_id, name);
    assert!(matches!(
        control.request(save_local()).await.unwrap(),
        RpcReply::Success { result, .. }
            if matches!(result.as_ref(), RpcResult::CredentialSaved(saved) if saved.credential == reference)
    ));
    assert!(matches!(
        control
            .request(save(host_id.clone(), attachment.instance_epoch, "FF"))
            .await
            .unwrap(),
        RpcReply::Failure { error, .. } if error.code == "REQUEST_CONFLICT"
    ));
    let action = BuiltinAction::SessionTxCredential.spec();
    let call = Call {
        protocol_version: attachment.protocol_version,
        host_id,
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_context: attachment.request_context.clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: action.action_id.clone(),
        target: target.clone(),
        params: serde_json::from_value(serde_json::json!({ "credentialRef": reference, "configurationRevision": state.configuration_revision, "writeWaitMs": "100" })).unwrap(),
        reveal_target: action.reveal_target.clone(),
        expected_revision: Some(state.revision),
        lease_id: None,
        execution_mode: Some(ExecutionMode::Independent),
        workspace_startup: None,
    };
    let request = RpcRequest::SendConfirmedCredential(ConfirmedCredentialSend {
        client_id,
        call: Box::new(call.clone()),
    });
    for reply in [
        client.request(request.clone()).await.unwrap(),
        client.request(RpcRequest::Invoke(call)).await.unwrap(),
    ] {
        assert!(
            matches!(reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
        );
    }
    assert!(probe.writes.lock().unwrap().is_empty());
    let RpcReply::Success { result, .. } = control.request(request).await.unwrap() else {
        panic!("confirmed Control request was rejected");
    };
    let RpcResult::Operation(operation) = *result else {
        panic!("expected a credential operation");
    };
    assert_eq!(operation.operation.actor_id, attachment.actor_id);
    let terminal = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let (current, _) = store
                .retained_operation(&operation.operation.operation_id)
                .unwrap();
            if current.state.is_terminal() {
                break current;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let Some(ActionResult::CredentialTx(receipt)) = terminal.result else {
        panic!("expected a credential write receipt");
    };
    assert_eq!(receipt.outcome, TxOutcome::Accepted);
    {
        let writes = probe.writes.lock().unwrap();
        assert_eq!(writes.len(), 1);
        assert!(writes[0].1 == sample.as_slice());
    }
    let raw = client.connect_raw().await.unwrap();
    let action = BuiltinAction::StreamRead.spec();
    let query = Query {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: action.action_id.clone(),
        params: serde_json::from_value(serde_json::json!({
            "sessionId": target.session_id,
            "sessionEpoch": target.session_epoch,
            "startEventSeq": "1",
            "maxEvents": "100",
            "maxBytes": "65536",
        }))
        .unwrap(),
        target,
        reveal_target: action.reveal_target.clone(),
    };
    let RpcReply::Success { result, .. } = raw.request(RpcRequest::Query(query)).await.unwrap()
    else {
        panic!("credential Raw observer did not receive a stream page");
    };
    let RpcResult::Query(QueryResult::StreamRead(page)) = *result else {
        panic!("expected a Raw stream page");
    };
    let range = DirectionalRange {
        direction: Direction::Tx,
        start: receipt.source_range.start,
        end: receipt.source_range.end,
    };
    assert!(page.events.iter().any(|event| matches!(
        &event.payload,
        RawPayload::Gap(gap) if gap.reason == SourceGapReason::Redacted
            && gap.missing_byte_range.as_ref() == Some(&range)
    )));
    let raw_json = serde_json::to_string(&page).unwrap();
    assert!(!raw_json.contains(&STANDARD.encode(sample.as_slice())));
    assert!(!raw_json.contains("00 FF D3 86"));
    drop(raw);
    stop.send(()).unwrap();
    _serve.await.unwrap().unwrap();
    println!(
        "local_credential_control verified=true exact_native_write=true stale_and_foreign_refused=true redacted_receipt=true"
    );
}
