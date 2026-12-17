#[path = "support/node_package.rs"]
mod node_package;

use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{DateTime, Utc};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Value, json};
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::{
    Digest, HostResult, Id, NodeMarketSearchParams, NodePackageId, NodePackageVersion,
};
use serial_workbench_host::{
    Host,
    ipc::HostServer,
    marketplace::{MarketCatalogTrust, MarketSearchResult, VerifiedMarketCatalog},
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
};
use sha2::{Digest as _, Sha256};
use std::{process::Command, sync::atomic::AtomicBool};

const SIGNATURE_DOMAIN: &[u8] = b"serial-workbench-market-catalog-v1\n";
const CATALOG: &str = "swb.market.testing";
const PUBLISHED: &str = "2026-11-24T00:00:00.000Z";
const EXPIRES: &str = "2026-12-24T00:00:00.000Z";
const NOW: &str = "2026-11-24T12:00:00.000Z";
const SOURCE: &str = "test-source";
const KEY_ID: &str = "test-key";
const PACKAGE: &str = "example.terminal";

#[tokio::test]
async fn marketplace_query_requires_local_user_control_and_checked_profile_source() {
    use serial_workbench_core::{
        ClientKind, Query, RequestId, ResourceKind, RevealTarget, RpcReply, RpcRequest, Target,
    };
    use std::{sync::Arc, time::Duration};

    let directory = tempfile::tempdir().unwrap();
    let profile = directory.path().canonicalize().unwrap();
    let mut server = HostServer::bind(&profile).await.unwrap();
    let host = Host::new(server.store(), server.auth()).await.unwrap();
    let (stop, stopped) = tokio::sync::oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    let parse_id = |id| Id::try_from(id).unwrap();
    let mut options =
        ConnectOptions::new(profile.clone(), parse_id("market-reader"), ClientKind::Cli);
    let ordinary = HostClient::connect(options.clone()).await.unwrap();
    options.user_control_credential = Some(read_user_control_credential(&profile).unwrap());
    let operator = HostClient::connect(options).await.unwrap();
    async fn search(client: &HostClient, params: Value) -> serial_workbench_core::HostError {
        let attachment = client.attachment();
        let query = Query {
            protocol_version: attachment.protocol_version,
            host_id: attachment.host_id.clone(),
            instance_epoch: attachment.instance_epoch,
            actor_id: attachment.actor_id.clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: Id::try_from("node.market.search").unwrap(),
            target: Target {
                host_id: attachment.host_id.clone(),
                id: attachment.host_id.clone(),
                kind: ResourceKind::try_from("host").unwrap(),
                session_id: None,
                session_epoch: None,
            },
            params: serde_json::from_value(params).unwrap(),
            reveal_target: RevealTarget {
                page_id: Id::try_from("plugins").unwrap(),
                workspace_id: None,
                session_id: None,
                panel_id: None,
                result_ref: None,
            },
        };
        let reply = client.request(RpcRequest::Query(query)).await.unwrap();
        match reply {
            RpcReply::Failure { error, .. } => error,
            other => panic!("Expected market query failure, got {other:?}"),
        }
    }
    assert_eq!(
        search(&ordinary, json!({"text":""})).await.code.as_str(),
        "PERMISSION_DENIED"
    );
    assert_eq!(
        search(&operator, json!({"text":""})).await.code.as_str(),
        "MARKET_NOT_CONFIGURED"
    );
    assert_eq!(
        search(&operator, json!({"text":"", "after":"example.terminal"}))
            .await
            .code
            .as_str(),
        "INVALID_ARGUMENT"
    );
    let key = SigningKey::from_bytes(&[33; 32]).verifying_key().to_bytes();
    let key_hex: String = key.iter().map(|byte| format!("{byte:02x}")).collect();
    let mut config = json!({
        "formatVersion":"1", "catalogId":CATALOG, "catalogPublicKey":key_hex,
        "catalogUrl":"http://127.0.0.1/catalog.json",
        "signatureUrl":"https://127.0.0.1/catalog.sig",
    });
    let path = profile.join("marketplace-v1.json");
    std::fs::write(&path, serde_json::to_vec(&config).unwrap()).unwrap();
    assert_eq!(
        search(&operator, json!({"text":""})).await.code.as_str(),
        "INVALID_ARGUMENT"
    );
    config["formatVersion"] = json!("2");
    std::fs::write(&path, serde_json::to_vec(&config).unwrap()).unwrap();
    assert_eq!(
        search(&operator, json!({"text":""})).await.code.as_str(),
        "FUTURE_FORMAT"
    );
    assert_eq!(
        std::fs::read(&path).unwrap(),
        serde_json::to_vec(&config).unwrap()
    );
    stop.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(8), running)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

fn time(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value)
        .unwrap()
        .with_timezone(&Utc)
}

fn trust(key: &SigningKey) -> MarketCatalogTrust {
    MarketCatalogTrust {
        catalog_id: NodePackageId::try_from(CATALOG).unwrap(),
        public_key: key.verifying_key().to_bytes(),
    }
}

fn package_key() -> [u8; 32] {
    SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes()
}

fn signed_archive(version: &str, protocol: &str, expanded: bool) -> Vec<u8> {
    let mut manifest = node_package::manifest();
    manifest["version"] = json!(version);
    manifest["hostProtocolVersion"] = json!(protocol);
    if expanded {
        manifest["permissions"]["executionPurposes"] = json!(["terminal", "additional"]);
    }
    let mut files = node_package::payloads();
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec(&manifest).unwrap(),
    );
    node_package::archive(&node_package::with_metadata(files, true))
}

fn release(version: &str, runtime: &str, protocol: &str, bytes: &[u8]) -> Value {
    let key = package_key();
    json!({
        "version": version, "hostProtocolVersion": protocol, "runtimeRef": runtime,
        "publishedAt": PUBLISHED,
        "archive": {
            "url": format!("https://plugins.example.org/{version}/package.zip"),
            "sha256": sha256(bytes), "bytes": bytes.len()
        },
        "sourceApproval": {
            "source": SOURCE, "keyId": KEY_ID, "publicKey": key, "publicKeySha256": sha256(&key)
        }
    })
}

fn document(sequence: &str, releases: Vec<Value>) -> Value {
    json!({
        "schemaVersion": 1, "catalogId": CATALOG, "sequence": sequence,
        "publishedAt": PUBLISHED, "expiresAt": EXPIRES,
        "packages": [{
            "id": PACKAGE, "name": "Sample Statistics", "description": "统计窗口与缺样",
            "license": "MIT", "tags": ["chart", "分析"], "releases": releases,
            "rating": {
                "score": 4.25, "count": 12, "observedAt": PUBLISHED,
                "discussionUrl": "https://github.com/example/plugins/discussions/1"
            }
        }]
    })
}

fn releases() -> Vec<Value> {
    [
        ("1.9.0", "node-26.13.0"),
        ("2.0.0-beta.2", "node-26.13.0"),
        ("1.10.0", "node-26.13.0"),
        ("2.0.0-beta.10", "node-26.13.0"),
        ("3.0.0", "node-27.0.0"),
    ]
    .into_iter()
    .map(|(version, runtime)| release(version, runtime, "0.1", b"fixture"))
    .collect()
}

#[test]
fn marketplace_pages_project_signed_ratings_and_bind_the_continuation_to_the_digest() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let key = SigningKey::from_bytes(&[33; 32]);
    let mut first = document("1", releases());
    let sample = first["packages"][0].clone();
    first["packages"] = (0..24)
        .map(|index| {
            let mut package = sample.clone();
            package["id"] = json!(format!("example.market-{index:02}"));
            package
        })
        .collect::<Vec<_>>()
        .into();
    let catalog = accept(&store, &key, &first).unwrap();
    let initial = catalog
        .search_page(
            &store,
            time(NOW),
            NodeMarketSearchParams {
                text: "统计".into(),
                after: None,
                catalog_digest: None,
            },
        )
        .unwrap();
    assert_eq!(initial.packages.len(), 20);
    assert_eq!(initial.packages[0].rating.as_ref().unwrap().score, 4.25);
    assert_eq!(initial.packages[0].releases[0].version.as_str(), "1.10.0");
    let continuation = NodeMarketSearchParams {
        text: "统计".into(),
        after: initial.next_after,
        catalog_digest: Some(initial.catalog_digest),
    };
    let final_page = catalog
        .search_page(&store, time(NOW), continuation.clone())
        .unwrap();
    assert_eq!(final_page.packages.len(), 4);
    assert_eq!(final_page.packages[0].id.as_str(), "example.market-20");
    assert!(final_page.next_after.is_none());
    first["sequence"] = json!("2");
    let refreshed = accept(&store, &key, &first).unwrap();
    assert_eq!(
        refreshed
            .search_page(&store, time(NOW), continuation)
            .unwrap_err()
            .code
            .as_str(),
        "REVISION_CONFLICT"
    );
}

fn proof(key: &SigningKey, bytes: &[u8]) -> String {
    STANDARD.encode(key.sign(&[SIGNATURE_DOMAIN, bytes].concat()).to_bytes())
}

fn sha256(bytes: &[u8]) -> Digest {
    Digest::try_from(format!("{:x}", Sha256::digest(bytes)).as_str()).unwrap()
}

fn accept(store: &Store, key: &SigningKey, document: &Value) -> HostResult<VerifiedMarketCatalog> {
    let bytes = serde_json::to_vec(document).unwrap();
    VerifiedMarketCatalog::accept(store, &trust(key), &bytes, &proof(key, &bytes), time(NOW))
}

fn versions<'a>(matches: &'a [MarketSearchResult<'a>]) -> Vec<&'a str> {
    matches[0]
        .releases
        .iter()
        .map(|release| release.version.as_str())
        .collect()
}

#[test]
fn marketplace_search_retains_rating_and_orders_compatible_versions() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let key = SigningKey::from_bytes(&[33; 32]);
    let catalog = accept(&store, &key, &document("9007199254740995", releases())).unwrap();
    let matches = catalog
        .search(&store, time(NOW), "ＳＴＡＴＩＳＴＩＣＳ 分析", false)
        .unwrap();
    assert_eq!(versions(&matches), ["1.10.0", "1.9.0"]);
    let rating = matches[0].package.rating.as_ref().unwrap();
    assert_eq!(
        (rating.score, rating.count, rating.observed_at.as_str()),
        (4.25, 12, PUBLISHED)
    );
    assert!(rating.discussion_url.ends_with("/discussions/1"));
    let preview = catalog.search(&store, time(NOW), "chart", true).unwrap();
    assert_eq!(
        versions(&preview),
        ["2.0.0-beta.10", "2.0.0-beta.2", "1.10.0", "1.9.0"]
    );
    assert!(
        catalog
            .search(&store, time(NOW), "statistics unknown", true)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        catalog
            .search(&store, time(EXPIRES), "chart", false)
            .unwrap_err()
            .code
            .as_str(),
        "INTEGRITY_FAILED"
    );
}

#[test]
fn marketplace_signed_catalog_prefers_newest_supported_host_protocol_release() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let key = SigningKey::from_bytes(&[33; 32]);
    let candidates = [
        ("1.0.0", "0.1"),
        ("9.0.0", "99.0"),
        ("1.1.0", "0.2"),
        ("1.2.0", "0.3"),
        ("1.3.0", "0.4"),
    ]
    .map(|(version, protocol)| (version, protocol, signed_archive(version, protocol, false)));
    let rows = candidates
        .iter()
        .map(|(version, protocol, archive)| release(version, "node-26.13.0", protocol, archive))
        .collect();
    let catalog = accept(&store, &key, &document("1", rows)).unwrap();
    let page = catalog
        .search_page(
            &store,
            time(NOW),
            NodeMarketSearchParams {
                text: "statistics".into(),
                after: None,
                catalog_digest: None,
            },
        )
        .unwrap();
    let [entry] = page.packages.as_slice() else {
        panic!("expected one compatible market package: {page:?}");
    };
    assert_eq!(entry.id.as_str(), PACKAGE);
    assert_eq!(
        entry
            .releases
            .iter()
            .map(|row| row.version.as_str())
            .collect::<Vec<_>>(),
        ["1.3.0", "1.2.0", "1.1.0", "1.0.0"]
    );

    let [
        (legacy, legacy_protocol, legacy_zip),
        (future, _, _),
        (intermediate, intermediate_protocol, intermediate_zip),
        (named, named_protocol, named_zip),
        (current, current_protocol, current_zip),
    ] = candidates;
    assert_eq!(
        catalog
            .select(&entry.id, &NodePackageVersion::try_from(future).unwrap())
            .unwrap_err()
            .code
            .as_str(),
        "NODE_RUNTIME_INCOMPATIBLE"
    );

    NodePackageSources::new(store.clone())
        .approve_key(
            Id::try_from(SOURCE).unwrap(),
            Id::try_from(KEY_ID).unwrap(),
            package_key(),
            0.into(),
        )
        .unwrap();
    let limits = NodePackageLimits::default();
    let cancel = AtomicBool::new(false);
    let verified = |version: &str, protocol: &str, archive: Vec<u8>| {
        let selection = catalog
            .select(&entry.id, &NodePackageVersion::try_from(version).unwrap())
            .unwrap();
        let package = selection
            .verify_archive(&store, time(NOW), archive, &limits, &cancel)
            .unwrap();
        assert_eq!(
            serde_json::to_value(package.manifest().host_protocol_version).unwrap(),
            json!(protocol)
        );
        assert_eq!(
            package.archive_sha256(),
            &selection.release().archive.sha256
        );
        package
    };
    let installer = NodePackageInstaller::new(store.clone(), directory.path()).unwrap();
    let old = installer
        .install(
            verified(legacy, legacy_protocol, legacy_zip),
            0.into(),
            &limits,
            &cancel,
        )
        .unwrap();
    let trusted = installer
        .confirm_execution_trust(&entry.id, old.revision, &old.package.archive_sha256)
        .unwrap();
    let enabled = installer
        .set_enabled(
            &entry.id,
            true,
            trusted.revision,
            &old.package.archive_sha256,
        )
        .unwrap();
    assert!(enabled.packages[0].enabled);
    assert_eq!(
        enabled.packages[0]
            .execution_trust
            .as_ref()
            .map(|trust| &trust.archive_sha256),
        Some(&old.package.archive_sha256)
    );
    let mut revision = enabled.revision;
    for (version, protocol, archive) in [
        (intermediate, intermediate_protocol, intermediate_zip),
        (named, named_protocol, named_zip),
        (current, current_protocol, current_zip),
    ] {
        let release = entry
            .releases
            .iter()
            .find(|row| row.version.as_str() == version)
            .unwrap();
        let upgrade = installer
            .install(
                verified(version, protocol, archive),
                revision,
                &limits,
                &cancel,
            )
            .unwrap();
        assert_eq!(upgrade.package.manifest.version.as_str(), version);
        assert_eq!(upgrade.package.archive_sha256, release.archive_sha256);
        assert!(!upgrade.package.enabled);
        assert!(upgrade.package.execution_trust.is_none());
        let digest = &upgrade.package.archive_sha256;
        let confirmed = installer
            .confirm_execution_trust(&entry.id, upgrade.revision, digest)
            .unwrap();
        revision = installer
            .set_enabled(&entry.id, true, confirmed.revision, digest)
            .unwrap()
            .revision;
    }
}

#[test]
fn marketplace_rejects_wrong_signature_identity_invalid_metadata_and_time() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let key = SigningKey::from_bytes(&[33; 32]);
    let baseline = document("1", releases());
    let bytes = serde_json::to_vec(&baseline).unwrap();
    let signature = proof(&key, &bytes);
    // 保持目录原文、公钥和签名编码不变，仅破坏签名字节。
    let mut altered = STANDARD.decode(&signature).unwrap();
    altered[0] ^= 1;
    let rejected = VerifiedMarketCatalog::accept(
        &store,
        &trust(&key),
        &bytes,
        &STANDARD.encode(altered),
        time(NOW),
    )
    .unwrap_err();
    assert_eq!(rejected.code, "INTEGRITY_FAILED");
    let details = serde_json::to_value(rejected.details).unwrap();
    assert_eq!(details["component"], "marketplace");
    assert_eq!(details["reason"], "catalogSignature");
    VerifiedMarketCatalog::accept(&store, &trust(&key), &bytes, &signature, time(NOW)).unwrap();

    let mut changed = bytes.clone();
    changed.push(b'\n');
    let foreign_key = SigningKey::from_bytes(&[34; 32]);
    for (pin, payload, now) in [
        (trust(&key), changed.as_slice(), NOW),
        (trust(&foreign_key), bytes.as_slice(), NOW),
        (
            MarketCatalogTrust {
                catalog_id: NodePackageId::try_from("example.other").unwrap(),
                ..trust(&key)
            },
            bytes.as_slice(),
            NOW,
        ),
        (trust(&key), bytes.as_slice(), EXPIRES),
        (trust(&key), bytes.as_slice(), "2026-11-23T23:59:59.999Z"),
    ] {
        assert_eq!(
            VerifiedMarketCatalog::accept(&store, &pin, payload, &signature, time(now))
                .unwrap_err()
                .code
                .as_str(),
            "INTEGRITY_FAILED"
        );
    }
    assert!(
        VerifiedMarketCatalog::accept(&store, &trust(&key), &bytes, "not base64", time(NOW))
            .is_err()
    );
    for (pointer, replacement) in [
        ("/publishedAt", json!("2026-11-24T00:00:00Z")),
        ("/packages/0/rating", Value::Null),
        ("/packages/0/rating/count", json!(9007199254740992_u64)),
        (
            "/packages/0/rating/discussionUrl",
            json!("https://user:pass@example.org/"),
        ),
        (
            "/packages/0/releases/0/sourceApproval/source",
            json!("swb.product"),
        ),
        (
            "/packages/0/releases/0/sourceApproval/publicKeySha256",
            json!("a".repeat(64)),
        ),
        (
            "/packages/0/releases/0/archive/url",
            json!("https://example.org/package.zip?extra"),
        ),
        (
            "/packages/0/releases/0/archive/bytes",
            json!(256 * 1024 * 1024 + 1),
        ),
        ("/packages/0/releases/0/version", json!("1.10.0+duplicate")),
    ] {
        let mut altered = baseline.clone();
        *altered.pointer_mut(pointer).unwrap() = replacement;
        assert_eq!(
            accept(&store, &key, &altered).unwrap_err().code.as_str(),
            "INVALID_ARGUMENT",
            "{pointer}"
        );
    }
    assert!(accept(&store, &key, &baseline).is_ok());
}

#[test]
fn marketplace_checkpoint_serializes_refresh_and_protects_reopen_and_rotation() {
    let directory = tempfile::tempdir().unwrap();
    let key = SigningKey::from_bytes(&[33; 32]);
    let baseline = document("9", releases());
    let older = document("7", releases());
    let catalog_id;
    {
        let store = Store::open(directory.path()).unwrap();
        std::thread::scope(|scope| {
            let first = scope.spawn(|| accept(&store, &key, &older));
            let latest = scope.spawn(|| accept(&store, &key, &baseline));
            let latest = latest.join().unwrap().unwrap();
            match first.join().unwrap() {
                Ok(first) => assert_eq!(
                    first
                        .search(&store, time(NOW), "", false)
                        .unwrap_err()
                        .code
                        .as_str(),
                    "REVISION_CONFLICT"
                ),
                Err(error) => assert_eq!(error.code.as_str(), "INTEGRITY_FAILED"),
            }
            assert!(latest.search(&store, time(NOW), "", false).is_ok());
        });
        let identity = [CATALOG.as_bytes(), &key.verifying_key().to_bytes()].concat();
        catalog_id =
            Id::try_from(format!("market-catalog:{}", sha256(&identity)).as_str()).unwrap();
        let before = store.read_document(&catalog_id).unwrap().unwrap();
        accept(&store, &key, &baseline).unwrap();
        assert_eq!(store.read_document(&catalog_id).unwrap().unwrap(), before);
    }
    let store = Store::open(directory.path()).unwrap();
    let mut reissued = baseline.clone();
    reissued["packages"][0]["name"] = json!("Reissued");
    for document in [&older, &reissued] {
        assert_eq!(
            accept(&store, &key, document).unwrap_err().code.as_str(),
            "INTEGRITY_FAILED"
        );
    }
    let rotated = SigningKey::from_bytes(&[34; 32]);
    assert!(accept(&store, &rotated, &older).is_ok());
    let future = serde_json::from_value(
        json!({"formatVersion": "2", "sequence": "9", "digest": "a".repeat(64)}),
    )
    .unwrap();
    let previous = store.read_document(&catalog_id).unwrap().unwrap();
    store
        .compare_and_swap_document(&catalog_id, previous.revision, future)
        .unwrap();
    let before = store.read_document(&catalog_id).unwrap().unwrap();
    assert!(accept(&store, &key, &document("10", releases())).is_err());
    assert_eq!(store.read_document(&catalog_id).unwrap().unwrap(), before);
}

#[test]
fn marketplace_selected_archive_requires_current_source_and_exact_signed_manifest() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let key = SigningKey::from_bytes(&[33; 32]);
    let package = NodePackageId::try_from(PACKAGE).unwrap();
    let version = NodePackageVersion::try_from("1.0.0").unwrap();
    let bytes = signed_archive("1.0.0", "0.1", false);
    let catalog = accept(
        &store,
        &key,
        &document("1", vec![release("1.0.0", "node-26.13.0", "0.1", &bytes)]),
    )
    .unwrap();
    let selected = catalog.select(&package, &version).unwrap();
    let limits = NodePackageLimits::default();
    let cancel = AtomicBool::new(false);
    assert_eq!(
        selected
            .verify_archive(&store, time(NOW), bytes.clone(), &limits, &cancel)
            .unwrap_err()
            .code
            .as_str(),
        "PERMISSION_DENIED"
    );
    let sources = NodePackageSources::new(store.clone());
    let source = Id::try_from(SOURCE).unwrap();
    let key_id = Id::try_from(KEY_ID).unwrap();
    sources
        .approve_key(source.clone(), key_id.clone(), package_key(), 0.into())
        .unwrap();
    let mut altered = bytes.clone();
    altered[0] ^= 1;
    assert_eq!(
        selected
            .verify_archive(&store, time(NOW), altered, &limits, &cancel)
            .unwrap_err()
            .code
            .as_str(),
        "INTEGRITY_FAILED"
    );
    let verified = selected
        .verify_archive(&store, time(NOW), bytes.clone(), &limits, &cancel)
        .unwrap();
    assert!(verified.is_source_verified());
    let installer = NodePackageInstaller::new(store.clone(), directory.path()).unwrap();
    installer
        .install(verified, 0.into(), &limits, &cancel)
        .unwrap();
    let installed = installer.snapshot().unwrap();
    assert_eq!(
        installed.packages[0].archive_sha256,
        selected.release().archive.sha256
    );

    let mismatch = accept(
        &store,
        &key,
        &document("2", vec![release("1.1.0", "node-26.13.0", "0.1", &bytes)]),
    )
    .unwrap();
    assert_eq!(
        selected
            .require_current(&store, time(NOW))
            .unwrap_err()
            .code
            .as_str(),
        "REVISION_CONFLICT"
    );
    let selected = mismatch
        .select(&package, &NodePackageVersion::try_from("1.1.0").unwrap())
        .unwrap();
    assert_eq!(
        selected
            .verify_archive(&store, time(NOW), bytes.clone(), &limits, &cancel)
            .unwrap_err()
            .code
            .as_str(),
        "INTEGRITY_FAILED"
    );
    let approved = installer
        .confirm_execution_trust(
            &package,
            installed.revision,
            &installed.packages[0].archive_sha256,
        )
        .unwrap();
    let enabled = installer
        .set_enabled(
            &package,
            true,
            approved.revision,
            &approved.packages[0].archive_sha256,
        )
        .unwrap();
    let mut installed = enabled;
    for (sequence, version, expanded) in [("3", "1.1.0", false), ("4", "1.2.0", true)] {
        let upgrade = signed_archive(version, "0.1", expanded);
        let catalog = accept(
            &store,
            &key,
            &document(
                sequence,
                vec![release(version, "node-26.13.0", "0.1", &upgrade)],
            ),
        )
        .unwrap();
        let selected = catalog
            .select(&package, &NodePackageVersion::try_from(version).unwrap())
            .unwrap();
        let verified = selected
            .verify_archive(&store, time(NOW), upgrade, &limits, &cancel)
            .unwrap();
        installer
            .install(verified, installed.revision, &limits, &cancel)
            .unwrap();
        installed = installer.snapshot().unwrap();
        let actual = &installed.packages[0];
        assert_eq!(actual.manifest.version.as_str(), version);
        assert_eq!(actual.enabled, !expanded);
        assert_eq!(
            actual
                .execution_trust
                .as_ref()
                .map(|trust| &trust.archive_sha256),
            (!expanded).then_some(&actual.archive_sha256)
        );
    }

    let next = accept(
        &store,
        &key,
        &document("5", vec![release("1.3.0", "node-26.13.0", "0.1", &bytes)]),
    )
    .unwrap();
    let selected = next
        .select(&package, &NodePackageVersion::try_from("1.3.0").unwrap())
        .unwrap();
    sources.revoke_key(&source, &key_id, 1.into()).unwrap();
    assert_eq!(
        selected
            .require_current(&store, time(NOW))
            .unwrap_err()
            .code
            .as_str(),
        "PERMISSION_DENIED"
    );
    assert_eq!(installer.snapshot().unwrap().revision, installed.revision);
}

#[test]
#[ignore = "Requires the initialized marketplace submodule and the fixed Node toolchain on PATH"]
fn marketplace_accepts_catalog_signed_by_independent_node_tool() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    let bytes = [
        b"\xef\xbb\xbf".as_slice(),
        &serde_json::to_vec(&document("42", releases())).unwrap(),
    ]
    .concat();
    let repository = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = Command::new("node")
        .args(["--input-type=module", "--eval", r#"
            import { generateKeyPairSync } from "node:crypto";
            import { signCatalog, verifyCatalog, searchCatalog } from "./marketplace/src/catalog.mjs";
            const bytes = Buffer.from(process.argv[1], "base64");
            const { privateKey, publicKey } = generateKeyPairSync("ed25519");
            const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
            const signature = signCatalog(bytes, privateKey);
            const { catalog, checkpoint } = verifyCatalog(bytes, signature, {
              catalogId: "swb.market.testing",
              publicKey: pub.toString("hex"),
              now: Date.parse("2026-11-24T12:00:00.000Z"),
            });
            const rows = searchCatalog(catalog, {
              text: "ＳＴＡＴＩＳＴＩＣＳ\uFEFF分析",
              hostProtocolVersion: "0.1",
              runtimeRef: "node-26.13.0",
            });
            process.stdout.write(JSON.stringify({
              publicKey: [...pub], signature, digest: checkpoint.digest,
              versions: rows[0].releases.map((row) => row.version),
            }));
        "#, &STANDARD.encode(&bytes)])
        .current_dir(repository)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let signed: Value = serde_json::from_slice(&result.stdout).unwrap();
    let trust = MarketCatalogTrust {
        catalog_id: NodePackageId::try_from(CATALOG).unwrap(),
        public_key: serde_json::from_value(signed["publicKey"].clone()).unwrap(),
    };
    let catalog = VerifiedMarketCatalog::accept(
        &store,
        &trust,
        &bytes,
        signed["signature"].as_str().unwrap(),
        time(NOW),
    )
    .unwrap();
    assert_eq!(
        catalog.digest().as_str(),
        signed["digest"].as_str().unwrap()
    );
    let expected: Vec<String> = serde_json::from_value(signed["versions"].clone()).unwrap();
    assert_eq!(
        versions(
            &catalog
                .search(&store, time(NOW), "ＳＴＡＴＩＳＴＩＣＳ\u{feff}分析", false)
                .unwrap()
        ),
        expected
    );
}
