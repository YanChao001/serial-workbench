use super::*;
use serial_workbench_host::node_runtime::{NodeRuntimeLimits, verify_node_runtime};
use std::{path::PathBuf, sync::atomic::AtomicBool};

const FIELDS: &str = "swb.reference.fields";
const AUTOMATION: &str = "swb.builtin.automation";

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a verified fixed Node distribution"]
async fn bundled_polynomial_calibration_uses_exact_codes_and_reports_the_signed_revision() {
    let runtime = tokio::task::spawn_blocking(|| {
        let path = PathBuf::from(std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap());
        verify_node_runtime(
            &path,
            &NodeRuntimeLimits::default(),
            &AtomicBool::new(false),
        )
        .unwrap()
    })
    .await
    .unwrap();
    let host = Fixture::with_runtime(true, Some(runtime)).await;
    use futures_util::FutureExt;
    let result = std::panic::AssertUnwindSafe(check(&host))
        .catch_unwind()
        .await;
    host.finish().await;
    if let Err(failure) = result {
        std::panic::resume_unwind(failure);
    }
}

async fn active_archive(host: &Fixture, package: &str, descriptor: &str) -> Digest {
    let descriptor: Value = serde_json::from_str(descriptor).unwrap();
    let digest = Digest::try_from(descriptor["archiveSha256"].as_str().unwrap()).unwrap();
    tokio::time::timeout(Duration::from_secs(30), async {
        loop {
            let query = host.query(
                &host.control,
                "node.packages.runtime",
                host.host(),
                json!({"id":package}),
            );
            let RpcResult::Query(QueryResult::NodePackageRuntime(runtime)) = success(
                host.control
                    .request(RpcRequest::Query(query))
                    .await
                    .unwrap(),
            ) else {
                panic!("Expected signed calibration package runtime");
            };
            assert_ne!(
                runtime.phase,
                NodePackageRuntimePhase::Failed,
                "{runtime:?}"
            );
            if runtime.phase == NodePackageRuntimePhase::Active {
                assert_eq!(runtime.archive_sha256.as_ref(), Some(&digest));
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("Bundled calibration runtime must become active");
    digest
}

async fn check(host: &Fixture) {
    let automation = active_archive(
        host,
        AUTOMATION,
        include_str!("../../resources/node-packages/automation.json"),
    )
    .await;
    let fields = active_archive(
        host,
        FIELDS,
        include_str!("../../resources/node-packages/protocol-fields.json"),
    )
    .await;
    let session = host.open().await;
    let definition = json!({
        "version":"1","byteLength":2,
        "fields":[{
            "kind":"bits","id":"voltage","byteOffset":0,"width":2,"order":"little",
            "bitOffset":4,"bitLength":4,"signed":true,"unit":"V",
            "calibration":{"kind":"polynomial","revision":"probe-3","coefficients":["1","0","0.25"],
                "rawRange":{"min":"-4","max":"0"}}
        }]
    })
    .to_string();
    let raw = host.user.connect_raw().await.unwrap();
    for (action, input, expected) in [
        (
            "swb.reference.fields.encode",
            json!({"definition":definition,"values":{"voltage":"2"}}),
            json!({"status":"encoded","bytesBase64":"4AA="}),
        ),
        (
            "swb.reference.fields.decode",
            json!({"definition":definition,"bytesBase64":"4AA="}),
            json!({"status":"decoded","readings":[{
                "id":"voltage","kind":"bits","unit":"V","bytes":{"start":0,"end":2},
                "bits":{"start":4,"end":8},"rawHex":"E000","rawValue":"-2","value":"2",
                "calibration":{"kind":"polynomial","revision":"probe-3","status":"applied"}
            }]}),
        ),
        (
            "swb.reference.fields.decode",
            json!({"definition":definition,"bytesBase64":"IAA="}),
            json!({"status":"decoded","readings":[{
                "id":"voltage","kind":"bits","unit":"V","bytes":{"start":0,"end":2},
                "bits":{"start":4,"end":8},"rawHex":"2000","rawValue":"2","value":"",
                "calibration":{"kind":"polynomial","revision":"probe-3","status":"unmapped"}
            }]}),
        ),
    ] {
        let mut call = host.call(&host.user, action, session.clone(), input);
        call.execution_mode = Some(ExecutionMode::Independent);
        let RpcResult::Operation(accepted) =
            success(host.user.request(RpcRequest::Invoke(call)).await.unwrap())
        else {
            panic!("Expected accepted calibration action");
        };
        let operation = host.wait(&accepted.operation, false).await;
        assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
        assert!(operation.dependencies.as_ref().is_some_and(|dependencies| {
            dependencies
                .iter()
                .any(|item| item.id.as_str() == FIELDS && item.digest == fields)
        }));
        let Some(ActionResult::Reference(reference)) = operation.result else {
            panic!("Expected calibration result file");
        };
        let query = host.query(
            &host.user,
            "file.read",
            host.reference_target(&reference.result_ref),
            json!({"fileRef":reference.result_ref,"offset":"0","maxBytes":"65536"}),
        );
        let RpcResult::Query(QueryResult::FileRead(file)) =
            success(raw.request(RpcRequest::Query(query)).await.unwrap())
        else {
            panic!("Expected signed calibration output");
        };
        let json: Value =
            serde_json::from_slice(&STANDARD.decode(file.bytes_base64.as_str()).unwrap()).unwrap();
        assert_eq!(json, expected);
    }
    eprintln!(
        "polynomial_calibration fields={fields} automation={automation} revision=probe-3 raw=-2 value=2 unmapped_raw=2"
    );
    raw.close().await.unwrap();
}
