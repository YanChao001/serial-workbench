//! 系统身份 WSS。现有设备 owner 持有套接字并结算收发。
use super::CheckAuthorization;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use super::certificate_usage::is_ca_certificate;
#[cfg(target_os = "linux")]
use super::linux_identity;
#[cfg(target_os = "macos")]
use super::macos_identity;
#[cfg(windows)]
use super::windows_identity::{CertificateStore, is_ca_certificate};
use crate::{
    device::{plugin_transport, sessions},
    node_backend::RegisteredTransport,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use futures_util::{Sink, SinkExt, StreamExt};
use rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, Error, RootCertStore, SignatureScheme,
    client::{
        Resumption, WebPkiServerVerifier,
        danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    },
    crypto::CryptoProvider,
    pki_types::{CertificateDer, ServerName, UnixTime},
    sign::{CertifiedKey, SingleCertAndKey},
};
#[cfg(windows)]
use schannel::{cert_context::ValidUses, cert_store::CertStore};
use serial_workbench_core::*;
use std::{
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    task::{Context, Poll, Waker},
    time::{Duration, Instant},
};
use tokio::{io::AsyncWriteExt, net::TcpStream, runtime::Handle, time::timeout};
use tokio_rustls::{TlsConnector, client::TlsStream};
use tokio_tungstenite::{
    WebSocketStream, client_async_with_config,
    tungstenite::{Message, protocol::WebSocketConfig},
};

const MESSAGE_LIMIT: usize = 128 * 1024;
const OPEN_WAIT: Duration = Duration::from_secs(5);
const CLOSE_WAIT: Duration = Duration::from_secs(2);
type Socket = WebSocketStream<TlsStream<TcpStream>>;
type OwnedSocket = Arc<Mutex<Option<Socket>>>;

#[cfg(all(test, windows))]
pub(in crate::device) type TestCertificateStore = Arc<dyn Fn() -> CertificateStore + Send + Sync>;

pub(in crate::device) fn open_with_identity(
    provider: RegisteredTransport,
    parameters: JsonObject,
    fingerprint: Digest,
    authorize: CheckAuthorization,
    runtime: Handle,
    #[cfg(all(test, windows))] test_store: Option<TestCertificateStore>,
) -> BackendResult<Box<dyn Transport>> {
    authorize()?;
    provider.current()?;
    let fingerprint = decode_digest(&fingerprint);
    #[cfg(all(test, windows))]
    let store = match test_store {
        Some(open) => open(),
        None => CertificateStore::current_user()?,
    };
    #[cfg(all(not(test), windows))]
    let store = CertificateStore::current_user()?;
    #[cfg(windows)]
    let (identity, signed) = store.identity(&fingerprint, authorize.clone())?;
    #[cfg(windows)]
    drop(store);
    #[cfg(target_os = "macos")]
    let (identity, signed) = macos_identity::client_identity(&fingerprint, authorize.clone())?;
    #[cfg(target_os = "linux")]
    let (identity, signed) =
        linux_identity::client_identity(&fingerprint, authorize.clone(), &runtime)?;
    let current = Arc::new(move || provider.current());
    open(current, parameters, identity, signed, authorize, runtime)
}

fn open(
    current: CheckAuthorization,
    parameters: JsonObject,
    identity: CertifiedKey,
    signed: Arc<AtomicBool>,
    authorize: CheckAuthorization,
    runtime: Handle,
) -> BackendResult<Box<dyn Transport>> {
    let Some(JsonValue::String(raw_url)) = parameters.get("url") else {
        return Err(invalid().into());
    };
    if raw_url.len() > 2048
        || raw_url
            .bytes()
            .any(|byte| byte <= b' ' || byte == 0x7f || byte == b'\\')
        || !raw_url
            .get(..6)
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case("wss://"))
    {
        return Err(invalid().into());
    }
    let url = url::Url::parse(raw_url).map_err(|_| invalid())?;
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return Err(invalid().into());
    }
    let host = match url.host().ok_or_else(invalid)? {
        url::Host::Domain(name) => name.to_owned(),
        url::Host::Ipv4(address) => address.to_string(),
        url::Host::Ipv6(address) => address.to_string(),
    };
    let server_name = ServerName::try_from(host.clone()).map_err(|_| invalid())?;
    let port = url.port_or_known_default().ok_or_else(invalid)?;
    let text =
        matches!(parameters.get("sendType"), Some(JsonValue::String(kind)) if kind == "text");
    let config = client_tls_config(&parameters, identity)?;
    let limits = WebSocketConfig::default()
        .read_buffer_size(16 * 1024)
        .write_buffer_size(0)
        .max_write_buffer_size(2 * MESSAGE_LIMIT)
        .max_message_size(Some(MESSAGE_LIMIT))
        .max_frame_size(Some(MESSAGE_LIMIT));
    let socket = runtime.block_on(async {
        timeout(OPEN_WAIT, async {
            authorize()?;
            current()?;
            let socket = TcpStream::connect((host.as_str(), port))
                .await
                .map_err(|_| open_failed())?;
            authorize()?;
            let connected = TlsConnector::from(Arc::new(config))
                .connect(server_name, socket)
                .await;
            authorize()?;
            let tls = connected.map_err(|_| open_failed())?;
            if !signed.load(Ordering::Acquire) {
                return Err(HostError::new(
                    "TLS_CLIENT_IDENTITY_UNUSED",
                    "The WSS peer did not request this client identity",
                ));
            }
            let (websocket, _) = client_async_with_config(url.as_str(), tls, Some(limits))
                .await
                .map_err(|_| open_failed())?;
            authorize()?;
            current()?;
            Ok(websocket)
        })
        .await
        .map_err(|_| open_failed())?
    })?;
    Ok(Box::new(SystemWebSocket {
        runtime,
        current,
        socket: Arc::new(Mutex::new(Some(socket))),
        text,
        fragment: None,
    }))
}

fn client_tls_config(params: &JsonObject, identity: CertifiedKey) -> HostResult<ClientConfig> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let verifier: Arc<dyn ServerCertVerifier> = match params.get("caCertificatesDer") {
        Some(JsonValue::Array(certificates)) => {
            let mut roots = RootCertStore::empty();
            for value in certificates {
                let JsonValue::String(encoded) = value else {
                    return Err(invalid());
                };
                let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
                if !is_ca_certificate(&bytes) {
                    return Err(invalid());
                }
                roots
                    .add(CertificateDer::from(bytes))
                    .map_err(|_| invalid())?;
            }
            WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider.clone())
                .build()
                .map_err(|_| open_failed())?
        }
        None => system_server_verifier(provider.clone())?,
        Some(_) => return Err(invalid()),
    };
    let fingerprints = match params.get("peerCertificateSha256") {
        None => Vec::new(),
        Some(JsonValue::Array(items)) if (1..=2).contains(&items.len()) => items
            .iter()
            .map(|value| {
                let JsonValue::String(text) = value else {
                    return Err(invalid());
                };
                let digest = text.replace(':', "").to_ascii_lowercase();
                Digest::try_from(digest.as_str()).map(|digest| decode_digest(&digest))
            })
            .collect::<HostResult<_>>()?,
        _ => return Err(invalid()),
    };
    let mut config = ClientConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|_| open_failed())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PinnedServer {
            verifier,
            fingerprints,
        }))
        .with_client_cert_resolver(Arc::new(SingleCertAndKey::from(identity)));
    config.resumption = Resumption::disabled();
    Ok(config)
}

#[cfg(windows)]
fn system_server_verifier(
    provider: Arc<CryptoProvider>,
) -> HostResult<Arc<dyn ServerCertVerifier>> {
    let store = CertStore::open_current_user("ROOT").map_err(|_| open_failed())?;
    let mut roots = RootCertStore::empty();
    roots.add_parsable_certificates(
        store
            .certs()
            .filter(|certificate| {
                certificate.is_time_valid().unwrap_or(false)
                    && match certificate.valid_uses() {
                        Ok(ValidUses::All) => true,
                        Ok(ValidUses::Oids(uses)) => {
                            uses.iter().any(|oid| oid == "1.3.6.1.5.5.7.3.1")
                        }
                        Err(_) => false,
                    }
            })
            .map(|certificate| CertificateDer::from(certificate.to_der().to_vec())),
    );
    Ok(
        WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider)
            .build()
            .map_err(|_| open_failed())?,
    )
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn system_server_verifier(
    provider: Arc<CryptoProvider>,
) -> HostResult<Arc<dyn ServerCertVerifier>> {
    let verifier = rustls_platform_verifier::Verifier::new(provider).map_err(|_| open_failed())?;
    Ok(Arc::new(verifier))
}

#[derive(Debug)]
struct PinnedServer {
    verifier: Arc<dyn ServerCertVerifier>,
    fingerprints: Vec<[u8; 32]>,
}
impl ServerCertVerifier for PinnedServer {
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        chain: &[CertificateDer<'_>],
        name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        let verified = self
            .verifier
            .verify_server_cert(leaf, chain, name, ocsp, now)?;
        let digest = ring::digest::digest(&ring::digest::SHA256, leaf.as_ref());
        if self.fingerprints.is_empty()
            || self.fingerprints.iter().any(|pin| pin == digest.as_ref())
        {
            Ok(verified)
        } else {
            Err(Error::InvalidCertificate(
                CertificateError::ApplicationVerificationFailure,
            ))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.verifier
            .verify_tls12_signature(message, cert, signature)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.verifier
            .verify_tls13_signature(message, cert, signature)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.verifier.supported_verify_schemes()
    }
}

struct SystemWebSocket {
    runtime: Handle,
    current: CheckAuthorization,
    socket: OwnedSocket,
    text: bool,
    fragment: Option<(Vec<u8>, MessageFragment)>,
}

impl Transport for SystemWebSocket {
    fn capabilities(&self) -> TransportCapabilities {
        TransportCapabilities {
            semantics: TransportSemantics::Message,
            ..plugin_transport::capabilities()
        }
    }

    fn read(&mut self, limit: usize, wait: Duration) -> BackendResult<ReadBlock> {
        if limit == 0 {
            return Ok(plugin_transport::empty_read());
        }
        (self.current)()?;
        if self.fragment.is_none() {
            let mut guard = self.socket.lock().map_err(|_| disconnected())?;
            let socket = guard.as_mut().ok_or_else(disconnected)?;
            let frame = self
                .runtime
                .block_on(async { timeout(wait, socket.next()).await });
            let (bytes, kind) = match frame {
                Ok(Some(Ok(Message::Text(text)))) => (text.as_bytes().to_vec(), "text"),
                Ok(Some(Ok(Message::Binary(bytes)))) => (bytes.to_vec(), "binary"),
                Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) | Err(_) => {
                    return Ok(plugin_transport::empty_read());
                }
                Ok(Some(Ok(Message::Close(_)))) => {
                    self.runtime.block_on(async {
                        let _ = timeout(CLOSE_WAIT, async {
                            let _ = socket.flush().await;
                            let _ = socket.get_mut().shutdown().await;
                        })
                        .await;
                    });
                    guard.take();
                    return Err(disconnected().into());
                }
                _ => return Err(disconnected().into()),
            };
            let length = bytes.len() as u64;
            self.fragment = Some((
                bytes,
                MessageFragment {
                    message_id: sessions::new_id(),
                    fragment_offset: 0.into(),
                    message_length: length.into(),
                    message_type: kind.into(),
                },
            ));
        }
        let (bytes, meta) = self.fragment.as_mut().expect("message loaded");
        let start = meta.fragment_offset.get() as usize;
        let end = start + limit.min(bytes.len() - start);
        let result = ReadBlock {
            bytes: Arc::from(&bytes[start..end]),
            message: Some(meta.clone()),
        };
        if end == bytes.len() {
            self.fragment = None;
        } else {
            meta.fragment_offset = (end as u64).into();
        }
        Ok(result)
    }

    fn begin_write(
        &mut self,
        bytes: WritePayload,
        wait: Duration,
        cancelled: Arc<AtomicBool>,
        closing: Arc<AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        (self.current)()?;
        if bytes.len() > MESSAGE_LIMIT {
            return Err(HostError::new("LIMIT_EXCEEDED", "WSS message exceeds 128 KiB").into());
        }
        let frame = if self.text {
            let text = std::str::from_utf8(&bytes).map_err(|_| invalid())?;
            Message::Text(text.to_owned().into())
        } else {
            Message::Binary(bytes.to_vec().into())
        };
        Ok(Box::new(SystemWrite {
            socket: self.socket.clone(),
            current: self.current.clone(),
            bytes,
            frame: Some(frame),
            deadline: Instant::now().checked_add(wait).ok_or_else(invalid)?,
            cancelled,
            closing,
            dispatched: false,
        }))
    }

    fn configure(&mut self, _: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        Err(unsupported().into())
    }
    fn control(&mut self, _: ControlCommand) -> BackendResult<ControlResult> {
        Err(unsupported().into())
    }
    fn begin_drain(&mut self, _: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        Err(unsupported().into())
    }

    fn close(&mut self) -> BackendResult<()> {
        let socket = self.socket.lock().map_err(|_| disconnected())?.take();
        if let Some(mut socket) = socket {
            self.runtime.block_on(async {
                let _ = timeout(CLOSE_WAIT, async {
                    if socket.send(Message::Close(None)).await.is_ok() {
                        while let Some(Ok(message)) = socket.next().await {
                            if matches!(message, Message::Close(_)) {
                                break;
                            }
                        }
                    }
                    let _ = socket.get_mut().shutdown().await;
                })
                .await;
            });
        }
        Ok(())
    }
}

struct SystemWrite {
    socket: OwnedSocket,
    current: CheckAuthorization,
    bytes: WritePayload,
    frame: Option<Message>,
    deadline: Instant,
    cancelled: Arc<AtomicBool>,
    closing: Arc<AtomicBool>,
    dispatched: bool,
}
impl SystemWrite {
    fn drive(&mut self) -> Poll<HostResult<()>> {
        (self.current)()?;
        if self.cancelled.load(Ordering::Acquire) || self.closing.load(Ordering::Acquire) {
            return Poll::Ready(Err(HostError::new("CANCELLED", "WSS write was cancelled")));
        }
        if Instant::now() >= self.deadline {
            return Poll::Ready(Err(HostError::new("WRITE_TIMEOUT", "WSS write expired")));
        }
        let mut guard = self.socket.lock().map_err(|_| disconnected())?;
        let mut socket = Pin::new(guard.as_mut().ok_or_else(disconnected)?);
        let cx = &mut Context::from_waker(Waker::noop());
        if self.frame.is_some() {
            match socket.as_mut().poll_ready(cx).map_err(|_| disconnected()) {
                Poll::Ready(Ok(())) => {}
                other => return other,
            }
            let frame = self.frame.take().expect("write frame present");
            self.dispatched = true;
            socket
                .as_mut()
                .start_send(frame)
                .map_err(|_| disconnected())?;
        }
        socket.poll_flush(cx).map_err(|_| disconnected())
    }

    fn abort(&mut self) -> Vec<ByteRange> {
        if !self.dispatched {
            return Vec::new();
        }
        self.dispatched = false;
        if let Ok(mut socket) = self.socket.lock() {
            socket.take();
        }
        plugin_transport::prefix(self.bytes.len())
    }
}
impl PendingWrite for SystemWrite {
    fn poll(&mut self) -> Option<BackendResult<BackendWrite>> {
        match self.drive() {
            Poll::Pending => None,
            Poll::Ready(Ok(())) => {
                self.dispatched = false;
                Some(Ok(BackendWrite {
                    accepted_ranges: plugin_transport::prefix(self.bytes.len()),
                    unknown_ranges: Vec::new(),
                    error: None,
                }))
            }
            Poll::Ready(Err(error)) => {
                let unknown_ranges = self.abort();
                Some(Ok(BackendWrite {
                    accepted_ranges: Vec::new(),
                    error: Some(if unknown_ranges.is_empty() {
                        error
                    } else {
                        HostError::new(
                            "CONTROL_UNKNOWN",
                            "WSS write was dispatched without local confirmation",
                        )
                    }),
                    unknown_ranges,
                }))
            }
        }
    }
}
impl Drop for SystemWrite {
    fn drop(&mut self) {
        self.abort();
    }
}

fn decode_digest(digest: &Digest) -> [u8; 32] {
    std::array::from_fn(|index| {
        u8::from_str_radix(&digest.as_str()[index * 2..index * 2 + 2], 16)
            .expect("validated SHA-256")
    })
}
fn open_failed() -> HostError {
    HostError::new(
        "PLUGIN_TRANSPORT_OPEN_FAILED",
        "System client identity WSS could not connect",
    )
}
fn disconnected() -> HostError {
    HostError::new("BACKEND_DISCONNECTED", "System client identity WSS ended")
}
fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Invalid WSS client identity connection parameters",
    )
}
fn unsupported() -> HostError {
    HostError::new("UNSUPPORTED_CAPABILITY", "WSS has no serial controls")
}

#[cfg(all(test, windows))]
mod host_tests;
#[cfg(test)]
mod tests;
