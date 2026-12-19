//! HTTP 推送只使用脚本创建的环回接收端及 Virtual Echo 的合成数据。
use super::*;
use crate::lan_route::open_virtual_echo;
use local_example::{denied, install_local_archive, wait_for_rx};
use sha2::{Digest as _, Sha256};

const PACKAGE: &str = "swb.market.http-push";
const PREVIEW: &str = "swb.market.http-push.preview";
const POST: &str = "swb.market.http-push.post";
const PAYLOAD: &[u8] = b"SWB-HTTP-test";

async fn exercise(fixture: &Fixture, url: String) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples/reference-http-push/http-push.zip");
    let bytes = std::fs::read(path).expect("Pack the HTTP Push example first");
    let expected = Sha256::digest(&bytes);
    let archive = fixture.dir.path().join("http-push.zip");
    std::fs::write(&archive, bytes).unwrap();
    let digest = install_local_archive(fixture, PACKAGE, &archive).await;
    assert_eq!(digest.as_str(), format!("{expected:x}"));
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
    let next = wait_for_rx(fixture, &raw, &session, PAYLOAD.len())
        .await
        .next_event_seq;
    // A session read grant does not authorize a different destination.
    denied(
        fixture,
        &session,
        PREVIEW,
        json!({"url":format!("{url}/other"),"startEventSeq":"1"}),
    )
    .await;
    let preview_action =
        local_action(fixture, &session, PACKAGE, &digest, PREVIEW, params.clone()).await;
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
    // Read access alone permits preview but not submitting the batch.
    denied(fixture, &session, POST, post.clone()).await;
    let receiver = Target {
        kind: "swb.market.http-push:receiver".try_into().unwrap(),
        id: format!("{:x}", Sha256::digest(url.as_bytes()))
            .as_str()
            .try_into()
            .unwrap(),
        ..session.clone()
    };
    target_access(fixture, &fixture.client, &receiver, "http.push", true).await;
    let mut redirected = post.clone();
    redirected["url"] = json!(format!("{url}/other"));
    denied(fixture, &session, POST, redirected).await;
    let posted = local_action(fixture, &session, PACKAGE, &digest, POST, post.clone()).await;
    let delivered = fixture.result_on_raw(&fixture.client, &raw, &posted).await;
    assert_eq!(delivered["outcome"], "delivered");
    assert_eq!(delivered["attempts"], 2);
    assert_eq!(delivered["status"], 204);
    assert_eq!(delivered["rxCount"], preview["rxCount"]);
    assert_eq!(delivered["nextEventSeq"], json!(next));

    target_access(fixture, &fixture.client, &receiver, "http.push", false).await;
    denied(fixture, &session, POST, post.clone()).await;
    let readonly = local_action(fixture, &session, PACKAGE, &digest, PREVIEW, params.clone()).await;
    assert_eq!(
        fixture
            .result_on_raw(&fixture.client, &raw, &readonly)
            .await["batch"],
        preview["batch"]
    );
    target_access(fixture, &fixture.client, &receiver, "http.push", true).await;

    let limited = local_action(fixture, &session, PACKAGE, &digest, POST, post.clone()).await;
    let failed = fixture.result_on_raw(&fixture.client, &raw, &limited).await;
    assert_eq!(failed["outcome"], "failed");
    assert_eq!(failed["attempts"], 1);
    assert_eq!(failed["status"], 429);
    assert_eq!(failed["nextEventSeq"], "1");
    assert_eq!(failed["retryAfterSeconds"], 60);

    let refreshed = local_action(fixture, &session, PACKAGE, &digest, PREVIEW, params).await;
    let refreshed = fixture
        .result_on_raw(&fixture.client, &raw, &refreshed)
        .await;
    assert_eq!(refreshed["outcome"], "preview");
    assert_eq!(refreshed["batch"], preview["batch"]);
    let remaining = refreshed["retryAfterSeconds"].as_u64().unwrap();
    assert!((1..=60).contains(&remaining));

    let blocked = local_action(fixture, &session, PACKAGE, &digest, POST, post).await;
    let blocked = fixture.result_on_raw(&fixture.client, &raw, &blocked).await;
    assert_eq!(blocked["outcome"], "cooldown");
    assert_eq!(blocked["nextEventSeq"], "1");
    assert_eq!(blocked["attempts"], 0);
    assert_eq!(blocked["status"], 0);
    assert_eq!(blocked["rxCount"], 0);
    assert!((1..=remaining).contains(&blocked["retryAfterSeconds"].as_u64().unwrap()));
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
