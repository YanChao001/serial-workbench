//! 签名市场标定包由正常 Host 动作入口执行。
use super::*;

const PACKAGE: &str = "swb.market.calibration";
const ACTION: &str = "swb.market.calibration.interpolate";

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT and the independently signed calibration ZIP"]
async fn native_node_market_calibration_preserves_codes_revision_and_residuals() {
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    let supplied = std::env::var_os("SWB_TEST_SIGNED_MARKET_CALIBRATION")
        .expect("Set SWB_TEST_SIGNED_MARKET_CALIBRATION to the signed market ZIP");
    let archive = fixture.dir.path().join("signed-market-calibration.zip");
    std::fs::copy(supplied, &archive).unwrap();
    fixture.approve_test_source().await;
    let installation = fixture
        .install_archive(
            &archive,
            json!({"kind":"trusted","source":"test-source","keyId":"test-key"}),
        )
        .await;
    let Some(ActionResult::NodePackageInstalled(installation)) = installation.result else {
        panic!("Missing signed calibration installation receipt");
    };
    let package = installation.package;
    assert_eq!(package.id.as_str(), PACKAGE);
    assert!(package.source_verified && !package.enabled && !package.execution_approved);
    let caller = &fixture.client;
    let call = || {
        fixture.call(
            caller,
            &fixture.target,
            ACTION,
            json!({
                "revision":"probe-reference-3",
                "unit":"V",
                "points":[{"raw":"0","value":"0"},{"raw":"3","value":"1"}]
            }),
        )
    };
    assert!(matches!(
        caller.request(RpcRequest::Invoke(call())).await.unwrap(),
        RpcReply::Failure { .. }
    ));
    let mut identity = json!({"id":package.id,"archiveSha256":package.archive_sha256});
    let approved = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            installation.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(approved)) = approved.result else {
        panic!("Missing execution trust receipt");
    };
    identity["enabled"] = json!(true);
    let enabled = fixture
        .mutate(
            caller,
            "node.packages.setEnabled",
            identity,
            approved.revision.get(),
        )
        .await;
    assert_eq!(enabled.state, OperationState::Succeeded, "{enabled:?}");
    let accepted = fixture.invoke(caller, call()).await;
    let settled = fixture.wait(caller, &accepted.operation_id).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert!(settled.dependencies.as_ref().is_some_and(|dependencies| {
        dependencies
            .iter()
            .any(|item| item.id.as_str() == PACKAGE && item.digest == package.archive_sha256)
    }));
    let result = fixture.result(caller, &settled).await;
    assert_eq!(result["status"], "generated");
    assert_eq!(result["unit"], "V");
    assert_eq!(result["exact"], false);
    assert_eq!(
        result["calibration"],
        json!({
            "kind":"polynomial", "revision":"probe-reference-3",
            "coefficients":["0","0.333333333333333333"], "rawRange":{"min":"0","max":"3"}
        })
    );
    assert_eq!(
        result["points"][1],
        json!({
            "raw":"3", "reference":"1", "predicted":"0.999999999999999999", "residual":"-0.000000000000000001"
        })
    );
    eprintln!(
        "market_calibration_host package_sha256={} revision=probe-reference-3 result_preserves_raw_and_residual=true",
        package.archive_sha256
    );
    let _profile = fixture.finish().await;
}
