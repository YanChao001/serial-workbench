//! 受控字节对端只响应测试程序发出的查询。插件运行时没有写权限。
use super::*;
use crate::{
    lan_route::open_virtual_echo,
    xmodem::{Peer, cursor},
};
use futures_util::FutureExt;
use local_example::{denied, wait_for_rx};

const PACKAGE: &str = "swb.market.scpi-identity";
const ACTION: &str = "swb.market.scpi-identity.inspect";
const QUERY: &[u8] = b"*IDN?\r\n";
const PREFIX: &[u8] = b"ACME,DMM,SN-";
const SUFFIX: &[u8] = b"007,V2\r\n";

async fn exercise(fixture: &Fixture, peer: &Peer) {
    let digest =
        install_local_example(fixture, PACKAGE, "reference-scpi-identity", "main.mjs").await;
    visibility(fixture, &fixture.client, false).await;
    let session = open_virtual_echo(&fixture.host, fixture.target.host_id.clone()).await;
    target_access(fixture, &fixture.client, &session, "content.read", true).await;
    target_access(fixture, &fixture.client, &session, "device.modify", true).await;
    let sent = fixture
        .invoke(
            &fixture.client,
            fixture.call(
                &fixture.client,
                &session,
                "session.tx",
                json!({"bytesBase64":STANDARD.encode(QUERY),"writeWaitMs":"1000"}),
            ),
        )
        .await;
    let sent = fixture.wait(&fixture.client, &sent.operation_id).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    assert_eq!(peer.received(0).await, QUERY);
    target_access(fixture, &fixture.client, &session, "device.modify", false).await;

    let raw = fixture.client.connect_raw().await.unwrap();
    peer.send(PREFIX);
    let prefix = wait_for_rx(fixture, &raw, &session, PREFIX.len()).await;
    let tx=prefix.events.iter().find(|event|matches!(&event.payload,RawPayload::Tx(receipt) if receipt.operation_id==sent.operation_id && receipt.outcome==TxOutcome::Accepted)).unwrap();
    let params =
        json!({"startEventSeq":tx.event_seq,"configurationRevision":tx.configuration_revision});
    let incomplete =
        local_action(fixture, &session, PACKAGE, &digest, ACTION, params.clone()).await;
    assert_eq!(
        fixture
            .result_on_raw(&fixture.client, &raw, &incomplete)
            .await,
        json!({"outcome":"unavailable"})
    );

    peer.send(SUFFIX);
    let complete = wait_for_rx(fixture, &raw, &session, PREFIX.len() + SUFFIX.len()).await;
    let report = local_action(fixture, &session, PACKAGE, &digest, ACTION, params.clone()).await;
    assert_eq!(
        fixture.result_on_raw(&fixture.client, &raw, &report).await,
        json!({
            "outcome":"identified","manufacturer":"ACME","model":"DMM",
            "serialNumber":"SN-007","firmware":"V2",
            "firstRxSeq":prefix.events.last().unwrap().event_seq,
            "lastRxSeq":complete.events.last().unwrap().event_seq,
        })
    );
    assert_eq!(
        cursor(fixture, &raw, &session).await,
        complete.next_event_seq
    );
    target_access(fixture, &fixture.client, &session, "content.read", false).await;
    denied(fixture, &session, ACTION, params).await;
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 1);
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT and the compiled SCPI identity example"]
async fn host_scpi_identity_reads_only_confirmed_exchange() {
    let peer = Peer::new();
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        support::scripted_opener(peer.probe.clone(), Arc::new(support::ManualClock(0.into()))),
    )
    .await;
    let result = std::panic::AssertUnwindSafe(exercise(&fixture, &peer))
        .catch_unwind()
        .await;
    fixture.finish().await;
    if let Err(error) = result {
        std::panic::resume_unwind(error);
    }
}
