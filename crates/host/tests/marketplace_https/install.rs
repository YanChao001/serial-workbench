use super::{fixture_tls_with_ca, node_package};
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{DateTime, Duration as ChronoDuration, SecondsFormat, Utc};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Value, json};
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::*;
use serial_workbench_host::{Host, ipc::HostServer, node_packages::NodePackageInstaller};
use sha2::{Digest as _, Sha256};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, SystemTime},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::{Notify, oneshot},
    task::{JoinHandle, JoinSet},
    time::{sleep, timeout},
};
use tokio_rustls::TlsAcceptor;

#[path = "install/preprocess.rs"]
mod preprocess;
const CATALOG: &str = "swb.market.testing";
const SOURCE: &str = "test-source";
const KEY_ID: &str = "test-key";
const SEARCH: &str = "node.market.search";
const INSTALL: &str = "node.market.install";

fn sign_fixture(
    manifest: Value,
    mut files: BTreeMap<String, Vec<u8>>,
) -> (NodePackageManifest, Vec<u8>) {
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec(&manifest).unwrap(),
    );
    let archive = node_package::archive(&node_package::with_metadata(files, true));
    (serde_json::from_value(manifest).unwrap(), archive)
}

#[derive(Clone)]
struct Reply {
    bytes: Vec<u8>,
    stall: bool,
}

#[derive(Default)]
struct Responses {
    routes: Mutex<BTreeMap<String, Reply>>,
    zip_gets: AtomicUsize,
    stalled: Notify,
    closed: Notify,
}

struct Market {
    origin: String,
    key: SigningKey,
    responses: Arc<Responses>,
    task: JoinHandle<()>,
}

impl Drop for Market {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Market {
    async fn start() -> (Self, rustls::ClientConfig) {
        let (market, client, _) = Self::start_with_ca().await;
        (market, client)
    }

    async fn start_with_ca() -> (Self, rustls::ClientConfig, Vec<u8>) {
        let (client, server, ca) = fixture_tls_with_ca();
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let origin = format!("https://{}", listener.local_addr().unwrap());
        let responses = Arc::<Responses>::default();
        let serving = responses.clone();
        let task = tokio::spawn(async move {
            let mut workers = JoinSet::new();
            let acceptor = TlsAcceptor::from(server);
            loop {
                tokio::select! {
                    result = listener.accept() => {
                        let (stream, _) = result.unwrap();
                        let acceptor = acceptor.clone();
                        let responses = serving.clone();
                        workers.spawn(async move {
                            let Ok(mut stream) = acceptor.accept(stream).await else { return };
                            let mut header = Vec::new();
                            while !header.ends_with(b"\r\n\r\n") && header.len() < 4096 {
                                let Ok(byte) = stream.read_u8().await else { return };
                                header.push(byte);
                            }
                            let text = String::from_utf8(header).unwrap();
                            let path = text.split_whitespace().nth(1).unwrap();
                            let reply = responses.routes.lock().unwrap().get(path).cloned().unwrap();
                            if path.ends_with(".zip") {
                                responses.zip_gets.fetch_add(1, Ordering::Relaxed);
                            }
                            let header = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", reply.bytes.len());
                            if stream.write_all(header.as_bytes()).await.is_err() { return };
                            if reply.stall {
                                responses.stalled.notify_one();
                                let _ = stream.read_u8().await;
                                responses.closed.notify_one();
                            } else {
                                let _ = stream.write_all(&reply.bytes).await;
                                let _ = stream.shutdown().await;
                            }
                        });
                    }
                    joined = workers.join_next(), if !workers.is_empty() => {
                        joined.unwrap().unwrap();
                    }
                }
            }
        });
        (
            Self {
                origin,
                key: SigningKey::from_bytes(&[33; 32]),
                responses,
                task,
            },
            client,
            ca,
        )
    }

    fn configuration(&self) -> Value {
        let key: String = self
            .key
            .verifying_key()
            .to_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        json!({
            "formatVersion":"1", "catalogId":CATALOG, "catalogPublicKey":key,
            "catalogUrl":format!("{}/catalog.json", self.origin),
            "signatureUrl":format!("{}/catalog.sig", self.origin),
        })
    }

    fn configure(&self, profile: &Path) {
        std::fs::write(
            profile.join("marketplace-v1.json"),
            serde_json::to_vec(&self.configuration()).unwrap(),
        )
        .unwrap();
    }

    fn publish(&self, sequence: u64, version: &str, stall: bool) -> NodeMarketInstallParams {
        let mut manifest = node_package::manifest();
        manifest["version"] = json!(version);
        let (manifest, archive) = sign_fixture(manifest, node_package::payloads());
        self.publish_archive(sequence, &manifest, archive, stall)
    }

    fn publish_archive(
        &self,
        sequence: u64,
        manifest: &NodePackageManifest,
        archive: Vec<u8>,
        stall: bool,
    ) -> NodeMarketInstallParams {
        let archive_sha256 = digest(&archive);
        let archive_path = format!("/packages/{archive_sha256}.zip");
        let now: DateTime<Utc> = SystemTime::now().into();
        let published =
            (now - ChronoDuration::minutes(1)).to_rfc3339_opts(SecondsFormat::Millis, true);
        let expires = (now + ChronoDuration::hours(1)).to_rfc3339_opts(SecondsFormat::Millis, true);
        let package_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
        let index = serde_json::to_vec(&json!({
            "schemaVersion":1, "catalogId":CATALOG, "sequence":sequence.to_string(),
            "publishedAt":published, "expiresAt":expires,
            "packages":[{"id":manifest.id,"name":manifest.display_name,"description":manifest.description,"license":manifest.license,"tags":[],
                "rating":{"score":4.25,"count":12,"observedAt":published,"discussionUrl":"https://example.invalid/market-test-discussion"},
                "releases":[{"version":manifest.version,"hostProtocolVersion":manifest.host_protocol_version,"runtimeRef":manifest.runtime_ref,"publishedAt":published,
                    "archive":{"url":format!("{}{}",self.origin,archive_path),"sha256":archive_sha256,"bytes":archive.len()},
                    "sourceApproval":{"source":SOURCE,"keyId":KEY_ID,"publicKey":package_key,"publicKeySha256":digest(&package_key)}
                }]
            }]
        })).unwrap();
        let catalog_digest = digest(&index);
        let signature = self
            .key
            .sign(&[b"serial-workbench-market-catalog-v1\n".as_slice(), &index].concat());
        let mut routes = self.responses.routes.lock().unwrap();
        routes.insert(
            archive_path,
            Reply {
                bytes: archive,
                stall,
            },
        );
        routes.insert(
            "/catalog.json".into(),
            Reply {
                bytes: index,
                stall: false,
            },
        );
        routes.insert(
            "/catalog.sig".into(),
            Reply {
                bytes: STANDARD.encode(signature.to_bytes()).into_bytes(),
                stall: false,
            },
        );
        NodeMarketInstallParams {
            catalog_digest,
            package_id: manifest.id.clone(),
            version: manifest.version.clone(),
            archive_sha256,
        }
    }

    fn downloads(&self) -> usize {
        self.responses.zip_gets.load(Ordering::Relaxed)
    }

    async fn await_stall(&self) {
        timeout(Duration::from_secs(6), self.responses.stalled.notified())
            .await
            .unwrap();
    }

    async fn await_disconnect(&self) {
        timeout(Duration::from_secs(6), self.responses.closed.notified())
            .await
            .unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Serves the isolated marketplace desktop suite until its owner stops it"]
async fn marketplace_desktop_fixture() {
    serve_desktop_market(None).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Serves the isolated send preprocessing desktop suite until its owner stops it"]
async fn marketplace_send_preprocess_desktop_fixture() {
    serve_desktop_market(Some(preprocess::signed_archive())).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Serves the isolated protocol learning desktop suite until its owner stops it"]
async fn marketplace_protocol_learning_desktop_fixture() {
    serve_desktop_market(Some(signed_protocol_learning())).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Serves the isolated device files desktop suite until its owner stops it"]
async fn marketplace_device_files_desktop_fixture() {
    serve_desktop_market(Some(signed_device_files())).await;
}

async fn serve_desktop_market(package: Option<(NodePackageManifest, Vec<u8>)>) {
    let directory = std::path::PathBuf::from(
        std::env::var_os("SWB_MARKETPLACE_FIXTURE_DIR")
            .expect("Missing isolated fixture directory"),
    );
    assert!(directory.is_absolute());
    assert!(std::fs::read_dir(&directory).unwrap().next().is_none());
    let (market, _, ca) = Market::start_with_ca().await;
    std::fs::write(directory.join("ca.pem"), ca).unwrap();
    let allows_upgrade = package.is_none();
    let (first, label) = match package {
        Some((manifest, archive)) => (
            market.publish_archive(1, &manifest, archive, false),
            json!(manifest.display_name),
        ),
        None => (
            market.publish(1, "1.0.0", false),
            node_package::manifest()["displayName"].clone(),
        ),
    };
    let package_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let public_key_hex: String = package_key
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let catalog_path = directory.join("ready.json");
    let ready = json!({
        "configuration": market.configuration(), "first": first, "label": label,
        "publisher": {"source":SOURCE,"keyId":KEY_ID,"publicKeyHex":public_key_hex}
    });
    let ready_path = directory.join("ready.tmp");
    std::fs::write(&ready_path, serde_json::to_vec(&ready).unwrap()).unwrap();
    std::fs::rename(ready_path, catalog_path).unwrap();
    timeout(Duration::from_secs(600), async {
        let mut upgraded = false;
        while !directory.join("stop").exists() {
            if allows_upgrade && !upgraded && directory.join("upgrade").exists() {
                let second = market.publish(2, "1.1.0", false);
                let next = directory.join("next.tmp");
                std::fs::write(&next, serde_json::to_vec(&second).unwrap()).unwrap();
                std::fs::rename(next, directory.join("next.json")).unwrap();
                upgraded = true;
            }
            sleep(Duration::from_millis(30)).await;
        }
        std::fs::write(
            directory.join("observed.json"),
            serde_json::to_vec(&json!({"archiveRequests":market.downloads(),"upgraded":upgraded}))
                .unwrap(),
        )
        .unwrap();
    })
    .await
    .unwrap();
}

fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}

fn digest(bytes: &[u8]) -> Digest {
    Digest::try_from(format!("{:x}", Sha256::digest(bytes)).as_str()).unwrap()
}

fn target(client: &HostClient, operation: Option<&Id>) -> Target {
    let host_id = client.attachment().host_id.clone();
    Target {
        id: operation.cloned().unwrap_or_else(|| host_id.clone()),
        host_id,
        kind: ResourceKind::try_from(if operation.is_some() {
            "operation"
        } else {
            "host"
        })
        .unwrap(),
        session_id: None,
        session_epoch: None,
    }
}

fn query(client: &HostClient, target: Target, action: &str, params: Value) -> Query {
    let attachment = client.attachment();
    Query {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: id(action),
        target,
        params: serde_json::from_value(params).unwrap(),
        reveal_target: RevealTarget {
            page_id: id("plugins"),
            workspace_id: None,
            session_id: None,
            panel_id: None,
            result_ref: None,
        },
    }
}

fn invoke(
    client: &HostClient,
    target: Target,
    action: &str,
    params: Value,
    revision: Option<U64>,
) -> Call {
    let query = query(client, target, action, params);
    Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id: query.request_id,
        request_context: client.attachment().request_context.clone(),
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        expected_revision: revision,
        lease_id: None,
        execution_mode: None,
        workspace_startup: None,
    }
}

async fn submit(client: &HostClient, call: Call) -> Operation {
    let reply = client.request(RpcRequest::Invoke(call)).await.unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("Failed admission: {reply:?}")
    };
    let RpcResult::Operation(value) = *result else {
        panic!("Expected operation")
    };
    value.operation
}

async fn finish(client: &HostClient, operation: &Operation) -> Operation {
    timeout(Duration::from_secs(8), async {
        loop {
            let reply = client
                .request(RpcRequest::OperationGet(query(
                    client,
                    target(client, Some(&operation.operation_id)),
                    "operation.get",
                    json!({"operationId":operation.operation_id}),
                )))
                .await
                .unwrap();
            let RpcReply::Success { result, .. } = reply else {
                panic!("Cannot read operation: {reply:?}")
            };
            let RpcResult::Operation(value) = *result else {
                panic!("Expected operation")
            };
            if value.operation.state.is_terminal() {
                return value.operation;
            }
            sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .unwrap()
}

fn installation(client: &HostClient, params: &NodeMarketInstallParams, revision: U64) -> Call {
    invoke(
        client,
        target(client, None),
        INSTALL,
        serde_json::to_value(params).unwrap(),
        Some(revision),
    )
}

async fn assert_listed(client: &HostClient, search: &str, selection: &NodeMarketInstallParams) {
    let found = client
        .request(RpcRequest::Query(query(
            client,
            target(client, None),
            SEARCH,
            json!({"text":search}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = found else {
        panic!("Market search failed: {found:?}");
    };
    let RpcResult::Query(QueryResult::NodeMarketSearch(page)) = *result else {
        panic!("Missing market page");
    };
    let [listing] = page.packages.as_slice() else {
        panic!("Expected exactly one listing");
    };
    let [release] = listing.releases.as_slice() else {
        panic!("Expected exactly one compatible release");
    };
    assert_eq!(page.catalog_digest, selection.catalog_digest);
    assert_eq!(listing.id, selection.package_id);
    assert_eq!(release.version, selection.version);
    assert_eq!(release.archive_sha256, selection.archive_sha256);
}

async fn approve_publisher(operator: &HostClient) {
    let key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let approval = invoke(
        operator,
        target(operator, None),
        "node.sources.approveKey",
        json!({"source":SOURCE,"keyId":KEY_ID,"publicKey":key,"publicKeySha256":digest(&key)}),
        Some(0.into()),
    );
    let approved = submit(operator, approval).await;
    assert_eq!(
        finish(operator, &approved).await.state,
        OperationState::Succeeded
    );
}

fn signed_protocol_learning() -> (NodePackageManifest, Vec<u8>) {
    signed_market_archive(
        "SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING",
        "swb.market.protocol-learning",
    )
}

fn signed_device_files() -> (NodePackageManifest, Vec<u8>) {
    signed_market_archive(
        "SWB_TEST_SIGNED_MARKET_DEVICE_FILES",
        "swb.reference.device-files",
    )
}

fn signed_market_archive(env: &str, package_id: &str) -> (NodePackageManifest, Vec<u8>) {
    use serial_workbench_host::node_packages::{
        NodePackageLimits, NodePackageSource, verify_node_package,
    };
    use std::sync::atomic::AtomicBool;

    let archive =
        std::fs::read(std::env::var_os(env).unwrap_or_else(|| panic!("Missing {env}"))).unwrap();
    let public_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let source = id(SOURCE);
    let key_id = id(KEY_ID);
    let package = verify_node_package(
        archive,
        NodePackageSource::Trusted {
            source: &source,
            key_id: &key_id,
            public_key: &public_key,
        },
        &NodePackageLimits::default(),
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(package.manifest().id.as_str(), package_id);
    (package.manifest().clone(), package.archive_bytes().to_vec())
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires the independently signed learning ZIP and OpenSSL 3"]
async fn market_https_installs_signed_protocol_learning_by_catalog_digest() {
    let archive =
        check_signed_market_install(signed_protocol_learning(), "Protocol Learning").await;
    eprintln!(
        "market_protocol_learning package_sha256={archive} downloads=1 unsigned_source_downloads=0"
    );
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires the independently signed device files ZIP and OpenSSL 3"]
async fn market_https_installs_signed_device_files_by_catalog_digest() {
    let archive =
        check_signed_market_install(signed_device_files(), "MicroPython Device Files").await;
    eprintln!(
        "market_device_files package_sha256={archive} downloads=1 unsigned_source_downloads=0"
    );
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires the independently signed calibration ZIP and OpenSSL 3"]
async fn market_https_installs_signed_calibration_by_catalog_digest() {
    let package = signed_market_archive(
        "SWB_TEST_SIGNED_MARKET_CALIBRATION",
        "swb.market.calibration",
    );
    let archive = check_signed_market_install(package, "Field Calibration").await;
    eprintln!("market_calibration package_sha256={archive} downloads=1 unapproved_downloads=0");
}

async fn check_signed_market_install(
    (manifest, archive): (NodePackageManifest, Vec<u8>),
    search: &str,
) -> Digest {
    let expected_archive_sha256 = digest(&archive);
    let (market, tls) = Market::start().await;
    let directory = tempfile::tempdir().unwrap();
    let profile = directory.path().canonicalize().unwrap();
    market.configure(&profile);
    let selection = market.publish_archive(1, &manifest, archive, false);
    assert_eq!(selection.archive_sha256, expected_archive_sha256);
    let mut server = HostServer::bind(&profile).await.unwrap();
    let host = Host::new(server.store(), server.auth()).await.unwrap();
    host.initialize_market_tls(tls).unwrap();
    let (stop, stopped) = oneshot::channel();
    let serving = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    let mut options =
        ConnectOptions::new(profile.clone(), id("market-reference"), ClientKind::Desktop);
    options.user_control_credential = Some(read_user_control_credential(&profile).unwrap());
    let operator = HostClient::connect(options).await.unwrap();
    assert_listed(&operator, search, &selection).await;

    let unauthorized = submit(&operator, installation(&operator, &selection, 0.into())).await;
    assert_eq!(
        finish(&operator, &unauthorized).await.state,
        OperationState::Interrupted
    );
    assert_eq!(market.downloads(), 0);
    approve_publisher(&operator).await;
    let accepted = submit(&operator, installation(&operator, &selection, 0.into())).await;
    let installed = finish(&operator, &accepted).await;
    assert_eq!(installed.state, OperationState::Succeeded, "{installed:?}");
    let Some(ActionResult::NodePackageInstalled(installed)) = installed.result else {
        panic!("Missing market installation receipt");
    };
    assert_eq!(installed.package.id, selection.package_id);
    assert_eq!(installed.package.archive_sha256, selection.archive_sha256);
    assert!(installed.package.source_verified);
    assert!(!installed.package.enabled && !installed.package.execution_approved);
    assert_eq!(market.downloads(), 1);
    drop(operator);
    stop.send(()).unwrap();
    serving.await.unwrap().unwrap();
    expected_archive_sha256
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires OpenSSL 3 to issue an isolated market HTTPS certificate"]
async fn market_https_requires_exact_archive_sdk_protocol() {
    let mut manifest = node_package::manifest();
    let resource = "bin/fixture-tool";
    manifest["platformResources"] = json!([{
        "id":"fixture-tool",
        "target":serial_workbench_host::node_runtime::current_node_target().unwrap(),
        "path":resource,"kind":"tool","version":"1.0.0"
    }]);
    manifest["permissions"]["executionPurposes"] = json!(["firmware-flash"]);
    manifest["permissions"]["externalTools"] = json!(["fixture-tool"]);
    manifest["contributes"]["toolRecipes"] = json!([{
        "id":"example.terminal.flash","toolId":"fixture-tool","sectorSize":256,
        "addressLimit":65536,"rejectFirmwareFirstByte":58,
        "probeArguments":["version"],"probeOutputLine":"Fixture tool 1.0.0",
        "writeArguments":[{"kind":"serialPort"},{"kind":"firmwareFileName"}],
        "progress":{"kind":"percent","prefix":"Progress "},
        "verifiedOutputLine":"Fixture verified"
    }]);
    let mut files = node_package::payloads();
    files.insert(resource.into(), b"unused marketplace tool fixture".to_vec());
    let (legacy, legacy_archive) = sign_fixture(manifest.clone(), files.clone());
    manifest["hostProtocolVersion"] = json!("0.2");
    let (current, archive) = sign_fixture(manifest.clone(), files.clone());
    let archive_sha256 = digest(&archive);
    manifest["version"] = json!("1.1.0");
    manifest["hostProtocolVersion"] = json!("0.3");
    manifest["platformResources"][0]["target"] = json!(NodePackageTarget::LinuxX64);
    manifest["platformResources"][0]["linuxLaunch"] = json!(NodeLinuxToolLaunch::NamedImage);
    let (named, named_archive) = sign_fixture(manifest.clone(), files.clone());
    let mut named_mislabelled = named.clone();
    named_mislabelled.host_protocol_version = NodePackageHostProtocolVersion::V0_2;
    manifest["version"] = json!("1.2.0");
    manifest["hostProtocolVersion"] = json!("0.4");
    manifest["contributes"]["toolRecipes"][0]["firmwarePaddingAlignment"] = json!(128);
    let (padded, padded_archive) = sign_fixture(manifest, files);
    let mut padded_mislabelled = padded.clone();
    padded_mislabelled.host_protocol_version = NodePackageHostProtocolVersion::V0_3;
    assert_ne!(digest(&legacy_archive), archive_sha256);
    assert_eq!(
        legacy.host_protocol_version,
        NodePackageHostProtocolVersion::V0_1
    );
    assert_eq!(
        current.host_protocol_version,
        NodePackageHostProtocolVersion::V0_2
    );
    assert_eq!(
        legacy.required_host_protocol_version(),
        current.host_protocol_version
    );
    assert_eq!(
        named.required_host_protocol_version(),
        NodePackageHostProtocolVersion::V0_3
    );
    assert_eq!(
        padded.required_host_protocol_version(),
        NodePackageHostProtocolVersion::V0_4
    );

    let (market, tls) = Market::start().await;
    let profile = tempfile::tempdir().unwrap();
    let directory = profile.path().canonicalize().unwrap();
    market.configure(&directory);
    let mut server = HostServer::bind(&directory).await.unwrap();
    let store = server.store();
    let host = Host::new(store.clone(), server.auth()).await.unwrap();
    host.initialize_market_tls(tls).unwrap();
    let (stop, stopped) = oneshot::channel();
    let serving = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    let mut options = ConnectOptions::new(
        directory.clone(),
        id("market-sdk-version"),
        ClientKind::Desktop,
    );
    options.user_control_credential = Some(read_user_control_credential(&directory).unwrap());
    let operator = HostClient::connect(options).await.unwrap();
    approve_publisher(&operator).await;
    let installer = NodePackageInstaller::new(store, &directory).unwrap();
    let before = installer.snapshot().unwrap();

    for (downloads, listed, rejected_archive, case) in [
        (
            1,
            &legacy,
            archive.clone(),
            "0.1 directory with a 0.2 archive",
        ),
        (
            2,
            &legacy,
            legacy_archive,
            "0.1 archive with a 0.2 firmware policy",
        ),
        (
            3,
            &named_mislabelled,
            named_archive.clone(),
            "0.2 directory with a 0.3 named image",
        ),
        (
            4,
            &padded_mislabelled,
            padded_archive.clone(),
            "0.3 directory with a 0.4 firmware padding rule",
        ),
    ] {
        let archive_digest = digest(&rejected_archive);
        let selection = market.publish_archive(downloads as u64, listed, rejected_archive, false);
        assert_eq!(selection.archive_sha256, archive_digest);
        assert_listed(&operator, &current.display_name, &selection).await;
        let accepted = submit(
            &operator,
            installation(&operator, &selection, before.revision),
        )
        .await;
        let rejected = finish(&operator, &accepted).await;
        assert_eq!(
            rejected.state,
            OperationState::Failed,
            "{case}: {rejected:?}"
        );
        assert!(rejected.result.is_none(), "{case}");
        let error = rejected.error.unwrap();
        assert_eq!(error.code, "INTEGRITY_FAILED", "{case}");
        assert!(error.details.is_none(), "{case}");
        assert_eq!(installer.snapshot().unwrap(), before, "{case}");
        assert_eq!(market.downloads(), downloads, "{case}");
    }

    let mut revision = before.revision;
    for (downloads, manifest, archive) in [
        (5, current, archive),
        (6, named, named_archive),
        (7, padded, padded_archive),
    ] {
        let archive_sha256 = digest(&archive);
        let selection = market.publish_archive(downloads as u64, &manifest, archive, false);
        assert_eq!(selection.archive_sha256, archive_sha256);
        assert_listed(&operator, &manifest.display_name, &selection).await;
        let accepted = submit(&operator, installation(&operator, &selection, revision)).await;
        let installed = finish(&operator, &accepted).await;
        assert_eq!(installed.state, OperationState::Succeeded, "{installed:?}");
        let Some(ActionResult::NodePackageInstalled(receipt)) = installed.result else {
            panic!(
                "Missing SDK {:?} installation receipt",
                manifest.host_protocol_version
            );
        };
        assert_eq!(receipt.package.id, selection.package_id);
        assert_eq!(receipt.package.archive_sha256, archive_sha256);
        assert!(receipt.package.source_verified);
        assert!(!receipt.package.enabled && !receipt.package.execution_approved);
        let snapshot = installer.snapshot().unwrap();
        assert_eq!(snapshot.revision, receipt.revision);
        assert_eq!(snapshot.revision.get(), revision.get() + 1);
        let installed = snapshot
            .packages
            .iter()
            .find(|package| package.manifest.id == manifest.id)
            .unwrap();
        assert_eq!(installed.manifest, manifest);
        assert_eq!(installed.archive_sha256, archive_sha256);
        assert_eq!(market.downloads(), downloads);
        revision = snapshot.revision;
    }
    drop(operator);
    stop.send(()).unwrap();
    serving.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires OpenSSL 3 to issue an isolated market HTTPS certificate"]
async fn market_https_installs_upgrades_and_stops_the_actual_download() {
    let (market, tls) = Market::start().await;
    let profile = tempfile::tempdir().unwrap();
    let directory = profile.path().canonicalize().unwrap();
    market.configure(&directory);
    let mut server = HostServer::bind(&directory).await.unwrap();
    let store = server.store();
    let host = Host::new(store.clone(), server.auth()).await.unwrap();
    host.initialize_market_tls(tls).unwrap();
    let (stop, stopped) = oneshot::channel();
    let serving = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    let mut options =
        ConnectOptions::new(directory.clone(), id("market-acceptance"), ClientKind::Cli);
    let ordinary = HostClient::connect(options.clone()).await.unwrap();
    options.user_control_credential = Some(read_user_control_credential(&directory).unwrap());
    let operator = HostClient::connect(options).await.unwrap();
    let first = market.publish(1, "1.0.0", false);
    let read = operator
        .request(RpcRequest::Query(query(
            &operator,
            target(&operator, None),
            SEARCH,
            json!({"text":"terminal"}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = read else {
        panic!("Market search failed: {read:?}")
    };
    let RpcResult::Query(QueryResult::NodeMarketSearch(page)) = *result else {
        panic!("Missing market page")
    };
    assert_eq!(page.catalog_digest, first.catalog_digest);
    assert_eq!(
        page.packages[0].releases[0].archive_sha256,
        first.archive_sha256
    );
    let denied = ordinary
        .request(RpcRequest::Invoke(installation(
            &ordinary,
            &first,
            0.into(),
        )))
        .await
        .unwrap();
    assert!(matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
    let without_trust = finish(
        &operator,
        &submit(&operator, installation(&operator, &first, 0.into())).await,
    )
    .await;
    assert_eq!(without_trust.state, OperationState::Interrupted);
    assert_eq!(without_trust.error.unwrap().code, "PERMISSION_DENIED");
    assert_eq!(market.downloads(), 0);
    let key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let approval = invoke(
        &operator,
        target(&operator, None),
        "node.sources.approveKey",
        json!({
            "source":SOURCE,"keyId":KEY_ID,"publicKey":key,"publicKeySha256":digest(&key),
        }),
        Some(0.into()),
    );
    assert_eq!(
        finish(&operator, &submit(&operator, approval).await)
            .await
            .state,
        OperationState::Succeeded
    );

    let original_call = installation(&operator, &first, 0.into());
    let accepted = submit(&operator, original_call.clone()).await;
    let installed = finish(&operator, &accepted).await;
    assert_eq!(installed.state, OperationState::Succeeded, "{installed:?}");
    let Some(ActionResult::NodePackageInstalled(receipt)) = installed.result else {
        panic!("Missing install receipt")
    };
    assert_eq!(receipt.package.archive_sha256, first.archive_sha256);
    assert!(!receipt.package.enabled);
    assert_eq!(
        submit(&operator, original_call).await.operation_id,
        accepted.operation_id
    );
    assert_eq!(market.downloads(), 1);

    let installer = NodePackageInstaller::new(store.clone(), &directory).unwrap();
    let approved = installer
        .confirm_execution_trust(&first.package_id, receipt.revision, &first.archive_sha256)
        .unwrap();
    let enabled = installer
        .set_enabled(
            &first.package_id,
            true,
            approved.revision,
            &first.archive_sha256,
        )
        .unwrap();
    let second = market.publish(2, "1.1.0", false);
    let stale = finish(
        &operator,
        &submit(&operator, installation(&operator, &first, enabled.revision)).await,
    )
    .await;
    assert_eq!(stale.error.unwrap().code, "REVISION_CONFLICT");
    assert_eq!(market.downloads(), 1);
    let upgraded = finish(
        &operator,
        &submit(
            &operator,
            installation(&operator, &second, enabled.revision),
        )
        .await,
    )
    .await;
    assert_eq!(upgraded.state, OperationState::Succeeded, "{upgraded:?}");
    let Some(ActionResult::NodePackageInstalled(upgrade)) = upgraded.result else {
        panic!("Missing upgrade receipt")
    };
    assert_eq!(upgrade.package.archive_sha256, second.archive_sha256);
    assert!(upgrade.package.enabled && upgrade.package.execution_approved);
    assert_eq!(market.downloads(), 2);

    let third = market.publish(3, "1.2.0", true);
    let cancelling = submit(&operator, installation(&operator, &third, upgrade.revision)).await;
    market.await_stall().await;
    let cancellation = invoke(
        &operator,
        target(&operator, Some(&cancelling.operation_id)),
        "operation.cancel",
        json!({"reason":"user"}),
        None,
    );
    let notice = operator
        .request(RpcRequest::OperationCancel(cancellation))
        .await
        .unwrap();
    assert!(matches!(notice, RpcReply::Success { .. }), "{notice:?}");
    assert_eq!(
        finish(&operator, &cancelling).await.state,
        OperationState::Cancelled
    );
    market.await_disconnect().await;

    let revoking = submit(&operator, installation(&operator, &third, upgrade.revision)).await;
    market.await_stall().await;
    let revoke = invoke(
        &operator,
        target(&operator, None),
        "node.sources.revokeKey",
        json!({
            "source":SOURCE,"keyId":KEY_ID,"publicKeySha256":digest(&key),
        }),
        Some(1.into()),
    );
    assert_eq!(
        finish(&operator, &submit(&operator, revoke).await)
            .await
            .state,
        OperationState::Succeeded
    );
    let interrupted = finish(&operator, &revoking).await;
    assert_eq!(interrupted.state, OperationState::Interrupted);
    assert_eq!(interrupted.error.unwrap().code, "PERMISSION_DENIED");
    market.await_disconnect().await;
    let final_snapshot = installer.snapshot().unwrap();
    assert_eq!(final_snapshot.revision, upgrade.revision);
    assert_eq!(
        final_snapshot.packages[0].archive_sha256,
        second.archive_sha256
    );
    assert_eq!(market.downloads(), 4);
    eprintln!(
        "market_https installed=true idempotent=true upgraded=true stale_selection_no_zip=true cancelled_connection_closed=true revoked_connection_closed=true revision_retained={}",
        final_snapshot.revision
    );
    stop.send(()).unwrap();
    timeout(Duration::from_secs(8), serving)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}
