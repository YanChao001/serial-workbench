use super::*;
use serde_json::json;

const URL: &str = "https://receiver.example/rx";
const BODY: &[u8] = br#"{"hostId":"host","instanceEpoch":"1","sessionId":"session","sessionEpoch":"3","events":[{"eventSeq":"7","byteStart":"2","byteEnd":"4","bytesBase64":"AP8="}]}"#;

fn target() -> Target {
    serde_json::from_value(json!({"hostId":"host","kind":"session","id":"session","sessionId":"session","sessionEpoch":"3"})).unwrap()
}
fn params() -> JsonObject {
    serde_json::from_value(json!({"url":URL,"startEventSeq":"7","batch":{
        "endEventSeq":"9","sha256":crate::auth::hash(BODY),"byteCount":2
    },"retries":1,"authMode":"host_bearer"}))
    .unwrap()
}
fn binding() -> Arc<Authenticated> {
    authorize_receiver(
        "swb.market.http-push",
        "swb.market.http-push.post",
        &target(),
        &params(),
        Some(URL),
        Some("test"),
    )
    .unwrap()
    .unwrap()
    .authenticated
    .unwrap()
}

#[test]
fn authenticated_body_matches_the_preview_and_rejects_a_changed_source() {
    let events = [
        ("7","rx",json!({"byteStart":"2","byteEnd":"4","bytesBase64":"AP8="})),
        ("8","control",json!({})),
    ].map(|(seq,kind,payload)|json!({
            "hostId":"host","instanceEpoch":"1","sessionId":"session","sessionEpoch":"3","eventSeq":seq,"configurationRevision":"1",
            "time":{"clockId":"clock","sourceMonoNs":"1","receivedWallTime":"2026-12-01T00:00:00Z","precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},
            "kind":kind,"payload":payload
        }));
    let mut page: StreamReadResult = serde_json::from_value(json!({
        "events":events,"nextEventSeq":"9","hasMore":true
    }))
    .unwrap();
    let push = binding();
    let body = |source: &StreamReadResult| push.body(&target(), 1.into(), source);
    assert_eq!(body(&page).unwrap(), BODY);
    assert!(push.body(&target(), 2.into(), &page).is_err());
    page.events[1].session_epoch = 4.into();
    assert!(body(&page).is_err());
    page.events[1].session_epoch = 3.into();
    page.events[1].event_seq = 9.into();
    assert!(body(&page).is_err());
    page.events[1].event_seq = 8.into();
    let RawPayload::Rx(rx) = &mut page.events[0].payload else {
        unreachable!()
    };
    rx.bytes_base64 = "AQI=".to_string().try_into().unwrap();
    assert!(body(&page).is_err());
}

#[test]
fn authentication_is_opt_in_and_never_accepts_an_anonymous_retry() {
    let check = |p: &JsonObject, name: Option<&str>| {
        authorize_receiver(
            "swb.market.http-push",
            "swb.market.http-push.post",
            &target(),
            p,
            Some(URL),
            name,
        )
    };
    let mut p = params();
    assert!(check(&p, None).is_err());
    assert!(check(&p, Some("")).is_err());
    p.remove("authMode");
    assert!(check(&p, Some("test")).is_err());
    assert!(check(&p, None).unwrap().unwrap().authenticated.is_none());
    let push = binding();
    let mut other = push.post.batch.clone();
    other.byte_count = 1;
    assert!(push.begin(&other).is_err());
    assert_eq!(push.begin(&push.post.batch).unwrap(), 1);
    assert!(push.begin(&push.post.batch).is_err());
}

#[test]
fn only_canonical_retry_information_can_reach_the_plugin() {
    for (raw, out) in [
        ("12", "12"),
        ("001", "1"),
        ("server-private", ""),
        ("Sun, 06 Nov 1994 08:49:37 GMT", "0"),
    ] {
        assert_eq!(retry_after(&HeaderValue::from_static(raw)), out);
    }
}

#[tokio::test]
async fn late_rate_limit_outlives_the_waiter_and_blocks_another_session() {
    let gate = Arc::new(ReceiverGate::default());
    let owner = gate.clone();
    let (entered, started) = tokio::sync::oneshot::channel();
    let (release, waiting) = tokio::sync::oneshot::channel();
    let transport = tokio::spawn(async move {
        owner
            .run(async {
                entered.send(()).unwrap();
                waiting.await.unwrap();
                Ok(HttpPushResponse::Attempt {
                    status: 429,
                    retry_after: Some("60".into()),
                })
            })
            .await
            .unwrap()
    });
    started.await.unwrap();
    let no_post = || async { panic!("a deferred request must never read credentials or send") };
    assert!(matches!(
        gate.run(no_post()).await.unwrap(),
        HttpPushResponse::Deferred {
            deferred_seconds: 0
        }
    ));
    release.send(()).unwrap();
    // Simulate a retired reply. The owner still settles the actual transport.
    drop(transport.await.unwrap());
    let deferred = gate.run(no_post()).await.unwrap();
    assert!(matches!(
        deferred,
        HttpPushResponse::Deferred {
            deferred_seconds: 1..=60
        }
    ));
    assert!(serde_json::to_value(deferred).unwrap()["deferredSeconds"].is_u64());
}

// Exercise the real request builder with a synthetic value and an isolated local
// endpoint. The production URL policy and vault are deliberately not involved.
#[tokio::test]
async fn authenticated_post_is_bounded_and_does_not_disclose_reply_content() {
    use axum::{Router, http::StatusCode, routing::post};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/rx", listener.local_addr().unwrap());
    let (sent, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let app = Router::new()
        .route(
            "/rx",
            post(move |headers: header::HeaderMap, body: String| {
                let sent = sent.clone();
                async move {
                    sent.send((headers, body)).unwrap();
                    (
                        StatusCode::SERVICE_UNAVAILABLE,
                        [(header::RETRY_AFTER, "0"), (header::SET_COOKIE, "private")],
                        "private",
                    )
                }
            }),
        )
        .route(
            "/redirect",
            post(|| async { (StatusCode::TEMPORARY_REDIRECT, [(header::LOCATION, "/rx")]) }),
        );
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let client = crate::https::direct_client(crate::https::platform_tls().unwrap())
        .https_only(false)
        .retry(reqwest::retry::never())
        .timeout(Duration::from_secs(3))
        .build()
        .unwrap();
    let mut push = binding();
    Arc::get_mut(&mut push).unwrap().post.url = url;
    let request = || {
        push.request(client.clone(), BODY.to_vec(), b"fixture")
            .unwrap()
    };
    let first = push.begin(&push.post.batch).unwrap();
    let reply = push.execute(request(), first, &|| Ok(())).await.unwrap();
    assert_eq!(
        serde_json::to_value(reply).unwrap(),
        json!({"status":503,"retryAfter":"0"})
    );
    let (headers, body) = seen.try_recv().unwrap();
    assert_eq!(headers[header::AUTHORIZATION], "Bearer fixture");
    assert_eq!(headers["Idempotency-Key"], crate::auth::hash(BODY).as_str());
    assert_eq!(body.as_bytes(), BODY);
    let last = push.begin(&push.post.batch).unwrap();
    assert_eq!(last, 0);
    assert!(
        push.execute(request(), last, &|| Err(denied()))
            .await
            .is_err()
    );
    assert!(seen.try_recv().is_err());
    assert!(push.begin(&push.post.batch).is_err());
    let mut redirect = binding();
    Arc::get_mut(&mut redirect).unwrap().post.url = push.post.url.replace("/rx", "/redirect");
    let left = redirect.begin(&redirect.post.batch).unwrap();
    let request = redirect.request(client, BODY.to_vec(), b"fixture").unwrap();
    let result = redirect.execute(request, left, &|| Ok(())).await.unwrap();
    assert!(matches!(
        result,
        HttpPushResponse::Attempt { status: 307, .. }
    ));
    assert!(redirect.begin(&redirect.post.batch).is_err());
    assert!(seen.try_recv().is_err());
    server.abort();
}
