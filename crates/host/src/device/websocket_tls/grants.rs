//! 本机 Control 为一次业务打开授予系统身份使用权。
use crate::auth::{AuthService, AuthenticatedActor, GrantStamp, hash};
use serial_workbench_core::*;
use std::{collections::HashMap, sync::Mutex, time::Duration};

const GRANT_LIFETIME_NS: u64 = Duration::from_secs(30).as_nanos() as u64;
const MAX_PENDING_GRANTS: usize = 32;

#[derive(Default)]
pub(crate) struct IdentityGrants {
    pending: Mutex<HashMap<(Id, RequestId), IdentityGrant>>,
}

pub(crate) struct IdentityGrant {
    params: DeviceIdentityGrantParams,
    target: Target,
    expires_ns: u64,
    grant: GrantStamp,
}

impl IdentityGrants {
    pub(crate) fn issue(
        &self,
        auth: &AuthService,
        operator: &AuthenticatedActor,
        target: &Target,
        params: DeviceIdentityGrantParams,
        now: u64,
    ) -> HostResult<DeviceIdentityGrantResult> {
        if target.kind.as_str() != "device"
            || target.id != params.device_id
            || target.session_id.is_some()
            || target.session_epoch.is_some()
        {
            return Err(denied());
        }
        let actor =
            auth.restore_for_operator(operator, params.client_id.clone(), params.actor_id.clone())?;
        let snapshot = auth.snapshot(&actor)?;
        if snapshot.is_lan_peer() {
            return Err(denied());
        }
        let grant = snapshot.capture_bound_grants(&[("device.modify", target)])?;
        let mut pending = self.pending.lock().map_err(|_| denied())?;
        pending.retain(|_, grant| now < grant.expires_ns);
        let key = (params.client_id.clone(), params.open_request_id.clone());
        if pending.contains_key(&key) {
            return Err(HostError::new(
                "CONFIGURATION_CONFLICT",
                "This connection request already has an identity authorization",
            ));
        }
        if pending.len() >= MAX_PENDING_GRANTS {
            return Err(HostError::new(
                "HOST_BUSY",
                "Pending client identity authorizations are full",
            ));
        }
        let open_request_id = params.open_request_id.clone();
        let expires_ns = now.checked_add(GRANT_LIFETIME_NS).ok_or_else(denied)?;
        pending.insert(
            key,
            IdentityGrant {
                params,
                target: target.clone(),
                expires_ns,
                grant,
            },
        );
        Ok(DeviceIdentityGrantResult { open_request_id })
    }

    pub(crate) fn claim(
        &self,
        auth: &AuthService,
        actor: &AuthenticatedActor,
        target: &Target,
        request_id: &RequestId,
        params: &OpenParams,
        now: u64,
    ) -> HostResult<IdentityGrant> {
        if actor.persistent_reference().is_none() {
            return Err(denied());
        }
        let digest = serde_json::to_vec(params)
            .map(|encoded| hash(&encoded))
            .map_err(|_| denied())?;
        let key = (actor.client_id().clone(), request_id.clone());
        let mut pending = self.pending.lock().map_err(|_| denied())?;
        let accepted = pending
            .get(&key)
            .filter(|grant| {
                grant.params.actor_id == *actor.id()
                    && grant.target == *target
                    && grant.params.open_params_digest == digest
            })
            .ok_or_else(denied)?;
        accepted.check(auth, now)?;
        pending.remove(&key).ok_or_else(denied)
    }
}

impl IdentityGrant {
    pub(crate) fn check(&self, auth: &AuthService, now: u64) -> HostResult<()> {
        if now >= self.expires_ns {
            return Err(denied());
        }
        auth.validate_grants(&self.grant)
    }
}

fn denied() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "The connection needs a local TLS client identity authorization",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Harness, id};

    #[tokio::test]
    async fn identity_grant_is_exact_single_use_expiring_and_revocable() {
        let harness = Harness::new().await;
        let auth = &harness.auth;
        let control = auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let client = &harness.actor;
        let target = harness.device("identity-wss");
        let mut params: OpenParams = serde_json::from_value(serde_json::json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {"url":"wss://gateway.example/device","clientCertificateSha256":"a".repeat(64)},
        })).unwrap();
        let request = RequestId::try_from("00000000-0000-4000-8000-000000000101").unwrap();
        let grants = IdentityGrants::default();
        let grant = DeviceIdentityGrantParams {
            client_id: client.client_id().clone(),
            actor_id: client.id().clone(),
            device_id: target.id.clone(),
            open_request_id: request.clone(),
            open_params_digest: hash(&serde_json::to_vec(&params).unwrap()),
        };
        assert_eq!(
            grants
                .issue(auth, client, &target, grant.clone(), 0)
                .unwrap_err()
                .code,
            "PERMISSION_DENIED"
        );
        grants
            .issue(auth, &control, &target, grant.clone(), 0)
            .unwrap();
        assert_eq!(
            grants
                .issue(auth, &control, &target, grant.clone(), 0)
                .unwrap_err()
                .code,
            "CONFIGURATION_CONFLICT"
        );
        let attempt =
            |params: &OpenParams, now| grants.claim(auth, client, &target, &request, params, now);
        let changed = params
            .transport_params
            .as_mut()
            .unwrap()
            .insert(
                "url".into(),
                JsonValue::String("wss://another.example/device".into()),
            )
            .unwrap();
        assert_eq!(attempt(&params, 0).err().unwrap().code, "PERMISSION_DENIED");
        params
            .transport_params
            .as_mut()
            .unwrap()
            .insert("url".into(), changed);
        let live = attempt(&params, 0).unwrap();
        assert_eq!(attempt(&params, 0).err().unwrap().code, "PERMISSION_DENIED");
        assert_eq!(
            live.check(auth, GRANT_LIFETIME_NS).unwrap_err().code,
            "PERMISSION_DENIED"
        );
        live.check(auth, 0).unwrap();
        auth.revoke(
            &control,
            RevokeParams {
                actor_id: client.id().clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
            },
        )
        .unwrap();
        assert_eq!(live.check(auth, 0).unwrap_err().code, "PERMISSION_DENIED");
    }
}
