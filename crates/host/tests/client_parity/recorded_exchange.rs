//! 受控字节对端只响应测试程序发出的查询。插件运行时没有写权限。
use super::*;
use crate::{
    lan_route::open_virtual_echo,
    xmodem::{Peer, cursor},
};
use futures_util::FutureExt;
use local_example::{denied, wait_for_rx};

pub(super) struct RecordedExchange {
    pub package: &'static str,
    pub action: &'static str,
    pub example: &'static str,
    pub query: &'static [u8],
    pub prefix: &'static [u8],
    pub suffix: &'static [u8],
    pub expected: fn(U64, U64) -> Value,
}

impl RecordedExchange {
    pub(super) async fn verify(self) {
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
        let result = std::panic::AssertUnwindSafe(self.exercise(&fixture, &peer))
            .catch_unwind()
            .await;
        fixture.finish().await;
        if let Err(error) = result {
            std::panic::resume_unwind(error);
        }
    }

    async fn exercise(&self, fixture: &Fixture, peer: &Peer) {
        let action = format!("{}.{}", self.package, self.action);
        let digest = install_local_example(fixture, self.package, self.example, "main.mjs").await;
        visibility(fixture, &fixture.client, false).await;
        let session = open_virtual_echo(&fixture.host, fixture.target.host_id.clone()).await;
        denied(
            fixture,
            &session,
            &action,
            json!({"startEventSeq":"1","configurationRevision":"1"}),
        )
        .await;
        target_access(fixture, &fixture.client, &session, "content.read", true).await;
        target_access(fixture, &fixture.client, &session, "device.modify", true).await;
        let sent = fixture
            .invoke(
                &fixture.client,
                fixture.call(
                    &fixture.client,
                    &session,
                    "session.tx",
                    json!({"bytesBase64":STANDARD.encode(self.query),"writeWaitMs":"1000"}),
                ),
            )
            .await;
        let sent = fixture.wait(&fixture.client, &sent.operation_id).await;
        assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
        assert_eq!(peer.received(0).await, self.query);
        target_access(fixture, &fixture.client, &session, "device.modify", false).await;

        let raw = fixture.client.connect_raw().await.unwrap();
        peer.send(self.prefix);
        let prefix = wait_for_rx(fixture, &raw, &session, self.prefix.len()).await;
        let tx = prefix
            .events
            .iter()
            .find(|event| {
                matches!(&event.payload, RawPayload::Tx(receipt)
            if receipt.operation_id == sent.operation_id && receipt.outcome == TxOutcome::Accepted)
            })
            .unwrap();
        let params =
            json!({"startEventSeq":tx.event_seq,"configurationRevision":tx.configuration_revision});
        let incomplete = local_action(
            fixture,
            &session,
            self.package,
            &digest,
            &action,
            params.clone(),
        )
        .await;
        assert_eq!(
            fixture
                .result_on_raw(&fixture.client, &raw, &incomplete)
                .await,
            json!({"outcome":"unavailable"})
        );

        peer.send(self.suffix);
        let complete = wait_for_rx(
            fixture,
            &raw,
            &session,
            self.prefix.len() + self.suffix.len(),
        )
        .await;
        let report = local_action(
            fixture,
            &session,
            self.package,
            &digest,
            &action,
            params.clone(),
        )
        .await;
        let first = prefix.events.last().unwrap().event_seq;
        let last = complete.events.last().unwrap().event_seq;
        assert!(first < last);
        assert_eq!(
            fixture.result_on_raw(&fixture.client, &raw, &report).await,
            (self.expected)(first, last)
        );
        assert_eq!(
            cursor(fixture, &raw, &session).await,
            complete.next_event_seq
        );
        target_access(fixture, &fixture.client, &session, "content.read", false).await;
        denied(fixture, &session, &action, params).await;
        assert_eq!(peer.probe.writes.lock().unwrap().len(), 1);
    }
}
