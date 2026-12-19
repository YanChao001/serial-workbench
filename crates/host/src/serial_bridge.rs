use super::{Host, HostInner, OwnedJob, action_reveal, blocking, busy, object};
use crate::{
    auth::{AuthService, AuthenticatedActor},
    device::sessions::Session,
    stream::StreamHub,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::*;
use serial_workbench_ipc::identity::new_request_id;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{
        TcpListener, TcpStream,
        tcp::{OwnedReadHalf, OwnedWriteHalf},
    },
    sync::watch,
    task::JoinSet,
};

const MAX_BRIDGES: usize = 8;
const MAX_PEERS: usize = 8;
const READ_WINDOW: u64 = 256 * 1024;
const NETWORK_WRITE_WAIT: Duration = Duration::from_secs(5);

#[cfg(test)]
#[path = "serial_bridge_tests.rs"]
mod tests;

#[path = "serial_bridge/assembly.rs"]
mod assembly;
#[path = "serial_bridge/link.rs"]
mod link;
use link::Link;

#[derive(Default)]
pub(super) struct SerialBridges(tokio::sync::Mutex<Bridges>);

#[derive(Default)]
struct Bridges {
    closing: bool,
    listeners: HashMap<Id, Listener>,
    links: Vec<Link>,
    failures: VecDeque<(Target, HostError)>,
}

struct Listener {
    target: Target,
    address: SocketAddr,
    allowed_peers: Vec<String>,
    allow_write: bool,
    peers: Arc<Mutex<Vec<ActivePeer>>>,
    stop: watch::Sender<bool>,
    done: watch::Receiver<Option<HostResult<()>>>,
}

struct ActivePeer {
    actor: AuthenticatedActor,
    address: SocketAddr,
}

struct Route {
    host: Weak<HostInner>,
    auth: AuthService,
    streams: StreamHub,
    operator: AuthenticatedActor,
    target: Target,
    allow_write: bool,
    peers: Arc<Mutex<Vec<ActivePeer>>>,
}

impl SerialBridges {
    pub(super) async fn request_shutdown(&self) {
        let mut bridges = self.0.lock().await;
        bridges.closing = true;
        for link in &bridges.links {
            link.stop.send_replace(true);
        }
        for listener in bridges.listeners.values() {
            listener.stop.send_replace(true);
        }
    }
}

impl Host {
    pub(super) async fn manage_serial_bridge(
        &self,
        operator: &AuthenticatedActor,
        params: SerialBridgeParams,
    ) -> HostResult<SerialBridgeStatus> {
        let auth = self.inner.auth.clone();
        let local = operator.clone();
        blocking(move || auth.require_control(&local)).await?;
        let target = match &params {
            SerialBridgeParams::Status { target }
            | SerialBridgeParams::Link { target, .. }
            | SerialBridgeParams::Start { target, .. }
            | SerialBridgeParams::Stop { target } => target.clone(),
        };
        target.validate()?;
        if target.kind.as_str() != "session" || target.session_epoch.is_none() {
            return Err(invalid());
        }
        if target.host_id != self.inner.devices.inner.identity.host_id {
            return Err(HostError::new(
                "HOST_ID_MISMATCH",
                "Serial bridge requires a local session",
            ));
        }

        let mut bridges = self.inner.serial_bridges.0.lock().await;
        bridges.collect_finished();
        let mut completion = None;
        if matches!(
            &params,
            SerialBridgeParams::Start { .. } | SerialBridgeParams::Link { .. }
        ) {
            if bridges.closing || bridges.listeners.len() + bridges.links.len() >= MAX_BRIDGES {
                return Err(busy());
            }
            let available = |id: &Id| {
                if bridges.listeners.contains_key(id)
                    || bridges.links.iter().any(|link| link.contains(id))
                {
                    return Err(HostError::new(
                        "SERIAL_BRIDGE_ACTIVE",
                        "Stop the existing serial bridge first",
                    ));
                }
                Ok(())
            };
            available(&target.id)?;
            if let SerialBridgeParams::Link { peer, .. } = &params {
                if peer.id == target.id {
                    return Err(invalid());
                }
                available(&peer.id)?;
                let link = Link::start(self, operator, &target, peer).await?;
                bridges
                    .failures
                    .retain(|(end, _)| end != &target && end != peer);
                bridges.links.push(link);
            }
        }
        if let SerialBridgeParams::Start {
            address,
            allowed_peers,
            allow_write,
            ..
        } = params
        {
            let session = self.devices().session(&target)?;
            let snapshot = session.snapshot()?;
            if snapshot.state != SessionState::Open
                || snapshot.capabilities.semantics != TransportSemantics::Stream
            {
                return Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "Open a live byte-stream session before sharing it",
                ));
            }
            let requested = parse_lan_socket_address(&address)?;
            let allowed_peers = peer_addresses(requested, allowed_peers)?;
            let mut allowed_addresses: Vec<_> =
                allowed_peers.iter().map(IpAddr::to_string).collect();
            allowed_addresses.sort_unstable();
            let socket = TcpListener::bind(requested)
                .await
                .map_err(|_| bind_failed())?;
            let address = socket.local_addr().map_err(|_| bind_failed())?;
            let peers = Arc::new(Mutex::new(Vec::new()));
            let route = Arc::new(Route {
                host: Arc::downgrade(&self.inner),
                auth: self.inner.auth.clone(),
                streams: self.streams().clone(),
                operator: operator.clone(),
                target: target.clone(),
                allow_write,
                peers: peers.clone(),
            });
            let (stop, stopped) = watch::channel(false);
            let (finished, done) = watch::channel(None);
            let mut jobs = self.inner.jobs.lock().map_err(|_| busy())?;
            if jobs.closing {
                return Err(busy());
            }
            jobs.handles.retain(|job| !job.handle.is_finished());
            let handle = tokio::spawn(async move {
                let result = serve(socket, allowed_peers, route, &session, stopped).await;
                finished.send_replace(Some(result));
            });
            jobs.handles.push(OwnedJob {
                handle,
                operation_id: Arc::default(),
            });
            bridges.failures.retain(|(end, _)| end != &target);
            bridges.listeners.insert(
                target.id.clone(),
                Listener {
                    target: target.clone(),
                    address,
                    allowed_peers: allowed_addresses,
                    allow_write,
                    peers,
                    stop,
                    done,
                },
            );
        } else if matches!(params, SerialBridgeParams::Stop { .. })
            && let Some(link) = bridges
                .links
                .iter()
                .find(|link| link.peer(&target).is_some())
        {
            link.stop.send_replace(true);
            completion = Some(link.done.clone());
        } else if matches!(params, SerialBridgeParams::Stop { .. })
            && let Some(listener) = bridges
                .listeners
                .get(&target.id)
                .filter(|value| value.target == target)
        {
            listener.stop.send_replace(true);
            completion = Some(listener.done.clone());
        }
        if let Some(mut done) = completion {
            drop(bridges);
            let receipt = done
                .wait_for(Option::is_some)
                .await
                .map_err(|_| busy())?
                .clone();
            receipt.expect("bridge completion predicate")?;
            return Ok(SerialBridgeStatus {
                target,
                serial_bridge: SerialBridgeState::Stopped {},
            });
        }
        let serial_bridge = bridge_status(&mut bridges, &target)?;
        Ok(SerialBridgeStatus {
            target,
            serial_bridge,
        })
    }
}

impl Bridges {
    fn collect_finished(&mut self) {
        // Each endpoint observes its own failure once. Retiring an unrelated bridge must
        // neither erase that result nor keep old readers, actors or listeners alive.
        let failures = &mut self.failures;
        let mut running = |done: &watch::Receiver<Option<HostResult<()>>>, targets: &[Target]| {
            let closed = done.has_changed().is_err();
            let receipt = done.borrow();
            let error = match receipt.as_ref() {
                None if !closed => return true,
                None => settlement_error(),
                Some(Ok(())) => return false,
                Some(Err(error)) => error.clone(),
            };
            for target in targets {
                if failures.len() == MAX_BRIDGES * 2 {
                    failures.pop_front();
                }
                failures.push_back((target.clone(), error.clone()));
            }
            false
        };
        self.listeners
            .retain(|_, listener| running(&listener.done, std::slice::from_ref(&listener.target)));
        self.links.retain(|link| running(&link.done, &link.targets));
    }
}

fn bridge_status(bridges: &mut Bridges, target: &Target) -> HostResult<SerialBridgeState> {
    if let Some(index) = bridges.failures.iter().position(|(end, _)| end == target) {
        return Err(bridges.failures.remove(index).expect("matched endpoint").1);
    }
    for link in &bridges.links {
        if let Some(peer) = link.peer(target) {
            return Ok(SerialBridgeState::Linked {
                peer: peer.clone(),
                stopping: *link.stop.borrow(),
            });
        }
    }
    let Some(listener) = bridges
        .listeners
        .get(&target.id)
        .filter(|value| value.target == *target)
    else {
        return Ok(SerialBridgeState::Stopped {});
    };
    let address = listener.address.to_string();
    if *listener.stop.borrow() {
        return Ok(SerialBridgeState::Stopping { address });
    }
    let peers = listener
        .peers
        .lock()
        .map_err(|_| busy())?
        .iter()
        .map(|peer| SerialBridgePeerStatus {
            actor_id: peer.actor.id().clone(),
            address: peer.address.to_string(),
            can_write: can_write(&peer.actor),
        })
        .collect();
    Ok(SerialBridgeState::Listening {
        address,
        allowed_peers: listener.allowed_peers.clone(),
        allow_write: listener.allow_write,
        peers,
    })
}

fn peer_addresses(address: SocketAddr, values: Vec<String>) -> HostResult<HashSet<IpAddr>> {
    if values.len() > MAX_PEERS || (values.is_empty() && !address.ip().is_loopback()) {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Choose up to eight allowed peer IP addresses, or listen on loopback",
        ));
    }
    values
        .into_iter()
        .map(|value| {
            let ip = value
                .parse::<IpAddr>()
                .map_err(|_| invalid())?
                .to_canonical();
            if ip.is_unspecified() || ip.is_multicast() {
                return Err(invalid());
            }
            Ok(ip)
        })
        .collect()
}

async fn serve(
    listener: TcpListener,
    allowed: HashSet<IpAddr>,
    route: Arc<Route>,
    session: &Session,
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let mut peers = JoinSet::new();
    let (stop_peers, peer_stop) = watch::channel(false);
    let ended = session.wait_terminated();
    tokio::pin!(ended);
    let requested = wait_stop(stopped);
    tokio::pin!(requested);
    let mut result = loop {
        tokio::select! {
            biased;
            _ = &mut requested => break Ok(()),
            _ = &mut ended => break Ok(()),
            result = peers.join_next(), if !peers.is_empty() => {
                match result {
                    Some(Ok(Err(error))) => break Err(error),
                    Some(Err(_)) => break Err(settlement_error()),
                    _ => {}
                }
            }
            incoming = listener.accept() => {
                let (socket, address) = match incoming {
                    Ok(incoming) => incoming,
                    Err(_) => break Err(HostError::new("SERIAL_BRIDGE_SOCKET", "Serial bridge listener stopped accepting connections")),
                };
                let ip = address.ip().to_canonical();
                if peers.len() < MAX_PEERS && (allowed.contains(&ip) || (allowed.is_empty() && ip.is_loopback())) {
                    peers.spawn(serve_peer(route.clone(), socket, address, peer_stop.clone()));
                }
            }
        }
    };
    drop(listener);
    stop_peers.send_replace(true);
    while let Some(settled) = peers.join_next().await {
        result = result.and(
            settled
                .map_err(|_| settlement_error())
                .and_then(|value| value),
        );
    }
    result
}

async fn serve_peer(
    route: Arc<Route>,
    socket: TcpStream,
    address: SocketAddr,
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let setup = route.clone();
    let Ok(actor) = blocking(move || {
        setup
            .auth
            .register_serial_bridge_peer(&setup.operator, &setup.target, setup.allow_write)
    })
    .await
    else {
        return Ok(());
    };
    let result = relay(&route, &actor, socket, address, stopped).await;
    if let Ok(mut peers) = route.peers.lock() {
        peers.retain(|entry| entry.actor.id() != actor.id());
    }
    // Report stable conditions without publishing peer data or addresses to stderr.
    if let Err(error) = result {
        if error.code == "SERIAL_BRIDGE_SETTLEMENT" {
            return Err(error);
        }
        if error.code != "SERIAL_BRIDGE_SOCKET" {
            eprintln!("serial_bridge_peer_ended code={}", error.code);
        }
    }
    Ok(())
}

async fn relay(
    route: &Route,
    actor: &AuthenticatedActor,
    socket: TcpStream,
    address: SocketAddr,
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let reader = subscribe(&route.streams, actor, &route.target).await?;
    route.peers.lock().map_err(|_| busy())?.push(ActivePeer {
        actor: actor.clone(),
        address,
    });
    let (input, output) = socket.into_split();
    let (stop_input, input_stop) = watch::channel(false);
    let input = ingress(route, actor, input, input_stop);
    tokio::pin!(input);
    let (result, input_finished) = tokio::select! {
        biased;
        _ = wait_stop(stopped) => (Ok(()), false),
        result = egress(route, actor, &reader, output) => (result, false),
        result = &mut input => (result, true),
    };
    stop_input.send_replace(true);
    reader.close();
    let close_auth = route.auth.clone();
    let closing = actor.clone();
    let retired = blocking(move || close_auth.retire_serial_bridge_peer(&closing)).await;
    let settled = if input_finished { Ok(()) } else { input.await };
    retired.map_err(|_| settlement_error())?;
    settled?;
    result
}

async fn ingress(
    route: &Route,
    actor: &AuthenticatedActor,
    mut input: OwnedReadHalf,
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let mut bytes = [0; 4096];
    loop {
        let received = tokio::select! {
            biased;
            _ = wait_stop(stopped.clone()) => return Ok(()),
            read = input.read(&mut bytes) => read.map_err(|_| socket_closed())?,
        };
        if received == 0 {
            return Ok(());
        }
        if can_write(actor) {
            let inner = route.host.upgrade().ok_or_else(busy)?;
            let host = Host { inner };
            let result = write_to_session(
                &host,
                actor,
                &route.target,
                &bytes[..received],
                stopped.clone(),
            )
            .await;
            // A takeover can revoke writes while this client continues reading.
            if can_write(actor)
                || result
                    .as_ref()
                    .is_err_and(|error| error.code == "SERIAL_BRIDGE_SETTLEMENT")
            {
                result?;
            }
        }
    }
}

async fn egress(
    route: &Route,
    actor: &AuthenticatedActor,
    reader: &crate::stream::RawSubscription,
    mut output: OwnedWriteHalf,
) -> HostResult<()> {
    let mut credit = READ_WINDOW;
    while let Some(batch) = reader.next().await? {
        for item in &batch.batch().items {
            match item {
                StreamItem::Source { event } => match &event.payload {
                    RawPayload::Rx(data) => {
                        let bytes = STANDARD
                            .decode(data.bytes_base64.as_str())
                            .map_err(|_| invalid())?;
                        tokio::time::timeout(NETWORK_WRITE_WAIT, output.write_all(&bytes))
                            .await
                            .map_err(|_| socket_closed())?
                            .map_err(|_| socket_closed())?;
                    }
                    RawPayload::Gap(_) => {
                        return Err(HostError::new(
                            "SERIAL_BRIDGE_GAP",
                            "Serial source reported a gap",
                        ));
                    }
                    _ => {}
                },
                StreamItem::ReaderGap { .. } => {
                    return Err(HostError::new(
                        "SERIAL_BRIDGE_GAP",
                        "Serial bridge reader fell behind",
                    ));
                }
            }
        }
        acknowledge(&route.streams, actor, reader, &batch, &mut credit).await?;
    }
    Ok(())
}

async fn write_to_session(
    host: &Host,
    actor: &AuthenticatedActor,
    target: &Target,
    bytes: &[u8],
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let store = host.inner.store.clone();
    let client = actor.clone();
    let (identity, context) =
        blocking(move || Ok((store.identity()?, store.issue_context(&client)?))).await?;
    let action = BuiltinAction::SessionTx;
    let mut operation = host.invoke(actor, Call {
        protocol_version: ProtocolVersion::CURRENT, host_id: identity.host_id, instance_epoch: identity.instance_epoch,
        actor_id: actor.id().clone(), request_id: new_request_id(), request_context: context.token,
        action_id: Id::try_from(action.action_id())?, target: target.clone(),
        params: object(serde_json::json!({"bytesBase64": STANDARD.encode(bytes), "writeWaitMs": "10000", "queueWaitMs": "30000"}))?,
        reveal_target: action_reveal(action, target), execution_mode: Some(ExecutionMode::Interactive),
        workspace_startup: None, expected_revision: None, lease_id: None,
    }).await?;
    let mut changes = host.inner.store.subscribe_operation_state_changes();
    let stopping = wait_stop(stopped);
    tokio::pin!(stopping);
    let mut stop_requested = false;
    let mut cancellation_sent = false;
    while !operation.state.is_terminal() {
        if stop_requested && !cancellation_sent {
            match host
                .inner
                .sessions
                .cancel(actor, &operation.operation_id)
                .await
            {
                Ok(current) => {
                    operation = current;
                    cancellation_sent = true;
                    if operation.state.is_terminal() {
                        break;
                    }
                }
                Err(error) if retryable_storage(&error) => {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    continue;
                }
                Err(_) => return Err(settlement_error()),
            }
        }
        let store = host.inner.store.clone();
        let key = operation.operation_id.clone();
        let owner = actor.clone();
        operation = match blocking(move || store.get(&owner, &key)).await {
            Ok(current) => current,
            Err(error) if retryable_storage(&error) => {
                tokio::select! {
                    _ = &mut stopping, if !stop_requested => { stop_requested = true; }
                    _ = tokio::time::sleep(Duration::from_millis(20)) => {}
                }
                continue;
            }
            Err(_) => return Err(settlement_error()),
        };
        if operation.state.is_terminal() {
            break;
        }
        tokio::select! {
            biased;
            _ = &mut stopping, if !stop_requested => { stop_requested = true; }
            changed = changes.changed() => changed.map_err(|_| settlement_error())?,
        }
    }
    if matches!(operation.result, Some(ActionResult::Tx(result)) if result.outcome == TxOutcome::Accepted)
    {
        Ok(())
    } else {
        Err(operation.error.unwrap_or_else(|| {
            HostError::new(
                "SERIAL_BRIDGE_TX",
                "Serial bridge write did not settle as accepted",
            )
        }))
    }
}

async fn wait_stop(mut stopped: watch::Receiver<bool>) {
    let _ = stopped.wait_for(|stop| *stop).await;
}

fn can_write(actor: &AuthenticatedActor) -> bool {
    actor.serial_bridge().is_some_and(|peer| peer.can_write())
}

fn retryable_storage(error: &HostError) -> bool {
    matches!(error.code.as_str(), "HOST_BUSY" | "STORAGE_UNAVAILABLE")
}

fn settlement_error() -> HostError {
    HostError::new(
        "SERIAL_BRIDGE_SETTLEMENT",
        "The Host could not confirm that a serial bridge write settled",
    )
}

fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Invalid serial bridge session or peer address",
    )
}

fn bind_failed() -> HostError {
    HostError::new(
        "SERIAL_BRIDGE_BIND",
        "Could not listen on the selected serial bridge address",
    )
}

fn socket_closed() -> HostError {
    HostError::new(
        "SERIAL_BRIDGE_SOCKET",
        "Serial bridge peer disconnected or stopped reading",
    )
}

async fn subscribe(
    streams: &StreamHub,
    actor: &AuthenticatedActor,
    target: &Target,
) -> HostResult<crate::stream::RawSubscription> {
    let after = streams.current_cursor(target)?;
    streams
        .subscribe(
            actor,
            StreamSubscribeParams {
                scope_id: after.scope_id.clone(),
                after,
                queue_bytes: READ_WINDOW.into(),
                initial_credit_bytes: READ_WINDOW.into(),
                overflow_policy: OverflowPolicy::Stop,
            },
        )
        .await
}

async fn acknowledge(
    streams: &StreamHub,
    actor: &AuthenticatedActor,
    reader: &crate::stream::RawSubscription,
    batch: &Arc<crate::stream::PreparedRawBatch>,
    credit: &mut u64,
) -> HostResult<()> {
    reader.mark_sent(batch)?;
    *credit = credit
        .checked_add(batch.encoded_batch_len() as u64)
        .ok_or_else(invalid)?;
    streams
        .credit(
            actor,
            StreamCreditParams {
                subscription_id: reader.id().clone(),
                ack_cursor: batch.batch().cursor.clone(),
                granted_bytes_total: (*credit).into(),
            },
        )
        .await?;
    Ok(())
}
