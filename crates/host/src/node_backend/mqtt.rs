//! The approved MQTT provider owns MQTT flow control. Only the Host can replace the
//! one-use local CONNECT ticket with a broker password, over verified TLS.
use super::Authority;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use frames::Policy;
use serial_workbench_core::{
    BackendCleanup, HostError, HostResult, Id, JsonObject, JsonValue, SchemaObject, SchemaValue,
    TX_MAX_BYTES,
};
use serial_workbench_ipc::{identity::random_token, serial_credentials};
use std::{
    io,
    net::Ipv4Addr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    runtime::Handle,
    time::timeout,
};
use tokio_rustls::TlsConnector;
use tokio_util::sync::CancellationToken;

mod frames;
#[cfg(test)]
mod tests;

fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "MQTT authentication requires the configured TLS broker and a compatible provider",
    )
}

fn configured(key: &str) -> HostResult<Option<String>> {
    std::env::var_os(key)
        .map(|s| s.into_string().map_err(|_| invalid()))
        .transpose()
}

pub(super) fn check_request(
    params: &JsonObject,
    schema: &SchemaObject,
    configured: bool,
) -> HostResult<()> {
    let requested = matches!(params.get("hostAuth"), Some(JsonValue::Bool(true)));
    if params.contains_key("hostRelay")
        || requested != configured
        || (requested
            && !matches!(schema.get("properties"),Some(SchemaValue::Object(properties)) if properties.contains_key("hostAuth")))
    {
        return Err(invalid());
    }
    Ok(())
}

struct Broker {
    hostname: String,
    port: u16,
    username: String,
    tls: TlsConnector,
    policy: Policy,
}

fn tls_config(ca: Option<&str>) -> HostResult<rustls::ClientConfig> {
    let Some(ca) = ca else {
        return crate::https::platform_tls().map_err(|_| invalid());
    };
    if ca.len() > 44 * 1024 {
        return Err(invalid());
    }
    let mut roots = rustls::RootCertStore::empty();
    let der = STANDARD.decode(ca).map_err(|_| invalid())?;
    roots.add(der.into()).map_err(|_| invalid())?;
    Ok(rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|_| invalid())?
    .with_root_certificates(roots)
    .with_no_client_auth())
}

impl Broker {
    fn new(
        params: &JsonObject,
        approved: &str,
        username: String,
        ca: Option<&str>,
    ) -> HostResult<Self> {
        serial_credentials::validate_mqtt_broker(approved)?;
        serial_credentials::validate_mqtt_username(&username)?;
        let url = url::Url::parse(approved).map_err(|_| invalid())?;
        let text = |key: &str| match params.get(key) {
            Some(JsonValue::String(value)) => Some(value.as_str()),
            _ => None,
        };
        if text("url") != Some(approved) || params.get("hostAuth") != Some(&JsonValue::Bool(true)) {
            return Err(invalid());
        }
        let topic = |key| {
            text(key)
                .filter(|s| {
                    !s.is_empty()
                        && s.trim() == *s
                        && s.encode_utf16().count() <= 128
                        && !s.contains(['\0', '#', '+'])
                        && !s.starts_with("$share/")
                })
                .map(str::to_owned)
                .ok_or_else(invalid)
        };
        let subscribe = topic("subscribeTopic")?;
        let publish = topic("publishTopic")?;
        if subscribe == publish {
            return Err(invalid());
        }
        let qos = match params.get("qos") {
            Some(JsonValue::Number(value)) => serde_json::to_value(value)
                .ok()
                .and_then(|v| v.as_u64())
                .filter(|v| *v <= 2)
                .ok_or_else(invalid)? as u8,
            _ => return Err(invalid()),
        };
        let will = if params.contains_key("willTopic") || params.contains_key("willMessage") {
            let name = topic("willTopic")?;
            let body = text("willMessage").ok_or_else(invalid)?;
            if name == subscribe
                || name == publish
                || body.trim().is_empty()
                || body.contains('\0')
                || body.encode_utf16().count() > 256
            {
                return Err(invalid());
            }
            Some((name, body.to_owned()))
        } else {
            None
        };
        Ok(Self {
            hostname: url
                .host_str()
                .ok_or_else(invalid)?
                .trim_matches(['[', ']'])
                .to_owned(),
            port: url.port().ok_or_else(invalid)?,
            username,
            tls: TlsConnector::from(Arc::new(tls_config(ca)?)),
            policy: Policy {
                subscribe,
                publish,
                qos,
                will,
            },
        })
    }
}

#[derive(Debug)]
pub(super) struct Relay {
    stop: CancellationToken,
    task: tokio::task::JoinHandle<()>,
    clean: Arc<AtomicBool>,
}

impl Relay {
    pub(super) fn released(&self) -> bool {
        self.stop.cancel();
        self.task.is_finished()
    }
}

impl BackendCleanup for Relay {
    fn poll(&self) -> Option<HostResult<()>> {
        self.released().then(|| {
            if self.clean.load(Ordering::Acquire) {
                Ok(())
            } else {
                Err(HostError::new(
                    "CONTROL_UNKNOWN",
                    "MQTT disconnect was not confirmed",
                ))
            }
        })
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.stop.cancel();
        self.task.abort();
    }
}

pub(super) fn start(
    runtime: &Handle,
    host_id: &Id,
    params: &mut JsonObject,
    authorize: Authority,
) -> HostResult<Relay> {
    start_with(runtime, params, authorize, |url, username, name| {
        serial_credentials::read_mqtt_password(host_id, url, username, name)
    })
}

fn start_with<P: AsRef<[u8]> + Send + Sync + 'static>(
    runtime: &Handle,
    params: &mut JsonObject,
    authorize: Authority,
    read: impl FnOnce(&str, &str, &str) -> HostResult<P>,
) -> HostResult<Relay> {
    let approved = configured("SWB_MQTT_URL")?.ok_or_else(invalid)?;
    let name = configured("SWB_MQTT_AUTH_REF")?.ok_or_else(invalid)?;
    let username = configured("SWB_MQTT_USERNAME")?.ok_or_else(invalid)?;
    let broker = Broker::new(
        params,
        &approved,
        username,
        configured("SWB_MQTT_CA_DER_BASE64")?.as_deref(),
    )?;
    authorize()?;
    let password = read(&approved, &broker.username, &name)?;
    authorize()?;
    let listener = runtime.block_on(listen()).map_err(|_| unavailable())?;
    let port = listener.local_addr().map_err(|_| unavailable())?.port();
    let ticket = random_token().as_str().to_owned();
    let offer = serde_json::from_value(serde_json::json!({"port":port,"ticket":ticket}))
        .map_err(|_| invalid())?;
    params.insert("hostRelay".into(), offer);
    let stop = CancellationToken::new();
    let run = serve(listener, broker, ticket, password, authorize, stop.clone());
    let clean = Arc::new(AtomicBool::new(false));
    let receipt = clean.clone();
    let task = runtime.spawn(async move {
        if run.await.is_ok() {
            receipt.store(true, Ordering::Release);
        }
    });
    Ok(Relay { stop, task, clean })
}

fn unavailable() -> HostError {
    HostError::new("BACKEND_DISCONNECTED", "MQTT relay unavailable")
}

async fn listen() -> io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await
}

fn bad_packet() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}

// Read one bounded MQTT packet. No prefix goes to the broker until the entire
// packet fits the granted topic and QoS. Reject overlong remaining lengths.
async fn packet(
    input: &mut (impl AsyncRead + Unpin),
    limit: usize,
    bytes: &mut Vec<u8>,
) -> io::Result<usize> {
    bytes.clear();
    bytes.push(input.read_u8().await?);
    let mut size = 0;
    for shift in [0, 7, 14, 21] {
        let digit = input.read_u8().await?;
        bytes.push(digit);
        size |= usize::from(digit & 127) << shift;
        if size > limit || (shift != 0 && digit == 0) {
            return Err(bad_packet());
        }
        if digit & 128 == 0 {
            let start = bytes.len();
            bytes.resize(start + size, 0);
            input.read_exact(&mut bytes[start..]).await?;
            return Ok(start);
        }
    }
    Err(bad_packet())
}

async fn check(authorize: &Authority) -> io::Result<()> {
    let check = authorize.clone();
    tokio::task::spawn_blocking(move || check())
        .await
        .map_err(io::Error::other)?
        .map_err(|_| io::Error::from(io::ErrorKind::PermissionDenied))
}

async fn serve(
    listener: TcpListener,
    broker: Broker,
    ticket: String,
    password: impl AsRef<[u8]>,
    authorize: Authority,
    stop: CancellationToken,
) -> io::Result<()> {
    let handshake = async {
        let (mut local, _) = listener.accept().await?;
        drop(listener);
        let mut bytes = Vec::new();
        let start = packet(&mut local, 2048, &mut bytes).await?;
        if bytes[0] != 0x10 {
            return Err(bad_packet());
        }
        let frame = broker
            .policy
            .connect(
                &bytes[start..],
                &ticket,
                &broker.username,
                password.as_ref(),
            )
            .ok_or_else(bad_packet)?;
        let name = rustls::pki_types::ServerName::try_from(broker.hostname.clone())
            .map_err(|_| bad_packet())?;
        let connect = async {
            check(&authorize).await?;
            let remote = TcpStream::connect((broker.hostname.as_str(), broker.port)).await?;
            let mut remote = broker.tls.connect(name, remote).await?;
            check(&authorize).await?;
            remote.write_all(&frame).await?;
            remote.flush().await?;
            Ok::<_, io::Error>(remote)
        };
        // The provider waits three seconds for CONNACK. EOF or any further local
        // packet before CONNECT has left the Host invalidates the handshake.
        let remote = tokio::select! {
            biased;
            _=local.read_u8()=>return Err(bad_packet()),
            result=timeout(Duration::from_millis(2500),connect)=>result??,
        };
        Ok((local, remote))
    };
    let (mut local, mut remote) = tokio::select! {
        biased;
        _=stop.cancelled()=>return Err(io::ErrorKind::Interrupted.into()),
        result=timeout(Duration::from_secs(6),handshake)=>result??,
    };
    drop(password);
    drop(authorize);
    let (mut reader, mut writer) = local.split();
    let (mut rx, tx) = tokio::io::split(&mut remote);
    // A clean provider close queues DISCONNECT before reporting completion. Give
    // that packet time to drain even if the owner has already released the lane.
    let outgoing = forward(&broker.policy, &mut reader, tx, &stop);
    tokio::pin!(outgoing);
    tokio::select! {
        biased;
        result=&mut outgoing=>result,
        _=tokio::io::copy(&mut rx,&mut writer)=>Err(io::ErrorKind::UnexpectedEof.into()),
        _=stop.cancelled()=>timeout(Duration::from_millis(500),outgoing).await?,
    }
}

async fn forward(
    policy: &Policy,
    mut local: impl AsyncRead + Unpin,
    mut remote: impl AsyncWrite + Unpin,
    stop: &CancellationToken,
) -> io::Result<()> {
    let mut bytes = Vec::new();
    loop {
        let start = packet(&mut local, TX_MAX_BYTES + 512, &mut bytes).await?;
        let header = bytes[0];
        if !policy.allows(header, &bytes[start..]) || (stop.is_cancelled() && header != 0xe0) {
            return Err(bad_packet());
        }
        remote.write_all(&bytes).await?;
        remote.flush().await?;
        if header == 0xe0 {
            return remote.shutdown().await;
        }
    }
}
