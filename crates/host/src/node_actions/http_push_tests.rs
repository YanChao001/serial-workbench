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
        None,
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
            None,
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
#[test]
fn earlier_providers_must_not_ignore_an_operator_ca() {
    for version in ["0.7.0", "0.8.0-beta.1"] {
        assert!(check_ca_support(version).is_err());
    }
    for version in ["0.8.0", "0.8.0+build", "0.10.0"] {
        check_ca_support(version).unwrap();
    }
}

struct TlsListener(tokio::net::TcpListener, tokio_rustls::TlsAcceptor);

impl axum::serve::Listener for TlsListener {
    type Io = tokio_rustls::server::TlsStream<tokio::net::TcpStream>;
    type Addr = std::net::SocketAddr;
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let (socket, addr) = self.0.accept().await.unwrap();
            if let Ok(stream) = self.1.accept(socket).await {
                return (stream, addr);
            }
        }
    }
    fn local_addr(&self) -> std::io::Result<Self::Addr> {
        self.0.local_addr()
    }
}

#[tokio::test]
async fn authenticated_post_is_bounded_and_does_not_disclose_reply_content() {
    use crate::device::websocket_tls::test_peer::server_fixture;
    use axum::{Router, http::StatusCode, routing::post};
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("https://{}/rx", listener.local_addr().unwrap());
    let (acceptor, root, leaf) = server_fixture(None);
    let listener = TlsListener(listener, acceptor);
    let ca = STANDARD.encode(root.as_ref());
    let bind = |url: &str, ca: Option<&str>| {
        let mut input = params();
        input.insert("url".into(), JsonValue::String(url.into()));
        authorize_receiver(
            "swb.market.http-push",
            "swb.market.http-push.post",
            &target(),
            &input,
            Some(url),
            Some("test"),
            ca,
        )
    };
    for invalid in [
        String::new(),
        STANDARD.encode(leaf.as_ref()),
        format!("{ca} "),
        "A".repeat(45 * 1024),
    ] {
        assert!(bind(&url, Some(&invalid)).is_err());
    }
    let (sent, mut seen) = tokio::sync::mpsc::unbounded_channel();
    let first_request = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let app = Router::new()
        .route(
            "/rx",
            post(move |headers: header::HeaderMap, body: String| {
                let sent = sent.clone();
                let first = first_request.swap(false, Ordering::Relaxed);
                async move {
                    use axum::response::IntoResponse;
                    sent.send((headers, body)).unwrap();
                    if !first {
                        return StatusCode::NO_CONTENT.into_response();
                    }
                    (
                        StatusCode::SERVICE_UNAVAILABLE,
                        [(header::RETRY_AFTER, "0"), (header::SET_COOKIE, "private")],
                        "private",
                    )
                        .into_response()
                }
            }),
        )
        .route(
            "/redirect",
            post(|| async { (StatusCode::TEMPORARY_REDIRECT, [(header::LOCATION, "/rx")]) }),
        );
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let configured = |destination: &str, ca: Option<&str>| {
        bind(destination, ca)
            .unwrap()
            .unwrap()
            .authenticated
            .unwrap()
    };
    let untrusted = configured(&url, None);
    let blocked = untrusted
        .request(untrusted.client().unwrap(), BODY.to_vec(), b"fixture")
        .unwrap();
    let result = untrusted.execute(blocked, 0, &|| Ok(())).await.unwrap();
    assert!(matches!(
        result,
        HttpPushResponse::Attempt { status: 0, .. }
    ));
    assert!(seen.try_recv().is_err());
    let push = configured(&url, Some(&ca));
    let client = push.client().unwrap();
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
    let accepted = push.execute(request(), last, &|| Ok(())).await.unwrap();
    assert!(matches!(
        accepted,
        HttpPushResponse::Attempt { status: 204, .. }
    ));
    let (retried, payload) = seen.try_recv().unwrap();
    assert_eq!(
        retried[header::AUTHORIZATION],
        headers[header::AUTHORIZATION]
    );
    assert_eq!(retried["Idempotency-Key"], headers["Idempotency-Key"]);
    assert_eq!(payload, body);
    assert!(push.begin(&push.post.batch).is_err());

    let revoked = configured(&url, Some(&ca));
    let remaining = revoked.begin(&revoked.post.batch).unwrap();
    let pending = revoked
        .request(client.clone(), BODY.to_vec(), b"fixture")
        .unwrap();
    assert!(
        revoked
            .execute(pending, remaining, &|| Err(denied()))
            .await
            .is_err()
    );
    assert!(revoked.begin(&revoked.post.batch).is_err());
    assert!(seen.try_recv().is_err());
    let redirect = configured(&url.replace("/rx", "/redirect"), Some(&ca));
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
