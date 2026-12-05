use crate::storage::Store;
use serial_workbench_core::{
    HostError, HostResult, Id, LocalCredentialSaveRequest, WorkspaceCredentialReference,
};
use serial_workbench_ipc::serial_credentials::{self, CredentialBytes};

pub(crate) fn save_local(
    store: &Store,
    request: LocalCredentialSaveRequest,
) -> HostResult<WorkspaceCredentialReference> {
    let identity = store.identity()?;
    if identity.host_id != request.host_id {
        return Err(HostError::new(
            "HOST_ID_MISMATCH",
            "Choose the current local Host",
        ));
    }
    if identity.instance_epoch != request.instance_epoch {
        return Err(HostError::new(
            "EPOCH_MISMATCH",
            "Host instance has changed",
        ));
    }
    serial_credentials::save_named(
        store.profile(),
        &identity.host_id,
        request.name.clone(),
        &request.hex,
    )
}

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
    serial_credentials::read(host_id, &reference.reference_id)
}

#[cfg(test)]
mod control_tests;

#[cfg(test)]
pub(crate) mod fixtures {
    use super::*;

    pub(crate) struct TestCredential(pub(crate) WorkspaceCredentialReference);

    impl Drop for TestCredential {
        fn drop(&mut self) {
            // The Linux provider uses a blocking D-Bus client with its own runtime.
            std::thread::scope(|scope| {
                if let Ok(worker) = std::thread::Builder::new().spawn_scoped(scope, || {
                    serial_credentials::remove_test_credential(
                        &self.0.host_id,
                        &self.0.reference_id,
                    )
                }) {
                    let _ = worker.join();
                }
            });
        }
    }

    pub(crate) async fn assert_missing(host_id: Id, reference_id: Id) {
        let result =
            tokio::task::spawn_blocking(move || serial_credentials::read(&host_id, &reference_id))
                .await
                .unwrap();
        assert_eq!(result.unwrap_err().code, "NOT_FOUND");
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::test_support::{Harness, WriteStep};
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use serial_workbench_core::*;
    use serial_workbench_ipc::serial_credentials::{MAX_SEND_BYTES, target_name};
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_SESSION, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredWriteW,
    };
    use zeroize::Zeroizing;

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
