//! 生命周期只经已核验的 Node 进程启动；数据面进入独立、有界的会话线路。
use super::{Authority, ExitObservation, NodeBackend, RegisteredHandler, Request, error, pipes};
use crate::device::plugin_transport::{PendingPluginTransport, capabilities};
use serial_workbench_core::*;
use std::{
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Duration,
};

pub(super) struct TransportEndpoint {
    pub address: String,
    pub credential: ContextToken,
}

#[derive(Clone)]
pub(crate) struct RegisteredTransport {
    registration: Weak<()>,
    handler: RegisteredHandler,
    stop: Arc<AtomicBool>,
}

impl NodeBackend {
    pub(crate) fn registered_transports(&self) -> HostResult<Vec<RegisteredTransport>> {
        if self.is_finished() || self.stop.load(Ordering::Acquire) {
            return Ok(Vec::new());
        }
        Ok(self
            .registrations
            .transports()?
            .into_iter()
            .map(|(entry, registration)| RegisteredTransport {
                registration,
                handler: self.bound_handler(entry),
                stop: self.stop.clone(),
            })
            .collect())
    }
}

impl RegisteredTransport {
    pub(crate) fn owner_accepting(&self) -> bool {
        self.registration.strong_count() != 0
            && !self.stop.load(Ordering::Acquire)
            && !self.handler.finished.load(Ordering::Acquire)
    }

    pub(crate) fn spec(&self) -> &ActionSpec {
        self.handler.spec()
    }

    pub(crate) fn instance_id(&self) -> &Id {
        self.handler.instance_id()
    }

    pub(crate) fn device_id(&self) -> Id {
        Self::device_id_for_action(self.spec().action_id.as_str())
    }

    pub(crate) fn device_id_for_action(action: &str) -> Id {
        let digest = crate::auth::hash(action.as_bytes());
        Id::try_from(format!("plugin:{}", digest.as_str()).as_str())
            .expect("bounded plugin device id")
    }

    pub(crate) fn descriptor(&self, host_id: &Id) -> DeviceDescriptor {
        DeviceDescriptor {
            device_id: self.device_id(),
            host_id: host_id.clone(),
            system_name: self.spec().action_id.as_str().to_owned(),
            description: None,
            manufacturer: None,
            driver: Some(self.handler.package().as_str().to_owned()),
            fingerprint: DeviceFingerprint {
                transport: DeviceTransportKind::Plugin,
                vid: None,
                pid: None,
                serial_number: None,
                topology_path: None,
                evidence: IdentityEvidence::Unreliable,
            },
            capabilities: capabilities(),
        }
    }

    pub(crate) fn current(&self) -> HostResult<()> {
        if !self.owner_accepting() {
            return Err(error(
                "NODE_BACKEND_INTERRUPTED",
                "backendTransportOwnerEnded",
            ));
        }
        (self.handler.authority)()?;
        self.handler
            .registrations
            .validate_transport(self.handler.package(), &self.handler.definition)
    }

    fn is_mqtt(&self) -> bool {
        self.handler.package().as_str() == "swb.market.mqtt"
            && self.spec().action_id.as_str() == "swb.market.mqtt.connect"
    }

    pub(crate) fn normalize_open_parameters(
        &self,
        mut params: JsonObject,
    ) -> HostResult<(JsonObject, Option<Digest>)> {
        if self.is_mqtt() {
            super::mqtt::check_request(
                &params,
                &self.spec().input_schema,
                std::env::var_os("SWB_MQTT_AUTH_REF").is_some(),
            )?;
        }
        let identity = if self.is_websocket() {
            let invalid = || {
                HostError::new(
                    "INVALID_ARGUMENT",
                    "A client certificate must be a public SHA-256 fingerprint",
                )
            };
            params
                .remove(WSS_CLIENT_CERTIFICATE_PARAMETER)
                .map(|value| {
                    let JsonValue::String(fingerprint) = value else {
                        return Err(invalid());
                    };
                    Digest::try_from(fingerprint.as_str()).map_err(|_| invalid())
                })
                .transpose()?
        } else {
            None
        };
        let normalized = self.handler.normalize_parameters(&params)?;
        // The signed 0.1.1 provider checks a textual "ff" prefix, which also
        // matches 00ff::/16 after zero compression. Check the actual group before binding.
        if self.handler.package().as_str() == "swb.builtin.udp"
            && self.spec().action_id.as_str() == "swb.builtin.udp.transport"
            && matches!(normalized.get("family"), Some(JsonValue::String(family)) if family == "ipv6")
            && matches!(normalized.get("mode"), Some(JsonValue::String(mode)) if mode == "multicast")
            && !matches!(normalized.get("host"), Some(JsonValue::String(address))
                if address.parse::<std::net::Ipv6Addr>().is_ok_and(|ip| ip.is_multicast()))
        {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "IPv6 multicast requires a group in ff00::/8",
            ));
        }
        Ok((normalized, identity))
    }

    pub(crate) fn is_websocket(&self) -> bool {
        self.handler.package().as_str() == "swb.builtin.websocket"
            && self.spec().action_id.as_str() == BUILTIN_WEBSOCKET_TRANSPORT_ACTION
    }

    pub(crate) fn is_signed_websocket(&self) -> bool {
        self.is_websocket()
            && crate::node_packages::is_current_websocket_archive(self.handler.archive_sha256())
    }

    pub(crate) fn websocket_ca_reference(
        &self,
        params: &JsonObject,
    ) -> HostResult<Option<ObjectRef>> {
        if !self.is_websocket() {
            return Ok(None);
        }
        let Some(reference) = params.get("caCertificateRef") else {
            return Ok(None);
        };
        if !self.is_signed_websocket() {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "CA import requires the signed WebSocket transport",
            ));
        }
        let client =
            !matches!(params.get("role"), Some(JsonValue::String(role)) if role != "client");
        let secure = matches!(params.get("url"), Some(JsonValue::String(url))
            if url.get(..6).is_some_and(|prefix| prefix.eq_ignore_ascii_case("wss://")));
        let invalid = || {
            HostError::new(
                "INVALID_ARGUMENT",
                "A CA certificate reference requires a WSS client",
            )
        };
        if !client || !secure {
            return Err(invalid());
        }
        serde_json::from_value(serde_json::to_value(reference).map_err(|_| invalid())?)
            .map(Some)
            .map_err(|_| invalid())
    }

    fn is_rfc2217(&self) -> bool {
        matches!(
            (
                self.handler.package().as_str(),
                self.spec().action_id.as_str()
            ),
            ("swb.builtin.rfc2217", "swb.builtin.rfc2217.transport")
                | ("reference.rfc2217", "reference.rfc2217.transport")
        )
    }

    pub(crate) fn apply_session_configuration(
        &self,
        params: &JsonObject,
        configuration: &mut SerialConfiguration,
    ) -> HostResult<()> {
        if !self.is_rfc2217() {
            return Ok(());
        }
        let invalid = || HostError::new("INVALID_ARGUMENT", "Invalid RFC 2217 serial settings");
        let integer = |value: &SafeInteger| {
            serde_json::to_value(value)
                .ok()
                .and_then(|encoded| encoded.as_u64())
                .ok_or_else(invalid)
        };
        let baud_rate = match params.get("baudRate") {
            Some(JsonValue::Number(value)) => {
                u32::try_from(integer(value)?).map_err(|_| invalid())?
            }
            _ => return Err(invalid()),
        };
        configuration.baud_rate = PositiveU64::try_from(U64::from(u64::from(baud_rate)))?;
        configuration.data_bits = match params.get("dataBits") {
            None => DataBits::Eight,
            Some(JsonValue::Number(value)) => match integer(value)? {
                5 => DataBits::Five,
                6 => DataBits::Six,
                7 => DataBits::Seven,
                8 => DataBits::Eight,
                _ => return Err(invalid()),
            },
            _ => return Err(invalid()),
        };
        let setting = |name, default| match params.get(name) {
            Some(JsonValue::String(value)) => Ok(value.as_str()),
            None => Ok(default),
            _ => Err(invalid()),
        };
        configuration.parity = match setting("parity", "none")? {
            "none" => Parity::None,
            "odd" => Parity::Odd,
            "even" => Parity::Even,
            "mark" => Parity::Mark,
            "space" => Parity::Space,
            _ => return Err(invalid()),
        };
        configuration.stop_bits = match setting("stopBits", "1")? {
            "1" => StopBits::One,
            "1.5" => StopBits::OnePointFive,
            "2" => StopBits::Two,
            _ => return Err(invalid()),
        };
        configuration.flow_control = match setting("flowControl", "none")? {
            "none" => FlowControl::None,
            "hardware" => FlowControl::RtsCts,
            "software" => FlowControl::XonXoff,
            _ => return Err(invalid()),
        };
        Ok(())
    }

    pub(crate) fn open(
        &self,
        mut params: JsonObject,
        authorize: Authority,
        host_id: &Id,
        runtime: &tokio::runtime::Handle,
    ) -> BackendResult<Box<dyn Transport>> {
        self.current()?;
        authorize()?;
        let rfc2217 = self.is_rfc2217();
        let waiting = PendingPluginTransport::listen()?.with_rfc2217_diagnostics(rfc2217);
        let endpoint = TransportEndpoint {
            address: waiting.address().to_string(),
            credential: waiting.credential().clone(),
        };
        let authenticated =
            self.is_mqtt() && params.get("hostAuth") == Some(&JsonValue::Bool(true));
        let mut waiting = waiting;
        let relay = if authenticated {
            let registration = self.clone();
            let check = authorize.clone();
            let current: Authority = Arc::new(move || {
                registration.current()?;
                check()
            });
            let relay = Arc::new(super::mqtt::start(runtime, host_id, &mut params, current)?);
            waiting = waiting.with_close_receipt(relay.clone());
            Some(relay)
        } else {
            None
        };
        let cleanup = Arc::new(TransportOwnerCleanup {
            relay,
            stop: self.stop.clone(),
            requests: self.handler.requests.clone(),
            observation: self.handler.observation.clone(),
            finished: self.handler.finished.clone(),
        });
        let (reply, response) = mpsc::sync_channel(1);
        let registration = self.clone();
        let check = authorize.clone();
        self.handler
            .requests
            .try_send(Request::OpenTransport {
                package: self.handler.package().clone(),
                definition: self.handler.definition.clone(),
                endpoint,
                params,
                authorize: Arc::new(move || {
                    registration.current()?;
                    check()
                }),
                reply,
            })
            .map_err(|cause| match cause {
                mpsc::TrySendError::Full(_) => error("HOST_BUSY", "backendTransportQueue"),
                mpsc::TrySendError::Disconnected(_) => {
                    error("NODE_BACKEND_INTERRUPTED", "backendTransportOwnerEnded")
                }
            })?;
        // Node 收到 start 前只连接 Host 私有线路，尚未调用 provider.open。
        response
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| {
                error(
                    "NODE_BACKEND_INTERRUPTED",
                    "backendTransportStartUnconfirmed",
                )
            })??;
        // RFC 2217 先完成自己的三秒有界协商与断连，再回报终态。
        let open_wait = Duration::from_secs(if authenticated {
            7
        } else if rfc2217 {
            4
        } else {
            2
        });
        waiting.with_cleanup(cleanup).accept(open_wait, || {
            self.current()?;
            authorize()
        })
    }
}

struct TransportOwnerCleanup {
    relay: Option<Arc<super::mqtt::Relay>>,
    stop: Arc<AtomicBool>,
    requests: pipes::WakingSender<Request>,
    observation: Arc<Mutex<ExitObservation>>,
    finished: Arc<AtomicBool>,
}
impl std::fmt::Debug for TransportOwnerCleanup {
    fn fmt(&self, output: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        output
            .debug_struct("TransportOwnerCleanup")
            .finish_non_exhaustive()
    }
}
impl BackendCleanup for TransportOwnerCleanup {
    fn poll(&self) -> Option<HostResult<()>> {
        let relay_released = self.relay.as_ref().is_none_or(|relay| relay.released());
        if !self.finished.load(Ordering::Acquire) {
            // 线路无法证明已清理时，停止本连接所属的实际 Node owner。
            // 重启后的新 owner 不共享这里的退出观察或停止信号。
            if !self.stop.swap(true, Ordering::AcqRel) {
                self.requests.wake();
            }
            return None;
        }
        if !relay_released {
            return None;
        }
        Some(
            self.observation
                .lock()
                .map_err(|_| error("CONTROL_UNKNOWN", "backendTransportExitState"))
                .and_then(|status| {
                    if status.reaped {
                        Ok(())
                    } else {
                        Err(error("CONTROL_UNKNOWN", "backendTransportExitUnconfirmed"))
                    }
                }),
        )
    }
}
