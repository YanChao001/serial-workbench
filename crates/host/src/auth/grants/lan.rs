use super::{
    AuthService, AuthenticatedActor, AuthorizationSnapshot, ClientRecord, GrantDocument,
    GrantStamp, MAX_CLIENT_RULES, Rule, corrupt, denied, invalid, limit, matching_rule,
    unauthenticated,
};
use crate::{
    files::FileService,
    lan::{LanPeer, LanShare, LanShareAccess},
};
use serde::{Deserialize, Serialize};
use serial_workbench_core::{
    HostError, HostResult, Id, LAN_RECORD_PERMISSION, LanPairingExpectation, LanPairingVersion,
    LanPeerSettings, LanSessionClient, ObjectRef, ResourceKind, Target, U64,
};
use serial_workbench_ipc::identity::{credential_verifier, random_token};
use std::{collections::BTreeMap, sync::Arc};

const MAX_LAN_CLIENTS: usize = 1024;

pub(super) type SessionBindings = Arc<BTreeMap<Id, SessionBinding>>;

#[derive(Clone)]
pub(super) struct SessionBinding {
    session: Target,
    device: Target,
}

pub(super) fn base_rule<'a>(
    record: &'a ClientRecord,
    permission: &str,
    target: &Target,
    sessions: Option<&BTreeMap<Id, SessionBinding>>,
) -> Option<&'a Rule> {
    let explicit = matching_rule(record, permission, target);
    if explicit.is_some()
        || sessions.is_none()
        || target.kind.as_str() != "session"
        || matching_rule(record, "metadata.read", target).is_some()
    {
        return explicit;
    }
    let binding = sessions?.get(&target.id)?;
    if &binding.session != target {
        return None;
    }
    matching_rule(record, permission, &binding.device)
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct LanClient {
    client_id: Id,
    writes: Vec<LanWriteRule>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct LanWriteRule {
    pub(super) rule: Rule,
    revision: U64,
}

pub(super) enum LanSubject<'a> {
    Actor(&'a Id),
    Client(&'a Id),
}

pub(super) enum LanGrantStamp {
    Write { target: Target, revision: U64 },
    Catalog { revision: U64 },
}

impl LanGrantStamp {
    pub(super) fn matches(&self, record: &ClientRecord, actor_id: &Id) -> bool {
        match self {
            Self::Write { target, revision } => {
                let write = record.lan_write(actor_id, target);
                write.map_or(U64::from(0), |write| write.revision) == *revision
                    && write.is_none_or(|write| write.rule.allowed)
            }
            Self::Catalog { revision } => record.lan_catalog_revision(actor_id) == *revision,
        }
    }
}

impl GrantDocument {
    pub(super) fn has_lan_client(&self, client_id: &Id) -> bool {
        self.clients.values().any(|record| {
            record
                .lan_clients
                .values()
                .any(|client| &client.client_id == client_id)
        })
    }
}

impl ClientRecord {
    pub(super) fn rule_count(&self) -> usize {
        self.rules.len()
            + self
                .lan_clients
                .values()
                .map(|client| client.writes.len())
                .sum::<usize>()
    }

    pub(super) fn lan_write(&self, actor_id: &Id, target: &Target) -> Option<&LanWriteRule> {
        self.lan_clients
            .get(actor_id)?
            .writes
            .iter()
            .find(|write| &write.rule.target == target)
    }

    fn lan_catalog_revision(&self, actor_id: &Id) -> U64 {
        self.lan_clients
            .get(actor_id)
            .and_then(|client| client.writes.iter().map(|write| write.revision).max())
            .unwrap_or_else(|| 0.into())
    }
}

impl AuthorizationSnapshot {
    fn restorable_write(&self, target: &Target) -> Option<&LanWriteRule> {
        let bindings = self.lan_sessions.as_deref()?;
        if &bindings.get(&target.id)?.session != target {
            return None;
        }
        let record = self.grants.as_ref()?.record();
        let write = record.lan_write(self.actor.id(), target)?;
        if write.rule.allowed {
            return None;
        }
        let base = base_rule(record, "device.modify", target, Some(bindings))?;
        if !base.allowed
            || base.deadline_ns.is_some_and(|deadline| {
                base.epoch != Some(self.identity.instance_epoch)
                    || self.clock.mono_ns() >= deadline.get()
            })
        {
            return None;
        }
        Some(write)
    }

    pub(crate) fn capture_session_write_grants(&self, target: &Target) -> Option<GrantStamp> {
        let mut stamp = self.capture_grants()?;
        let record = self.grants.as_ref()?.record();
        if record.lan_peer.is_some() {
            let write = record.lan_write(self.actor.id(), target);
            stamp.deadline_ns = stamp
                .deadline_ns
                .into_iter()
                .chain(write.and_then(|write| write.rule.deadline_ns.map(U64::get)))
                .min();
            stamp.lan = Some(Arc::new(LanGrantStamp::Write {
                target: target.clone(),
                revision: write.map_or(U64::from(0), |write| write.revision),
            }));
        }
        Some(stamp)
    }

    pub(crate) fn capture_catalog_grants(&self) -> Option<GrantStamp> {
        let mut stamp = self.capture_grants()?;
        let record = self.grants.as_ref()?.record();
        if record.lan_peer.is_some() {
            let now = self.clock.mono_ns();
            let deadlines = record
                .lan_clients
                .get(self.actor.id())
                .into_iter()
                .flat_map(|client| &client.writes)
                .filter(|write| {
                    write.rule.allowed && write.rule.epoch == Some(self.identity.instance_epoch)
                })
                .filter_map(|write| write.rule.deadline_ns.map(U64::get))
                .filter(|deadline| *deadline > now);
            stamp.deadline_ns = stamp.deadline_ns.into_iter().chain(deadlines).min();
            stamp.lan = Some(Arc::new(LanGrantStamp::Catalog {
                revision: record.lan_catalog_revision(self.actor.id()),
            }));
        }
        Some(stamp)
    }
}

impl AuthService {
    pub(super) fn lan_session_bindings(&self) -> HostResult<SessionBindings> {
        Ok(self.lan_sessions.lock().map_err(|_| corrupt())?.clone())
    }

    pub(crate) fn bind_lan_session(&self, session: &Target, device_id: &Id) -> HostResult<()> {
        let device = Target {
            host_id: session.host_id.clone(),
            kind: ResourceKind::try_from("device")?,
            id: device_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let mut sessions = self.lan_sessions.lock().map_err(|_| corrupt())?;
        Arc::make_mut(&mut sessions).insert(
            session.id.clone(),
            SessionBinding {
                session: session.clone(),
                device,
            },
        );
        Ok(())
    }

    pub(crate) fn register_lan_client(&self, actor: &AuthenticatedActor) -> HostResult<()> {
        let (client_id, actor_id) = actor.grant_owner();
        let _guard = self.serial.lock().map_err(|_| corrupt())?;
        let (revision, document) = self.load()?;
        let record = document
            .clients
            .get(client_id)
            .filter(|record| &record.actor_id == actor_id && record.lan_peer.is_some())
            .ok_or_else(unauthenticated)?;
        if let Some(known) = record.lan_clients.get(actor.id()) {
            return if &known.client_id == actor.client_id() {
                Ok(())
            } else {
                Err(unauthenticated())
            };
        }
        if (actor.client_id() != client_id && document.clients.contains_key(actor.client_id()))
            || document.has_lan_client(actor.client_id())
        {
            return Err(unauthenticated());
        }
        if document
            .clients
            .values()
            .map(|record| record.lan_clients.len())
            .sum::<usize>()
            >= MAX_LAN_CLIENTS
        {
            return Err(limit());
        }
        let mut document = (*document).clone();
        let record = document.clients.get_mut(client_id).ok_or_else(corrupt)?;
        record.lan_clients.insert(
            actor.id().clone(),
            LanClient {
                client_id: actor.client_id().clone(),
                writes: Vec::new(),
            },
        );
        self.save(revision, document)?;
        Ok(())
    }

    pub(super) fn update_lan_writes(
        &self,
        revision: U64,
        mut document: GrantDocument,
        subject: LanSubject<'_>,
        permissions: &[String],
        rules: impl Iterator<Item = Rule>,
    ) -> HostResult<U64> {
        if permissions != ["device.modify"] {
            return Err(denied());
        }
        let (record, actor_id) = document
            .clients
            .values_mut()
            .filter(|record| record.lan_peer.is_some())
            .find_map(|record| {
                let actor_id = match subject {
                    LanSubject::Actor(actor) => record.lan_clients.get_key_value(actor)?.0,
                    LanSubject::Client(id) => {
                        record
                            .lan_clients
                            .iter()
                            .find(|(_, client)| &client.client_id == id)?
                            .0
                    }
                }
                .clone();
                Some((record, actor_id))
            })
            .ok_or_else(denied)?;
        let next = revision.checked_next()?;
        let sessions = self.lan_session_bindings()?;
        let mut changed = false;
        for rule in rules {
            if rule.target.kind.as_str() != "session"
                || (rule.allowed
                    && !base_rule(record, "device.modify", &rule.target, Some(&sessions))
                        .is_some_and(|base| base.allowed))
            {
                return Err(denied());
            }
            let client = record.lan_clients.get_mut(&actor_id).ok_or_else(corrupt)?;
            if let Some(write) = client
                .writes
                .iter_mut()
                .find(|write| write.rule.target == rule.target)
            {
                if write.rule == rule {
                    continue;
                }
                *write = LanWriteRule {
                    rule,
                    revision: next,
                };
            } else {
                if client.writes.len() >= MAX_CLIENT_RULES {
                    return Err(limit());
                }
                client.writes.push(LanWriteRule {
                    rule,
                    revision: next,
                });
            }
            changed = true;
        }
        if !changed {
            return Ok(record.lan_catalog_revision(&actor_id));
        }
        let committed = self.save(revision, document)?;
        self.changes.send_replace(committed);
        Ok(committed)
    }

    pub(crate) fn restore_lan_write(
        &self,
        operator: &AuthenticatedActor,
        peer: &LanPeer,
        target: &Target,
        restriction_revision: U64,
        connected: impl FnOnce() -> HostResult<Option<AuthenticatedActor>>,
    ) -> HostResult<()> {
        self.require_control(operator)?;
        let _guard = self.serial.lock().map_err(|_| corrupt())?;
        let (identity, (revision, document)) = self.load_using(|id, revision| {
            self.store
                .identity_and_read_document_if_changed(id, revision)
        })?;
        // 等待授权锁期间对端可能离线，不能使用展示名单时保存的身份。
        let actor = connected()?.ok_or_else(denied)?;
        let snapshot = self.snapshot_with_identity(&actor, identity, Some(document.clone()))?;
        let record = snapshot.grants.as_ref().ok_or_else(denied)?.record();
        if record.lan_peer.as_ref() != Some(peer)
            || record
                .lan_clients
                .get(actor.id())
                .is_none_or(|client| &client.client_id != actor.client_id())
        {
            return Err(denied());
        }
        snapshot.require("content.read", target)?;
        let write = snapshot
            .restorable_write(target)
            .filter(|write| write.revision == restriction_revision)
            .ok_or_else(denied)?;
        let mut rule = write.rule.clone();
        rule.allowed = true;
        self.update_lan_writes(
            revision,
            (*document).clone(),
            LanSubject::Client(actor.client_id()),
            &["device.modify".into()],
            std::iter::once(rule),
        )?;
        Ok(())
    }

    pub(crate) fn lan_settings(
        &self,
        actors: &[AuthenticatedActor],
    ) -> HostResult<Vec<LanPeerSettings>> {
        let (identity, (_, document)) = self.load_using(|id, revision| {
            self.store
                .identity_and_read_document_if_changed(id, revision)
        })?;
        let mut results = Vec::new();
        for (client_id, record) in &document.clients {
            let Some(peer) = record.lan_peer.clone() else {
                continue;
            };
            let mut online = Vec::new();
            for actor in actors {
                if actor.grant_owner() == (client_id, &record.actor_id) {
                    online.push(self.snapshot_with_identity(
                        actor,
                        identity.clone(),
                        Some(document.clone()),
                    )?);
                }
            }
            let shares: Vec<_> = record
                .rules
                .iter()
                .filter(|rule| rule.permission == "metadata.read" && rule.allowed)
                .map(|rule| LanShare {
                    target: rule.target.clone(),
                    capture_revision: rule.capture_revision,
                    recording: matching_rule(record, LAN_RECORD_PERMISSION, &rule.target)
                        .is_some_and(|rule| rule.allowed),
                    access: if super::matching_rule(record, "device.modify", &rule.target)
                        .is_some_and(|write| write.allowed)
                    {
                        LanShareAccess::Operate
                    } else {
                        LanShareAccess::ReadOnly
                    },
                })
                .collect();
            let session_clients = online
                .first()
                .and_then(|snapshot| snapshot.lan_sessions.as_ref())
                .into_iter()
                .flat_map(|bindings| bindings.values())
                .filter_map(|binding| {
                    let target = &binding.session;
                    let mut counts = serial_workbench_core::LanSessionClients {
                        session_id: target.id.clone(),
                        session_epoch: target.session_epoch?,
                        read_only: 0,
                        operate: 0,
                        clients: Vec::new(),
                    };
                    for snapshot in &online {
                        if snapshot.require("content.read", target).is_err() {
                            continue;
                        }
                        let can_operate = snapshot.require("device.modify", target).is_ok();
                        counts.clients.push(LanSessionClient {
                            actor_id: snapshot.actor.id().clone(),
                            can_operate,
                            restriction_revision: snapshot
                                .restorable_write(target)
                                .map(|write| write.revision),
                        });
                        if can_operate {
                            counts.operate += 1;
                        } else {
                            counts.read_only += 1;
                        }
                    }
                    (counts.operate + counts.read_only > 0).then_some(counts)
                })
                .collect();
            results.push(LanPeerSettings {
                version: pairing_version(client_id, record),
                peer,
                shares,
                connected_actors: online
                    .iter()
                    .map(|snapshot| snapshot.actor.id().clone())
                    .collect(),
                session_clients,
            });
        }
        Ok(results)
    }

    pub(crate) fn lan_peers(&self) -> HostResult<Vec<LanPeer>> {
        let (_, document) = self.load()?;
        Ok(document
            .clients
            .values()
            .filter_map(|record| record.lan_peer.clone())
            .collect())
    }

    pub(crate) fn authenticate_lan(&self, peer: &LanPeer) -> HostResult<AuthenticatedActor> {
        let (_, document) = self.load()?;
        let (client_id, record) = document
            .clients
            .iter()
            .find(|(_, record)| record.lan_peer.as_ref() == Some(peer))
            .ok_or_else(unauthenticated)?;
        Ok(AuthenticatedActor::from_verified(
            record.actor_id.clone(),
            client_id.clone(),
            record.grant_revision,
            false,
        ))
    }

    pub(crate) fn set_lan_shares(
        &self,
        operator: &AuthenticatedActor,
        peer: LanPeer,
        shares: &[LanShare],
        expected: Option<&LanPairingExpectation>,
    ) -> HostResult<()> {
        self.require_control(operator)?;
        let _guard = self.serial.lock().map_err(|_| corrupt())?;
        let identity = self.store.identity()?;
        if shares.len() > 64 || peer.host_id == identity.host_id {
            return Err(invalid());
        }
        for (index, share) in shares.iter().enumerate() {
            share.target.validate()?;
            let valid = match share.target.kind.as_str() {
                "device" => share.capture_revision.is_none() && !share.recording,
                "session" => {
                    share.capture_revision.is_none()
                        && (!share.recording
                            || (share.target.session_id.as_ref() == Some(&share.target.id)
                                && share.target.session_epoch.is_some()))
                }
                "capture" => {
                    !share.recording
                        && share.access == LanShareAccess::ReadOnly
                        && share
                            .capture_revision
                            .is_some_and(|revision| revision.get() > 0)
                        && share.target.session_id.is_none()
                        && share.target.session_epoch.is_none()
                }
                _ => false,
            };
            if share.target.host_id != identity.host_id
                || !valid
                || shares[..index]
                    .iter()
                    .any(|other| other.target == share.target)
            {
                return Err(invalid());
            }
        }

        let (revision, document) = self.load()?;
        let mut document = (*document).clone();
        let existing = document.clients.iter().find(|(_, record)| {
            record.lan_peer.as_ref().is_some_and(|known| {
                known.host_id == peer.host_id || known.fingerprint == peer.fingerprint
            })
        });
        if let Some(expected) = expected {
            match (expected, existing) {
                (LanPairingExpectation::Unpaired {}, None) => {}
                (LanPairingExpectation::Paired { version }, Some((id, record)))
                    if *version == pairing_version(id, record) => {}
                _ => return Err(pairing_changed()),
            }
        }
        let (client_id, mut record) = match existing {
            Some((id, record)) if record.lan_peer.as_ref() == Some(&peer) => {
                (id.clone(), record.clone())
            }
            Some(_) => return Err(pairing_conflict()),
            None => {
                if document.clients.len() >= 1024 {
                    return Err(limit());
                }
                let id = new_id()?;
                if document.clients.contains_key(&id) {
                    return Err(pairing_conflict());
                }
                let record = ClientRecord {
                    actor_id: new_id()?,
                    grant_revision: 0.into(),
                    // 普通本地认证也会明确拒绝 LAN 记录。
                    verifier: credential_verifier(&random_token()),
                    rules: Vec::new(),
                    lan_peer: Some(peer),
                    lan_clients: Default::default(),
                };
                (id, record)
            }
        };

        let next = record.grant_revision.checked_next()?;
        let mut rules = Vec::new();
        for share in shares {
            if let Some(revision) = share.capture_revision
                && !matching_rule(&record, "content.read", &share.target)
                    .is_some_and(|rule| rule.capture_revision == Some(revision))
            {
                let files = FileService::new(self.store.clone(), self.clone(), identity.clone());
                files.validate_lan_capture_share(&ObjectRef {
                    host_id: share.target.host_id.clone(),
                    kind: share.target.kind.clone(),
                    id: share.target.id.clone(),
                    revision: Some(revision),
                })?;
            }
            let permissions: &[&str] = match share.access {
                LanShareAccess::ReadOnly => &["metadata.read", "content.read"],
                LanShareAccess::Operate => &["metadata.read", "content.read", "device.modify"],
            };
            for permission in permissions
                .iter()
                .copied()
                .chain(share.recording.then_some(LAN_RECORD_PERMISSION))
            {
                let mut rule = Rule {
                    permission: permission.into(),
                    target: share.target.clone(),
                    allowed: true,
                    expires_at: None,
                    epoch: None,
                    deadline_ns: None,
                    capture_revision: share.capture_revision,
                    changed_at_revision: next.get(),
                };
                if let Some(previous) = super::matching_rule(&record, permission, &share.target)
                    && previous.allowed
                    && previous.capture_revision == share.capture_revision
                {
                    rule.changed_at_revision = previous.changed_at_revision;
                }
                rules.push(rule);
            }
        }
        if record.grant_revision.get() != 0 && record.rules == rules {
            return Ok(());
        }
        record.rules = rules;
        record.grant_revision = next;
        document.clients.insert(client_id, record);
        let committed = self.save(revision, document)?;
        self.changes.send_replace(committed);
        Ok(())
    }

    pub(crate) fn unpair_lan(
        &self,
        operator: &AuthenticatedActor,
        peer: &LanPeer,
        expected: Option<&LanPairingVersion>,
    ) -> HostResult<()> {
        self.require_control(operator)?;
        let _guard = self.serial.lock().map_err(|_| corrupt())?;
        let (revision, document) = self.load()?;
        let Some((client_id, record)) = document.clients.iter().find(|(_, record)| {
            record
                .lan_peer
                .as_ref()
                .is_some_and(|known| known.host_id == peer.host_id)
        }) else {
            return if expected.is_some() {
                Err(pairing_changed())
            } else {
                Ok(())
            };
        };
        if expected.is_some_and(|version| *version != pairing_version(client_id, record)) {
            return Err(pairing_changed());
        }
        if record.lan_peer.as_ref() != Some(peer) {
            return Err(pairing_conflict());
        }
        let mut document = (*document).clone();
        document.clients.remove(client_id);
        let committed = self.save(revision, document)?;
        self.changes.send_replace(committed);
        Ok(())
    }
}

// 同一对端重新配对时授权修订号从头计数。在线客户端与单独限写不改变共享版本。
fn pairing_version(id: &Id, record: &ClientRecord) -> LanPairingVersion {
    LanPairingVersion {
        pairing_id: id.clone(),
        revision: record.grant_revision,
    }
}

fn pairing_changed() -> HostError {
    HostError::new(
        "LAN_PAIRING_CHANGED",
        "The pairing or shared permissions changed",
    )
}

fn new_id() -> HostResult<Id> {
    Id::try_from(uuid::Uuid::new_v4().to_string().as_str())
}

fn pairing_conflict() -> HostError {
    HostError::new(
        "LAN_PEER_CONFLICT",
        "A trusted key or Host ID is already paired",
    )
}
