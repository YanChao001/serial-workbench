use super::*;
use crate::lan_route::{enable, manage, open_virtual_echo, paired_mcp, stop};
use serial_workbench_client::RawConnection;
use serial_workbench_host::lan::LanShareAccess;
use support::node_host_actions::Fixture;

const REPEAT: &str = "swb.builtin.automation.repeat";
const SAMPLE: &str = "AAFB";

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT for the signed bundled automation"]
async fn native_node_dynamic_lan_repeat_remains_on_the_owner_while_caller_is_disconnected() {
    let owner =
        Arc::new(Fixture::connected_with_bundled_packages(vec!["content.read".into()]).await);
    let checked = owner.clone();
    let outcome = tokio::spawn(async move { repeat_while_disconnected(&checked).await }).await;
    let owner = Arc::try_unwrap(owner).unwrap_or_else(|_| panic!("Retained the owner Host"));
    owner.finish().await;
    outcome.expect("Signed LAN repeat send");
}

async fn repeat_while_disconnected(owner: &Fixture) {
    let session = open_virtual_echo(&owner.host, owner.target.host_id.clone()).await;
    let authorizing = owner
        .invoke(
            &owner.user,
            owner.call(
                &owner.user,
                &owner.target,
                "auth.authorize",
                json!({
                    "clientId":owner.client.attachment().client_id,
                    "permissions":["content.read"],
                    "targets":[session],
                }),
            ),
        )
        .await;
    let authorized = owner.wait(&owner.user, &authorizing.operation_id).await;
    assert_eq!(
        authorized.state,
        OperationState::Succeeded,
        "{authorized:?}"
    );

    let caller = support::Profile::isolated("lan-repeat-caller-");
    let (remote, caller_task, address) = paired_mcp(
        &owner.user,
        caller.path(),
        &session,
        LanShareAccess::Operate,
    )
    .await;
    let call = owner.call(
        &remote,
        &session,
        REPEAT,
        json!({
            "sendBase64": SAMPLE, "periodMs": 750, "count": 3, "startDelayMs": 3000,
        }),
    );
    let accepted = owner.invoke(&remote, call.clone()).await;
    assert_eq!(accepted.execution_host_id, session.host_id);
    assert_eq!(accepted.target, session);
    assert_eq!(accepted.owner.kind, OwnerKind::Plugin);
    assert_eq!(accepted.owner.id.as_str(), "swb.builtin.automation");
    assert_eq!(accepted.execution_mode, ExecutionMode::Independent);

    let disabled = manage(&owner.user, LanAccessParams::Disable {}).await;
    assert!(matches!(disabled.listener, LanListenerState::Disabled {}));
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();
    let raw = owner.client.connect_raw().await.unwrap();
    let initial = owner_raw(owner, &raw, &session).await;
    assert!(
        initial
            .events
            .iter()
            .all(|event| !matches!(event.payload, RawPayload::Tx(_)))
    );

    let evidence = timeout(Duration::from_secs(15), async {
        loop {
            let page = owner_raw(owner, &raw, &session).await;
            let sent = page
                .events
                .iter()
                .filter(|event| matches!(event.payload, RawPayload::Tx(_)))
                .count();
            let received = page
                .events
                .iter()
                .filter_map(|event| match &event.payload {
                    RawPayload::Rx(rx) => Some(STANDARD.decode(rx.bytes_base64.as_str()).unwrap()),
                    _ => None,
                })
                .flatten()
                .collect::<Vec<_>>();
            if sent >= 3 && received.len() >= 9 {
                assert_eq!(received, [0, 1, b'A'].repeat(3));
                break page;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .expect("Owner keeps scheduling while the LAN listener is down");
    let receipts: Vec<_> = evidence
        .events
        .iter()
        .filter_map(|event| match &event.payload {
            RawPayload::Tx(tx) => {
                assert_eq!(event.host_id, session.host_id);
                assert_eq!(event.session_epoch, session.session_epoch.unwrap());
                assert_eq!(tx.outcome, TxOutcome::Accepted);
                assert_eq!(tx.bytes_base64.as_str(), SAMPLE);
                Some(tx.operation_id.as_str())
            }
            _ => None,
        })
        .collect();
    assert_eq!(receipts.len(), 3);

    assert_eq!(enable(&owner.user, &address).await, address);
    let reconnected = remote.reconnect().await.unwrap();
    let finished = owner.wait(&reconnected, &accepted.operation_id).await;
    assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
    assert_eq!(finished.operation_id, accepted.operation_id);
    assert_eq!(finished.actor_id, accepted.actor_id);
    let output = owner.result(&reconnected, &finished).await;
    assert_eq!(output["outcome"], "completed");
    assert_eq!(output["completed"], 3);
    let attempted = output["attempted"].as_array().unwrap();
    assert_eq!(
        attempted
            .iter()
            .map(|attempt| attempt["operationId"].as_str().unwrap())
            .collect::<Vec<_>>(),
        receipts
    );
    assert_eq!(owner.invoke(&reconnected, call).await, finished);
    eprintln!(
        "lan_automation owner_host={} operation={} routed_bytes=9 repetitions=3 owner_listener_disabled=true",
        finished.execution_host_id, finished.operation_id
    );
    drop(reconnected);
    drop(remote);
    stop(caller_task).await;
}

async fn owner_raw(owner: &Fixture, raw: &RawConnection, session: &Target) -> StreamReadResult {
    let request = owner.query_call(
        &owner.client,
        session,
        "stream.read",
        json!({
            "sessionId": session.session_id, "sessionEpoch": session.session_epoch,
            "startEventSeq":"1", "maxEvents":"100", "maxBytes":"65536",
        }),
    );
    let RpcResult::Query(QueryResult::StreamRead(page)) =
        success(raw.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("Expected owner Raw stream");
    };
    assert!(!page.has_more);
    page
}
