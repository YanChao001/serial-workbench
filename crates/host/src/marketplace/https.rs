use reqwest::{Client, StatusCode, header, redirect::Policy};
use rustls::{ClientConfig, crypto::ring::default_provider};
use rustls_platform_verifier::BuilderVerifierExt;
use serial_workbench_core::{HostError, HostResult};
use std::{sync::Arc, time::Duration};
use url::Url;

#[derive(Clone)]
pub(crate) struct MarketHttps(Client);

impl MarketHttps {
    pub(crate) fn new() -> HostResult<Self> {
        let tls = ClientConfig::builder_with_provider(Arc::new(default_provider()))
            .with_safe_default_protocol_versions()
            .and_then(BuilderVerifierExt::with_platform_verifier)
            .map_err(|_| download_error("MARKET_DOWNLOAD_FAILED", "platformTls"))?
            .with_no_client_auth();
        Self::with_tls(tls)
    }

    pub(crate) fn with_tls(tls: ClientConfig) -> HostResult<Self> {
        Client::builder()
            .tls_backend_preconfigured(tls)
            .https_only(true)
            .redirect(Policy::none())
            .no_proxy()
            .no_gzip()
            .no_brotli()
            .no_zstd()
            .no_deflate()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .build()
            .map(Self)
            .map_err(|_| download_error("MARKET_DOWNLOAD_FAILED", "clientInitialization"))
    }

    pub(super) async fn read(
        &self,
        url: Url,
        limit: usize,
        exact_length: Option<usize>,
    ) -> HostResult<Vec<u8>> {
        let mut response = self
            .0
            .get(url)
            .header(header::ACCEPT_ENCODING, "identity")
            .send()
            .await
            .map_err(http_error)?;
        if response.status() != StatusCode::OK {
            return Err(download_error("MARKET_DOWNLOAD_FAILED", "httpStatus"));
        }
        if let Some(encoding) = response.headers().get(header::CONTENT_ENCODING)
            && !encoding.as_bytes().eq_ignore_ascii_case(b"identity")
        {
            return Err(download_error("MARKET_DOWNLOAD_FAILED", "contentEncoding"));
        }
        if let Some(length) = response.content_length() {
            if length > limit as u64 {
                return Err(download_error("LIMIT_EXCEEDED", "responseBytes"));
            }
            if exact_length.is_some_and(|expected| length != expected as u64) {
                return Err(download_error("INTEGRITY_FAILED", "responseLength"));
            }
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(http_error)? {
            if chunk.len() > limit - bytes.len() {
                return Err(download_error("LIMIT_EXCEEDED", "responseBytes"));
            }
            bytes.extend_from_slice(&chunk);
        }
        if exact_length.is_some_and(|length| bytes.len() != length) {
            return Err(download_error("INTEGRITY_FAILED", "responseLength"));
        }
        Ok(bytes)
    }
}

fn http_error(error: reqwest::Error) -> HostError {
    if error.is_timeout() {
        download_error("MARKET_DOWNLOAD_FAILED", "requestTimeout")
    } else {
        download_error("MARKET_DOWNLOAD_FAILED", "httpRequest")
    }
}

fn download_error(code: &str, reason: &str) -> HostError {
    let mut error = HostError::new(code, "Market HTTPS request failed");
    error.details = Some(Box::new(
        serde_json::from_value(serde_json::json!({"component":"marketplace","reason":reason}))
            .expect("static market error details"),
    ));
    error
}
