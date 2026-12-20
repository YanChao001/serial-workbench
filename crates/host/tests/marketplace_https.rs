#[path = "../src/https.rs"]
mod https;
#[path = "marketplace_https/install.rs"]
mod install;
#[path = "../src/marketplace/https.rs"]
mod market_https;
#[path = "support/node_package.rs"]
mod node_package;

use market_https::MarketHttps;
use rustls::{
    ClientConfig, RootCertStore, ServerConfig,
    crypto::ring::default_provider,
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
};
use std::{path::Path, process::Command, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    task::JoinHandle,
    time::timeout,
};
use tokio_rustls::TlsAcceptor;
use url::Url;

fn openssl(directory: &Path, args: &[&str]) {
    let program = std::env::var_os("SWB_TEST_OPENSSL").unwrap_or_else(|| "openssl".into());
    let output = Command::new(program)
        .current_dir(directory)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn fixture_tls() -> (ClientConfig, Arc<ServerConfig>) {
    let (client, server, _) = fixture_tls_with_ca();
    (client, server)
}

fn fixture_tls_with_ca() -> (ClientConfig, Arc<ServerConfig>, Vec<u8>) {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    openssl(
        path,
        &[
            "req",
            "-x509",
            "-newkey",
            "ec",
            "-pkeyopt",
            "ec_paramgen_curve:prime256v1",
            "-noenc",
            "-days",
            "2",
            "-subj",
            "/CN=SWB test CA",
            "-addext",
            "basicConstraints=critical,CA:TRUE",
            "-out",
            "ca.pem",
            "-keyout",
            "ca.key",
        ],
    );
    openssl(
        path,
        &[
            "req",
            "-new",
            "-newkey",
            "ec",
            "-pkeyopt",
            "ec_paramgen_curve:prime256v1",
            "-noenc",
            "-subj",
            "/CN=SWB loopback",
            "-out",
            "server.csr",
            "-keyout",
            "server.key",
        ],
    );
    std::fs::write(
        path.join("extensions.cnf"),
        "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n",
    )
    .unwrap();
    openssl(
        path,
        &[
            "x509",
            "-req",
            "-in",
            "server.csr",
            "-CA",
            "ca.pem",
            "-CAkey",
            "ca.key",
            "-set_serial",
            "1",
            "-days",
            "2",
            "-extfile",
            "extensions.cnf",
            "-out",
            "server.pem",
        ],
    );
    let mut roots = RootCertStore::empty();
    roots
        .add(CertificateDer::from_pem_file(path.join("ca.pem")).unwrap())
        .unwrap();
    let provider = Arc::new(default_provider());
    let client = ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let server = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from_pem_file(path.join("server.pem")).unwrap()],
            PrivateKeyDer::from_pem_file(path.join("server.key")).unwrap(),
        )
        .unwrap();
    (
        client,
        Arc::new(server),
        std::fs::read(path.join("ca.pem")).unwrap(),
    )
}

async fn endpoint(
    config: Arc<ServerConfig>,
    response: &'static str,
) -> (Url, JoinHandle<Option<String>>) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let url = Url::parse(&format!(
        "https://{}/market",
        listener.local_addr().unwrap()
    ))
    .unwrap();
    let serving = tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let Ok(mut stream) = TlsAcceptor::from(config).accept(stream).await else {
            return None;
        };
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            request.push(stream.read_u8().await.unwrap());
            assert!(request.len() < 4096);
        }
        // 客户端可在看到头部长度错误后立即关连接。
        let _ = stream.write_all(response.as_bytes()).await;
        let _ = stream.shutdown().await;
        Some(String::from_utf8(request).unwrap())
    });
    (url, serving)
}

#[tokio::test]
#[ignore = "Requires OpenSSL 3 to issue a temporary loopback CA and HTTPS certificate"]
async fn market_https_checks_tls_redirect_encoding_and_streamed_limits() {
    let (client, server) = fixture_tls();
    let trusted = MarketHttps::with_tls(client).unwrap();
    let platform = MarketHttps::new().unwrap();
    let (url, serving) = endpoint(server.clone(), "").await;
    assert_eq!(
        platform
            .read(url, 32, None)
            .await
            .unwrap_err()
            .code
            .as_str(),
        "MARKET_DOWNLOAD_FAILED"
    );
    assert!(
        timeout(Duration::from_secs(5), serving)
            .await
            .unwrap()
            .unwrap()
            .is_none()
    );

    let ok = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n3\r\nabc\r\n3\r\ndef\r\n0\r\n\r\n";
    for (response, max, expected, error) in [
        (ok, 6, Some(6), None),
        (ok, 5, None, Some(("LIMIT_EXCEEDED", "responseBytes"))),
        (ok, 6, Some(5), Some(("INTEGRITY_FAILED", "responseLength"))),
        (
            "HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1:9/downstream\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            6,
            None,
            Some(("MARKET_DOWNLOAD_FAILED", "httpStatus")),
        ),
        (
            "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 3\r\nConnection: close\r\n\r\nbad",
            6,
            None,
            Some(("MARKET_DOWNLOAD_FAILED", "contentEncoding")),
        ),
        (
            "HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n",
            6,
            None,
            Some(("LIMIT_EXCEEDED", "responseBytes")),
        ),
    ] {
        let (url, serving) = endpoint(server.clone(), response).await;
        let result = trusted.read(url, max, expected).await;
        if let Some((code, reason)) = error {
            let error = result.unwrap_err();
            assert_eq!(error.code.as_str(), code);
            assert_eq!(
                serde_json::to_value(error).unwrap()["details"]["reason"],
                reason
            );
        } else {
            assert_eq!(result.unwrap(), b"abcdef");
        }
        let request = timeout(Duration::from_secs(5), serving)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(request.starts_with("GET /market HTTP/1.1\r\n"));
        assert!(
            request
                .to_ascii_lowercase()
                .contains("\r\naccept-encoding: identity\r\n")
        );
    }
}
