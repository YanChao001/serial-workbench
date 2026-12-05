//! 真实市场、固定 Node、Virtual Echo 与独立收件方沿同一字节路径验收。
use super::{
    INSTALL, KEY_ID, Market, Reply, SEARCH, SOURCE, digest, finish, id, installation, invoke,
    query, submit, target,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::SigningKey;
use serde_json::{Value, json};
use serial_workbench_client::{
    ConnectOptions, HostClient, RawConnection, read_user_control_credential,
};
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    clock::SystemClock,
    device::DeviceService,
    ipc::HostServer,
    node_runtime::{NodeRuntimeLimits, verify_node_runtime},
};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, atomic::AtomicBool},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::oneshot,
    time::{sleep, timeout},
};

const ENCRYPT: &str = "swb.reference.send-preprocess.encryptJwe";
const COMPRESS: &str = "swb.reference.send-preprocess.compressZlib";
const PAYLOAD: &str = "AEH/";
const ZLIB: &str = "eJxjcPwPAAGEAUE=";

const RECEIVER: &str = r#"
import assert from "node:assert/strict";
import { generateKeyPairSync, webcrypto } from "node:crypto";
import { inflateSync } from "node:zlib";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
process.stdout.write(keys.publicKey.export({ type: "spki", format: "der" }).toString("base64") + "\n");
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const token = Buffer.concat(chunks).toString("ascii");
const [header, wrappedKey, iv, ciphertext, tag, extra] = token.split(".");
assert.equal(extra, undefined);
assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), { alg: "RSA-OAEP-256", enc: "A256GCM" });
const recipient = await webcrypto.subtle.importKey(
  "pkcs8", keys.privateKey.export({ type: "pkcs8", format: "der" }),
  { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]
);
const key = await webcrypto.subtle.decrypt("RSA-OAEP", recipient, Buffer.from(wrappedKey, "base64url"));
const aes = await webcrypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
const deflate = await webcrypto.subtle.decrypt(
  { name: "AES-GCM", iv: Buffer.from(iv, "base64url"), additionalData: Buffer.from(header, "ascii"), tagLength: 128 },
  aes, Buffer.concat([Buffer.from(ciphertext, "base64url"), Buffer.from(tag, "base64url")])
);
process.stdout.write(inflateSync(Buffer.from(deflate)).toString("hex") + "\n");
"#;

fn checked(reply: RpcReply) -> RpcResult {
    match reply {
        RpcReply::Success { result, .. } => *result,
        RpcReply::Failure { error, .. } => panic!("RPC failed: {error:?}"),
    }
}

async fn succeed(client: &HostClient, call: Call) -> Operation {
    let operation = finish(client, &submit(client, call).await).await;
    assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
    operation
}

async fn grant(operator: &HostClient, actor: &HostClient, scope: &Target, permissions: &[&str]) {
    succeed(
        operator,
        invoke(
            operator,
            target(operator, None),
            "auth.authorize",
            json!({
                "clientId": actor.attachment().client_id, "permissions": permissions,
                "targets": [scope],
            }),
            None,
        ),
    )
    .await;
}

async fn raw_io(
    raw: &RawConnection,
    actor: &HostClient,
    session: &Target,
) -> (Vec<TxReceipt>, Vec<u8>) {
    let reply = raw
        .request(RpcRequest::StreamRead(query(
            actor,
            session.clone(),
            "stream.read",
            json!({
                "sessionId": session.id, "sessionEpoch": session.session_epoch,
                "startEventSeq": "1", "maxEvents": "100", "maxBytes": "262144",
            }),
        )))
        .await
        .unwrap();
    let RpcResult::StreamRead(page) = checked(reply) else {
        panic!("Expected Raw page")
    };
    assert!(!page.has_more);
    let mut tx = Vec::new();
    let mut rx = Vec::new();
    for event in page.events {
        match event.payload {
            RawPayload::Tx(bytes) => tx.push(*bytes),
            RawPayload::Rx(bytes) => {
                rx.extend(STANDARD.decode(bytes.bytes_base64.as_str()).unwrap())
            }
            _ => {}
        }
    }
    (tx, rx)
}

async fn transform(actor: &HostClient, session: &Target, action: &str, params: Value) -> RpcReply {
    let mut request = query(actor, session.clone(), action, params);
    request.reveal_target.page_id = id("workbench");
    actor.request(RpcRequest::Query(request)).await.unwrap()
}

fn output(reply: RpcReply) -> String {
    let RpcResult::Query(QueryResult::Extension(value)) = checked(reply) else {
        panic!("Expected bounded SDK query output")
    };
    serde_json::to_value(value).unwrap()["output"]
        .as_str()
        .unwrap()
        .to_owned()
}

pub(super) fn signed_archive() -> (NodePackageManifest, Vec<u8>) {
    let manifest = serde_json::from_slice(include_bytes!(
        "../../../../../packages/plugin-sdk/examples/reference-send-preprocess/manifest.json"
    ))
    .unwrap();
    let path = std::env::var_os("SWB_TEST_SEND_PREPROCESS_ARCHIVE")
        .expect("Set SWB_TEST_SEND_PREPROCESS_ARCHIVE to the signed reference ZIP");
    (manifest, fs::read(PathBuf::from(path)).unwrap())
}

async fn use_staged_files(market: &Market, selection: &NodeMarketInstallParams, profile: &Path) {
    let staging = tempfile::tempdir().unwrap();
    let signed = staging.path().join("signed");
    let inputs = staging.path().join("archives");
    let outputs = staging.path().join("output");
    for directory in [&signed, &inputs, &outputs] {
        fs::create_dir(directory).unwrap();
    }
    market.configure(&signed);
    let archive_file = format!("{}.zip", selection.archive_sha256);
    let archive_url_path = format!("/packages/{archive_file}");
    {
        let mut routes = market.responses.routes.lock().unwrap();
        for name in ["catalog.json", "catalog.sig"] {
            let path = format!("/{name}");
            fs::write(signed.join(name), &routes.remove(&path).unwrap().bytes).unwrap();
        }
        fs::write(
            inputs.join(&archive_file),
            &routes.remove(&archive_url_path).unwrap().bytes,
        )
        .unwrap();
        assert!(routes.is_empty());
    }

    let tool = std::env::var_os("SWB_TEST_MARKET_STAGE_TOOL")
        .expect("Set SWB_TEST_MARKET_STAGE_TOOL to the built stage_market_release executable");
    let staged = timeout(
        Duration::from_secs(15),
        Command::new(tool)
            .args([&signed, &inputs, &outputs])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(
        staged.status.success(),
        "{}",
        String::from_utf8_lossy(&staged.stderr)
    );
    let result: Value = serde_json::from_slice(&staged.stdout).unwrap();
    assert_eq!(
        result["receipt"]["catalogSha256"],
        selection.catalog_digest.as_str()
    );
    assert_eq!(
        result["receipt"]["archives"][0]["sha256"],
        selection.archive_sha256.as_str()
    );
    let candidate = Path::new(result["directory"].as_str().unwrap());
    fs::copy(
        candidate.join("marketplace-v1.json"),
        profile.join("marketplace-v1.json"),
    )
    .unwrap();
    let public = candidate.join("public");
    let mut routes = market.responses.routes.lock().unwrap();
    for path in ["/catalog.json", "/catalog.sig", &archive_url_path] {
        let bytes = fs::read(public.join(&path[1..])).unwrap();
        routes.insert(
            path.to_owned(),
            Reply {
                bytes,
                stall: false,
            },
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "Requires OpenSSL 3, the market stager, signed reference ZIP and fixed Node resources"]
async fn market_https_installs_preprocessing_and_delivers_authenticated_serial_bytes() {
    let runtime_root = PathBuf::from(std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap());
    let runtime = verify_node_runtime(
        &runtime_root,
        &NodeRuntimeLimits::default(),
        &AtomicBool::new(false),
    )
    .unwrap();
    let mut peer = Command::new(runtime.executable())
        .args(["--input-type=module", "-e", RECEIVER])
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut output_reader = BufReader::new(peer.stdout.take().unwrap());
    let mut public = String::new();
    timeout(Duration::from_secs(8), output_reader.read_line(&mut public))
        .await
        .unwrap()
        .unwrap();
    let public = public.trim();
    assert!(!public.is_empty());

    let (market, tls) = Market::start().await;
    let temp = tempfile::tempdir().unwrap();
    let profile = temp.path().canonicalize().unwrap();
    let (manifest, archive) = signed_archive();
    let selection = market.publish_archive(1, &manifest, archive, false);
    use_staged_files(&market, &selection, &profile).await;
    let mut server = HostServer::bind(&profile).await.unwrap();
    let host = Host::with_verified_node_runtime(
        server.store(),
        server.auth(),
        Arc::new(SystemClock::new().unwrap()),
        DeviceService::virtual_opener(),
        runtime,
    )
    .await
    .unwrap();
    host.initialize_market_tls(tls).unwrap();
    let (stop, stopped) = oneshot::channel();
    let serving = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });

    let client = HostClient::connect(ConnectOptions::new(
        profile.clone(),
        id("preprocess-client"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let mut options = ConnectOptions::new(
        profile.clone(),
        id("preprocess-operator"),
        ClientKind::Desktop,
    );
    options.user_control_credential = Some(read_user_control_credential(&profile).unwrap());
    let operator = HostClient::connect(options).await.unwrap();
    let host_target = target(&operator, None);

    let reply = operator
        .request(RpcRequest::Query(query(
            &operator,
            host_target.clone(),
            SEARCH,
            json!({"text":"send preprocessing"}),
        )))
        .await
        .unwrap();
    let RpcResult::Query(QueryResult::NodeMarketSearch(page)) = checked(reply) else {
        panic!("Expected market search page")
    };
    assert_eq!(page.catalog_digest, selection.catalog_digest);
    assert_eq!(page.packages[0].id, selection.package_id);
    assert_eq!(
        page.packages[0].releases[0].archive_sha256,
        selection.archive_sha256
    );
    let key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    succeed(
        &operator,
        invoke(
            &operator,
            host_target.clone(),
            "node.sources.approveKey",
            json!({"source":SOURCE,"keyId":KEY_ID,"publicKey":key,"publicKeySha256":digest(&key)}),
            Some(0.into()),
        ),
    )
    .await;
    let install = succeed(&operator, installation(&operator, &selection, 0.into())).await;
    assert_eq!(install.action_id.as_str(), INSTALL);
    let Some(ActionResult::NodePackageInstalled(installed)) = install.result else {
        panic!("Expected exact installation receipt")
    };
    assert_eq!(installed.package.archive_sha256, selection.archive_sha256);
    assert!(!installed.package.enabled && !installed.package.execution_approved);
    assert_eq!(market.downloads(), 1);
    let identity = json!({"id":manifest.id,"archiveSha256":selection.archive_sha256});
    let trust = succeed(
        &operator,
        invoke(
            &operator,
            host_target.clone(),
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            Some(installed.revision),
        ),
    )
    .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = trust.result else {
        panic!("Expected explicit execution trust")
    };
    grant(&operator, &client, &host_target, &["plugins.manage"]).await;
    let mut enabled = identity;
    enabled["enabled"] = json!(true);
    succeed(
        &client,
        invoke(
            &client,
            host_target.clone(),
            "node.packages.setEnabled",
            enabled,
            Some(trusted.revision),
        ),
    )
    .await;

    let device = Target {
        id: id("virtual:echo"),
        kind: ResourceKind::try_from("device").unwrap(),
        ..host_target
    };
    grant(&operator, &client, &device, &["device.modify"]).await;
    let opened = succeed(
        &client,
        invoke(
            &client,
            device.clone(),
            "device.open",
            json!({"configuration":SerialConfiguration::default()}),
            None,
        ),
    )
    .await;
    let Some(ActionResult::Opened(opened)) = opened.result else {
        panic!("Expected Virtual Echo")
    };
    let session = Target {
        id: opened.session_id.clone(),
        kind: ResourceKind::try_from("session").unwrap(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    };
    let input = json!({"payload":PAYLOAD});
    let denied = transform(&client, &session, COMPRESS, input.clone()).await;
    assert!(
        matches!(&denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
        "{denied:?}"
    );
    grant(&operator, &client, &session, &["content.read"]).await;
    let compressed = output(transform(&client, &session, COMPRESS, input).await);
    assert_eq!(compressed, ZLIB);
    let invalid = transform(
        &client,
        &session,
        ENCRYPT,
        json!({"payload":compressed,"recipientPublicKey":"AAAA"}),
    )
    .await;
    assert!(matches!(invalid, RpcReply::Failure { .. }), "{invalid:?}");
    let raw = client.connect_raw().await.unwrap();
    let (tx, rx) = raw_io(&raw, &client, &session).await;
    assert!(tx.is_empty() && rx.is_empty());

    let encrypted = output(
        transform(
            &client,
            &session,
            ENCRYPT,
            json!({"payload":compressed,"recipientPublicKey":public}),
        )
        .await,
    );
    let transmit = json!({"bytesBase64":encrypted,"writeWaitMs":"1000"});
    let denied = client
        .request(RpcRequest::Invoke(invoke(
            &client,
            session.clone(),
            "session.tx",
            transmit.clone(),
            None,
        )))
        .await
        .unwrap();
    assert!(
        matches!(&denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
        "{denied:?}"
    );
    assert!(raw_io(&raw, &client, &session).await.0.is_empty());
    grant(&operator, &client, &session, &["device.modify"]).await;
    let sent = succeed(
        &client,
        invoke(&client, session.clone(), "session.tx", transmit, None),
    )
    .await;
    let Some(ActionResult::Tx(receipt)) = sent.result else {
        panic!("Expected one TX receipt")
    };
    assert_eq!(receipt.outcome, TxOutcome::Accepted);
    assert_eq!(receipt.bytes_base64.as_str(), encrypted);
    assert_eq!(Some(receipt.session_id.clone()), session.session_id);
    assert_eq!(Some(receipt.session_epoch), session.session_epoch);
    let expected = STANDARD.decode(&encrypted).unwrap();
    let echoed = timeout(Duration::from_secs(5), async {
        loop {
            let (tx, rx) = raw_io(&raw, &client, &session).await;
            if rx.len() >= expected.len() {
                assert_eq!(tx, vec![receipt.clone()]);
                assert_eq!(rx, expected);
                return rx;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let mut stdin = peer.stdin.take().unwrap();
    stdin.write_all(&echoed).await.unwrap();
    stdin.shutdown().await.unwrap();
    drop(stdin);
    let mut restored = String::new();
    timeout(
        Duration::from_secs(8),
        output_reader.read_line(&mut restored),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(restored.trim(), "0041ff");
    assert!(
        timeout(Duration::from_secs(8), peer.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    eprintln!(
        "market_preprocess package_sha256={} compressed_hex=789c6370fc0f0001840141 invalid_key_tx=0 query_only_tx=0 tx={} rx={} peer_restored={}",
        selection.archive_sha256,
        expected.len(),
        echoed.len(),
        restored.trim()
    );

    stop.send(()).unwrap();
    timeout(Duration::from_secs(8), serving)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}
