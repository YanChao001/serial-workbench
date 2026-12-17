//! HTTP 推送只使用脚本创建的环回接收端及 Virtual Echo 的合成数据。
use super::*;
use crate::lan_route::open_virtual_echo;

const PACKAGE: &str = "swb.market.http-push";
const PREVIEW: &str = "swb.market.http-push.preview";
const POST: &str = "swb.market.http-push.post";
const PAYLOAD: &[u8] = b"SWB-HTTP-test";

async fn denied(fixture: &Fixture, target: &Target, action: &str, params: Value) {
    let call = fixture.call(&fixture.client, target, action, params);
    let reply = fixture
        .client
        .request(RpcRequest::Invoke(call))
        .await
        .unwrap();
    assert!(
        matches!(&reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
        "{reply:?}"
    );
}

async fn exercise(fixture: &Fixture, url: String) {
    let digest = install_local_example(fixture, PACKAGE, "reference-http-push", "main.mjs").await;
    // 安装包读取只在建会话前需要，后续单独核对会话授权。
    visibility(fixture, &fixture.client, false).await;
    let session = open_virtual_echo(&fixture.host, fixture.target.host_id.clone()).await;
    let params = json!({"url":url,"startEventSeq":"1"});
    denied(fixture, &session, PREVIEW, params.clone()).await;
    target_access(fixture, &fixture.client, &session, "content.read", true).await;

    target_access(fixture, &fixture.client, &session, "device.modify", true).await;
    let sent = fixture
        .invoke(
            &fixture.client,
            fixture.call(
                &fixture.client,
                &session,
                "session.tx",
                json!({"bytesBase64":STANDARD.encode(PAYLOAD),"writeWaitMs":"1000"}),
            ),
        )
        .await;
    let sent = fixture.wait(&fixture.client, &sent.operation_id).await;
    target_access(fixture, &fixture.client, &session, "device.modify", false).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    let raw = fixture.client.connect_raw().await.unwrap();
    let next = timeout(Duration::from_secs(5), async {
        loop {
            let query = fixture.query_call(
                &fixture.client,
                &session,
                "stream.read",
                json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,
                       "startEventSeq":"1","maxEvents":"16","maxBytes":"65536"}),
            );
            let RpcResult::Query(QueryResult::StreamRead(page)) =
                success(raw.request(RpcRequest::Query(query)).await.unwrap())
            else {
                panic!("Expected raw stream")
            };
            if page.events.iter().any(|event| {
                matches!(&event.payload, RawPayload::Rx(rx) if rx.byte_end.get() == PAYLOAD.len() as u64)
            }) {
                break page.next_event_seq;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Virtual Echo RX");
    let preview_action = local_action(fixture, &session, PACKAGE, &digest, PREVIEW, params).await;
    let preview = fixture
        .result_on_raw(&fixture.client, &raw, &preview_action)
        .await;
    assert_eq!(preview["outcome"], "preview");
    assert_eq!(preview["attempts"], 0);
    assert_eq!(preview["nextEventSeq"], "1");
    assert_eq!(preview["batch"]["endEventSeq"], json!(next));
    assert_eq!(preview["batch"]["byteCount"], PAYLOAD.len());

    let post = json!({"url":url,"startEventSeq":"1","retries":1,"batch":preview["batch"]});
    target_access(fixture, &fixture.client, &session, "content.read", false).await;
    denied(fixture, &session, POST, post.clone()).await;
    target_access(fixture, &fixture.client, &session, "content.read", true).await;
    let posted = local_action(fixture, &session, PACKAGE, &digest, POST, post).await;
    let delivered = fixture.result_on_raw(&fixture.client, &raw, &posted).await;
    assert_eq!(delivered["outcome"], "delivered");
    assert_eq!(delivered["attempts"], 2);
    assert_eq!(delivered["status"], 204);
    assert_eq!(delivered["rxCount"], preview["rxCount"]);
    assert_eq!(delivered["nextEventSeq"], json!(next));
}

#[tokio::test]
#[ignore = "Run node scripts/test-http-push-host.mjs with the compiled HTTP Push example"]
async fn host_http_push_virtual_rx() {
    use futures_util::FutureExt;
    let url = std::env::var("SWB_TEST_HTTP_PUSH_URL").unwrap();
    let port = url
        .strip_prefix("http://127.0.0.1:")
        .unwrap()
        .strip_suffix("/rx")
        .unwrap()
        .parse::<u16>()
        .unwrap();
    assert_eq!(url, format!("http://127.0.0.1:{port}/rx"));
    assert_eq!(std::env::var("SWB_HTTP_PUSH_URL").unwrap(), url);
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    let result = std::panic::AssertUnwindSafe(exercise(&fixture, url))
        .catch_unwind()
        .await;
    fixture.finish().await;
    if let Err(error) = result {
        std::panic::resume_unwind(error);
    }
}
