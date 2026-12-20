use reqwest::{Client, StatusCode, header};
use rustls::ClientConfig;
use serial_workbench_core::{HostError, HostResult};
use std::time::Duration;
use url::Url;

#[derive(Clone)]
pub(crate) struct MarketHttps(Client);

impl MarketHttps {
    pub(crate) fn new() -> HostResult<Self> {
        let tls = crate::https::platform_tls()
            .map_err(|_| download_error("MARKET_DOWNLOAD_FAILED", "platformTls"))?;
        Self::with_tls(tls)
    }

    pub(crate) fn with_tls(tls: ClientConfig) -> HostResult<Self> {
        crate::https::direct_client(tls)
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
