//! Verifies the signed appearance contribution through the real Host IPC.
use super::*;
use support::node_package::{archive, with_metadata};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

const ID: &str = "swb.reference.theme";
const CONFIGURATION: &str = "swb.reference.theme.configuration";
const THEME: &str = "swb.reference.theme.bench-teal";
const ASSET: &str = "themes/bench-teal.json";
const MANIFEST: &[u8] =
    include_bytes!("../../../../packages/plugin-sdk/examples/reference-theme/manifest.json");
const TOKENS: &[u8] =
    include_bytes!("../../../../packages/plugin-sdk/examples/reference-theme/theme.json");

async fn fixture() -> Fixture {
    Fixture::connected(
        vec![
            "plugins.manage".into(),
            "settings.modify".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await
}

async fn install(
    fixture: &Fixture,
    signed: bool,
    metadata: &[u8],
    tokens: &[u8],
) -> NodePackageChangeResult {
    let compiled = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples/reference-theme/main.js");
    let program = std::fs::read(compiled).expect("Compile the public SDK theme fixture");
    let files = [
        ("LICENSE", include_bytes!("../../../../LICENSE").as_slice()),
        ("NOTICE", include_bytes!("../../../../NOTICE").as_slice()),
        ("dist/main.mjs", program.as_slice()),
        ("manifest.json", metadata),
        (ASSET, tokens),
    ]
    .into_iter()
    .map(|(name, contents)| (name.to_owned(), contents.to_vec()))
    .collect();
    let path = fixture.dir.path().join("reference-theme.zip");
    std::fs::write(&path, archive(&with_metadata(files, signed))).unwrap();
    if signed {
        fixture.approve_test_source().await;
    }
    install_existing(fixture, signed, 0).await
}

async fn install_existing(
    fixture: &Fixture,
    signed: bool,
    revision: u64,
) -> NodePackageChangeResult {
    let source = if signed {
        json!({"kind":"trusted","source":"test-source","keyId":"test-key"})
    } else {
        json!({"kind":"local"})
    };
    let installed = fixture
        .install_archive_at(
            &fixture.dir.path().join("reference-theme.zip"),
            source,
            revision,
        )
        .await;
    assert_eq!(installed.state, OperationState::Succeeded, "{installed:?}");
    let Some(ActionResult::NodePackageInstalled(installed)) = installed.result else {
        panic!("Expected installed theme package");
    };
    *installed
}

fn changed(operation: Operation) -> NodePackageChangeResult {
    assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
    let Some(ActionResult::NodePackageChanged(change)) = operation.result else {
        panic!("Expected theme package change");
    };
    *change
}

async fn confirm(fixture: &Fixture, installed: &NodePackageChangeResult) -> Operation {
    fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            json!({"id":ID,"archiveSha256":installed.package.archive_sha256}),
            installed.revision.get(),
        )
        .await
}

async fn themes(fixture: &Fixture, reader: &HostClient) -> Vec<NodeThemeEntry> {
    let QueryResult::NodeThemes(result) = fixture
        .query(reader, &fixture.target, "node.themes.list", json!({}))
        .await
    else {
        panic!("Expected live Host theme catalog");
    };
    result.themes
}

async fn enable(fixture: &Fixture, digest: &Digest, enabled: bool, revision: u64) -> Operation {
    fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            json!({"id":ID,"archiveSha256":digest,"enabled":enabled}),
            revision,
        )
        .await
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_theme_publishes_signed_tokens_and_revokes_live_choice() {
    verify_theme(false).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires dist-web, Chromium, SDK theme fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn paired_browser_tracks_signed_theme_lifecycle() {
    verify_theme(true).await;
}

struct Browser {
    child: tokio::process::Child,
    output: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
}

impl Browser {
    async fn pair(fixture: &Fixture, digest: &Digest) -> Self {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let assets = root
            .join("dist-web")
            .canonicalize()
            .expect("Build dist-web");
        let RpcResult::BrowserAccess(BrowserAccessResult {
            browser_access: BrowserAccessState::Pairing { entry, .. },
        }) = success(
            fixture
                .user
                .request(RpcRequest::BrowserAccess(BrowserAccessParams::Pair {
                    assets_dir: assets.to_str().unwrap().into(),
                    mode: BrowserAccessMode::Operate,
                }))
                .await
                .unwrap(),
        )
        else {
            panic!("Expected browser pairing");
        };
        let mut child = Command::new("node")
            .arg(root.join("e2e/paired-browser-theme.mjs"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let output = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut browser = Self { child, output };
        browser
            .exchange(
                "base",
                json!({"url":entry.url,"pairingCode":entry.pairing_code,"phase":"base","archiveSha256":digest}),
            )
            .await;
        browser
    }

    async fn exchange(&mut self, phase: &str, message: Value) {
        self.child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
        let line = timeout(Duration::from_secs(35), self.output.next_line())
            .await
            .expect("Theme UI timed out")
            .unwrap()
            .expect("Theme UI stopped");
        assert_eq!(
            serde_json::from_str::<Value>(&line).unwrap(),
            json!({"phase":phase})
        );
        eprintln!("paired_theme phase={phase}");
    }
}

async fn observe(browser: &mut Option<Browser>, phase: &str) {
    if let Some(browser) = browser {
        browser.exchange(phase, json!({"phase":phase})).await;
    }
}

async fn verify_theme(paired: bool) {
    let fixture = fixture().await;
    let signed = install(&fixture, true, MANIFEST, TOKENS).await;
    let confirmed = changed(confirm(&fixture, &signed).await);
    let reader = HostClient::connect(ConnectOptions::new(
        fixture.dir.path().to_path_buf(),
        id("theme-reader"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let digest = &signed.package.archive_sha256;
    assert!(themes(&fixture, &reader).await.is_empty());

    let active = changed(enable(&fixture, digest, true, confirmed.revision.get()).await);
    eprintln!("signed_theme reading registered theme");
    let listed = themes(&fixture, &reader).await;
    assert_eq!(listed.len(), 1);
    let theme = &listed[0];
    assert_eq!(theme.package_id.as_str(), ID);
    assert_eq!(theme.theme_id.as_str(), THEME);
    assert_eq!(&theme.archive_sha256, digest);
    assert_eq!(theme.display_name, "Bench Teal");
    assert_eq!(theme.accent, "#1A6A73");
    eprintln!("signed_theme invoking public configuration");
    let mut configuration = fixture.query_call(&reader, &fixture.target, CONFIGURATION, json!({}));
    configuration.reveal_target.page_id = id("settings");
    let reply = reader
        .request(RpcRequest::Query(configuration))
        .await
        .unwrap();
    assert!(
        matches!(
            &reply,
            RpcReply::Success { result, .. }
                if matches!(result.as_ref(), RpcResult::Query(QueryResult::Extension(_)))
        ),
        "{reply:?}"
    );

    let settings = Target {
        host_id: fixture.target.host_id.clone(),
        kind: ResourceKind::try_from("settings").unwrap(),
        id: id("shared"),
        session_id: None,
        session_epoch: None,
    };
    eprintln!("signed_theme reading base settings");
    let read_settings = || async {
        let QueryResult::Settings(result) = fixture
            .query(&reader, &settings, "settings.read", json!({}))
            .await
        else {
            panic!("Expected shared settings");
        };
        result.document
    };
    let before = read_settings().await;
    let mut browser = if paired {
        Some(Browser::pair(&fixture, digest).await)
    } else {
        None
    };
    let mut selected = before.value.clone();
    selected.node_theme = Some(Box::new(NodeThemeReference {
        package_id: theme.package_id.clone(),
        theme_id: theme.theme_id.clone(),
        archive_sha256: theme.archive_sha256.clone(),
    }));
    let mut choose = fixture.call(
        &fixture.client,
        &settings,
        "settings.save",
        json!({ "value": selected }),
    );
    choose.expected_revision = Some(before.revision);
    eprintln!(
        "signed_theme saving selection against revision {}",
        before.revision.get()
    );
    let accepted = fixture.invoke(&fixture.client, choose).await;
    let saved = fixture.wait(&fixture.client, &accepted.operation_id).await;
    assert_eq!(saved.state, OperationState::Succeeded, "{saved:?}");

    let selection = read_settings().await;
    assert_eq!(selection.value, selected);
    observe(&mut browser, "selected").await;
    let disabled = changed(enable(&fixture, digest, false, active.revision.get()).await);
    assert!(themes(&fixture, &reader).await.is_empty());

    observe(&mut browser, "disabled").await;
    let reenabled = changed(enable(&fixture, digest, true, disabled.revision.get()).await);
    assert_eq!(themes(&fixture, &reader).await, listed);
    observe(&mut browser, "reenabled").await;
    let removed = fixture
        .mutate(
            &fixture.client,
            "node.packages.uninstall",
            json!({"id":ID,"archiveSha256":digest}),
            reenabled.revision.get(),
        )
        .await;
    assert_eq!(removed.state, OperationState::Succeeded, "{removed:?}");
    let Some(ActionResult::NodePackageUninstalled(removed)) = removed.result else {
        panic!("Expected theme removal receipt");
    };
    assert_eq!(&removed.archive_sha256, digest);
    assert!(themes(&fixture, &reader).await.is_empty());
    assert_eq!(read_settings().await, selection);

    observe(&mut browser, "uninstalled").await;
    let reinstalled = install_existing(&fixture, true, removed.revision.get()).await;
    assert_eq!(&reinstalled.package.archive_sha256, digest);
    assert!(reinstalled.package.source_verified);
    assert!(!reinstalled.package.execution_approved && !reinstalled.package.enabled);
    assert!(themes(&fixture, &reader).await.is_empty());
    let denied = enable(&fixture, digest, true, reinstalled.revision.get()).await;
    assert_eq!(denied.state, OperationState::Interrupted, "{denied:?}");
    assert_eq!(denied.error.unwrap().code, "PERMISSION_DENIED");
    observe(&mut browser, "reinstalled").await;
    let approved = changed(confirm(&fixture, &reinstalled).await);
    assert!(approved.package.execution_approved && !approved.package.enabled);
    assert!(themes(&fixture, &reader).await.is_empty());
    let restored = changed(enable(&fixture, digest, true, approved.revision.get()).await);
    assert_eq!(themes(&fixture, &reader).await, listed);
    assert_eq!(read_settings().await, selection);
    observe(&mut browser, "restored").await;
    let revoked = fixture
        .mutate(
            &fixture.user,
            "node.packages.revokeExecutionTrust",
            json!({"id":ID,"archiveSha256":digest}),
            restored.revision.get(),
        )
        .await;
    assert_eq!(revoked.state, OperationState::Succeeded, "{revoked:?}");
    assert!(themes(&fixture, &reader).await.is_empty());

    observe(&mut browser, "revoked").await;
    observe(&mut browser, "done").await;
    if let Some(mut browser) = browser {
        assert!(
            timeout(Duration::from_secs(15), browser.child.wait())
                .await
                .unwrap()
                .unwrap()
                .success()
        );
    }
    let after = read_settings().await;
    assert_eq!(after, selection);
    assert_eq!(after.value.accent, before.value.accent);
    assert_eq!(after.value.custom_accent, before.value.custom_accent);

    let receipt = serde_json::to_string(&listed).unwrap();
    let _ = fixture.finish().await;
    eprintln!(
        "signed_theme archive={digest} tokens={receipt} disable_removed=true revocation_removed=true scoped_selection_persisted=true base_accent_preserved=true uninstall_removed=true reinstall_required_approval=true reenabled_restored=true clean_shutdown=true"
    );
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_theme_rejects_unsafe_tokens_even_after_valid_signature() {
    let cases = [
        (
            json!({"type":"object"}),
            br##"{"accent":"#1A6A73","background":"url(https://example.invalid/color)"}"##
                .as_slice(),
        ),
        (
            json!({"type":"object","properties":{"accent":{"const":"#010203"}},"required":["accent"]}),
            TOKENS,
        ),
    ];
    for (schema, tokens) in cases {
        let fixture = fixture().await;
        let mut metadata: Value = serde_json::from_slice(MANIFEST).unwrap();
        // The package schema and the Host's fixed type independently constrain the resource.
        metadata["contributes"]["themes"][0]["resourceSchema"] = schema;
        let manifest = serde_json::to_vec(&metadata).unwrap();
        let blocked = install(&fixture, true, &manifest, tokens).await;
        let rejected = confirm(&fixture, &blocked).await;
        assert_eq!(rejected.state, OperationState::Failed, "{rejected:?}");
        assert!(themes(&fixture, &fixture.client).await.is_empty());
        let _ = fixture.finish().await;
    }
    eprintln!("signed_theme invalid_tokens_and_schema_mismatch_rejected=true clean_shutdown=true");
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_theme_hides_unsigned_resource_after_execution_trust() {
    let fixture = fixture().await;
    let local = install(&fixture, false, MANIFEST, TOKENS).await;
    let confirmed = confirm(&fixture, &local).await;
    assert_eq!(confirmed.state, OperationState::Succeeded, "{confirmed:?}");
    let active = enable(&fixture, &local.package.archive_sha256, true, 2).await;
    assert_eq!(active.state, OperationState::Succeeded, "{active:?}");
    assert!(themes(&fixture, &fixture.client).await.is_empty());

    let _ = fixture.finish().await;
    eprintln!("signed_theme unsigned_resource_hidden=true clean_shutdown=true");
}
