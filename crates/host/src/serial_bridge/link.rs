use super::*;
use crate::stream::RawSubscription;

pub(super) struct Link {
    targets: [Target; 2],
    pub(super) stop: watch::Sender<bool>,
    pub(super) done: watch::Receiver<Option<HostResult<()>>>,
}

struct Endpoint {
    session: Arc<Session>,
    target: Target,
    actor: AuthenticatedActor,
    reader: RawSubscription,
    messages: bool,
}

impl Endpoint {
    async fn open(host: &Host, actor: AuthenticatedActor, target: &Target) -> HostResult<Self> {
        target.validate()?;
        let session = host.devices().session(target)?;
        let snapshot = session.snapshot()?;
        if snapshot.state != SessionState::Open
            || snapshot.read_only
            || snapshot.tx_gate != TxGate::Ready
        {
            return Err(unsupported());
        }
        let reader = subscribe(host.streams(), &actor, target).await?;
        Ok(Self {
            session,
            target: target.clone(),
            actor,
            reader,
            messages: snapshot.capabilities.semantics == TransportSemantics::Message,
        })
    }

    // Raw may close before the device owner publishes its termination. Only
    // normalize that endpoint's read/credit result, never a write settlement.
    fn finish_read(&self, error: HostError) -> HostResult<()> {
        if error.code == "EPOCH_MISMATCH" && self.session.source.closed_normally() {
            Ok(())
        } else {
            Err(error)
        }
    }

    fn ready(&self) -> HostResult<()> {
        let snapshot = self.session.snapshot()?;
        if Some(snapshot.session_epoch) != self.target.session_epoch
            || snapshot.state != SessionState::Open
            || snapshot.read_only
            || snapshot.tx_gate != TxGate::Ready
            || !can_write(&self.actor)
        {
            return Err(unsupported());
        }
        Ok(())
    }
}

impl Link {
    pub(super) async fn start(
        host: &Host,
        operator: &AuthenticatedActor,
        target: &Target,
        peer: &Target,
    ) -> HostResult<Self> {
        let auth = host.inner.auth.clone();
        let operator = operator.clone();
        let scopes = [target.clone(), peer.clone()];
        let [first, second] = blocking(move || {
            let actors =
                auth.register_serial_link(&operator, scopes[0].clone(), scopes[1].clone())?;
            for (actor, scope) in actors.iter().zip(&scopes) {
                auth.require(actor, "content.read", scope)?;
                auth.require(actor, "device.modify", scope)?;
            }
            Ok(actors)
        })
        .await?;
        let left = Endpoint::open(host, first, target).await?;
        let right = Endpoint::open(host, second, peer).await?;
        if left.messages == right.messages {
            return Err(unsupported());
        }
        left.ready()?;
        right.ready()?;
        let (stop, stopped) = watch::channel(false);
        let (finished, done) = watch::channel(None);
        let mut jobs = host.inner.jobs.lock().map_err(|_| busy())?;
        if jobs.closing {
            return Err(busy());
        }
        jobs.handles.retain(|job| !job.handle.is_finished());
        let owner = Arc::downgrade(&host.inner);
        let auth = host.inner.auth.clone();
        let handle = tokio::spawn(async move {
            let result = run(owner, auth, left, right, stopped).await;
            finished.send_replace(Some(result));
        });
        jobs.handles.push(OwnedJob {
            handle,
            operation_id: Arc::default(),
        });
        Ok(Self {
            targets: [target.clone(), peer.clone()],
            stop,
            done,
        })
    }

    pub(super) fn contains(&self, id: &Id) -> bool {
        self.targets.iter().any(|t| &t.id == id)
    }

    pub(super) fn peer(&self, target: &Target) -> Option<&Target> {
        self.targets
            .iter()
            .position(|t| t == target)
            .map(|i| &self.targets[1 - i])
    }

    pub(super) fn running(&self) -> bool {
        self.done.borrow().is_none() && self.done.has_changed().is_ok()
    }

    pub(super) fn status(&self, peer: &Target) -> HostResult<SerialBridgeState> {
        if let Some(result) = self.done.borrow().as_ref() {
            result.clone()?;
            return Ok(SerialBridgeState::Stopped {});
        }
        if self.done.has_changed().is_err() {
            return Err(settlement_error());
        }
        Ok(SerialBridgeState::Linked {
            peer: peer.clone(),
            stopping: *self.stop.borrow(),
        })
    }
}

async fn run(
    owner: Weak<HostInner>,
    auth: AuthService,
    left: Endpoint,
    right: Endpoint,
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let (cancel, cancelled) = watch::channel(false);
    let outbound = forward(&owner, &left, &right, cancelled.clone());
    let inbound = forward(&owner, &right, &left, cancelled);
    tokio::pin!(outbound, inbound);
    let mut changes = auth.subscribe_changes();
    let revoked = async {
        while can_write(&left.actor) && can_write(&right.actor) {
            if changes.changed().await.is_err() {
                break;
            }
        }
    };
    let (result, out_done, in_done) = tokio::select! {
        biased;
        _ = wait_stop(stopped) => (Ok(()), false, false),
        _ = left.session.wait_terminated() => (Ok(()), false, false),
        _ = right.session.wait_terminated() => (Ok(()), false, false),
        _ = revoked => (Err(unsupported()), false, false),
        result = &mut outbound => (result, true, false),
        result = &mut inbound => (result, false, true),
    };
    cancel.send_replace(true);
    left.reader.close();
    right.reader.close();
    // Closing either side fences both owners at begin_write, even before cancellation runs.
    let actor = left.actor.clone();
    let retired = blocking(move || auth.retire_serial_bridge_peer(&actor)).await;
    // Do not drop either direction while a write may still be owned by the backend.
    let (a, b) = tokio::join!(
        async { if out_done { Ok(()) } else { outbound.await } },
        async { if in_done { Ok(()) } else { inbound.await } }
    );
    retired.map_err(|_| settlement_error())?;
    result.and(a).and(b)
}

async fn forward(
    owner: &Weak<HostInner>,
    from: &Endpoint,
    to: &Endpoint,
    stopped: watch::Receiver<bool>,
) -> HostResult<()> {
    let mut assembly = assembly::Assembly::default();
    let mut credit = READ_WINDOW;
    loop {
        let batch = tokio::select! {
            biased;
            _ = wait_stop(stopped.clone()) => return Ok(()),
            batch = from.reader.next() => match batch {
                Ok(batch) => batch,
                Err(error) => return from.finish_read(error),
            },
        };
        let Some(batch) = batch else { return Ok(()) };
        for item in &batch.batch().items {
            if *stopped.borrow() {
                return Ok(());
            }
            if let Some(bytes) = assembly.push(item, from.messages)? {
                let host = Host {
                    inner: owner.upgrade().ok_or_else(busy)?,
                };
                from.ready()?;
                to.ready()?;
                write_to_session(&host, &to.actor, &to.target, &bytes, stopped.clone()).await?;
            }
        }
        if *stopped.borrow() {
            return Ok(());
        }
        let host = Host {
            inner: owner.upgrade().ok_or_else(busy)?,
        };
        // A closed reader no longer needs credit. Only writes must settle on stop.
        tokio::select! {
            biased;
            _ = wait_stop(stopped.clone()) => return Ok(()),
            result = acknowledge(host.streams(), &from.actor, &from.reader, &batch, &mut credit) => {
                if let Err(error) = result {
                    return from.finish_read(error);
                }
            },
        }
    }
}

fn unsupported() -> HostError {
    HostError::new(
        "UNSUPPORTED_CAPABILITY",
        "Link requires one writable stream and one writable message session",
    )
}
