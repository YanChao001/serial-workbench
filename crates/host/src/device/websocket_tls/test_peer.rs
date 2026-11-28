use rustls::{
    RootCertStore, ServerConfig,
    pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, pem::PemObject},
    server::WebPkiClientVerifier,
};
use serde_json::Value;
use std::sync::Arc;
use tokio_rustls::TlsAcceptor;

pub(super) fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../../../scripts/test-fixtures/device-websocket-windows-client.json"
    ))
    .unwrap()
}

pub(super) fn fingerprint(fixture: &Value) -> [u8; 32] {
    let text = fixture["sha256"].as_str().unwrap();
    std::array::from_fn(|index| u8::from_str_radix(&text[index * 2..index * 2 + 2], 16).unwrap())
}

pub(super) fn server_fixture(
    client_root: Option<&str>,
) -> (
    TlsAcceptor,
    CertificateDer<'static>,
    CertificateDer<'static>,
) {
    let server: Value = serde_json::from_str(include_str!(
        "../../../../../scripts/test-fixtures/device-websocket-certificates.json"
    ))
    .unwrap();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let leaf =
        CertificateDer::from_pem_slice(server["current"].as_str().unwrap().as_bytes()).unwrap();
    // Synthetic Ed25519 loopback server key.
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
