use super::*;

pub(super) struct Recording {
    directory: tempfile::TempDir,
    owner: Id,
    live: ObjectRef,
}

fn target(reference: &ObjectRef) -> Target {
    Target {
        host_id: reference.host_id.clone(),
        kind: reference.kind.clone(),
        id: reference.id.clone(),
        session_id: None,
        session_epoch: None,
    }
}

async fn wait(host: &Host, actor: &AuthenticatedActor, id: &Id, starting: bool) -> Operation {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let op = host.inner.store.get(actor, id).unwrap();
            if op.state.is_terminal() || (starting && op.result.is_some()) {
                let expected = if starting {
                    OperationState::Running
                } else {
                    OperationState::Succeeded
                };
                assert_eq!(op.state, expected, "{:?}", op.error);
                return op;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("exchange capture operation timed out")
}

pub(super) async fn start(
    host: &Host,
    operator: &AuthenticatedActor,
    actor: &AuthenticatedActor,
    session: &Target,
    call: &impl Fn(&AuthenticatedActor, &Target, &str, serde_json::Value) -> Call,
) -> Recording {
    let directory = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let destination = host
        .inner
        .files
        .register(
            RegisterFileParams {
                path: directory
                    .path()
                    .join("exchange.swb")
                    .to_str()
                    .unwrap()
                    .into(),
                purpose: FilePurpose::CaptureTarget,
            },
            operator,
        )
        .unwrap();
    host.inner
        .auth
        .authorize(
            operator,
            AuthorizeParams {
                client_id: actor.client_id().clone(),
                permissions: ["metadata.read", "workspace.modify", "content.read"]
                    .into_iter()
                    .map(Into::into)
                    .collect(),
                targets: vec![target(&destination)],
                expires_at: None,
            },
        )
        .unwrap();
    let params = json!({"sessionRefs":[session],"targetRef":destination,"overflowPolicy":"stop"});
    let owner = host
        .invoke(
            actor,
            call(actor, &target(&destination), "capture.start", params),
        )
        .await
        .unwrap()
        .operation_id;
    let Some(ActionResult::Reference(live)) = wait(host, actor, &owner, true).await.result else {
        panic!("missing live capture")
    };
    Recording {
        directory,
        owner,
        live: live.result_ref,
    }
}

impl Recording {
    pub(super) async fn verify(
        self,
        host: &Host,
        actor: &AuthenticatedActor,
        call: &impl Fn(&AuthenticatedActor, &Target, &str, serde_json::Value) -> Call,
        request: &[u8],
        response: &[u8],
    ) {
        let encoded = STANDARD.encode(request);
        let identity = host.inner.store.identity().unwrap();
        let query = |action: &str, reference: &ObjectRef| Query {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: Id::try_from(action).unwrap(),
            target: target(reference),
            params: serde_json::from_value(json!({"captureRef":reference})).unwrap(),
            reveal_target: RevealTarget {
                page_id: Id::try_from("workbench").unwrap(),
                panel_id: None,
                session_id: None,
                workspace_id: None,
                result_ref: None,
            },
        };
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let QueryResult::CaptureStatus(status) = host
                    .query(actor, query("capture.status", &self.live))
                    .await
                    .unwrap()
                else {
                    panic!("missing capture status")
                };
                if status.summary.watermarks.written.get() >= 3 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("exchange capture did not reach the TX intent, receipt and RX watermark");
        let stop = call(
            actor,
            &target(&self.live),
            "capture.stop",
            json!({"captureRef":self.live}),
        );
        let op = host.invoke(actor, stop).await.unwrap();
        wait(host, actor, &op.operation_id, false).await;
        let Some(ActionResult::CaptureStatus(status)) =
            wait(host, actor, &self.owner, false).await.result
        else {
            panic!("missing fixed capture")
        };
        let path = self.directory.path().join("exchange.swb");
        assert!(status.summary.container_complete && status.summary.source_continuous);
        assert_eq!(
            Some(crate::capture::format::fingerprint(&path).unwrap()),
            status.summary.source_fingerprint
        );
        let archive = crate::capture::replay::ReplayReader::open(&path, ReplayMode::Fastest)
            .unwrap()
            .read(64, 0)
            .unwrap();
        assert!(archive.at_end);
        let mut intent = None;
        let mut tx = None;
        let mut rx = Vec::new();
        for row in archive.records {
            let ReplayRecord::Inline { record, .. } = row else {
                panic!("unexpected reference")
            };
            let CaptureEntry::Event(event) = record.entry else {
                panic!("unexpected non-event")
            };
            match event.payload {
                RawPayload::TxIntent(value) => {
                    assert_eq!(value.bytes_base64.as_str(), encoded);
                    assert!(intent.replace(value.operation_id).is_none());
                }
                RawPayload::Tx(value) => {
                    assert_eq!(value.outcome, TxOutcome::Accepted);
                    assert_eq!(value.bytes_base64.as_str(), encoded);
                    assert!(tx.replace(value.operation_id).is_none());
                }
                RawPayload::Rx(value) => {
                    rx.extend(STANDARD.decode(value.bytes_base64.as_str()).unwrap())
                }
                _ => {}
            }
        }
        assert!(tx.is_some());
        assert_eq!(intent, tx);
        assert_eq!(rx, response);
    }
}
