//! Only explicit local confirmation can bind a portable sequence to system credentials.
use super::*;
use serde::Deserialize;
use sha2::{Digest as _, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub(super) const BINDING_DIGEST: &str = "credentialBindingDigest";
pub(super) const SESSION_REVISION: &str = "sessionRevision";
pub(super) const CONFIGURATION_REVISION: &str = "configurationRevision";

pub(super) struct SequenceCredentialSelection {
    references: BTreeMap<Id, WorkspaceCredentialReference>,
    configuration_revision: U64,
}

pub(super) struct SequenceCredentials {
    payloads: BTreeMap<Id, WritePayload>,
    configuration_revision: U64,
    child_revisions: Mutex<BTreeMap<u64, U64>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CredentialStep {
    kind: String,
    input: Id,
    write_wait_ms: f64,
}

impl SequenceCredentialSelection {
    pub(super) fn bind(
        call: &mut Call,
        configuration_revision: U64,
        credentials: Vec<WorkspaceCredentialReference>,
    ) -> HostResult<Self> {
        if call.action_id.as_str() != super::task_children::FILE_SEQUENCE_ACTION
            || call.target.kind.as_str() != "session"
            || call.workspace_startup.is_some()
            || call.execution_mode != Some(ExecutionMode::Independent)
            || call.lease_id.is_some()
            || configuration_revision.get() == 0
            || [BINDING_DIGEST, SESSION_REVISION, CONFIGURATION_REVISION]
                .iter()
                .any(|key| call.params.contains_key(*key))
        {
            return Err(invalid());
        }
        let session_revision = call
            .expected_revision
            .filter(|revision| revision.get() != 0)
            .ok_or_else(invalid)?;
        let required = credential_slots(&call.params)?;
        if required.len() != credentials.len() {
            return Err(invalid());
        }
        let mut references = BTreeMap::new();
        for reference in credentials {
            if reference.host_id != call.target.host_id {
                return Err(HostError::new(
                    "HOST_MISMATCH",
                    "Bind the credential on this Host",
                ));
            }
            if !required.contains(&reference.slot)
                || references
                    .insert(reference.slot.clone(), reference)
                    .is_some()
            {
                return Err(invalid());
            }
        }
        let encoded = serde_json::to_vec(&references).map_err(|_| invalid())?;
        let mut digest = Sha256::new();
        digest.update(b"serial-workbench-sequence-credential-bindings-v1\0");
        digest.update(encoded);
        call.params.insert(
            BINDING_DIGEST.into(),
            JsonValue::String(format!("{:x}", digest.finalize())),
        );
        call.params.insert(
            SESSION_REVISION.into(),
            JsonValue::String(session_revision.get().to_string()),
        );
        call.params.insert(
            CONFIGURATION_REVISION.into(),
            JsonValue::String(configuration_revision.get().to_string()),
        );
        Ok(Self {
            references,
            configuration_revision,
        })
    }

    pub(super) fn resolve(&self, host: &Host, call: &Call) -> HostResult<SequenceCredentials> {
        host.inner
            .sessions
            .validate_credential_target(call, self.configuration_revision)?;
        let payloads = self
            .references
            .iter()
            .map(|(slot, reference)| {
                read_payload(&call.host_id, reference).map(|payload| (slot.clone(), payload))
            })
            .collect::<HostResult<_>>()?;
        Ok(SequenceCredentials {
            payloads,
            configuration_revision: self.configuration_revision,
            child_revisions: Mutex::default(),
        })
    }
}

impl SequenceCredentials {
    pub(super) fn validate(&self, host: &Host, call: &Call) -> HostResult<()> {
        host.inner
            .sessions
            .validate_credential_target(call, self.configuration_revision)
    }

    pub(super) fn bind_child(
        &self,
        host: &Host,
        parent: &Target,
        child: &mut ChildCall,
    ) -> HostResult<()> {
        if !matches!(
            child.action_id.as_str(),
            "lease.acquire" | "session.tx" | "session.txCredential" | "transfer.file"
        ) {
            return Ok(());
        }
        if child.target != *parent || child.expected_revision.is_some() {
            return Err(confirmation_required());
        }
        // A lease changes the session revision. Keep each checked revision stable
        // for retries of that child key even after the next lease transition.
        let mut children = self.child_revisions.lock().map_err(|_| busy())?;
        let child_key = child.child_key.get();
        let revision = match children.get(&child_key) {
            Some(revision) => *revision,
            None => {
                if children.len() >= 256 {
                    return Err(HostError::new(
                        "LIMIT_EXCEEDED",
                        "Credential sequence child limit reached",
                    ));
                }
                let revision = host
                    .inner
                    .sessions
                    .credential_target_revision(parent, self.configuration_revision)?;
                children.insert(child_key, revision);
                revision
            }
        };
        child.expected_revision = Some(revision);
        Ok(())
    }

    pub(super) fn payload(&self, child: &ChildCall) -> HostResult<WritePayload> {
        let params: CredentialTxParams = decode(&child.params)?;
        if params.configuration_revision != self.configuration_revision
            || params.credential_ref.host_id != child.target.host_id
            || params.credential_ref.reference_id != params.credential_ref.slot
            || child.lease_id.is_none()
        {
            return Err(invalid());
        }
        self.payloads
            .get(&params.credential_ref.slot)
            .cloned()
            .ok_or_else(confirmation_required)
    }
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
fn read_payload(
    host_id: &Id,
    reference: &WorkspaceCredentialReference,
) -> HostResult<WritePayload> {
    crate::credential_store::read_send_credential(host_id, reference).map(WritePayload::private)
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn read_payload(_: &Id, _: &WorkspaceCredentialReference) -> HostResult<WritePayload> {
    Err(HostError::new(
        "UNSUPPORTED_CAPABILITY",
        "The system credential provider is unavailable on this Host",
    ))
}

pub(super) fn confirmation_required() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "Credential sequences require explicit local user confirmation",
    )
}

pub(super) fn is_credential_definition(params: &JsonObject) -> bool {
    definition(params)
        .ok()
        .is_some_and(|root| version_three(&root))
}

fn version_three(root: &serde_json::Value) -> bool {
    root.get("version").and_then(serde_json::Value::as_f64) == Some(3.0)
}

fn definition(params: &JsonObject) -> HostResult<serde_json::Value> {
    let Some(JsonValue::String(definition)) = params.get("definition") else {
        return Err(invalid());
    };
    if definition.len() > 32_768 {
        return Err(invalid());
    }
    serde_json::from_str(definition).map_err(|_| invalid())
}

fn credential_slots(params: &JsonObject) -> HostResult<BTreeSet<Id>> {
    let root = definition(params)?;
    if !version_three(&root) {
        return Err(invalid());
    }
    let steps = root
        .get("steps")
        .and_then(serde_json::Value::as_array)
        .filter(|steps| steps.len() <= 64)
        .ok_or_else(invalid)?;
    let mut required = BTreeSet::new();
    for step in steps {
        if step.get("kind").and_then(serde_json::Value::as_str) != Some("credential") {
            continue;
        }
        let CredentialStep {
            kind,
            input,
            write_wait_ms,
        } = CredentialStep::deserialize(step).map_err(|_| invalid())?;
        if kind != "credential"
            || !(1.0..=5000.0).contains(&write_wait_ms)
            || write_wait_ms.fract() != 0.0
            || !input
                .as_str()
                .as_bytes()
                .first()
                .is_some_and(|byte| byte.is_ascii_alphabetic() || *byte == b'_')
            || input.as_str().contains(':')
        {
            return Err(invalid());
        }
        required.insert(input);
    }
    if required.is_empty() || required.len() > 32 {
        return Err(invalid());
    }
    Ok(required)
}

#[cfg(all(test, any(windows, target_os = "linux", target_os = "macos")))]
mod tests {
    use super::*;
    use crate::{
        credential_store::fixtures::{TestCredential, assert_missing},
        ipc::HostServer,
        node_runtime::{NodeRuntimeLimits, verify_node_runtime},
        test_support::{Gate, ManualClock, Probe, Profile, WriteStep, scripted_opener},
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serde_json::json;
    use serial_workbench_client::{ConnectOptions, HostClient};
    use std::{
        path::Path,
        sync::atomic::{AtomicBool, AtomicU64},
        time::Duration,
    };
    async fn save_fixture(client: &HostClient, name: Id, hex: &str) -> TestCredential {
        let attachment = client.attachment();
        let request = RpcRequest::SaveLocalCredential(LocalCredentialSaveRequest {
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            host_id: attachment.host_id.clone(),
            instance_epoch: attachment.instance_epoch,
            name,
            hex: hex.into(),
        });
        let RpcReply::Success { result, .. } = client.request(request).await.unwrap() else {
            panic!("Local Control could not save the sequence credential");
        };
        let RpcResult::CredentialSaved(saved) = *result else {
            panic!("Expected a local credential reference");
        };
        TestCredential(saved.credential)
    }

    async fn submit(client: &HostClient, request: RpcRequest) -> HostResult<Operation> {
        match client.request(request).await.unwrap() {
            RpcReply::Success { result, .. } => match *result {
                RpcResult::Operation(reply) => Ok(reply.operation),
                other => panic!("Expected an operation, got {other:?}"),
            },
            RpcReply::Failure { error, .. } => Err(error),
        }
    }

    async fn observe_operation(
        store: &Store,
        id: &Id,
        ready: impl Fn(&Operation) -> bool,
    ) -> Operation {
        tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                let (operation, _) = store.retained_operation(id).unwrap();
                if ready(&operation) || operation.state.is_terminal() {
                    break operation;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| {
            panic!(
                "Operation {id} did not settle: {:?}",
                store.operation_state(id)
            )
        })
    }

    async fn settled(store: &Store, id: &Id) -> Operation {
        observe_operation(store, id, |_| false).await
    }

    fn capture_call(
        client: &HostClient,
        action: BuiltinAction,
        reference: &ObjectRef,
        params: serde_json::Value,
    ) -> Call {
        let attachment = client.attachment();
        Call {
            protocol_version: attachment.protocol_version,
            host_id: attachment.host_id.clone(),
            instance_epoch: attachment.instance_epoch,
            actor_id: attachment.actor_id.clone(),
            request_context: attachment.request_context.clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: id(action.action_id()),
            target: Target {
                host_id: reference.host_id.clone(),
                kind: reference.kind.clone(),
                id: reference.id.clone(),
                session_id: None,
                session_epoch: None,
            },
            params: object(params).unwrap(),
            reveal_target: action.spec().reveal_target.clone(),
            expected_revision: None,
            lease_id: None,
            execution_mode: (action == BuiltinAction::CaptureStart)
                .then_some(ExecutionMode::Independent),
            workspace_startup: None,
        }
    }

    async fn verify_capture(
        client: &HostClient,
        store: &Store,
        owner: &Operation,
        live: &ObjectRef,
        path: &Path,
    ) -> crate::capture::verify::VerifiedCapture {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let status = capture_call(
                    client,
                    BuiltinAction::CaptureStatus,
                    live,
                    json!({"captureRef": live}),
                );
                let RpcReply::Success { result, .. } = client
                    .request(RpcRequest::Query(call_query(&status)))
                    .await
                    .unwrap()
                else {
                    panic!("Capture status failed");
                };
                let RpcResult::Query(QueryResult::CaptureStatus(capture)) = *result else {
                    panic!("Capture status expected");
                };
                if capture.summary.watermarks.written.get() >= 5 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("Capture did not record two ordinary writes and the redacted gap");
        let stop = capture_call(
            client,
            BuiltinAction::CaptureStop,
            live,
            json!({"captureRef": live}),
        );
        let stopped = submit(client, RpcRequest::Invoke(stop)).await.unwrap();
        let result = settled(store, &stopped.operation_id).await;
        assert_eq!(result.state, OperationState::Succeeded, "{result:?}");
        let finished = settled(store, &owner.operation_id).await;
        assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
        let mut scan = crate::capture::verify::verify_directory(path).unwrap();
        assert!(scan.report.container_complete);
        assert!(!scan.report.source_continuous);
        assert!(scan.report.unsettled_operations.is_empty());
        scan.bind_files(path).unwrap();
        scan
    }

    #[tokio::test]
    #[ignore = "requires an isolated credential store and a verified native Node distribution"]
    async fn native_system_credential_sequence_binds_all_slots_before_writing() {
        #[cfg(target_os = "macos")]
        assert_eq!(
            std::env::var("SWB_TEST_ISOLATED_KEYCHAIN").as_deref(),
            Ok("1")
        );
        #[cfg(target_os = "linux")]
        assert_eq!(
            std::env::var("SWB_TEST_ISOLATED_SECRET_SERVICE").as_deref(),
            Ok("1")
        );
        let root = std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap();
        let runtime = verify_node_runtime(
            Path::new(&root),
            &NodeRuntimeLimits::default(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let profile = Profile::isolated("host-credential-sequence-");
        let mut server = HostServer::bind(profile.path()).await.unwrap();
        let auth = server.auth();
        let store = server.store();
        let identity = store.identity().unwrap();
        let control =
            serial_workbench_client::read_user_control_credential(profile.path()).unwrap();
        let operator = auth
            .authenticate_user_control(&id("sequence-operator"), &control)
            .unwrap();
        let client_id = id("sequence-actor");
        let observer_id = id("sequence-raw-reader");
        let observer = auth.authenticate(&observer_id, None).unwrap().actor;
        let clock = Arc::new(ManualClock(AtomicU64::new(0)));
        let probe = Arc::new(Probe::default());
        let host = Host::initialize(
            store.clone(),
            auth.clone(),
            clock.clone(),
            DeviceSource::Opener(scripted_opener(probe.clone(), clock)),
            Some(StartupConfigSnapshot {
                profile_reference: StartupProfileReference::HostProfile,
                profile_source: StartupConfigSource::Argument,
                log_level: StartupLogLevel::Info,
                log_level_source: StartupConfigSource::Default,
            }),
            Some(runtime),
        )
        .await
        .unwrap();
        // Invocation resolves against the shared catalog, including other startup packages.
        let startup_packages: Vec<_> =
            crate::node_packages::NodePackageInstaller::read_snapshot(&store)
                .unwrap()
                .packages
                .into_iter()
                .filter(|package| {
                    package.enabled
                        && package
                            .manifest
                            .activation
                            .iter()
                            .any(|id| id.as_str() == "startup")
                })
                .collect();
        assert!(
            startup_packages
                .iter()
                .any(|package| package.manifest.id.as_str() == "swb.builtin.automation"),
            "Signed automation must be enabled for startup"
        );
        let catalog = &host.inner.registry.runtime;
        let mut changes = catalog.subscribe();
        tokio::time::timeout(Duration::from_secs(40), async {
            loop {
                let mut ready = true;
                for package in &startup_packages {
                    let status = catalog.status(&package.manifest.id).unwrap();
                    assert_ne!(status.phase, NodePackageRuntimePhase::Failed, "{status:?}");
                    ready &= status.phase == NodePackageRuntimePhase::Active
                        && status.archive_sha256.as_ref() == Some(&package.archive_sha256);
                }
                if ready {
                    break;
                }
                changes.changed().await.unwrap();
            }
        })
        .await
        .expect("Signed startup packages did not finish registering");
        let device = Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("device").unwrap(),
            id: id("credential-sequence-native-device"),
            session_id: None,
            session_epoch: None,
        };
        let opened = host
            .devices()
            .open(
                &device,
                OpenParams {
                    configuration: SerialConfiguration::default(),
                    binding: None,
                    transport_params: None,
                },
            )
            .await
            .unwrap();
        let target = Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id.clone()),
            session_epoch: Some(opened.session_epoch),
        };
        let (stop, stopping) = oneshot::channel();
        let serving_host = Arc::new(host.clone());
        let serving = tokio::spawn(async move {
            server
                .serve_until(serving_host, async {
                    let _ = stopping.await;
                })
                .await
        });
        let client = HostClient::connect(ConnectOptions::new(
            profile.path().to_path_buf(),
            client_id.clone(),
            ClientKind::Desktop,
        ))
        .await
        .unwrap();
        for (client, permissions) in [
            (&client_id, vec!["device.modify", "content.read"]),
            (&observer_id, vec!["content.read"]),
        ] {
            auth.authorize(
                &operator,
                AuthorizeParams {
                    client_id: client.clone(),
                    permissions: permissions.into_iter().map(String::from).collect(),
                    targets: vec![target.clone()],
                    expires_at: None,
                },
            )
            .unwrap();
        }
        let actor = auth
            .restore_for_operator(
                &operator,
                client_id.clone(),
                client.attachment().actor_id.clone(),
            )
            .unwrap();
        let mut options = ConnectOptions::new(
            profile.path().to_path_buf(),
            id("sequence-operator"),
            ClientKind::Desktop,
        );
        options.user_control_credential = Some(control);
        let operator_client = HostClient::connect(options).await.unwrap();
        let snapshot = host.devices().session(&target).unwrap().snapshot().unwrap();
        let cursor = host
            .inner
            .streams
            .current_cursor(&target)
            .unwrap()
            .position
            .checked_next()
            .unwrap();
        let definition = json!({"version":3,"steps":[
            {"kind":"send","hex":"A1"},
            {"kind":"credential","input":"login","writeWaitMs":500},
            {"kind":"send","hex":"A2"},
        ]})
        .to_string();
        let call = Call {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_context: client.attachment().request_context.clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: id(super::super::task_children::FILE_SEQUENCE_ACTION),
            target: target.clone(),
            params: object(json!({"definition":definition,"startEventSeq":cursor})).unwrap(),
            reveal_target: RevealTarget {
                page_id: id("workbench"),
                panel_id: None,
                session_id: Some(opened.session_id.clone()),
                workspace_id: None,
                result_ref: None,
            },
            expected_revision: Some(snapshot.revision),
            lease_id: None,
            execution_mode: Some(ExecutionMode::Independent),
            workspace_startup: None,
        };
        let confirm = |reference: WorkspaceCredentialReference| ConfirmedCredentialSequence {
            client_id: client_id.clone(),
            call: Box::new(call.clone()),
            configuration_revision: snapshot.configuration_revision,
            credentials: vec![reference],
        };
        let denied = submit(&client, RpcRequest::Invoke(call.clone()))
            .await
            .unwrap_err();
        assert_eq!(denied.code, "PERMISSION_DENIED");
        let missing = WorkspaceCredentialReference {
            slot: id("login"),
            host_id: identity.host_id.clone(),
            reference_id: new_id(),
        };
        let mut foreign = missing.clone();
        foreign.host_id = new_id();
        let confirm_request =
            |reference| RpcRequest::RunConfirmedCredentialSequence(confirm(reference));
        assert_eq!(
            submit(&client, confirm_request(missing.clone()))
                .await
                .unwrap_err()
                .code,
            "PERMISSION_DENIED"
        );
        assert_eq!(
            submit(&operator_client, confirm_request(foreign))
                .await
                .unwrap_err()
                .code,
            "HOST_MISMATCH"
        );
        let missing_error = submit(&operator_client, confirm_request(missing.clone()))
            .await
            .unwrap_err();
        assert_eq!(missing_error.code, "NOT_FOUND", "{missing_error:?}");
        assert!(probe.writes.lock().unwrap().is_empty());

        let name = new_id();
        let expected = [0x03, 0xA7, 0xDD, 0x35, 0xBE, 0x11, 0x84, 0xFE];
        let saved = save_fixture(&operator_client, name, "03 A7 DD 35 BE 11 84 FE").await;
        let mut replacement = saved.0.clone();
        replacement.slot = id("login");
        let mut incomplete = confirm(replacement.clone());
        incomplete.call.params.insert(
            "definition".into(),
            JsonValue::String(
                json!({"version":3,"steps":[
                    {"kind":"send","hex":"A1"},
                    {"kind":"credential","input":"login","writeWaitMs":500},
                    {"kind":"credential","input":"second","writeWaitMs":500},
                ]})
                .to_string(),
            ),
        );
        incomplete.credentials.push(WorkspaceCredentialReference {
            slot: id("second"),
            ..missing.clone()
        });
        assert_eq!(
            submit(
                &operator_client,
                RpcRequest::RunConfirmedCredentialSequence(incomplete)
            )
            .await
            .unwrap_err()
            .code,
            "NOT_FOUND"
        );
        assert!(probe.writes.lock().unwrap().is_empty());
        let record_path = profile.path().join("credential-recording.swbr");
        let recording_client = HostClient::connect(ConnectOptions::new(
            profile.path().to_path_buf(),
            operator.client_id().clone(),
            ClientKind::Desktop,
        ))
        .await
        .unwrap();
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: recording_client.attachment().client_id.clone(),
                permissions: vec![
                    "metadata.read".into(),
                    "content.read".into(),
                    "workspace.modify".into(),
                ],
                targets: vec![Target {
                    host_id: identity.host_id.clone(),
                    kind: ResourceKind::try_from("host").unwrap(),
                    id: identity.host_id.clone(),
                    session_id: None,
                    session_epoch: None,
                }],
                expires_at: None,
            },
        )
        .unwrap();
        let location = host
            .inner
            .files
            .register(
                RegisterFileParams {
                    path: record_path.to_str().unwrap().into(),
                    purpose: FilePurpose::CaptureTarget,
                },
                &operator,
            )
            .unwrap();
        let start_capture = capture_call(
            &recording_client,
            BuiltinAction::CaptureStart,
            &location,
            json!({
                "sessionRefs": [target], "targetRef": location, "overflowPolicy": "stop",
            }),
        );
        let recorder = submit(&recording_client, RpcRequest::Invoke(start_capture))
            .await
            .unwrap();
        let ready = observe_operation(&store, &recorder.operation_id, |op| {
            matches!(op.result, Some(ActionResult::Reference(_)))
        })
        .await;
        assert_eq!(ready.state, OperationState::Running, "{ready:?}");
        let Some(ActionResult::Reference(capture)) = ready.result else {
            panic!("Live recording reference expected");
        };

        let confirmation = confirm_request(replacement.clone());
        let parent = submit(&operator_client, confirmation.clone())
            .await
            .unwrap();
        let done = settled(&store, &parent.operation_id).await;
        assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
        let Some(ActionResult::Reference(report)) = done.result else {
            panic!("missing signed sequence report")
        };
        let report = host
            .inner
            .files
            .read(
                FileReadParams {
                    file_ref: report.result_ref,
                    offset: 0.into(),
                    max_bytes: 8192.into(),
                },
                &actor,
            )
            .unwrap();
        let json: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(report.bytes_base64.as_str()).unwrap())
                .unwrap();
        assert_eq!(json["outcome"], "completed", "{json}");
        assert_eq!(json["completedSteps"], 3);
        assert!(!json.to_string().contains(saved.0.reference_id.as_str()));
        let raw = host
            .inner
            .streams
            .read_prepared(
                &observer,
                StreamReadParams {
                    session_id: opened.session_id.clone(),
                    session_epoch: opened.session_epoch,
                    start_event_seq: cursor,
                    max_events: 32.into(),
                    max_bytes: 8192.into(),
                },
            )
            .await
            .unwrap()
            .into_parts()
            .0;
        let mut events = raw
            .events
            .into_iter()
            .filter_map(|event| match event.payload {
                RawPayload::Tx(receipt) => Some((
                    "tx",
                    receipt.byte_start,
                    receipt.byte_end,
                    Some(receipt.bytes_base64),
                )),
                RawPayload::Gap(gap) if gap.reason == SourceGapReason::Redacted => {
                    let range = gap.missing_byte_range.unwrap();
                    Some(("redacted", range.start, range.end, None))
                }
                _ => None,
            });
        assert_eq!(
            events.next().unwrap(),
            (
                "tx",
                0.into(),
                1.into(),
                Some(Bytes::try_from("oQ==").unwrap())
            )
        );
        assert_eq!(
            events.next().unwrap(),
            ("redacted", 1.into(), 9.into(), None)
        );
        assert_eq!(
            events.next().unwrap(),
            (
                "tx",
                9.into(),
                10.into(),
                Some(Bytes::try_from("og==").unwrap())
            )
        );
        assert!(events.next().is_none());

        let mut recording = verify_capture(
            &recording_client,
            &store,
            &recorder,
            &capture.result_ref,
            &record_path,
        )
        .await;
        let recorded_count = usize::try_from(recording.report.verified_prefix.get()).unwrap();
        let encoded = STANDARD.encode(expected);
        let alias = saved.0.reference_id.as_str().as_bytes();
        let mut recorded_tx = Vec::new();
        let mut recorded_gaps = Vec::new();
        for position in 0..recorded_count {
            let (record, bytes) = recording.read_verified_record_bytes(position).unwrap();
            for private in [expected.as_slice(), encoded.as_bytes(), alias] {
                assert!(!bytes.windows(private.len()).any(|window| window == private));
            }
            if let CaptureEntry::Event(event) = record.entry {
                match event.payload {
                    RawPayload::Tx(receipt) => recorded_tx.push(receipt.bytes_base64),
                    RawPayload::Gap(gap) if gap.reason == SourceGapReason::Redacted => {
                        recorded_gaps.push(gap.missing_byte_range.unwrap());
                    }
                    _ => {}
                }
            }
        }
        assert_eq!(
            recorded_tx,
            [
                Bytes::try_from("oQ==").unwrap(),
                Bytes::try_from("og==").unwrap()
            ]
        );
        assert_eq!(
            recorded_gaps,
            [DirectionalRange {
                direction: Direction::Tx,
                start: 1.into(),
                end: 9.into()
            }]
        );
        for entry in std::fs::read_dir(&record_path).unwrap() {
            let entry = entry.unwrap();
            if entry.file_type().unwrap().is_file() {
                let bytes = std::fs::read(entry.path()).unwrap();
                for private in [expected.as_slice(), encoded.as_bytes(), alias] {
                    assert!(!bytes.windows(private.len()).any(|window| window == private));
                }
            }
        }
        println!(
            "credential_sequence capture_sealed=true records={recorded_count} raw=tx,redacted,tx private_bytes_absent=true"
        );

        {
            let writes = probe.writes.lock().unwrap();
            assert_eq!(writes.len(), 3);
            assert_eq!(writes[0].1.as_slice(), [0xA1]);
            assert!(writes[1].1.as_slice() == expected.as_slice());
            assert_eq!(writes[2].1.as_slice(), [0xA2]);
        }

        for (cancel, terminal, code) in [
            (true, OperationState::Cancelled, "CANCELLED"),
            (false, OperationState::Interrupted, "PERMISSION_DENIED"),
        ] {
            let writes_before = probe.writes.lock().unwrap().len();
            let gate = Arc::new(Gate::default());
            probe.steps.lock().unwrap().extend([
                WriteStep {
                    accepted: 1,
                    unknown: false,
                    gate: None,
                    advance_ms: 0,
                },
                WriteStep {
                    accepted: expected.len(),
                    unknown: false,
                    gate: Some(gate.clone()),
                    advance_ms: 0,
                },
            ]);
            let current = host.devices().session(&target).unwrap().snapshot().unwrap();
            let start = host
                .inner
                .streams
                .current_cursor(&target)
                .unwrap()
                .position
                .checked_next()
                .unwrap();
            let mut request = confirm(replacement.clone());
            request.call.request_id =
                RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
            request.call.expected_revision = Some(current.revision);
            request.call.params.insert(
                "startEventSeq".into(),
                JsonValue::String(start.get().to_string()),
            );
            let request = RpcRequest::RunConfirmedCredentialSequence(request);
            let interrupted = submit(&operator_client, request.clone()).await.unwrap();
            gate.entered().await;
            assert_eq!(probe.writes.lock().unwrap().len(), writes_before + 2);
            let credential = store
                .get_selected(
                    &actor,
                    &OperationGetParams::ByChild {
                        parent_operation_id: interrupted.operation_id.clone(),
                        child_key: PositiveU64::try_from(U64::from(5)).unwrap(),
                    },
                )
                .unwrap();
            assert_eq!(credential.action_id.as_str(), "session.txCredential");
            assert_eq!(credential.state, OperationState::Running);
            assert!(
                matches!(credential.result, Some(ActionResult::CredentialTx(receipt)) if receipt.outcome == TxOutcome::Unknown)
            );
            if cancel {
                let mut stop_call = call.clone();
                stop_call.request_id =
                    RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
                stop_call.action_id = id("operation.cancel");
                stop_call.target = Target {
                    host_id: identity.host_id.clone(),
                    kind: ResourceKind::try_from("operation").unwrap(),
                    id: interrupted.operation_id.clone(),
                    session_id: None,
                    session_epoch: None,
                };
                stop_call.expected_revision = None;
                stop_call.params = object(json!({"reason":"user"})).unwrap();
                let accepted = submit(&client, RpcRequest::OperationCancel(stop_call))
                    .await
                    .unwrap();
                let receipt = settled(&store, &accepted.operation_id).await;
                assert!(
                    matches!(receipt.result, Some(ActionResult::CancellationRequested(result))
                    if result.operation_id == interrupted.operation_id && result.state == OperationState::CancelRequested)
                );
                assert_eq!(
                    store.operation_state(&interrupted.operation_id).unwrap(),
                    OperationState::CancelRequested
                );
            } else {
                auth.revoke(
                    &operator,
                    RevokeParams {
                        actor_id: actor.id().clone(),
                        permissions: vec!["device.modify".into()],
                        targets: vec![target.clone()],
                    },
                )
                .unwrap();
                assert!(
                    !store
                        .operation_state(&interrupted.operation_id)
                        .unwrap()
                        .is_terminal()
                );
            }
            assert!(matches!(
                store.operation_state(&credential.operation_id).unwrap(),
                OperationState::Running | OperationState::CancelRequested
            ));
            gate.release();

            let completed = settled(&store, &interrupted.operation_id).await;
            assert_eq!(completed.state, terminal, "{completed:?}");
            assert_eq!(completed.error.unwrap().code, code);
            assert_eq!(completed.child_high_watermark, 5.into());
            let written = settled(&store, &credential.operation_id).await;
            assert_eq!(written.state, OperationState::Succeeded, "{written:?}");
            let Some(ActionResult::CredentialTx(written)) = written.result else {
                panic!("Missing settled credential receipt");
            };
            assert_eq!(written.outcome, TxOutcome::Accepted);
            assert!(written.unknown_ranges.is_empty());
            assert_eq!(
                written.accepted_ranges,
                vec![ByteRange {
                    start: 0.into(),
                    end: (expected.len() as u64).into()
                }]
            );
            let after = host.devices().session(&target).unwrap().snapshot().unwrap();
            assert_eq!(after.tx_gate, TxGate::Ready);
            assert_eq!(after.lease.unwrap().state, LeaseState::Expired);
            let raw = host
                .inner
                .streams
                .read_prepared(
                    &observer,
                    StreamReadParams {
                        session_id: opened.session_id.clone(),
                        session_epoch: opened.session_epoch,
                        start_event_seq: start,
                        max_events: 32.into(),
                        max_bytes: 8192.into(),
                    },
                )
                .await
                .unwrap()
                .into_parts()
                .0;
            let normal: Vec<_> = raw
                .events
                .iter()
                .filter_map(|event| match &event.payload {
                    RawPayload::Tx(receipt) => Some(receipt.bytes_base64.as_str()),
                    _ => None,
                })
                .collect();
            assert_eq!(normal, ["oQ=="]);
            let redacted: Vec<_> = raw
                .events
                .iter()
                .filter_map(|event| match &event.payload {
                    RawPayload::Gap(gap) if gap.reason == SourceGapReason::Redacted => {
                        gap.missing_byte_range.as_ref()
                    }
                    _ => None,
                })
                .collect();
            assert_eq!(redacted.len(), 1);
            assert_eq!(redacted[0].direction, Direction::Tx);
            assert_eq!(redacted[0].start, written.source_range.start);
            assert_eq!(redacted[0].end, written.source_range.end);
            if !cancel {
                auth.authorize(
                    &operator,
                    AuthorizeParams {
                        client_id: client_id.clone(),
                        permissions: vec!["device.modify".into()],
                        targets: vec![target.clone()],
                        expires_at: None,
                    },
                )
                .unwrap();
            }
            let replay = submit(&operator_client, request).await.unwrap();
            assert_eq!(replay.operation_id, interrupted.operation_id);
            assert_eq!(replay.state, terminal);
            let writes = probe.writes.lock().unwrap();
            assert_eq!(writes.len(), writes_before + 2);
            assert_eq!(writes[writes_before].1.as_slice(), [0xA1]);
            assert!(writes[writes_before + 1].1.as_slice() == expected.as_slice());
            println!(
                "credential_sequence interruption={code} child_written=true tail_admissions=0 lease_expired=true raw=tx,redacted replay_once=true"
            );
        }

        let mut stale = confirm(replacement.clone());
        stale.call.request_id =
            RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
        assert_eq!(
            submit(
                &operator_client,
                RpcRequest::RunConfirmedCredentialSequence(stale)
            )
            .await
            .unwrap_err()
            .code,
            "REVISION_CONFLICT"
        );

        let database = profile.path().join("host-v0");
        let mut persisted = vec![std::fs::read(database.join("state.sqlite3")).unwrap()];
        match std::fs::read(database.join("state.sqlite3-wal")) {
            Ok(journal) => persisted.push(journal),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => panic!("Failed to inspect WAL: {error}"),
        }
        for bytes in persisted {
            for private in [expected.as_slice(), encoded.as_bytes(), alias] {
                assert!(!bytes.windows(private.len()).any(|window| window == private));
            }
        }

        drop(saved);
        assert_missing(
            replacement.host_id.clone(),
            replacement.reference_id.clone(),
        )
        .await;
        println!("credential_sequence credential_removed_before_retry=true");
        let replay = submit(&operator_client, confirmation).await.unwrap();
        assert_eq!(replay.operation_id, parent.operation_id);
        assert_eq!(
            submit(&operator_client, confirm_request(missing))
                .await
                .unwrap_err()
                .code,
            "REQUEST_CONFLICT"
        );
        assert_eq!(probe.writes.lock().unwrap().len(), 7);

        let saved_again = save_fixture(
            &operator_client,
            replacement.reference_id.clone(),
            "03 A7 DD 35 BE 11 84 FE",
        )
        .await;
        let session_call = |action: BuiltinAction, target: Target, params: serde_json::Value| {
            let mut next = call.clone();
            next.request_id =
                RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
            next.action_id = id(action.action_id());
            next.reveal_target = action.spec().reveal_target.clone();
            next.target = target;
            next.expected_revision = None;
            next.params = object(params).unwrap();
            RpcRequest::Invoke(next)
        };
        let anchor_confirmation = |intent: &mut ConfirmedCredentialSequence| {
            let target = &intent.call.target;
            let snapshot = host.devices().session(target).unwrap().snapshot().unwrap();
            let start = host
                .inner
                .streams
                .current_cursor(target)
                .unwrap()
                .position
                .checked_next()
                .unwrap();
            intent.call.request_id =
                RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
            intent.call.expected_revision = Some(snapshot.revision);
            intent.configuration_revision = snapshot.configuration_revision;
            intent.call.params.insert(
                "startEventSeq".into(),
                JsonValue::String(start.get().to_string()),
            );
            start
        };
        let mut old_epoch_intent = confirm(replacement);
        anchor_confirmation(&mut old_epoch_intent);
        let close = submit(
            &client,
            session_call(BuiltinAction::SessionClose, target.clone(), json!({})),
        )
        .await
        .unwrap();
        let closed = settled(&store, &close.operation_id).await;
        assert!(
            matches!(closed.result, Some(ActionResult::Session(snapshot)) if snapshot.state == SessionState::Closed),
            "{:?}",
            closed.error
        );
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: client_id.clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![device.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        let open = submit(
            &client,
            session_call(
                BuiltinAction::DeviceOpen,
                device,
                json!({"configuration": SerialConfiguration::default()}),
            ),
        )
        .await
        .unwrap();
        let reopened = settled(&store, &open.operation_id).await;
        let Some(ActionResult::Opened(reopened)) = reopened.result else {
            panic!("Port did not reopen: {:?}", reopened.error);
        };
        assert!(!reopened.reused);
        assert_eq!(reopened.session_id, opened.session_id);
        assert_eq!(
            reopened.session_epoch,
            opened.session_epoch.checked_next().unwrap()
        );
        let current_target = Target {
            session_epoch: Some(reopened.session_epoch),
            ..target
        };
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: client_id.clone(),
                permissions: vec!["device.modify".into(), "content.read".into()],
                targets: vec![current_target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        let before_old = host.inner.streams.current_cursor(&current_target).unwrap();
        let previous_epoch = submit(
            &operator_client,
            RpcRequest::RunConfirmedCredentialSequence(old_epoch_intent.clone()),
        )
        .await
        .unwrap_err();
        assert_eq!(previous_epoch.code, "EPOCH_MISMATCH", "{previous_epoch:?}");
        assert_eq!(probe.writes.lock().unwrap().len(), 7);
        assert_eq!(
            host.inner.streams.current_cursor(&current_target).unwrap(),
            before_old
        );

        let mut current_intent = old_epoch_intent;
        current_intent.call.target = current_target.clone();
        let start = anchor_confirmation(&mut current_intent);
        let payload: Vec<u8> = (0..770).map(|index| (index % 251) as u8).collect();
        let path = profile.path().join("mixed-sequence-source.bin");
        std::fs::write(&path, &payload).unwrap();
        let source = host
            .inner
            .files
            .register(
                RegisterFileParams {
                    path: path.to_str().unwrap().into(),
                    purpose: FilePurpose::ReadFile,
                },
                &operator,
            )
            .unwrap();
        current_intent.call.params.extend(
            object(json!({
                "definition": json!({"version":3,"steps":[
                    {"kind":"send","hex":"A1"},
                    {"kind":"credential","input":"login","writeWaitMs":500},
                    {"kind":"file","input":"payload","offset":"1","length":"768",
                        "chunkBytes":"256","bytesPerSecond":"1048576","interChunkMs":"0",
                        "writeWaitMs":"2000"},
                    {"kind":"send","hex":"A2"},
                ]}).to_string(),
                "fileBindings": [{"input":"payload","sourceRef":source}],
            }))
            .unwrap(),
        );
        let mixed = RpcRequest::RunConfirmedCredentialSequence(current_intent);
        let denied = submit(&operator_client, mixed.clone()).await.unwrap_err();
        assert_eq!(denied.code, "PERMISSION_DENIED", "{denied:?}");
        assert_eq!(probe.writes.lock().unwrap().len(), 7);
        assert_eq!(
            host.inner.streams.current_cursor(&current_target).unwrap(),
            before_old
        );
        for (client, target) in [
            (
                client_id,
                Target {
                    host_id: source.host_id,
                    kind: source.kind,
                    id: source.id,
                    session_id: None,
                    session_epoch: None,
                },
            ),
            (observer_id, current_target),
        ] {
            auth.authorize(
                &operator,
                AuthorizeParams {
                    client_id: client,
                    permissions: vec!["content.read".into()],
                    targets: vec![target],
                    expires_at: None,
                },
            )
            .unwrap();
        }
        let expected_writes = [
            &[0xA1][..],
            &expected,
            &payload[1..257],
            &payload[257..513],
            &payload[513..769],
            &[0xA2],
        ];
        probe
            .steps
            .lock()
            .unwrap()
            .extend(expected_writes.map(|bytes| WriteStep {
                accepted: bytes.len(),
                unknown: false,
                gate: None,
                advance_ms: 1,
            }));
        let again = submit(&operator_client, mixed.clone()).await.unwrap();
        let complete = settled(&store, &again.operation_id).await;
        assert_eq!(complete.state, OperationState::Succeeded, "{complete:?}");
        let Some(ActionResult::Reference(report)) = complete.result else {
            panic!("Missing signed mixed sequence report");
        };
        let report = host
            .inner
            .files
            .read(
                FileReadParams {
                    file_ref: report.result_ref,
                    offset: 0.into(),
                    max_bytes: 8192.into(),
                },
                &actor,
            )
            .unwrap();
        let value: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(report.bytes_base64.as_str()).unwrap())
                .unwrap();
        assert_eq!(value["outcome"], "completed", "{value}");
        assert_eq!(value["completedSteps"], 4);
        let file_id = Id::try_from(value["attempts"][2]["operationId"].as_str().unwrap()).unwrap();
        let child = store.get(&actor, &file_id).unwrap();
        assert!(
            matches!(child.admission, Admission::Child { parent_operation_id, .. }
            if parent_operation_id == complete.operation_id)
        );
        let Some(ActionResult::FileTransfer(receipt)) = child.result else {
            panic!("Missing file receipt");
        };
        assert_eq!(receipt.accepted, 768.into());
        assert_eq!(receipt.unknown, 0.into());
        assert_eq!(
            submit(&operator_client, mixed).await.unwrap().operation_id,
            again.operation_id
        );
        {
            let writes = probe.writes.lock().unwrap();
            assert_eq!(writes.len(), 7 + expected_writes.len());
            for ((_, written, _), bytes) in writes[7..].iter().zip(expected_writes) {
                assert!(written.as_slice() == bytes);
            }
        }
        let mut cursor = start;
        let mut observed = Vec::new();
        loop {
            let raw = host
                .inner
                .streams
                .read_prepared(
                    &observer,
                    StreamReadParams {
                        session_id: reopened.session_id.clone(),
                        session_epoch: reopened.session_epoch,
                        start_event_seq: cursor,
                        max_events: 32.into(),
                        max_bytes: 8192.into(),
                    },
                )
                .await
                .unwrap()
                .into_parts()
                .0;
            observed.extend(
                raw.events
                    .into_iter()
                    .filter_map(|event| match event.payload {
                        RawPayload::Tx(tx) => Some((
                            tx.byte_start,
                            tx.byte_end,
                            Some(tx.bytes_base64.as_str().to_owned()),
                        )),
                        RawPayload::Gap(gap) if gap.reason == SourceGapReason::Redacted => {
                            let range = gap.missing_byte_range.unwrap();
                            Some((range.start, range.end, None))
                        }
                        _ => None,
                    }),
            );
            if !raw.has_more {
                break;
            }
            assert!(raw.next_event_seq > cursor);
            cursor = raw.next_event_seq;
        }
        let mut offset = 0u64;
        let mut expected_raw = Vec::new();
        for (index, bytes) in expected_writes.into_iter().enumerate() {
            let end = offset + bytes.len() as u64;
            expected_raw.push((
                offset.into(),
                end.into(),
                (index != 1).then(|| STANDARD.encode(bytes)),
            ));
            offset = end;
        }
        assert_eq!(observed, expected_raw);
        drop(saved_again);
        println!(
            "credential_sequence epoch_advanced=true old_confirmation_denied=true mixed_file_permission_denied_zero=true mixed_file_accepted=768 mixed_writes=6 mixed_replay_once=true"
        );

        stop.send(()).unwrap();
        serving.await.unwrap().unwrap();
        println!(
            "credential_sequence steps=3 raw=tx,redacted,tx rebound=true second_slot_missing_zero=true standard_denied=true replay_once=true"
        );
    }
}
