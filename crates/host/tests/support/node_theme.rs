use super::{
    node_host_actions::Fixture,
    node_package::{archive, with_metadata},
};
use serde_json::json;
use serial_workbench_client::HostClient;
use serial_workbench_core::*;
use std::path::PathBuf;

pub(crate) const ID: &str = "swb.reference.theme";
pub(crate) const CONFIGURATION: &str = "swb.reference.theme.configuration";
pub(crate) const THEME: &str = "swb.reference.theme.bench-teal";
pub(crate) const ASSET: &str = "themes/bench-teal.json";
pub(crate) const MANIFEST: &[u8] =
    include_bytes!("../../../../packages/plugin-sdk/examples/reference-theme/manifest.json");
pub(crate) const TOKENS: &[u8] =
    include_bytes!("../../../../packages/plugin-sdk/examples/reference-theme/theme.json");

pub(crate) async fn fixture() -> Fixture {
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

pub(crate) async fn install(
    fixture: &Fixture,
    signed: bool,
    metadata: &[u8],
    tokens: &[u8],
) -> NodePackageChangeResult {
    let compiled = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples/reference-theme/main.js");
    let program = std::fs::read(compiled).expect("Compile the public SDK theme fixture");
    install_program(fixture, signed, metadata, tokens, &program).await
}

pub(crate) async fn install_program(
    fixture: &Fixture,
    signed: bool,
    metadata: &[u8],
    tokens: &[u8],
    program: &[u8],
) -> NodePackageChangeResult {
    let files = [
        ("LICENSE", include_bytes!("../../../../LICENSE").as_slice()),
        ("NOTICE", include_bytes!("../../../../NOTICE").as_slice()),
        ("dist/main.mjs", program),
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

pub(crate) async fn install_existing(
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

pub(crate) fn changed(operation: Operation) -> NodePackageChangeResult {
    assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
    let Some(ActionResult::NodePackageChanged(change)) = operation.result else {
        panic!("Expected theme package change");
    };
    *change
}

pub(crate) async fn confirm(fixture: &Fixture, installed: &NodePackageChangeResult) -> Operation {
    fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            json!({"id":ID,"archiveSha256":installed.package.archive_sha256}),
            installed.revision.get(),
        )
        .await
}

pub(crate) async fn themes(fixture: &Fixture, reader: &HostClient) -> Vec<NodeThemeEntry> {
    let QueryResult::NodeThemes(result) = fixture
        .query(reader, &fixture.target, "node.themes.list", json!({}))
        .await
    else {
        panic!("Expected live Host theme catalog");
    };
    result.themes
}

pub(crate) async fn enable(
    fixture: &Fixture,
    digest: &Digest,
    enabled: bool,
    revision: u64,
) -> Operation {
    fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            json!({"id":ID,"archiveSha256":digest,"enabled":enabled}),
            revision,
        )
        .await
}

fn settings_target(fixture: &Fixture) -> Target {
    Target {
        host_id: fixture.target.host_id.clone(),
        kind: ResourceKind::try_from("settings").unwrap(),
        id: super::id("shared"),
        session_id: None,
        session_epoch: None,
    }
}
pub(crate) async fn read_selection(fixture: &Fixture, reader: &HostClient) -> SettingsSnapshot {
    let QueryResult::Settings(result) = fixture
        .query(
            reader,
            &settings_target(fixture),
            "settings.read",
            json!({}),
        )
        .await
    else {
        panic!("Expected shared settings");
    };
    result.document
}
pub(crate) async fn save_selection(
    fixture: &Fixture,
    reader: &HostClient,
    before: &SettingsSnapshot,
    theme: &NodeThemeEntry,
) -> SettingsSnapshot {
    let settings = settings_target(fixture);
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

    let selection = read_selection(fixture, reader).await;
    assert_eq!(selection.value, selected);
    selection
}
