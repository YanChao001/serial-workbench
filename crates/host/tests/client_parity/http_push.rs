//! HTTP 推送只使用脚本创建的环回接收端、合成报文和 Virtual Echo。
use super::*;
use crate::lan_route::open_virtual_echo;
use local_example::{install_local_archive, wait_for_rx};
use sha2::{Digest as _, Sha256};

const PACKAGE: &str = "swb.market.http-push";
const PREVIEW: &str = "swb.market.http-push.preview";
const POST: &str = "swb.market.http-push.post";
const PAYLOAD: &[u8] = b"SWB-HTTP-test";

async fn allowed(fixture: &Fixture, session: &Target, action: &str, params: &Value) -> bool {
    let QueryResult::ActionCheck(check) = fixture
        .query(
            &fixture.client,
            session,
            "action.check",
            json!({"actionId":action,"params":params}),
        )
        .await
    else {
        panic!("Expected action.check result for {action}");
    };
    assert_eq!(check.action_id.as_str(), action);
    assert_eq!(&check.target, session);
    check.allowed
}

async fn denied(fixture: &Fixture, session: &Target, action: &str, params: Value) {
    assert!(!allowed(fixture, session, action, &params).await);
    local_example::denied(fixture, session, action, params).await;
}

// 只向 Host 注入受控 ReadBlock。末条非空记录让测试确定前两条已入环，并验证预览上界。
fn empty_messages() -> serial_workbench_host::device::TransportOpener {
    let packets = std::sync::Mutex::new(["empty-a", "empty-b", "tail"].into_iter());
    let probe = support::Probe {
        read_source: Some(Box::new(move |_, wait| {
            let packet = packets.lock().unwrap().next();
            if packet.is_none() {
                std::thread::sleep(wait);
            }
            let bytes: Arc<[u8]> = if packet == Some("tail") {
                Arc::from([1])
            } else {
                Arc::from([])
            };
            Ok(ReadBlock {
                message: packet.map(|name| MessageFragment {
                    message_id: id(name),
                    fragment_offset: 0.into(),
                    message_length: (bytes.len() as u64).into(),
                    message_type: "datagram".into(),
                }),
                bytes,
            })
        })),
        ..support::Probe::default()
    };
    support::scripted_opener(Arc::new(probe), Arc::new(support::ManualClock(0.into())))
}

#[derive(Clone, Copy)]
enum Scenario {
    Empty,
    Echo,
    HostBearer,
}

async fn exercise(fixture: &Fixture, url: &str, scenario: Scenario) {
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

    let receiver = Target {
        kind: "swb.market.http-push:receiver".try_into().unwrap(),
        id: format!("{:x}", Sha256::digest(url.as_bytes()))
            .as_str()
            .try_into()
            .unwrap(),
        ..session.clone()
    };
    if matches!(scenario, Scenario::Empty) {
        let raw = fixture.client.connect_raw().await.unwrap();
        let page = wait_for_rx(fixture, &raw, &session, 1).await;
        let rx: Vec<_> = page
            .events
            .iter()
            .filter_map(|event| match &event.payload {
                RawPayload::Rx(data) => Some((event.event_seq, data)),
                _ => None,
            })
            .collect();
        let [(start, first), (_, second), (end, _)] = rx.as_slice() else {
            panic!("Expected two empty messages and the excluded tail");
        };
        assert_eq!(first.message.as_ref().unwrap().message_id, id("empty-a"));
        assert_eq!(second.message.as_ref().unwrap().message_id, id("empty-b"));
        let preview = local_action(
            fixture,
            &session,
            PACKAGE,
            &digest,
            PREVIEW,
            json!({"url":url,"startEventSeq":start,"stopBefore":end}),
        )
        .await;
        let preview = fixture.result_on_raw(&fixture.client, &raw, &preview).await;
        assert_eq!(preview["outcome"], "preview");
        assert_eq!(preview["attempts"], 0);
        assert_eq!(preview["rxCount"], 2);
        assert_eq!(preview["batch"]["byteCount"], 0);
        assert_eq!(preview["batch"]["endEventSeq"], json!(end));
        let post = json!({"url":url,"startEventSeq":start,"batch":preview["batch"]});
        denied(fixture, &session, POST, post.clone()).await;
        target_access(fixture, &fixture.client, &receiver, "http.push", true).await;
        assert!(allowed(fixture, &session, POST, &post).await);
        let posted = local_action(fixture, &session, PACKAGE, &digest, POST, post).await;
        let delivered = fixture.result_on_raw(&fixture.client, &raw, &posted).await;
        assert_eq!(delivered["outcome"], "delivered");
        assert_eq!(delivered["attempts"], 1);
        assert_eq!(delivered["status"], 204);
        assert_eq!(delivered["rxCount"], 2);
        assert_eq!(delivered["nextEventSeq"], json!(end));
        return;
    }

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
    assert!(allowed(fixture, &session, PREVIEW, &params).await);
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
    if matches!(scenario, Scenario::HostBearer) {
        assert_eq!(preview["authMode"], "host_bearer");
        let mut confirmed = post.clone();
        confirmed["authMode"] = preview["authMode"].clone();
        assert!(!allowed(fixture, &session, POST, &confirmed).await);
        target_access(fixture, &fixture.client, &receiver, "http.push", true).await;
        assert!(!allowed(fixture, &session, POST, &post).await);
        let mut missing = params;
        missing["authMode"] = preview["authMode"].clone();
        assert!(!allowed(fixture, &session, POST, &missing).await);
        assert!(allowed(fixture, &session, POST, &confirmed).await);

        // 匹配批次仅用于预检。只提交摘要不匹配的批次，在读取凭据前终止。
        let mut stale = confirmed.clone();
        stale["batch"]["sha256"] = json!("0".repeat(64));
        assert_ne!(stale["batch"], preview["batch"]);
        let rejected = local_action(fixture, &session, PACKAGE, &digest, POST, stale).await;
        let gap = fixture
            .result_on_raw(&fixture.client, &raw, &rejected)
            .await;
        assert_eq!(gap["outcome"], "gap");
        assert_eq!(gap["attempts"], 0);
        assert_eq!(gap["nextEventSeq"], "1");
        target_access(fixture, &fixture.client, &receiver, "http.push", false).await;
        assert!(!allowed(fixture, &session, POST, &confirmed).await);
        return;
    }

    // Read access alone permits preview but not submitting the batch.
    denied(fixture, &session, POST, post.clone()).await;
    target_access(fixture, &fixture.client, &receiver, "http.push", true).await;
    target_access(fixture, &fixture.client, &session, "content.read", false).await;
    denied(fixture, &session, POST, post.clone()).await;
    target_access(fixture, &fixture.client, &session, "content.read", true).await;
    let mut redirected = post.clone();
    redirected["url"] = json!(format!("{url}/other"));
    denied(fixture, &session, POST, redirected).await;
    assert!(allowed(fixture, &session, POST, &post).await);
    let posted = local_action(fixture, &session, PACKAGE, &digest, POST, post.clone()).await;
    let delivered = fixture.result_on_raw(&fixture.client, &raw, &posted).await;
    assert_eq!(delivered["outcome"], "delivered");
    assert_eq!(delivered["attempts"], 2);
    assert_eq!(delivered["status"], 204);
    assert_eq!(delivered["rxCount"], preview["rxCount"]);
    assert_eq!(delivered["nextEventSeq"], json!(next));

    target_access(fixture, &fixture.client, &receiver, "http.push", false).await;
    denied(fixture, &session, POST, post.clone()).await;
    assert!(allowed(fixture, &session, PREVIEW, &params).await);
    let readonly = local_action(fixture, &session, PACKAGE, &digest, PREVIEW, params.clone()).await;
    assert_eq!(
        fixture
            .result_on_raw(&fixture.client, &raw, &readonly)
            .await["batch"],
        preview["batch"]
    );
    target_access(fixture, &fixture.client, &receiver, "http.push", true).await;

    assert!(allowed(fixture, &session, POST, &post).await);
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
    assert_eq!(std::env::var("SWB_HTTP_PUSH_URL").unwrap(), url);
    let mode = std::env::var("SWB_TEST_HTTP_PUSH_AUTH").unwrap();
    let ca = std::env::var_os("SWB_HTTP_PUSH_CA_DER_BASE64");
    let scenarios: &[Scenario] = match mode.as_str() {
        "1" => {
            assert!(ca.is_none());
            assert_eq!(url, "https://receiver.invalid/rx");
            assert_eq!(
                std::env::var("SWB_HTTP_PUSH_AUTH_REF").unwrap(),
                "example-test"
            );
            &[Scenario::HostBearer]
        }
        "0" => {
            assert!(std::env::var_os("SWB_HTTP_PUSH_AUTH_REF").is_none());
            let prefix = match ca {
                Some(der) => {
                    assert!(!der.is_empty());
                    "https://127.0.0.1:"
                }
                None => "http://127.0.0.1:",
            };
            let port = url
                .strip_prefix(prefix)
                .unwrap()
                .strip_suffix("/rx")
                .unwrap()
                .parse::<u16>()
                .unwrap();
            assert_ne!(port, 0);
            assert_eq!(url, format!("{prefix}{port}/rx"));
            &[Scenario::Empty, Scenario::Echo]
        }
        _ => panic!("Unknown HTTP push test mode"),
    };
    for &scenario in scenarios {
        let opener = match scenario {
            Scenario::Empty => empty_messages(),
            Scenario::Echo | Scenario::HostBearer => {
                serial_workbench_host::device::DeviceService::virtual_opener()
            }
        };
        let fixture = Fixture::connected(
            vec![
                "plugins.manage".into(),
                "metadata.read".into(),
                "content.read".into(),
            ],
            opener,
        )
        .await;
        let result = std::panic::AssertUnwindSafe(exercise(&fixture, &url, scenario))
            .catch_unwind()
            .await;
        fixture.finish().await;
        if let Err(error) = result {
            std::panic::resume_unwind(error);
        }
    }
}
