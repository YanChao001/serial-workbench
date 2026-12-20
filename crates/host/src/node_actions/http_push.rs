use crate::node_backend::{HttpPushBatch, HttpPushResponse};
use reqwest::header::{self, HeaderValue};
use serde::{Deserialize, Serialize};
use serial_workbench_core::{
    Bytes, HostError, HostResult, Id, JsonObject, JsonValue, RawPayload, StreamReadParams,
    StreamReadResult, Target, U64,
};
use serial_workbench_ipc::serial_credentials::{
    read_http_bearer, validate_http_receiver, validate_http_reference,
};
use std::{
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
    },
    time::Duration,
};

pub(in super::super) struct Receiver {
    pub(in super::super) target: Target,
    pub(in super::super) authenticated: Option<Arc<Authenticated>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Post {
    url: String,
    start_event_seq: U64,
    batch: HttpPushBatch,
    #[serde(default)]
    retries: u8,
    auth_mode: String,
}

pub(in super::super) struct Authenticated {
    post: Post,
    name: String,
    tls: Option<rustls::ClientConfig>,
    attempts: AtomicU8,
}

fn denied() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "HTTP push destination or authentication not approved",
    )
}

fn invalid_batch() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "HTTP push batch does not match the preview",
    )
}

fn check_ca_support(version: &str) -> HostResult<()> {
    use serial_workbench_core::NodePackageVersion;
    if NodePackageVersion::try_from("0.8.0")?
        .is_upgrade_from(&NodePackageVersion::try_from(version)?)
    {
        return Err(denied());
    }
    Ok(())
}

pub(in super::super) fn authorize(
    package: &str,
    version: &str,
    action: &str,
    target: &Target,
    params: &JsonObject,
) -> HostResult<Option<Receiver>> {
    if !matches!(
        action,
        "swb.market.http-push.preview" | "swb.market.http-push.post"
    ) {
        return Ok(None);
    }
    let approved = std::env::var("SWB_HTTP_PUSH_URL").ok();
    let reference = std::env::var_os("SWB_HTTP_PUSH_AUTH_REF");
    let name = reference
        .as_ref()
        .map(|v| v.to_str().ok_or_else(denied))
        .transpose()?;
    let ca = std::env::var_os("SWB_HTTP_PUSH_CA_DER_BASE64");
    if ca.is_some() {
        // Old anonymous providers would silently fall back to their default trust roots.
        check_ca_support(version)?;
    }
    let ca = ca
        .as_ref()
        .map(|value| value.to_str().ok_or_else(denied))
        .transpose()?;
    authorize_receiver(
        package,
        action,
        target,
        params,
        approved.as_deref(),
        name,
        ca,
    )
}

fn authorize_receiver(
    package: &str,
    action: &str,
    target: &Target,
    params: &JsonObject,
    approved: Option<&str>,
    name: Option<&str>,
    ca: Option<&str>,
) -> HostResult<Option<Receiver>> {
    let Some(JsonValue::String(url)) = params.get("url") else {
        return Err(denied());
    };
    if package != "swb.market.http-push" || !permits(approved, Some(url)) {
        return Err(denied());
    }
    if ca.is_some() || name.is_some() {
        validate_http_receiver(url)?;
    }
    let tls = ca
        .map(|value| crate::private_ca::tls_config(value).ok_or_else(denied))
        .transpose()?;
    if let Some(name) = name {
        validate_http_reference(name)?;
    }
    if action == "swb.market.http-push.preview" {
        return Ok(None);
    }
    let authenticated = if let Some(name) = name {
        if !params.contains_key("authMode") || !params.contains_key("batch") {
            return Err(denied());
        }
        let post: Post = super::decode(params)?;
        if post.auth_mode != "host_bearer"
            || post.retries > 3
            || post.start_event_seq.get() == 0
            || post.batch.byte_count > 65536
            || !(1..=16).contains(
                &post
                    .batch
                    .end_event_seq
                    .get()
                    .saturating_sub(post.start_event_seq.get()),
            )
        {
            return Err(invalid_batch());
        }
        Some(Arc::new(Authenticated {
            attempts: AtomicU8::new(post.retries + 1),
            post,
            tls,
            name: name.to_owned(),
        }))
    } else {
        if params.contains_key("authMode") {
            return Err(denied());
        }
        None
    };
    let digest = crate::auth::hash(url.as_bytes());
    Ok(Some(Receiver {
        authenticated,
        target: Target {
            kind: "swb.market.http-push:receiver".try_into()?,
            id: digest.as_str().try_into()?,
            ..target.clone()
        },
    }))
}

// Field order is the HTTP Push v1 wire format. The plugin supplies only a digest,
// never a destination, header or free-form payload for the authenticated request.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Body<'a> {
    host_id: &'a Id,
    instance_epoch: U64,
    session_id: &'a Id,
    session_epoch: U64,
    events: Vec<Event<'a>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Event<'a> {
    event_seq: U64,
    byte_start: U64,
    byte_end: U64,
    bytes_base64: &'a Bytes,
}

impl Authenticated {
    pub(in super::super) fn range(&self, target: &Target) -> HostResult<StreamReadParams> {
        let post = &self.post;
        Ok(StreamReadParams {
            session_id: target.session_id.clone().ok_or_else(denied)?,
            session_epoch: target.session_epoch.ok_or_else(denied)?,
            start_event_seq: post.start_event_seq,
            max_events: (post.batch.end_event_seq.get() - post.start_event_seq.get()).into(),
            max_bytes: 65536.into(),
        })
    }
    pub(in super::super) fn body(
        &self,
        target: &Target,
        epoch: U64,
        page: &StreamReadResult,
    ) -> HostResult<Vec<u8>> {
        let range = self.range(target)?;
        let batch = &self.post.batch;
        if page.next_event_seq != batch.end_event_seq
            || page.events.len() as u64 != range.max_events.get()
        {
            return Err(invalid_batch());
        }
        let mut bytes = 0u64;
        let mut events = Vec::new();
        let mut offset = None;
        for (i, e) in page.events.iter().enumerate() {
            if e.host_id != target.host_id
                || e.instance_epoch != epoch
                || e.session_id != range.session_id
                || e.session_epoch != range.session_epoch
                || e.event_seq.get() != range.start_event_seq.get() + i as u64
                || matches!(e.payload, RawPayload::Gap(_))
            {
                return Err(invalid_batch());
            }
            let RawPayload::Rx(rx) = &e.payload else {
                continue;
            };
            if offset.is_some_and(|o| o != rx.byte_start) {
                return Err(invalid_batch());
            }
            let length = rx
                .byte_end
                .get()
                .checked_sub(rx.byte_start.get())
                .ok_or_else(invalid_batch)?;
            if length == 0
                && !rx
                    .message
                    .as_ref()
                    .is_some_and(|m| m.message_length.get() == 0 && m.fragment_offset.get() == 0)
            {
                return Err(invalid_batch());
            }
            bytes = bytes.checked_add(length).ok_or_else(invalid_batch)?;
            offset = Some(rx.byte_end);
            events.push(Event {
                event_seq: e.event_seq,
                byte_start: rx.byte_start,
                byte_end: rx.byte_end,
                bytes_base64: &rx.bytes_base64,
            });
        }
        if events.is_empty() || bytes != u64::from(batch.byte_count) {
            return Err(invalid_batch());
        }
        let body = serde_json::to_vec(&Body {
            host_id: &target.host_id,
            instance_epoch: epoch,
            session_id: &range.session_id,
            session_epoch: range.session_epoch,
            events,
        })
        .map_err(|_| invalid_batch())?;
        if crate::auth::hash(&body) != batch.sha256 {
            return Err(invalid_batch());
        }
        Ok(body)
    }

    // Only a retryable result can re-open the slot. A concurrent request or a
    // second call after success must not re-send the previous bytes.
    pub(in super::super) fn begin(&self, batch: &HttpPushBatch) -> HostResult<u8> {
        if batch != &self.post.batch {
            return Err(invalid_batch());
        }
        let left = self.attempts.swap(0, Ordering::AcqRel);
        left.checked_sub(1).ok_or_else(denied)
    }

    pub(in super::super) async fn send(
        self: &Arc<Self>,
        remaining: u8,
        body: Vec<u8>,
        host_id: Id,
        check: Arc<dyn Fn() -> HostResult<()> + Send + Sync>,
    ) -> HostResult<HttpPushResponse> {
        let bound = self.clone();
        let guard = check.clone();
        let request = super::blocking(move || {
            guard()?;
            let client = bound.client()?;
            let token = read_http_bearer(&host_id, &bound.post.url, &bound.name)
                .map_err(|_| unavailable())?;
            bound.request(client, body, token.as_ref())
        })
        .await?;
        self.execute(request, remaining, check.as_ref()).await
    }

    fn client(&self) -> HostResult<reqwest::Client> {
        let tls = match &self.tls {
            Some(config) => config.clone(),
            None => crate::https::platform_tls().map_err(|_| unavailable())?,
        };
        crate::https::direct_client(tls)
            .retry(reqwest::retry::never())
            .timeout(Duration::from_secs(3))
            .build()
            .map_err(|_| unavailable())
    }

    fn request(
        &self,
        client: reqwest::Client,
        body: Vec<u8>,
        token: &[u8],
    ) -> HostResult<reqwest::RequestBuilder> {
        let mut value = zeroize::Zeroizing::new(Vec::with_capacity(token.len() + 7));
        value.extend_from_slice(b"Bearer ");
        value.extend_from_slice(token);
        let mut auth = HeaderValue::from_bytes(&value).map_err(|_| unavailable())?;
        auth.set_sensitive(true);
        Ok(client
            .post(&self.post.url)
            .header(header::AUTHORIZATION, auth)
            .header(header::CONTENT_TYPE, "application/json")
            .header("Idempotency-Key", self.post.batch.sha256.as_str())
            .body(body))
    }
    async fn execute(
        &self,
        request: reqwest::RequestBuilder,
        remaining: u8,
        check: &(dyn Fn() -> HostResult<()> + Send + Sync),
    ) -> HostResult<HttpPushResponse> {
        check()?;
        let mut status = 0;
        let mut wait = None;
        if let Ok(response) = request.send().await {
            status = response.status().as_u16();
            if status > 599 {
                status = 0
            }
            if matches!(status, 408 | 429 | 500 | 502 | 503 | 504) {
                wait = response.headers().get(header::RETRY_AFTER).map(retry_after);
            }
        }
        if matches!(status, 0 | 408 | 429 | 500 | 502 | 503 | 504)
            && wait.as_deref().is_none_or(|v| v == "0")
        {
            self.attempts.store(remaining, Ordering::Release);
        }
        Ok(HttpPushResponse::Attempt {
            status,
            retry_after: wait,
        })
    }
}

// One receiver per Host. Cancellation may retire the Node reply before a real
// POST settles. Keep its slot and observe late rate limits independently.
#[derive(Default)]
pub(in super::super) struct ReceiverGate(
    tokio::sync::Mutex<Option<(std::time::Instant, Duration)>>,
);

impl ReceiverGate {
    pub(in super::super) async fn run(
        &self,
        work: impl Future<Output = HostResult<HttpPushResponse>>,
    ) -> HostResult<HttpPushResponse> {
        let Ok(mut deadline) = self.0.try_lock() else {
            return Ok(HttpPushResponse::Deferred {
                deferred_seconds: 0,
            });
        };
        if let Some((at, delay)) = *deadline {
            let left = delay.saturating_sub(at.elapsed());
            if !left.is_zero() {
                return Ok(HttpPushResponse::Deferred {
                    deferred_seconds: left.as_secs() + u64::from(left.subsec_nanos() != 0),
                });
            }
        }
        let result = work.await?;
        if let HttpPushResponse::Attempt {
            retry_after: Some(value),
            ..
        } = &result
            && let Ok(seconds) = value.parse::<u64>()
        {
            *deadline = Some((std::time::Instant::now(), Duration::from_secs(seconds)));
        }
        Ok(result)
    }
}

fn unavailable() -> HostError {
    HostError::new(
        "CREDENTIAL_UNAVAILABLE",
        "Authenticated HTTP push is unavailable",
    )
}

// Do not forward arbitrary response header text into the Node process.
fn retry_after(raw: &HeaderValue) -> String {
    let Ok(value) = raw.to_str() else {
        return String::new();
    };
    if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) {
        return value
            .parse::<u64>()
            .ok()
            .filter(|v| *v <= 9_007_199_254_740_991)
            .map(|v| v.to_string())
            .unwrap_or_default();
    }
    let Ok(date) = httpdate::parse_http_date(value) else {
        return String::new();
    };
    if httpdate::fmt_http_date(date) != value {
        return String::new();
    }
    date.duration_since(std::time::SystemTime::now())
        .unwrap_or_default()
        .as_nanos()
        .div_ceil(1_000_000_000)
        .to_string()
}

fn permits(approved: Option<&str>, requested: Option<&str>) -> bool {
    let Some(value) = approved else { return false };
    if requested != Some(value) || value.len() > 2048 || value.contains('\\') {
        return false;
    }
    url::Url::parse(value).is_ok_and(|url| {
        url.as_str() == value
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && (url.scheme() == "https"
                || (url.scheme() == "http"
                    && matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))))
    })
}

#[cfg(test)]
#[path = "http_push_tests.rs"]
mod authenticated_tests;

#[cfg(test)]
mod tests {
    use super::permits;
    #[test]
    fn requires_the_entire_configured_receiver() {
        let target = Some("https://receiver.example/rx");
        assert!(!permits(None, None));
        assert!(!permits(None, target));
        assert!(!permits(target, None));
        for url in [
            "https://receiver.example/rx/",
            "https://receiver.example:8443/rx",
            "https://other.example/rx",
        ] {
            assert!(!permits(target, Some(url)));
        }
        for url in [
            "https://receiver.example/rx",
            "http://127.0.0.1:8765/rx",
            "http://[::1]/rx",
        ] {
            assert!(permits(Some(url), Some(url)));
        }
    }

    #[test]
    fn rejects_invalid_operator_configuration_even_on_exact_match() {
        for url in [
            "",
            "http://receiver.example/rx",
            "http://localhost/rx",
            "https://user@receiver.example/rx",
            "https://receiver.example/?x",
            "https://receiver.example/#",
            "https://receiver.example:443/rx",
            "https://receiver.example/a/../rx",
            "https://receiver.example/a b",
            "file:///rx",
        ] {
            assert!(!permits(Some(url), Some(url)));
        }
    }
}
