use super::*;
use std::collections::BTreeMap;
use support::node_package::{archive, with_metadata};

pub(super) async fn install_local_example(
    fixture: &Fixture,
    package_id: &str,
    example: &str,
    entry: &str,
) -> Digest {
    let module = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples")
        .join(example)
        .join(entry);
    let files = BTreeMap::from([
        (
            "dist/main.mjs".into(),
            std::fs::read(module).expect("Build the SDK fixture first"),
        ),
        (
            "manifest.json".into(),
            std::fs::read(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../packages/plugin-sdk/examples")
                    .join(example)
                    .join("manifest.json"),
            )
            .unwrap(),
        ),
        (
            "LICENSE".into(),
            include_bytes!("../../../../LICENSE").to_vec(),
        ),
        (
            "NOTICE".into(),
            include_bytes!("../../../../NOTICE").to_vec(),
        ),
    ]);
    let path = fixture.dir.path().join("local-example.zip");
    std::fs::write(&path, archive(&with_metadata(files, false))).unwrap();
    install_local_archive(fixture, package_id, &path).await
}

pub(super) async fn install_local_archive(
    fixture: &Fixture,
    package_id: &str,
    path: &std::path::Path,
) -> Digest {
    // 含虚拟传输的 Host 会先装入随包插件，清单修订可能已非零。
    let QueryResult::NodePackages(packages) = fixture
        .query(
            &fixture.client,
            &fixture.target,
            "node.packages.list",
            json!({}),
        )
        .await
    else {
        panic!("Expected the package registry revision")
    };
    let installed = fixture
        .install_archive_at(path, json!({"kind":"local"}), packages.revision.get())
        .await;
    let Some(ActionResult::NodePackageInstalled(receipt)) = installed.result else {
        panic!("Local installation failed: {installed:?}");
    };
    let package = receipt.package;
    assert_eq!(package.id.as_str(), package_id);
    assert!(!package.source_verified && !package.enabled && !package.execution_approved);
    let mut identity = json!({"id":package_id,"archiveSha256":package.archive_sha256});
    let confirmed = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            receipt.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = confirmed.result else {
        panic!("Execution approval failed: {confirmed:?}");
    };
    assert!(trusted.package.execution_approved && !trusted.package.enabled);
    identity["enabled"] = json!(true);
    let enabled = fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            identity,
            trusted.revision.get(),
        )
        .await;
    assert_eq!(enabled.state, OperationState::Succeeded, "{enabled:?}");
    package.archive_sha256
}

pub(super) async fn local_action(
    fixture: &Fixture,
    target: &Target,
    package_id: &str,
    digest: &Digest,
    action: &str,
    params: Value,
) -> Operation {
    let accepted = fixture
        .invoke(
            &fixture.client,
            fixture.call(&fixture.client, target, action, params),
        )
        .await;
    let settled = fixture.wait(&fixture.client, &accepted.operation_id).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert!(settled.dependencies.as_ref().is_some_and(|deps| {
        deps.iter()
            .any(|dep| dep.id.as_str() == package_id && &dep.digest == digest)
    }));
    settled
}

pub(super) async fn denied(fixture: &Fixture, target: &Target, action: &str, params: Value) {
    let call = fixture.call(&fixture.client, target, action, params);
    let reply = fixture
        .client
        .request(RpcRequest::Invoke(call))
        .await
        .unwrap();
    assert!(
        matches!(&reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
        "{reply:?}"
    );
}

pub(super) async fn wait_for_rx(
    fixture: &Fixture,
    raw: &serial_workbench_client::RawConnection,
    session: &Target,
    byte_end: usize,
) -> StreamReadResult {
    timeout(Duration::from_secs(5), async {
        loop {
            let query = fixture.query_call(
                &fixture.client,
                session,
                "stream.read",
                json!({"sessionId":session.id,"sessionEpoch":session.session_epoch,
                       "startEventSeq":"1","maxEvents":"16","maxBytes":"65536"}),
            );
            let RpcResult::Query(QueryResult::StreamRead(page)) =
                success(raw.request(RpcRequest::Query(query)).await.unwrap())
            else {
                panic!("Expected raw stream")
            };
            if page.events.iter().any(|event| {
                matches!(&event.payload, RawPayload::Rx(rx) if rx.byte_end.get() == byte_end as u64)
            }) {
                break page;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Expected controlled RX")
}
