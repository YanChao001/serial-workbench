use super::super::test_peer::{fingerprint, fixture, server_fixture};
use super::*;
use std::{net::Ipv4Addr, thread};
use tokio::net::TcpListener;
use tokio_tungstenite::accept_async;

fn parameters(
    listener: &TcpListener,
    ca: &CertificateDer<'_>,
    server_digest: &Digest,
) -> JsonObject {
    serde_json::from_value(serde_json::json!({
        "role":"client", "url": format!("wss://{}/device", listener.local_addr().unwrap()),
        "caCertificatesDer": [STANDARD.encode(ca)],
        "peerCertificateSha256": [server_digest],
    }))
    .unwrap()
}

#[tokio::test]
#[cfg(windows)]
async fn windows_identity_wss_exchanges_frames_and_releases_socket() {
    check_wss_exchange("p256", IdentitySource::Memory).await;
}

#[tokio::test]
#[ignore = "Requires the synthetic loopback client identities in the current user's system provider"]
async fn installed_system_identity_wss_exchanges_frames_and_releases_socket() {
    for identity in ["p256", "p384", "rsa"] {
        check_wss_exchange(identity, IdentitySource::Installed).await;
        println!(
            "installed_wss platform={} identity={identity} peer_certificate_verified=true tx=00ff rx_fragments=true empty_message=true closed=true",
            std::env::consts::OS
        );
    }
    check_rejections(IdentitySource::Installed).await;
    println!("installed_wss wrong_peer_fingerprint_signed=false unchallenged_signed=false");
}

#[derive(Clone, Copy)]
enum IdentitySource {
    Installed,
    #[cfg(windows)]
    Memory,
}

fn load_identity(
    case: serde_json::Value,
    check: CheckAuthorization,
    #[cfg_attr(not(target_os = "linux"), allow(unused_variables))] runtime: &Handle,
    #[cfg_attr(not(windows), allow(unused_variables))] source: IdentitySource,
) -> HostResult<(CertifiedKey, Arc<AtomicBool>)> {
    let selected = fingerprint(&case);
    #[cfg(windows)]
    {
        let store = match source {
            IdentitySource::Installed => CertificateStore::current_user()?,
            IdentitySource::Memory => super::super::windows_identity::tests::temporary_store(&case),
        };
        store.identity(&selected, check)
    }
    #[cfg(target_os = "macos")]
    {
        macos_identity::client_identity(&selected, check)
    }
    #[cfg(target_os = "linux")]
    {
        linux_identity::client_identity(&selected, check, runtime)
    }
}

async fn check_wss_exchange(case: &str, source: IdentitySource) {
    let fixture = fixture();
    let case = fixture["identities"][case].clone();
    let selected = fingerprint(&case);
    let (acceptor, ca, leaf) = server_fixture(fixture["root"].as_str());
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let parameters = parameters(&listener, &ca, &crate::auth::hash(leaf.as_ref()));
    let check: CheckAuthorization = Arc::new(|| Ok(()));
    let runtime = Handle::current();
    let owner = tokio::task::spawn_blocking(move || {
        let (identity, signed) = load_identity(case, check.clone(), &runtime, source).unwrap();
        let mut backend =
            open(check.clone(), parameters, identity, signed, check, runtime).unwrap();
        assert_eq!(
            backend.capabilities().semantics,
            TransportSemantics::Message
        );
        let mut pending = backend
            .begin_write(
                WritePayload::owned(Arc::from(&[0_u8, 255][..])),
                OPEN_WAIT,
                Arc::new(AtomicBool::new(false)),
                Arc::new(AtomicBool::new(false)),
            )
            .unwrap();
        let deadline = Instant::now() + OPEN_WAIT;
        let written = loop {
            if let Some(result) = pending.poll() {
                break result.unwrap();
            }
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(1));
        };
        assert_eq!(written.accepted_ranges, plugin_transport::prefix(2));
        assert!(written.unknown_ranges.is_empty());
        let mut read = || backend.read(3, OPEN_WAIT).unwrap();
        let first = read();
        let rest = read();
        assert_eq!(&*first.bytes, b"ACK");
        assert_eq!(&*rest.bytes, b" OK");
        let first = first.message.unwrap();
        let rest = rest.message.unwrap();
        assert_eq!(first.message_id, rest.message_id);
        assert_eq!(rest.fragment_offset.get(), 3);
        assert_eq!(rest.message_length.get(), 6);
        assert_eq!(first.message_type, "text");
        let empty = read();
        assert!(empty.bytes.is_empty());
        assert_eq!(empty.message.unwrap().message_length.get(), 0);
        backend.close().unwrap();
    });
    let peer = async {
        let (socket, _) = listener.accept().await.unwrap();
        let tls = acceptor.accept(socket).await.unwrap();
        let presented = &tls.get_ref().1.peer_certificates().unwrap()[0];
        assert_eq!(
            decode_digest(&crate::auth::hash(presented.as_ref())),
            selected
        );
        let mut socket = accept_async(tls).await.unwrap();
        assert_eq!(
            socket.next().await.unwrap().unwrap(),
            Message::Binary([0, 255].as_slice().into())
        );
        socket.send(Message::Text("ACK OK".into())).await.unwrap();
        socket
            .send(Message::Binary(Vec::new().into()))
            .await
            .unwrap();
        assert!(matches!(socket.next().await, Some(Ok(Message::Close(_)))));
        socket.flush().await.unwrap();
        socket.get_mut().shutdown().await.unwrap();
    };
    let (owner, peer) = tokio::join!(owner, timeout(OPEN_WAIT, peer));
    owner.unwrap();
    peer.unwrap();
}

#[tokio::test]
#[cfg(windows)]
async fn wrong_pin_and_missing_client_challenge_never_upgrade() {
    check_rejections(IdentitySource::Memory).await;
}

async fn check_rejections(source: IdentitySource) {
    let fixture = fixture();
    let case = &fixture["identities"]["p256"];
    for request_client_auth in [true, false] {
        let root = request_client_auth.then(|| fixture["root"].as_str().unwrap());
        let (acceptor, ca, leaf) = server_fixture(root);
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let digest = if request_client_auth {
            crate::auth::hash(b"wrong certificate")
        } else {
            crate::auth::hash(leaf.as_ref())
        };
        let parameters = parameters(&listener, &ca, &digest);
        let check: CheckAuthorization = Arc::new(|| Ok(()));
        let runtime = Handle::current();
        let case = case.clone();
        let owner = tokio::task::spawn_blocking(move || {
            let (identity, signed) = load_identity(case, check.clone(), &runtime, source).unwrap();
            let observed = signed.clone();
            let error = open(check.clone(), parameters, identity, signed, check, runtime)
                .err()
                .unwrap();
            (error, observed.load(Ordering::Acquire))
        });
        let peer = async {
            let (socket, _) = listener.accept().await.unwrap();
            if let Ok(tls) = acceptor.accept(socket).await {
                assert!(accept_async(tls).await.is_err());
            }
        };
        let (error, peer) = tokio::join!(owner, timeout(OPEN_WAIT, peer));
        let (error, signed) = error.unwrap();
        assert_eq!(
            error.error.code,
            if request_client_auth {
                "PLUGIN_TRANSPORT_OPEN_FAILED"
            } else {
                "TLS_CLIENT_IDENTITY_UNUSED"
            }
        );
        assert!(!signed);
        peer.unwrap();
    }
}
