use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use rustls::{
    ClientConfig, RootCertStore, ServerConfig,
    pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, pem::PemObject},
    server::WebPkiClientVerifier,
    sign::SingleCertAndKey,
};
use serde_json::Value;
use std::{
    io,
    net::Ipv4Addr,
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};
use tokio_rustls::{TlsAcceptor, TlsConnector};

pub(in crate::device::websocket_tls) fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../../scripts/test-fixtures/device-websocket-windows-client.json"
    ))
    .unwrap()
}

pub(in crate::device::websocket_tls) fn fingerprint(fixture: &Value) -> [u8; 32] {
    let text = fixture["sha256"].as_str().unwrap();
    std::array::from_fn(|index| u8::from_str_radix(&text[index * 2..index * 2 + 2], 16).unwrap())
}

pub(in crate::device::websocket_tls) fn temporary_store(fixture: &Value) -> CertificateStore {
    let mut bytes = STANDARD.decode(fixture["pfx"].as_str().unwrap()).unwrap();
    let pfx = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_mut_ptr(),
    };
    // SAFETY: 合成 PFX 和测试密码在调用期间有效。私钥保留在内存且禁止明文导出。
    let store = unsafe {
        PFXImportCertStore(
            &pfx,
            w!("loopback-test-only"),
            PKCS12_ALWAYS_CNG_KSP | PKCS12_NO_PERSIST_KEY,
        )
    };
    CertificateStore::from_handle(store).unwrap()
}

pub(in crate::device::websocket_tls) fn server_fixture(
    client_root: Option<&str>,
) -> (
    TlsAcceptor,
    CertificateDer<'static>,
    CertificateDer<'static>,
) {
    let server: Value = serde_json::from_str(include_str!(
        "../../../../../../scripts/test-fixtures/device-websocket-certificates.json"
    ))
    .unwrap();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let leaf =
        CertificateDer::from_pem_slice(server["current"].as_str().unwrap().as_bytes()).unwrap();
    // 沿用签名 WebSocket 测试的合成回环服务器身份。
    let mut key = vec![
        0x30, 0x2e, 0x02, 0x01, 0, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
    ];
    key.extend([0x37; 32]);
    let builder = ServerConfig::builder_with_provider(provider.clone())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap();
    let builder = match client_root {
        Some(client_root) => {
            let mut trusted_clients = RootCertStore::empty();
            trusted_clients
                .add(CertificateDer::from_pem_slice(client_root.as_bytes()).unwrap())
                .unwrap();
            let verifier =
                WebPkiClientVerifier::builder_with_provider(Arc::new(trusted_clients), provider)
                    .build()
                    .unwrap();
            builder.with_client_cert_verifier(verifier)
        }
        None => builder.with_no_client_auth(),
    };
    let acceptor = builder
        .with_single_cert(
            vec![leaf.clone()],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
        )
        .unwrap();
    let root = CertificateDer::from_pem_slice(server["ca"].as_str().unwrap().as_bytes()).unwrap();
    (TlsAcceptor::from(Arc::new(acceptor)), root, leaf)
}

fn tls_configs(client_root: &str, identity: Option<CertifiedKey>) -> (TlsConnector, TlsAcceptor) {
    let (acceptor, root, _) = server_fixture(Some(client_root));
    let mut trusted_servers = RootCertStore::empty();
    trusted_servers.add(root).unwrap();
    let config =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .unwrap()
            .with_root_certificates(trusted_servers);
    let config = match identity {
        Some(identity) => {
            config.with_client_cert_resolver(Arc::new(SingleCertAndKey::from(identity)))
        }
        None => config.with_no_client_auth(),
    };
    (TlsConnector::from(Arc::new(config)), acceptor)
}

async fn exchange(
    client_root: &str,
    identity: Option<CertifiedKey>,
    server_name: &str,
) -> (io::Result<[u8; 3]>, io::Result<[u8; 32]>) {
    let (connector, acceptor) = tls_configs(client_root, identity);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let address = listener.local_addr().unwrap();
    let name = ServerName::try_from(server_name.to_owned()).unwrap();
    timeout(Duration::from_secs(5), async {
        tokio::join!(
            async {
                let mut client = connector
                    .connect(name, TcpStream::connect(address).await?)
                    .await?;
                client.write_all(&[0, 255]).await?;
                let mut reply = [0; 3];
                client.read_exact(&mut reply).await?;
                Ok(reply)
            },
            async {
                let (socket, _) = listener.accept().await?;
                let mut server = acceptor.accept(socket).await?;
                let leaf = &server.get_ref().1.peer_certificates().unwrap()[0];
                let hash = digest::digest(&SHA256, leaf).as_ref().try_into().unwrap();
                let mut request = [0; 2];
                server.read_exact(&mut request).await?;
                assert_eq!(request, [0, 255]);
                server.write_all(b"ACK").await?;
                Ok(hash)
            }
        )
    })
    .await
    .expect("loopback TLS exchange did not settle")
}

#[tokio::test]
async fn cng_signs_real_mutual_tls_with_non_exportable_keys() {
    let fixture = fixture();
    let root = fixture["root"].as_str().unwrap();
    for (algorithm, private_blob) in [
        ("p256", BCRYPT_ECCPRIVATE_BLOB),
        ("p384", BCRYPT_ECCPRIVATE_BLOB),
        ("rsa", BCRYPT_RSAPRIVATE_BLOB),
    ] {
        let fixture = &fixture["identities"][algorithm];
        let fingerprint = fingerprint(fixture);
        let store = temporary_store(fixture);
        let certificate = store.find(&fingerprint).unwrap();
        store
            .client_chain(&certificate)
            .expect("client certificate chain");
        let key = KeyHandle::acquire(certificate).expect("CNG key");
        key.algorithm().unwrap_or_else(|error| {
            panic!("{algorithm} algorithm selection failed: {error:?}; CNG identifier: {:?}; CNG curve: {:?}", key.text_property(NCRYPT_ALGORITHM_PROPERTY), key.text_property(NCRYPT_ECC_CURVE_NAME_PROPERTY));
        });
        let mut result = 0;
        // SAFETY: 只询问导出长度，不给原生调用提供私钥输出缓冲区。
        let status = unsafe {
            NCryptExportKey(
                key.handle,
                0,
                private_blob,
                ptr::null(),
                ptr::null_mut(),
                0,
                &mut result,
                NCRYPT_SILENT_FLAG,
            )
        };
        assert_ne!(status, 0, "{algorithm} key permits private export");
        drop(key);
        let (identity, signed) = store.identity(&fingerprint, Arc::new(|| Ok(()))).unwrap();
        assert_eq!(identity.cert.len(), 2, "leaf and intermediate only");
        drop(store);

        let (reply, peer) = exchange(root, Some(identity), "127.0.0.1").await;
        assert_eq!(reply.unwrap(), *b"ACK", "{algorithm}");
        assert_eq!(peer.unwrap(), fingerprint, "{algorithm}");
        assert!(signed.load(Ordering::Acquire));
    }
}

#[tokio::test]
async fn client_identity_requires_authority_purpose_and_the_verified_server_name() {
    let fixture = fixture();
    let root = fixture["root"].as_str().unwrap();
    let leaf = &fixture["identities"]["p256"];
    let store = temporary_store(leaf);
    let missing = store.identity(&[0; 32], Arc::new(|| Ok(()))).unwrap_err();
    assert_eq!(missing.code, "TLS_CLIENT_IDENTITY_UNAVAILABLE");
    let missing = CertificateStore::current_user()
        .and_then(|store| store.identity(&[0; 32], Arc::new(|| Ok(()))))
        .unwrap_err();
    assert_eq!(missing.code, "TLS_CLIENT_IDENTITY_UNAVAILABLE");

    let server_only = &fixture["identities"]["serverOnly"];
    let wrong_purpose = temporary_store(server_only)
        .identity(&fingerprint(server_only), Arc::new(|| Ok(())))
        .unwrap_err();
    assert_eq!(wrong_purpose.code, "TLS_CLIENT_IDENTITY_UNAVAILABLE");

    let revoked = Arc::new(AtomicBool::new(false));
    let checks = Arc::new(AtomicUsize::new(0));
    let state = revoked.clone();
    let counter = checks.clone();
    let authorize = Arc::new(move || {
        counter.fetch_add(1, Ordering::SeqCst);
        if state.load(Ordering::SeqCst) {
            Err(HostError::new(
                "PERMISSION_DENIED",
                "Test authority revoked",
            ))
        } else {
            Ok(())
        }
    });
    let (identity, _) = store
        .identity(&fingerprint(leaf), authorize.clone())
        .unwrap();
    let before_handshake = checks.load(Ordering::SeqCst);
    let (reply, peer) = exchange(root, Some(identity.clone()), "wrong.invalid").await;
    assert!(reply.is_err());
    assert!(peer.is_err());
    assert_eq!(checks.load(Ordering::SeqCst), before_handshake);

    revoked.store(true, Ordering::SeqCst);
    let (reply, peer) = exchange(root, Some(identity), "127.0.0.1").await;
    assert!(reply.is_err());
    assert!(peer.is_err());
    assert_eq!(
        store
            .identity(&fingerprint(leaf), authorize)
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );

    let (reply, peer) = exchange(root, None, "127.0.0.1").await;
    assert!(reply.is_err());
    assert!(peer.is_err());
}

#[test]
fn fixed_width_ecdsa_signature_is_encoded_as_positive_integers() {
    let mut raw = [0; 64];
    raw[0] = 0x80;
    raw[63] = 0x7f;
    let der = ecdsa_der(&raw, 32).unwrap();
    assert_eq!(&der[..5], &[0x30, 38, 0x02, 33, 0]);
    assert_eq!(&der[5..37], &raw[..32]);
    assert_eq!(&der[37..], &[0x02, 1, 0x7f]);
    assert!(ecdsa_der(&raw[..63], 32).is_err());
}
