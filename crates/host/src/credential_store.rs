use serial_workbench_core::{HostError, HostResult, Id, WorkspaceCredentialReference};
use sha2::{Digest as _, Sha256};
use std::{ptr::NonNull, slice};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::{CRED_TYPE_GENERIC, CREDENTIALW, CredFree, CredReadW},
};
use zeroize::{Zeroize, Zeroizing};

const MAX_SEND_BYTES: usize = 256;

pub(crate) fn read_send_credential(
    host_id: &Id,
    reference: &WorkspaceCredentialReference,
) -> HostResult<CredentialBytes> {
    if &reference.host_id != host_id {
        return Err(HostError::new(
            "HOST_MISMATCH",
            "Bind the credential on this Host",
        ));
    }
    let target = target_name(host_id, &reference.reference_id);
    let mut output = std::ptr::null_mut();
    // 系统返回由 CredFree 释放的单一缓冲区，名称仅来自应用自己的命名空间。
    if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut output) } == 0 {
        let code = unsafe { GetLastError() };
        return Err(if code == ERROR_NOT_FOUND {
            HostError::new("NOT_FOUND", "The local credential is missing")
        } else {
            unavailable()
        });
    }
    let credential = NativeCredential(NonNull::new(output).ok_or_else(unavailable)?);
    let bytes = credential.bytes()?;
    if bytes.is_empty() || bytes.len() > MAX_SEND_BYTES {
        return Err(HostError::new(
            "LIMIT_EXCEEDED",
            "A serial credential must contain 1 to 256 bytes",
        ));
    }
    Ok(CredentialBytes(Zeroizing::new(bytes.to_vec())))
}

pub(crate) struct CredentialBytes(Zeroizing<Vec<u8>>);

impl AsRef<[u8]> for CredentialBytes {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

impl std::fmt::Debug for CredentialBytes {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("CredentialBytes([redacted])")
    }
}

struct NativeCredential(NonNull<CREDENTIALW>);

impl NativeCredential {
    fn bytes(&self) -> HostResult<&[u8]> {
        // WinCred 在本对象释放前保有返回的 CREDENTIALW 和 CredentialBlob。
        let value = unsafe { self.0.as_ref() };
        if value.CredentialBlobSize == 0 {
            return Ok(&[]);
        }
        let blob = NonNull::new(value.CredentialBlob).ok_or_else(unavailable)?;
        Ok(unsafe { slice::from_raw_parts(blob.as_ptr(), value.CredentialBlobSize as usize) })
    }
}

impl Drop for NativeCredential {
    fn drop(&mut self) {
        // CredentialBlob 和其结构处于同一可写系统缓冲区。
        unsafe {
            let value = self.0.as_ref();
            if let Some(blob) = NonNull::new(value.CredentialBlob) {
                slice::from_raw_parts_mut(blob.as_ptr(), value.CredentialBlobSize as usize)
                    .zeroize();
            }
            CredFree(self.0.as_ptr().cast());
        }
    }
}

fn target_name(host: &Id, reference: &Id) -> Vec<u16> {
    // Windows 的目标名比较不区分大小写，摘要保留 Id 的区分规则。
    let mut digest = Sha256::new();
    digest.update((host.as_str().len() as u64).to_be_bytes());
    digest.update(host.as_str());
    digest.update(reference.as_str());
    format!(
        "SerialWorkbench:serial-credential:v1:{:x}",
        digest.finalize()
    )
    .encode_utf16()
    .chain([0])
    .collect()
}

fn unavailable() -> HostError {
    HostError::new(
        "CREDENTIAL_UNAVAILABLE",
        "Windows Credential Manager is unavailable",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Harness, WriteStep};
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serial_workbench_core::*;
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_SESSION, CredDeleteW, CredWriteW,
    };

    struct Fixture(Vec<u16>);

    impl Fixture {
        fn write(host: &Id, reference: &Id, bytes: &mut [u8]) -> Self {
            let mut name = target_name(host, reference);
            let value = CREDENTIALW {
                Type: CRED_TYPE_GENERIC,
                TargetName: name.as_mut_ptr(),
                CredentialBlobSize: bytes.len() as u32,
                CredentialBlob: bytes.as_mut_ptr(),
                Persist: CRED_PERSIST_SESSION,
                ..Default::default()
            };
            assert_ne!(unsafe { CredWriteW(&value, 0) }, 0, "write test credential");
            Self(name)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            unsafe { CredDeleteW(self.0.as_ptr(), CRED_TYPE_GENERIC, 0) };
        }
    }

    fn id(value: &str) -> Id {
        Id::try_from(value).unwrap()
    }

    #[tokio::test]
    async fn windows_credential_send_accepts_only_the_local_control_rpc() {
        use crate::{
            Host,
            ipc::HostServer,
            test_support::{ManualClock, Probe, Profile, scripted_opener},
        };
        use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
        use std::sync::{Arc, atomic::AtomicU64};

        let profile = Profile::isolated("credential-control-rpc-");
        let mut server = HostServer::bind(profile.path()).await.unwrap();
        let store = server.store();
        let auth = server.auth();
        let host_id = server.identity().host_id.clone();
        let native_token = read_user_control_credential(profile.path()).unwrap();
        let operator_id = id("credential-control-rpc-user");
        let client_id = id("credential-control-rpc-window");
        let operator = auth
            .authenticate_user_control(&operator_id, &native_token)
            .unwrap();
        let clock = Arc::new(ManualClock(AtomicU64::new(0)));
        let probe = Arc::new(Probe::default());
        let host = Host::with_runtime(
            store.clone(),
            auth.clone(),
            clock.clone(),
            scripted_opener(probe.clone(), clock),
        )
        .await
        .unwrap();
        let opened = host
            .devices()
            .open(
                &Target {
                    host_id: host_id.clone(),
                    kind: ResourceKind::try_from("device").unwrap(),
                    id: id("credential-rpc-port"),
                    session_id: None,
                    session_epoch: None,
                },
                OpenParams {
                    configuration: SerialConfiguration::default(),
                    binding: None,
                    transport_params: None,
                },
            )
            .await
            .unwrap();
        let target = Target {
            host_id: host_id.clone(),
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id),
            session_epoch: Some(opened.session_epoch),
        };
        let state = host.devices().session(&target).unwrap().snapshot().unwrap();
        let (stop, stopping) = tokio::sync::oneshot::channel();
        let _serve = tokio::spawn(async move {
            server
                .serve_until(Arc::new(host), async {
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
        let mut options = ConnectOptions::new(
            profile.path().to_path_buf(),
            operator_id,
            ClientKind::Desktop,
        );
        options.user_control_credential = Some(native_token);
        let control = HostClient::connect(options).await.unwrap();
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: client_id.clone(),
                permissions: vec!["device.modify".into(), "content.read".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        let attachment = client.attachment();
        let reference = WorkspaceCredentialReference {
            slot: id("rpc_slot"),
            host_id: host_id.clone(),
            reference_id: id(&uuid::Uuid::new_v4().to_string()),
        };
        let mut sample = Zeroizing::new(*b"isolated-confirmed-rpc-9263");
        let _fixture = Fixture::write(&host_id, &reference.reference_id, sample.as_mut_slice());
        let action = BuiltinAction::SessionTxCredential.spec();
        let call = Call {
            protocol_version: attachment.protocol_version,
            host_id,
            instance_epoch: attachment.instance_epoch,
            actor_id: attachment.actor_id.clone(),
            request_context: attachment.request_context.clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: action.action_id.clone(),
            target,
            params: serde_json::from_value(serde_json::json!({ "credentialRef": reference, "configurationRevision": state.configuration_revision, "writeWaitMs": "100" })).unwrap(),
            reveal_target: action.reveal_target.clone(),
            expected_revision: Some(state.revision),
            lease_id: None,
            execution_mode: Some(ExecutionMode::Independent),
            workspace_startup: None,
        };
        let request = RpcRequest::SendConfirmedCredential(ConfirmedCredentialSend {
            client_id,
            call: Box::new(call.clone()),
        });
        for reply in [
            client.request(request.clone()).await.unwrap(),
            client.request(RpcRequest::Invoke(call)).await.unwrap(),
        ] {
            assert!(
                matches!(reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
            );
        }
        assert!(probe.writes.lock().unwrap().is_empty());
        let RpcReply::Success { result, .. } = control.request(request).await.unwrap() else {
            panic!("confirmed Control request was rejected");
        };
        let RpcResult::Operation(operation) = *result else {
            panic!("expected a credential operation");
        };
        assert_eq!(operation.operation.actor_id, attachment.actor_id);
        let terminal = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let (current, _) = store
                    .retained_operation(&operation.operation.operation_id)
                    .unwrap();
                if current.state.is_terminal() {
                    break current;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert!(
            matches!(terminal.result, Some(ActionResult::CredentialTx(receipt)) if receipt.outcome == TxOutcome::Accepted)
        );
        {
            let writes = probe.writes.lock().unwrap();
            assert_eq!(writes.len(), 1);
            assert!(writes[0].1 == sample.as_slice());
        }
        stop.send(()).unwrap();
        _serve.await.unwrap().unwrap();
    }

    #[tokio::test]
    async fn windows_credential_send_confirms_before_admission_and_retains_a_redacted_receipt() {
        let h = Harness::new().await;
        let session = h.open("credential-write-local").await;
        let state = h
            .host
            .devices()
            .session(&session)
            .unwrap()
            .snapshot()
            .unwrap();
        let operator = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let reference = WorkspaceCredentialReference {
            slot: id("fixture_slot"),
            host_id: h.host_id.clone(),
            reference_id: id(&uuid::Uuid::new_v4().to_string()),
        };
        let to_request = |call: Call| ConfirmedCredentialSend {
            client_id: h.actor.client_id().clone(),
            call: Box::new(call),
        };
        let make_call = |reference: &WorkspaceCredentialReference| {
            let mut call = h.call(
                &session,
                "session.txCredential",
                serde_json::json!({
                    "credentialRef": reference,
                    "configurationRevision": state.configuration_revision,
                    "writeWaitMs": "100"
                }),
            );
            call.expected_revision = Some(state.revision);
            call.execution_mode = Some(ExecutionMode::Independent);
            call
        };
        let call = make_call(&reference);
        assert_eq!(
            h.host
                .invoke(&h.actor, call.clone())
                .await
                .unwrap_err()
                .code,
            "PERMISSION_DENIED"
        );
        assert_eq!(
            h.host
                .send_confirmed_credential(&h.actor, to_request(call.clone()))
                .await
                .unwrap_err()
                .code,
            "PERMISSION_DENIED"
        );
        assert_eq!(
            h.host
                .send_confirmed_credential(&operator, to_request(call.clone()))
                .await
                .unwrap_err()
                .code,
            "NOT_FOUND"
        );
        let mut stale = call.clone();
        stale.expected_revision = Some(state.revision.checked_next().unwrap());
        assert_eq!(
            h.host
                .send_confirmed_credential(&operator, to_request(stale))
                .await
                .unwrap_err()
                .code,
            "REVISION_CONFLICT"
        );
        let foreign = WorkspaceCredentialReference {
            host_id: id("other-host"),
            ..reference.clone()
        };
        assert_eq!(
            h.host
                .send_confirmed_credential(&operator, to_request(make_call(&foreign)))
                .await
                .unwrap_err()
                .code,
            "HOST_MISMATCH"
        );
        assert_eq!(h.write_count(), 0);

        let mut sample = Zeroizing::new(*b"credential-fixture-only-7041");
        let fixture = Fixture::write(&h.host_id, &reference.reference_id, sample.as_mut_slice());
        h.send(&session).await;
        let accepted = h
            .host
            .send_confirmed_credential(&operator, to_request(call.clone()))
            .await
            .unwrap();
        let terminal = h.wait(&accepted.operation_id).await;
        assert_eq!(terminal.state, OperationState::Succeeded);
        let Some(ActionResult::CredentialTx(receipt)) = terminal.result else {
            panic!("missing credential receipt");
        };
        let length = sample.len() as u64;
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(
            receipt.source_range,
            ByteRange {
                start: 5.into(),
                end: (length + 5).into()
            }
        );
        assert_eq!(
            receipt.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: length.into()
            }]
        );
        assert!(receipt.unknown_ranges.is_empty());
        {
            let writes = h.probe.writes.lock().unwrap();
            assert_eq!(writes.len(), 2);
            assert!(writes[1].1 == sample.as_slice());
        }

        h.probe.steps.lock().unwrap().push_back(WriteStep {
            accepted: 1,
            unknown: true,
            gate: None,
            advance_ms: 0,
        });
        let uncertain = h
            .host
            .send_confirmed_credential(&operator, to_request(make_call(&reference)))
            .await
            .unwrap();
        let uncertain = h.wait(&uncertain.operation_id).await;
        assert_eq!(uncertain.state, OperationState::Unknown);
        let Some(ActionResult::CredentialTx(partial)) = uncertain.result else {
            panic!("missing unknown-range receipt");
        };
        assert_eq!(
            partial.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: 1.into()
            }]
        );
        assert_eq!(
            partial.unknown_ranges,
            [ByteRange {
                start: 1.into(),
                end: length.into()
            }]
        );
        assert_eq!(
            h.host
                .send_confirmed_credential(&operator, to_request(make_call(&reference)))
                .await
                .unwrap_err()
                .code,
            "CONTROL_UNKNOWN"
        );
        drop(fixture);
        let replay = h
            .host
            .send_confirmed_credential(&operator, to_request(call))
            .await
            .unwrap();
        assert_eq!(replay.operation_id, accepted.operation_id);
        assert_eq!(h.write_count(), 3);

        let raw = h
            .host
            .streams()
            .read_prepared(
                &h.actor,
                StreamReadParams {
                    session_id: session.id.clone(),
                    session_epoch: session.session_epoch.unwrap(),
                    start_event_seq: 1.into(),
                    max_events: 100.into(),
                    max_bytes: 65536.into(),
                },
            )
            .await
            .unwrap()
            .into_parts()
            .0;
        assert!(!raw.has_more);
        let gaps = raw
            .events
            .iter()
            .filter_map(|event| match &event.payload {
                RawPayload::Gap(gap) if gap.reason == SourceGapReason::Redacted => {
                    gap.missing_byte_range.clone()
                }
                _ => None,
            })
            .collect::<Vec<_>>();
        assert_eq!(
            gaps,
            [
                DirectionalRange {
                    direction: Direction::Tx,
                    start: receipt.source_range.start,
                    end: receipt.source_range.end
                },
                DirectionalRange {
                    direction: Direction::Tx,
                    start: partial.source_range.start,
                    end: partial.source_range.end
                },
            ]
        );
        assert_eq!(
            raw.events
                .iter()
                .filter(|event| matches!(
                    event.payload,
                    RawPayload::Tx(_) | RawPayload::TxIntent(_)
                ))
                .count(),
            2
        );
        let encoded = STANDARD.encode(sample.as_slice());
        let raw_json = serde_json::to_vec(&raw).unwrap();
        let database = h.dir.path().join("host-v0");
        let journal = match std::fs::read(database.join("state.sqlite3-wal")) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => panic!("could not inspect the operation database journal: {error}"),
        };
        for bytes in [
            raw_json,
            std::fs::read(database.join("state.sqlite3")).unwrap(),
            journal,
        ] {
            assert!(
                !bytes
                    .windows(sample.len())
                    .any(|value| value == sample.as_slice())
            );
            assert!(
                !bytes
                    .windows(encoded.len())
                    .any(|value| value == encoded.as_bytes())
            );
        }

        let _fixture = Fixture::write(&h.host_id, &reference.reference_id, sample.as_mut_slice());
        let revoke_target = h.open("credential-revocation-local").await;
        let revoke_state = h
            .host
            .devices()
            .session(&revoke_target)
            .unwrap()
            .snapshot()
            .unwrap();
        let mut queued_call = make_call(&reference);
        queued_call.target = revoke_target.clone();
        queued_call.expected_revision = Some(revoke_state.revision);
        queued_call.params.insert(
            "configurationRevision".into(),
            JsonValue::String(revoke_state.configuration_revision.get().to_string()),
        );
        let before_revocation = h.host.streams().current_cursor(&revoke_target).unwrap();
        let (reached_dispatch, release_dispatch) = h.host.hold_next_session_dispatch();
        let queued = h
            .host
            .send_confirmed_credential(&operator, to_request(queued_call))
            .await
            .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), reached_dispatch)
            .await
            .unwrap()
            .unwrap();
        h.auth
            .revoke(
                &operator,
                RevokeParams {
                    actor_id: h.actor.id().clone(),
                    permissions: vec!["device.modify".into()],
                    targets: vec![Target {
                        host_id: h.host_id.clone(),
                        kind: ResourceKind::try_from("host").unwrap(),
                        id: h.host_id.clone(),
                        session_id: None,
                        session_epoch: None,
                    }],
                },
            )
            .unwrap();
        release_dispatch.send(()).unwrap();
        let retired = h.wait(&queued.operation_id).await;
        assert!(matches!(
            retired.state,
            OperationState::Cancelled | OperationState::Interrupted
        ));
        assert!(retired.result.is_none());
        assert_eq!(h.write_count(), 3);
        assert_eq!(
            h.host.streams().current_cursor(&revoke_target).unwrap(),
            before_revocation
        );
    }

    #[test]
    fn windows_credential_requires_this_host_and_reads_only_the_exact_reference() {
        let host = id(&format!("test-{}", uuid::Uuid::new_v4()));
        let reference = WorkspaceCredentialReference {
            slot: id("test_slot"),
            host_id: host.clone(),
            reference_id: id("Fixture"),
        };
        let different_case = WorkspaceCredentialReference {
            reference_id: id("fixture"),
            ..reference.clone()
        };
        let other_host = id("another-host");
        let mut sample = Zeroizing::new([0x00, 0xff, 0x2c]);
        let fixture = Fixture::write(&host, &reference.reference_id, sample.as_mut_slice());

        let payload = serial_workbench_core::WritePayload::private(
            read_send_credential(&host, &reference).unwrap(),
        );
        assert!(&*payload == sample.as_slice());
        assert_eq!(
            read_send_credential(&host, &different_case)
                .unwrap_err()
                .code,
            "NOT_FOUND"
        );
        assert_eq!(
            read_send_credential(&other_host, &reference)
                .unwrap_err()
                .code,
            "HOST_MISMATCH"
        );
        drop(fixture);
        assert_eq!(
            read_send_credential(&host, &reference).unwrap_err().code,
            "NOT_FOUND"
        );
    }

    #[test]
    fn windows_credential_rejects_an_oversized_send_before_returning_bytes() {
        let host = id(&format!("test-{}", uuid::Uuid::new_v4()));
        let reference = WorkspaceCredentialReference {
            slot: id("test_slot"),
            host_id: host.clone(),
            reference_id: id("oversized"),
        };
        let mut sample = Zeroizing::new([0x2c; MAX_SEND_BYTES + 1]);
        let _fixture = Fixture::write(&host, &reference.reference_id, sample.as_mut_slice());
        assert_eq!(
            read_send_credential(&host, &reference).unwrap_err().code,
            "LIMIT_EXCEEDED"
        );
    }
}
