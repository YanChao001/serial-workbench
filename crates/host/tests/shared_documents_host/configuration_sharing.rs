//! 同一工程文件跨独立 Host 配置目录迁移。只安装测试包，不执行脚本。
use super::*;
use ed25519_dalek::SigningKey;
use serial_workbench_host::node_packages::{
    NodePackageInstaller, NodePackageLimits, NodePackageSource, NodePackageSources,
    verify_node_package,
};
use std::sync::atomic::AtomicBool;

fn archive(name: &str, version: &str, signed: bool) -> Vec<u8> {
    let mut files = configuration_package_fixture::payloads();
    let mut manifest = configuration_package_fixture::manifest();
    manifest["id"] = json!(name);
    manifest["version"] = json!(version);
    let mut action = BuiltinAction::SessionTx.spec().clone();
    action.action_id = id(&format!("{name}.send"));
    manifest["contributes"]["actions"] = json!([action]);
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec(&manifest).unwrap(),
    );
    configuration_package_fixture::archive(&configuration_package_fixture::with_metadata(
        files, signed,
    ))
}

struct TestPackages {
    installer: NodePackageInstaller,
    sources: NodePackageSources,
    public_key: [u8; 32],
    revision: U64,
}

impl TestPackages {
    fn new(f: &Fixture) -> Self {
        let installer =
            NodePackageInstaller::new(f.store.clone(), &f._dir.path().canonicalize().unwrap())
                .unwrap();
        let sources = NodePackageSources::new(f.store.clone());
        let public_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
        let revision = sources
            .approve_key(id("test-source"), id("test-key"), public_key, 0.into())
            .unwrap()
            .revision;
        Self {
            installer,
            sources,
            public_key,
            revision,
        }
    }
    fn install(&self, bytes: Vec<u8>, signed: bool) -> WorkspaceScriptReference {
        let source = id("test-source");
        let key_id = id("test-key");
        let package_source = if signed {
            NodePackageSource::Trusted {
                source: &source,
                key_id: &key_id,
                public_key: &self.public_key,
            }
        } else {
            NodePackageSource::Local
        };
        let limits = NodePackageLimits::default();
        let cancelled = AtomicBool::new(false);
        let package = verify_node_package(bytes, package_source, &limits, &cancelled).unwrap();
        let installed = self
            .installer
            .install(
                package,
                self.installer.snapshot().unwrap().revision,
                &limits,
                &cancelled,
            )
            .unwrap();
        let manifest = installed.package.manifest;
        WorkspaceScriptReference {
            action_id: manifest.contributes.actions[0].action_id.clone(),
            package_id: manifest.id,
            version: manifest.version,
            archive_sha256: installed.package.archive_sha256,
        }
    }
    fn enable(&self, script: &WorkspaceScriptReference) {
        let approved = self
            .installer
            .confirm_execution_trust(
                &script.package_id,
                self.installer.snapshot().unwrap().revision,
                &script.archive_sha256,
            )
            .unwrap();
        self.installer
            .set_enabled(
                &script.package_id,
                true,
                approved.revision,
                &script.archive_sha256,
            )
            .unwrap();
    }
}

#[tokio::test]
async fn configuration_script_dependencies_require_a_current_verified_source() {
    let f = Fixture::new(0).await;
    let bench = f.target("workspace", "bench");
    f.grant("document-a", "metadata.read", &f.host_target());
    let packages = TestPackages::new(&f);
    let mut scripts = Vec::new();
    for (name, signed) in [("example.local", false), ("example.signed", true)] {
        let script = packages.install(archive(name, "1.0.0", signed), signed);
        packages.enable(&script);
        scripts.push(script);
    }
    let configuration = WorkspaceConfiguration {
        format: WORKSPACE_CONFIGURATION_FORMAT.into(),
        version: WORKSPACE_CONFIGURATION_VERSION,
        workspace: WorkspaceDocument::default(),
        groups: vec![],
        commands: vec![],
        scripts,
        credential_refs: vec![],
    };
    let params = json!({"json":configuration.to_json().unwrap()});
    let inspect = || {
        read(
            &f.first,
            &bench,
            "workspace.configuration.inspect",
            params.clone(),
        )
    };
    assert_eq!(
        inspect().await["scriptStatuses"],
        json!(["unavailable", "matched"])
    );
    packages
        .sources
        .revoke_key(&id("test-source"), &id("test-key"), packages.revision)
        .unwrap();
    assert_eq!(
        inspect().await["scriptStatuses"],
        json!(["unavailable", "unavailable"])
    );
    f.finish().await;
}

async fn import(f: &Fixture, bench: &Target, revision: u64, json: &str) {
    let request = call(
        &f.first,
        bench,
        "workspace.configuration.import",
        Some(revision.into()),
        json!({"json":json}),
    );
    let op = settled(&f.first, &f.host_target(), invoke(&f.first, request).await).await;
    assert_eq!(op.state, OperationState::Succeeded, "{op:?}");
}

#[tokio::test]
async fn configuration_file_recovers_an_exact_dependency_across_hosts() {
    let source = Fixture::new(0).await;
    let destination = Fixture::new(0).await;
    let from = source.target("workspace", "source");
    let to = destination.target("workspace", "destination");
    assert_ne!(from.host_id, to.host_id);
    source.grant("document-a", "workspace.modify", &from);
    source.grant("document-a", "metadata.read", &source.host_target());
    destination.grant("document-a", "workspace.modify", &to);
    destination
        .auth
        .revoke(
            &destination.operator,
            RevokeParams {
                actor_id: destination.second.attachment().actor_id.clone(),
                permissions: vec!["metadata.read".into()],
                targets: vec![destination.host_target()],
            },
        )
        .unwrap();
    // 先收回 Host 范围的默认读取，再只授权目标工作区。
    destination.grant("document-b", "metadata.read", &to);
    let bytes = archive("example.signed", "1.0.0", true);
    let packages = TestPackages::new(&source);
    let reference = packages.install(bytes.clone(), true);
    packages.enable(&reference);
    let template = WorkspaceConfiguration {
        format: WORKSPACE_CONFIGURATION_FORMAT.into(),
        version: WORKSPACE_CONFIGURATION_VERSION,
        workspace: preview_document("Shared bench"),
        groups: vec![],
        commands: vec![],
        scripts: vec![],
        credential_refs: vec![WorkspaceCredentialReference {
            slot: id("gateway"),
            host_id: from.host_id.clone(),
            reference_id: id("source-only"),
        }],
    };
    import(&source, &from, 0, &template.to_json().unwrap()).await;
    let exported = read(
        &source.first,
        &from,
        "workspace.configuration.export",
        json!({"workspaceRevision":"1","scripts":[reference]}),
    )
    .await;
    let file = destination._dir.path().join("shared.swb-config.json");
    std::fs::write(&file, exported["json"].as_str().unwrap()).unwrap();
    source.finish().await;
    let text = std::fs::read_to_string(file).unwrap();
    for (version, code) in [
        (0, "INVALID_DOCUMENT"),
        (WORKSPACE_CONFIGURATION_VERSION + 1, "FUTURE_FORMAT"),
    ] {
        let mut unsupported: Value = serde_json::from_str(&text).unwrap();
        unsupported["version"] = json!(version);
        let request = query(
            &destination.first,
            &to,
            "workspace.configuration.inspect",
            json!({"json":unsupported.to_string()}),
        );
        assert!(
            matches!(destination.first.request(RpcRequest::Query(request)).await.unwrap(),RpcReply::Failure{error,..} if error.code==code)
        );
    }
    let inspect = |client| {
        read(
            client,
            &to,
            "workspace.configuration.inspect",
            json!({"json":text}),
        )
    };
    assert_eq!(
        inspect(&destination.second).await["scriptStatuses"],
        json!(["unavailable"])
    );
    destination.grant("document-a", "metadata.read", &destination.host_target());
    let before = inspect(&destination.first).await;
    assert_eq!(before["scriptStatuses"], json!(["missing"]));
    assert_eq!(before["workspaceRevision"], "0");
    assert_eq!(
        before["configuration"]["credentialRefs"],
        json!(template.credential_refs)
    );
    import(&destination, &to, 0, &text).await;
    let plan = |revision: &str| {
        read(
            &destination.first,
            &to,
            "workspace.startupPlan",
            json!({"workspaceRevision":revision}),
        )
    };
    assert_eq!(plan("1").await["scripts"][0]["status"], "missing");
    let packages = TestPackages::new(&destination);
    let old = packages.install(archive("example.signed", "0.9.0", true), true);
    packages.enable(&old);
    assert_eq!(
        inspect(&destination.first).await["scriptStatuses"],
        json!(["changed"])
    );
    let restored = packages.install(bytes, true);
    assert_eq!(restored, reference);
    // 同来源、未扩大权限的升级沿用已启用状态。显式停用后，精确命中也不可用。
    assert_eq!(
        inspect(&destination.first).await["scriptStatuses"],
        json!(["matched"])
    );
    packages
        .installer
        .set_enabled(
            &restored.package_id,
            false,
            packages.installer.snapshot().unwrap().revision,
            &restored.archive_sha256,
        )
        .unwrap();
    assert_eq!(
        inspect(&destination.first).await["scriptStatuses"],
        json!(["unavailable"])
    );
    packages.enable(&restored);
    assert_eq!(
        inspect(&destination.first).await["scriptStatuses"],
        json!(["matched"])
    );
    assert_eq!(
        inspect(&destination.second).await["scriptStatuses"],
        json!(["unavailable"])
    );
    assert_eq!(plan("1").await["scripts"][0]["status"], "matched");
    let without_scripts = destination._dir.path().join("no-scripts.swb-config.json");
    for (params, expected) in [
        (json!({"workspaceRevision":"1","scripts":[]}), json!([])),
        (json!({"workspaceRevision":"1"}), json!([reference])),
    ] {
        let output = read(
            &destination.first,
            &to,
            "workspace.configuration.export",
            params,
        )
        .await;
        let package = WorkspaceConfiguration::parse(output["json"].as_str().unwrap()).unwrap();
        assert_eq!(json!(package.scripts), expected);
        if package.scripts.is_empty() {
            std::fs::write(&without_scripts, output["json"].as_str().unwrap()).unwrap();
        }
        assert_eq!(package.credential_refs, template.credential_refs);
        assert_eq!(package.workspace, template.workspace);
    }
    // 从文件历史切回上一版，只替换引用，不回退工作区修订。
    import(
        &destination,
        &to,
        1,
        &std::fs::read_to_string(without_scripts).unwrap(),
    )
    .await;
    assert_eq!(plan("2").await["scripts"], json!([]));
    let prior = inspect(&destination.first).await;
    assert_eq!(prior["workspaceRevision"], "2");
    import(&destination, &to, 2, &text).await;
    let restored_plan = plan("3").await;
    assert_eq!(restored_plan["scripts"][0]["reference"], json!(reference));
    assert_eq!(restored_plan["scripts"][0]["status"], "matched");
    destination.finish().await;
}
