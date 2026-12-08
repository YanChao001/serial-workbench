use super::*;

pub(super) const RECORDED: &[u8] = &[0x00, 0xff, b'R', b'X', b'\r', b'\n'];
const ORIGINAL: &str = "recording.swbr";
const COPY: &str = "recovered.swbr";
const FILES: [&str; 3] = ["manifest.json", "index-000001.swbi", "volume-000001.swbr"];

pub(super) struct InterruptedCapture {
    directory: PathBuf,
    reference: ObjectRef,
    workspace: WorkspaceSnapshot,
    workspace_id: Id,
    owner: Id,
    transmission: Id,
    synced: U64,
    live_events: Vec<RawEvent>,
    files: [Vec<u8>; FILES.len()],
}

impl InterruptedCapture {
    fn original_file_digests(&self) -> std::collections::BTreeMap<&'static str, String> {
        FILES
            .iter()
            .zip(&self.files)
            .map(|(&name, bytes)| (name, format!("{:x}", Sha256::digest(bytes))))
            .collect()
    }

    pub(super) fn desktop_seed_receipt(&self) -> Value {
        assert_eq!(snapshot_files(&self.directory), self.files);
        json!({
            "workspaceId": self.workspace_id,
            "workspaceRevision": self.workspace.revision,
            "workspaceName": self.workspace.value.name,
            "reference": self.reference,
            "recordingDirectory": ORIGINAL,
            "recordingOperation": self.owner,
            "verifiedPrefix": self.synced,
            "rxBase64": STANDARD.encode(RECORDED),
            "originalFiles": self.original_file_digests(),
        })
    }
}

async fn complete(actor: &HostClient, target: Target, action: &str, params: Value) -> ActionResult {
    let accepted = invoke(actor, target, action, params).await;
    let final_op = wait_operation(actor, &accepted.operation_id, |op| op.state.is_terminal()).await;
    assert_eq!(final_op.state, OperationState::Succeeded, "{final_op:?}");
    final_op.result.expect("Missing completed operation result")
}

async fn register(control: &HostClient, path: &Path) -> ObjectRef {
    let ActionResult::FileMetadata(metadata) = complete(
        control,
        super::query(control, "file.register").target,
        "file.register",
        json!({"path":path,"purpose":"capture_target"}),
    )
    .await
    else {
        panic!("Missing recording destination");
    };
    metadata.file_ref
}

fn reference_target(client: &HostClient, reference: &ObjectRef) -> Target {
    target(client, reference.kind.as_str(), reference.id.clone())
}

fn snapshot_files(directory: &Path) -> [Vec<u8>; FILES.len()] {
    FILES.map(|name| fs::read(directory.join(name)).unwrap())
}

fn recorded_byte_event(event: &RawEvent) -> bool {
    matches!(
        event.payload,
        RawPayload::Rx(_) | RawPayload::Tx(_) | RawPayload::TxIntent(_)
    )
}

pub(super) fn retain_archives(capture: &InterruptedCapture, output: &Path) {
    for (name, source) in [
        (ORIGINAL, capture.directory.clone()),
        (COPY, capture.directory.with_file_name(COPY)),
    ] {
        let destination = output.join(name);
        fs::create_dir(&destination).expect("Use a fresh evidence directory");
        for file in FILES {
            fs::copy(source.join(file), destination.join(file)).unwrap();
        }
    }
}

pub(super) async fn prepare(
    actor: &HostClient,
    control: &HostClient,
    session: &Target,
    profile: &Path,
    workspace_id: Id,
) -> InterruptedCapture {
    let directory = profile.join(ORIGINAL);
    let destination = register(control, &directory).await;
    let accepted = invoke(
        actor,
        reference_target(actor, &destination),
        "capture.start",
        json!({"sessionRefs":[session],"targetRef":destination,"overflowPolicy":"stop"}),
    )
    .await;
    let running = wait_operation(actor, &accepted.operation_id, |op| op.result.is_some()).await;
    assert_eq!(running.state, OperationState::Running, "{running:?}");
    let Some(ActionResult::Reference(live)) = running.result else {
        panic!("Missing live recording reference");
    };
    let reference = live.result_ref;
    let value = WorkspaceDocument {
        name: "Interrupted recording".into(),
        captures: vec![reference.clone()],
        ..WorkspaceDocument::default()
    };
    let save = invoke_at_revision(
        actor,
        target(actor, "workspace", workspace_id.clone()),
        "workspace.save",
        json!({"value":value}),
        Some(0.into()),
    )
    .await;
    let saved = wait_operation(actor, &save.operation_id, |op| op.state.is_terminal()).await;
    assert_eq!(saved.state, OperationState::Succeeded, "{saved:?}");
    let Some(ActionResult::Workspace(saved)) = saved.result else {
        panic!("Missing saved workspace");
    };
    assert_eq!(saved.document.value, value);

    let ActionResult::Tx(tx) = complete(
        actor,
        session.clone(),
        "session.tx",
        json!({"bytesBase64":STANDARD.encode(RECORDED),"writeWaitMs":"2000"}),
    )
    .await
    else {
        panic!("Missing pre-crash write receipt");
    };
    assert_eq!(tx.outcome, TxOutcome::Accepted);
    wait_echo(actor, session, RECORDED).await;
    let live_events: Vec<_> = raw_events(actor, session)
        .await
        .into_iter()
        .filter(recorded_byte_event)
        .collect();
    let expected = live_events.len() as u64;
    assert!(expected >= 3);
    let durable = wait_operation(actor, &accepted.operation_id, |op| {
        op.progress.as_ref().is_some_and(|progress| {
            progress.unit == "records" && progress.completed.get() >= expected
        })
    })
    .await;
    InterruptedCapture {
        live_events,
        files: snapshot_files(&directory),
        directory,
        reference,
        workspace: saved.document,
        workspace_id,
        owner: accepted.operation_id,
        transmission: tx.operation_id,
        synced: durable.progress.unwrap().completed,
    }
}

async fn read_tail(actor: &HostClient, reference: &ObjectRef) -> CaptureTailResult {
    let raw = actor.connect_raw().await.unwrap();
    let request = RpcRequest::Query(scoped_query(
        actor,
        reference_target(actor, reference),
        "capture.tail",
        json!({"captureRef":reference}),
    ));
    let RpcResult::Query(QueryResult::CaptureTail(tail)) =
        checked(raw.request(request).await.unwrap())
    else {
        panic!("Missing verified display buffer");
    };
    raw.close().await.unwrap();
    tail
}

pub(super) async fn restore(
    actor: &HostClient,
    control: &HostClient,
    capture: &InterruptedCapture,
    instance: U64,
) -> Value {
    let recovered_owner = operation(actor, &capture.owner).await;
    assert!(recovered_owner.state.is_terminal());
    assert_ne!(recovered_owner.state, OperationState::Succeeded);
    let query = scoped_query(
        actor,
        target(actor, "workspace", capture.workspace_id.clone()),
        "workspace.read",
        json!({}),
    );
    let RpcResult::Query(QueryResult::Workspace(restored)) =
        checked(actor.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Missing restored workspace");
    };
    assert_eq!(restored.document, capture.workspace);
    let [source] = restored.document.value.captures.as_slice() else {
        panic!("Expected one saved recording reference");
    };
    assert_eq!(source, &capture.reference);
    assert_eq!(snapshot_files(&capture.directory), capture.files);
    let original_manifest: Value = serde_json::from_slice(&capture.files[0]).unwrap();
    assert_eq!(original_manifest["state"], "recording");
    let status = scoped_query(
        actor,
        reference_target(actor, source),
        "capture.status",
        json!({"captureRef":source}),
    );
    let RpcResult::Query(QueryResult::CaptureStatus(status)) =
        checked(actor.request(RpcRequest::Query(status)).await.unwrap())
    else {
        panic!("Missing interrupted recording status");
    };
    assert_eq!(status.summary.state, CaptureState::Incomplete);
    let tail = read_tail(actor, source).await;
    assert_eq!(tail.state, CaptureState::Incomplete);
    assert!(tail.container_complete);
    assert_eq!(tail.first_record, 1.into());
    assert_eq!(tail.verified_prefix, capture.synced);
    let mut rx = Vec::new();
    let mut tx = Vec::new();
    let mut observed = Vec::new();
    for row in &tail.records {
        let ReplayRecord::Inline { record, .. } = row else {
            panic!("Expected an inline recovery record");
        };
        let CaptureEntry::Event(event) = &record.entry else {
            panic!("Unexpected capture gap");
        };
        assert!(event.instance_epoch < instance);
        if recorded_byte_event(event) {
            observed.push(event.as_ref());
        }
        match &event.payload {
            RawPayload::Rx(value) => {
                rx.extend(STANDARD.decode(value.bytes_base64.as_str()).unwrap())
            }
            RawPayload::Tx(receipt) => tx.push(receipt),
            RawPayload::Gap(gap) => panic!("Unexpected source gap: {gap:?}"),
            _ => {}
        }
    }
    assert!(observed.into_iter().eq(&capture.live_events));
    assert_eq!(rx, RECORDED);
    let [tx] = tx.as_slice() else {
        panic!("Expected one previously settled send");
    };
    assert_eq!(tx.operation_id, capture.transmission);
    assert_eq!(STANDARD.decode(tx.bytes_base64.as_str()).unwrap(), RECORDED);

    let ActionResult::CaptureVerification(verified) = complete(
        actor,
        reference_target(actor, source),
        "capture.verify",
        json!({"captureRef":source}),
    )
    .await
    else {
        panic!("Missing recovery verification");
    };
    assert!(verified.recoverable);
    assert_eq!(verified.source_fingerprint, tail.source_fingerprint);
    let destination = register(control, &capture.directory.with_file_name(COPY)).await;
    let ActionResult::Reference(copy) = complete(
        actor,
        reference_target(actor, &destination),
        "capture.recover",
        json!({"verificationId":verified.verification_id,
            "sourceFingerprint":verified.source_fingerprint,"targetRef":destination}),
    )
    .await
    else {
        panic!("Missing recovered recording reference");
    };
    assert_ne!(copy.result_ref, *source);
    let copied_manifest: Value = serde_json::from_slice(
        &fs::read(capture.directory.with_file_name(COPY).join(FILES[0])).unwrap(),
    )
    .unwrap();
    assert_eq!(
        copied_manifest["recoveredFrom"],
        json!(tail.source_fingerprint)
    );
    let restored_tail = read_tail(actor, &copy.result_ref).await;
    assert_eq!(restored_tail.state, CaptureState::Incomplete);
    assert!(restored_tail.container_complete);
    assert_eq!(restored_tail.verified_prefix, tail.verified_prefix);
    assert_eq!(restored_tail.records, tail.records);
    assert_eq!(snapshot_files(&capture.directory), capture.files);

    json!({
        "workspaceRevision":restored.document.revision,
        "workspace":restored.document,
        "verifiedTail":tail,
        "oldCapture":source,
        "newCapture":copy.result_ref,
        "oldCaptureOwner":recovered_owner.operation_id,
        "oldCaptureState":recovered_owner.state,
        "captureDisplayState":tail.state,
        "containerComplete":tail.container_complete,
        "sourceFingerprint":tail.source_fingerprint,
        "recoveredFingerprint":restored_tail.source_fingerprint,
        "verifiedPrefix":tail.verified_prefix,
        "rxBase64":STANDARD.encode(rx),
        "tx":tx,
        "originalFiles":capture.original_file_digests(),
    })
}
