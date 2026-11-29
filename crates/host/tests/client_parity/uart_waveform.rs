//! 固定 Node 验证实际签发的离线波形分析包。
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use std::collections::BTreeMap;
use support::node_package::{archive, with_metadata};

const PACKAGE: &str = "swb.reference.uart-waveform";
const INSPECT: &str = "swb.reference.uart-waveform.inspect";
const DECODE: &str = "swb.reference.uart-waveform.decode";
const BUILTIN_INSPECT: &str = "swb.builtin.uart-waveform.inspect";
const BUILTIN_DECODE: &str = "swb.builtin.uart-waveform.decode";
const VCD: &str = r#"$timescale 100ns $end
$scope module instrument $end
$var wire 1 ! uart [0] $end
$var wire 1 ? uart [ 1 ] $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
1!
1?
$end
#3
0!
#13
1!
#33
0!
#53
1!
#63
0!
#73
1!
#83
0!
#103
1!
#115
0!
#247
1!
#251
"#;

async fn execute(fixture: &Fixture, action: &str, params: Value) -> Operation {
    let accepted = fixture
        .invoke(
            &fixture.client,
            fixture.call(&fixture.client, &fixture.target, action, params),
        )
        .await;
    fixture.wait(&fixture.client, &accepted.operation_id).await
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_uart_waveform_decodes_signed_vcd_and_csv() {
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    fixture.approve_test_source().await;
    let path = fixture.dir.path().join("uart-waveform.zip");
    if let Some(candidate) = std::env::var_os("SWB_TEST_SIGNED_UART_WAVEFORM") {
        std::fs::copy(candidate, &path).unwrap();
    } else {
        let module = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../.cache/plugin-sdk/examples/reference-uart-waveform/main.mjs");
        let payloads = BTreeMap::from([
            (
                "dist/main.mjs".into(),
                std::fs::read(module).expect("Compile the waveform fixture"),
            ),
            (
                "manifest.json".into(),
                include_bytes!(
                    "../../../../packages/plugin-sdk/examples/reference-uart-waveform/manifest.json"
                )
                .to_vec(),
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
        std::fs::write(&path, archive(&with_metadata(payloads, true))).unwrap();
    }
    let installed = fixture
        .install_archive(
            &path,
            json!({"kind":"trusted","source":"test-source","keyId":"test-key"}),
        )
        .await;
    assert_eq!(installed.state, OperationState::Succeeded, "{installed:?}");
    let Some(ActionResult::NodePackageInstalled(package)) = installed.result else {
        panic!("Expected the signed UART package");
    };
    assert_eq!(package.package.id.as_str(), PACKAGE);
    assert!(
        package.package.source_verified
            && !package.package.enabled
            && !package.package.execution_approved
    );
    let identity = json!({"id":PACKAGE, "archiveSha256":package.package.archive_sha256});
    let trusted = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            package.revision.get(),
        )
        .await;
    assert_eq!(trusted.state, OperationState::Succeeded, "{trusted:?}");
    let Some(ActionResult::NodePackageChanged(trusted)) = trusted.result else {
        panic!("Expected explicit execution trust");
    };
    let mut activation = identity;
    activation["enabled"] = json!(true);
    let enabled = fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            activation,
            trusted.revision.get(),
        )
        .await;
    assert_eq!(enabled.state, OperationState::Succeeded, "{enabled:?}");

    check_waveforms(
        &fixture,
        INSPECT,
        DECODE,
        PACKAGE,
        &package.package.archive_sha256,
    )
    .await;
    let _profile = fixture.finish().await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_uart_waveform_uses_the_bundled_archive_on_first_start() {
    let fixture = Fixture::connected_with_bundled_packages(vec![
        "metadata.read".into(),
        "content.read".into(),
    ])
    .await;
    let descriptor: Value = serde_json::from_str(include_str!(
        "../../resources/node-packages/uart-waveform.json"
    ))
    .unwrap();
    let digest = Digest::try_from(descriptor["archiveSha256"].as_str().unwrap()).unwrap();
    timeout(Duration::from_secs(30), async {
        loop {
            let QueryResult::Catalog(page) = fixture
                .query(
                    &fixture.client,
                    &fixture.target,
                    "catalog.list",
                    json!({"pageSize":"100"}),
                )
                .await
            else {
                panic!("Expected the Host action catalog");
            };
            if [BUILTIN_INSPECT, BUILTIN_DECODE].iter().all(|action| {
                page.items
                    .iter()
                    .any(|item| item.action_id.as_str() == *action)
            }) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("Bundled UART waveform actions did not register after startup");
    check_waveforms(
        &fixture,
        BUILTIN_INSPECT,
        BUILTIN_DECODE,
        "swb.builtin.uart-waveform",
        &digest,
    )
    .await;
    check_source_authority(&fixture).await;
    let _profile = fixture.finish().await;
}

async fn check_source_authority(fixture: &Fixture) {
    let path = fixture.dir.path().join("selected-uart-capture.vcd");
    std::fs::write(&path, VCD).unwrap();
    let registered = fixture
        .invoke(
            &fixture.user,
            fixture.call(
                &fixture.user,
                &fixture.target,
                "file.register",
                json!({"path":path.to_str().unwrap(),"purpose":"read_file"}),
            ),
        )
        .await;
    let registered = fixture.wait(&fixture.user, &registered.operation_id).await;
    let Some(ActionResult::FileMetadata(file)) = registered.result else {
        panic!("Expected registered waveform source");
    };
    let source = file.file_ref;
    let target = Target {
        host_id: source.host_id.clone(),
        id: source.id.clone(),
        kind: source.kind.clone(),
        session_id: None,
        session_epoch: None,
    };
    let client = &fixture.client;
    let capture = STANDARD.encode(VCD);
    let params = json!({"format":"vcd","captureBase64":capture,"sourceRef":source});
    let mut changed = params.clone();
    changed["captureBase64"] = json!(STANDARD.encode(VCD.replace("100ns", "100ps")));
    let wrong = client
        .request(RpcRequest::Invoke(fixture.call(
            client,
            &target,
            BUILTIN_INSPECT,
            changed,
        )))
        .await
        .unwrap();
    assert_error(wrong, "REVISION_CONFLICT");
    let wrong_target = client
        .request(RpcRequest::Invoke(fixture.call(
            client,
            &fixture.target,
            BUILTIN_INSPECT,
            params.clone(),
        )))
        .await
        .unwrap();
    assert!(
        matches!(wrong_target, RpcReply::Failure { .. }),
        "{wrong_target:?}"
    );
    let call = fixture.call(client, &target, BUILTIN_INSPECT, params);
    let accepted = fixture.invoke(client, call.clone()).await;
    let report = fixture.wait(client, &accepted.operation_id).await;
    assert_eq!(report.state, OperationState::Succeeded, "{report:?}");
    assert_eq!(report.target, target);
    let raw = client.connect_raw().await.unwrap();
    assert_eq!(
        fixture.result_on_raw(client, &raw, &report).await["channels"],
        json!(["instrument.uart[0]", "instrument.uart[1]"])
    );
    let replay = fixture.invoke(client, call).await;
    assert_eq!(replay.operation_id, report.operation_id);
    let stored: String = rusqlite::Connection::open_with_flags(
        fixture.dir.path().join("host-v0/state.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap()
    .query_row(
        "SELECT input_json FROM operations WHERE operation_id=?1",
        [report.operation_id.as_str()],
        |row| row.get(0),
    )
    .unwrap();
    let stored: Value = serde_json::from_str(&stored).unwrap();
    assert_eq!(stored["params"]["sourceRef"], json!(source));
    assert!(stored["params"].get("captureBase64").is_none());

    let revoked = fixture
        .invoke(
            &fixture.user,
            fixture.call(
                &fixture.user,
                &fixture.target,
                "auth.revoke",
                json!({"actorId":client.attachment().actor_id,"permissions":["content.read"],"targets":[target]}),
            ),
        )
        .await;
    let revoked = fixture.wait(&fixture.user, &revoked.operation_id).await;
    assert_eq!(revoked.state, OperationState::Succeeded, "{revoked:?}");
    let Some(ActionResult::Reference(result)) = &report.result else {
        panic!("Expected protected waveform report");
    };
    let reference = &result.result_ref;
    let result_target = Target {
        host_id: reference.host_id.clone(),
        id: reference.id.clone(),
        kind: reference.kind.clone(),
        session_id: None,
        session_epoch: None,
    };
    let read = raw
        .request(RpcRequest::Query(fixture.query_call(
            client,
            &result_target,
            "file.read",
            json!({"fileRef":reference,"offset":"0","maxBytes":"65536"}),
        )))
        .await
        .unwrap();
    assert_error(read, "PERMISSION_DENIED");
    let observed = client
        .request(RpcRequest::Query(fixture.query_call(
            client,
            &fixture.target,
            "operation.get",
            json!({"operationId":report.operation_id}),
        )))
        .await
        .unwrap();
    assert_error(observed, "PERMISSION_DENIED");
    println!(
        "uart_source indexed_channels=true exact_source=true input_body_ephemeral=true replay_same=true revoked_raw_and_receipt_denied=true"
    );
}

fn assert_error(reply: RpcReply, expected: &str) {
    assert!(
        matches!(&reply, RpcReply::Failure { error, .. } if error.code == expected),
        "{reply:?}"
    );
}

async fn check_waveforms(
    fixture: &Fixture,
    inspect: &str,
    decode: &str,
    package: &str,
    digest: &Digest,
) {
    let capture = STANDARD.encode(VCD);
    let metadata = execute(
        fixture,
        inspect,
        json!({"format":"vcd","captureBase64":capture}),
    )
    .await;
    assert_eq!(metadata.state, OperationState::Succeeded, "{metadata:?}");
    assert!(
        metadata
            .dependencies
            .as_ref()
            .is_some_and(
                |dependencies| dependencies
                    .iter()
                    .any(|dependency| dependency.id.as_str() == package
                        && &dependency.digest == digest)
            ),
        "{metadata:?}"
    );
    let metadata = fixture.result(&fixture.client, &metadata).await;
    assert_eq!(
        metadata["channels"],
        json!(["instrument.uart[0]", "instrument.uart[1]"])
    );
    assert_eq!(metadata["tickFs"], "100000000");
    let vcd = execute(
        fixture,
        decode,
        json!({
            "format":"vcd","captureBase64":capture,"rx":"instrument.uart[0]","tx":"instrument.uart[1]",
            "uart":{"baud":"1000000","dataBits":8,"parity":"even","stopBits":"1","inverted":false}
        }),
    )
    .await;
    assert_eq!(vcd.state, OperationState::Succeeded, "{vcd:?}");
    let decoded = fixture.result(&fixture.client, &vcd).await;
    let frames = decoded["rx"]["events"].as_array().unwrap();
    assert_eq!(frames.len(), 2);
    assert_eq!(frames[0]["value"], 83);
    assert_eq!(frames[0]["errors"], json!([]));
    assert_eq!(frames[0]["bits"][0], json!({"tick":"8","level":"0"}));
    assert_eq!(frames[0]["bits"][10], json!({"tick":"108","level":"1"}));
    assert_eq!(
        frames[1],
        json!({
            "kind":"break","startTick":"115","endTick":"247","startObserved":true,"endObserved":true
        })
    );
    assert_eq!(decoded["tx"]["events"], json!([]));

    let origin = 9_007_199_254_740_997u64;
    let bits = "0110010101";
    let levels = std::iter::once('1')
        .chain(bits.chars().flat_map(|bit| std::iter::repeat_n(bit, 16)))
        .chain(std::iter::repeat_n('1', 3));
    let mut csv = String::from("Sample Number,RX,TX\n");
    for (index, level) in levels.enumerate() {
        use std::fmt::Write as _;
        writeln!(&mut csv, "{},{level},1", origin + index as u64).unwrap();
    }
    let csv = execute(fixture, decode, json!({
        "format":"csv","captureBase64":STANDARD.encode(csv),"sampleRateHz":"1843200","rx":"RX","tx":"TX",
        "uart":{"baud":"115200","dataBits":8,"parity":"none","stopBits":"1","inverted":false}
    })).await;
    assert_eq!(csv.state, OperationState::Succeeded, "{csv:?}");
    let decoded = fixture.result(&fixture.client, &csv).await;
    assert_eq!(decoded["clock"]["sampleRateHz"], "1843200");
    assert_eq!(decoded["rx"]["events"][0]["startTick"], "9007199254740998");
    assert_eq!(decoded["rx"]["events"][0]["endTick"], "9007199254741158");
    assert_eq!(decoded["rx"]["events"][0]["value"], 83);
    let malformed = execute(fixture, inspect, json!({
        "format":"csv","sampleRateHz":"1843200","captureBase64":STANDARD.encode("Sample,RX\n2,1\n1,0\n"),
    })).await;
    assert_eq!(malformed.state, OperationState::Failed, "{malformed:?}");
    assert!(malformed.result.is_none() && malformed.error.is_some());

    eprintln!(
        "uart_waveform signed_archive={} vcd_decoded=53 parity=valid break=115..247 csv_decoded=53 csv_source=9007199254740998..9007199254741158 invalid_capture=rejected",
        digest
    );
}
