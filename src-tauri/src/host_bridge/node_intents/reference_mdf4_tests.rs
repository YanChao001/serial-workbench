use super::*;
use serde_json::json;
use tokio::time::timeout;

const PACKAGE: &str = "swb.pro.mdf4";
const ACTION: &str = "swb.pro.mdf4.exportMdf4";
const MCP_TOOL: &str = "swb_swb_x2E_pro_x2E_mdf4_x2E_exportMdf4";
const MCP_READ: &str = "swb_file_x2E_read";

#[tokio::test]
#[ignore = "requires a prepared runtime, a signed MDF4 package, and same-source MCP"]
async fn native_mdf4_saved_bytes_match_the_signed_mcp_export() {
    let package = signed_reference("SWB_TEST_SIGNED_MDF4_RECEIPT");
    let digest = package.archive_sha256.clone();
    with_embedded_host(async move |profile| {
        let bridge = DesktopHostBridge::new(profile.to_owned());
        let desktop = bridge.attach("main").await.unwrap();
        let business = &desktop.attachment;
        install_signed_reference(&bridge, &desktop, package, PACKAGE).await;

        let opened = bridge
            .connect_device_intent(
                "main",
                desktop.generation,
                Id::try_from("virtual:echo").unwrap(),
                OpenParams {
                    transport_params: None,
                    configuration: SerialConfiguration::default(),
                    binding: None,
                },
            )
            .await
            .unwrap();
        let session = Target {
            host_id: business.host_id.clone(),
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id),
            session_epoch: Some(opened.session_epoch),
        };
        let snapshot = json!({
            "startTimeNs": "1700000012345678901",
            "channels": [
                {"name":"primary_voltage","type":"float64","unit":"V"},
                {"name":"byte_start","type":"uint64"},
                {"name":"raw_count","type":"int64"}
            ],
            "samples": [
                {"elapsedNs":"0","values":["-1.25","9007199254740993","-9223372036854775808"]},
                {"elapsedNs":"33333333","values":[null,"9007199254740995","-7"]},
                {"elapsedNs":"900000007","values":["3.5","18446744073709551615","9223372036854775807"]}
            ]
        });
        let identity = HostClient::connect(ConnectOptions::new(
            profile.to_path_buf(),
            Id::try_from("serial-workbench-mcp").unwrap(),
            ClientKind::Mcp,
        ))
        .await
        .unwrap();
        let request = host_query(identity.attachment(), ACTION, snapshot.clone());
        let denied = identity
            .request(RpcRequest::Invoke(Call {
                protocol_version: request.protocol_version,
                host_id: request.host_id,
                instance_epoch: request.instance_epoch,
                actor_id: request.actor_id,
                request_id: request.request_id,
                request_context: identity.attachment().request_context.clone(),
                action_id: request.action_id,
                target: session.clone(),
                params: request.params,
                reveal_target: request.reveal_target,
                expected_revision: None,
                lease_id: None,
                execution_mode: Some(ExecutionMode::Independent),
                workspace_startup: None,
            }))
            .await
            .unwrap();
        assert_error(denied, "PERMISSION_DENIED");

        let accepted = invoke(
            &bridge,
            business,
            &session,
            ACTION,
            snapshot.clone(),
            ExecutionMode::Independent,
        )
        .await;
        let desktop_result = wait(&bridge, business, accepted).await;
        assert_mdf4_package(&desktop_result, &digest);
        let path = profile.join("desk-chart.mf4");
        let cancelled = crate::file_commands::save_chart_artifact(
            &bridge,
            "main",
            desktop.generation,
            desktop_result.operation_id.clone(),
            |_| std::future::ready(Ok(None)),
        )
        .await
        .unwrap();
        assert!(!cancelled);
        assert!(!path.exists());

        assert!(
            crate::file_commands::save_chart_artifact(
                &bridge,
                "main",
                desktop.generation,
                desktop_result.operation_id.clone(),
                |_| std::future::ready(Ok(Some(path.clone()))),
            )
            .await
            .unwrap()
        );
        let saved = std::fs::read(path).unwrap();
        assert!(saved.starts_with(b"MDF     4.10    "));
        assert_eq!(&saved[64..68], b"##HD");

        invoke_control(
            &bridge,
            "main",
            desktop.generation,
            "auth.authorize",
            json!({
                "clientId": identity.attachment().client_id,
                "permissions": ["content.read"],
                "targets": [session],
            }),
        )
        .await
        .unwrap();
        let mcp_client = identity.attachment().client_id.clone();
        let mcp_actor = identity.attachment().actor_id.clone();
        identity.close().await.unwrap();
        let sdk = start_reference_mcp(profile).await;
        let reply = timeout(
            Duration::from_secs(10),
            parity_clients::tool_reply(sdk.peer(), MCP_TOOL, &session, snapshot.clone()),
        )
        .await
        .expect("MCP MDF4 admission timed out")
        .unwrap();
        let accepted: Operation =
            serde_json::from_value(parity_clients::structured(reply)).unwrap();
        let result = wait(&bridge, business, accepted).await;
        assert_ne!(desktop_result.operation_id, result.operation_id);
        assert_mdf4_package(&result, &digest);
        let Some(ActionResult::Reference(output)) = result.result else {
            panic!("MDF4 operation is missing its file reference");
        };
        let target = resource_target(&output.result_ref);
        let reply = timeout(
            Duration::from_secs(10),
            parity_clients::tool_reply(
                sdk.peer(),
                MCP_READ,
                &target,
                json!({"fileRef":output.result_ref,"offset":"0","maxBytes":"65536"}),
            ),
        )
        .await
        .expect("MCP MDF4 file read timed out")
        .unwrap();
        let file: FileReadResult =
            serde_json::from_value(parity_clients::structured(reply)).unwrap();
        assert!(file.at_end);
        assert_eq!(file.file_ref, output.result_ref);
        assert_eq!(file.offset.get(), 0);
        assert_eq!(file.total_bytes.get(), saved.len() as u64);
        let mcp_bytes = STANDARD.decode(file.bytes_base64.as_str()).unwrap();
        assert_eq!(saved, mcp_bytes);

        let capture_path = profile.join("mdf4-source.swbcap");
        let (capture, live, capture_authority) =
            start_reference_capture(&bridge, &desktop, &session, &capture_path).await;
        tx(&bridge, business, &session, &[0, 3, 0, 10, 0, 255]).await;
        wait_reference_rx_end(&bridge, business, &session, 6).await;
        let stop = invoke(
            &bridge,
            business,
            &resource_target(&live),
            "capture.stop",
            json!({"captureRef":live}),
            ExecutionMode::Interactive,
        )
        .await;
        wait(&bridge, business, stop).await;
        let finalized = wait(&bridge, business, capture).await;
        let Some(ActionResult::CaptureStatus(status)) = finalized.result else {
            panic!("Missing sealed MDF4 source");
        };
        assert_eq!(status.summary.state, CaptureState::Complete);
        let source = status.capture_ref;
        let replay_request = invoke(
            &bridge,
            business,
            &resource_target(&source),
            "replay.open",
            json!({"captureRef":source,"mode":"fastest"}),
            ExecutionMode::Interactive,
        )
        .await;
        let replay_open = wait(&bridge, business, replay_request).await;
        let Some(ActionResult::Opened(replayed)) = replay_open.result else {
            panic!("Missing replay session for MDF4");
        };
        let replay = Target {
            id: replayed.session_id.clone(),
            session_id: Some(replayed.session_id),
            session_epoch: Some(replayed.session_epoch),
            ..session
        };
        let accepted = invoke(
            &bridge,
            business,
            &replay,
            ACTION,
            snapshot.clone(),
            ExecutionMode::Independent,
        )
        .await;
        let replay_result = wait(&bridge, business, accepted).await;
        assert_mdf4_package(&replay_result, &digest);
        assert_eq!(replay_result.target, replay);
        let replay_path = profile.join("replay-chart.mf4");
        assert!(
            crate::file_commands::save_chart_artifact(
                &bridge,
                "main",
                desktop.generation,
                replay_result.operation_id.clone(),
                |_| std::future::ready(Ok(Some(replay_path.clone()))),
            )
            .await
            .unwrap()
        );
        assert_eq!(std::fs::read(replay_path).unwrap(), saved);

        let call_tool = async |name: &str, target: &Target, payload| {
            timeout(
                Duration::from_secs(10),
                parity_clients::tool_reply(sdk.peer(), name, target, payload),
            )
            .await
            .expect("MCP replay request timed out")
            .unwrap()
        };
        assert_mcp_mdf4_denied(call_tool(MCP_TOOL, &replay, snapshot.clone()).await);
        invoke_control(
            &bridge,
            "main",
            desktop.generation,
            "auth.authorize",
            json!({
                "clientId": mcp_client,
                "permissions": ["metadata.read", "content.read"],
                "targets": [capture_authority],
            }),
        )
        .await
        .unwrap();
        let mcp_replay: Operation = serde_json::from_value(parity_clients::structured(
            call_tool(MCP_TOOL, &replay, snapshot).await,
        ))
        .unwrap();
        let mcp_replay = wait(&bridge, business, mcp_replay).await;
        assert_ne!(replay_result.operation_id, mcp_replay.operation_id);
        assert_mdf4_package(&mcp_replay, &digest);
        let Some(ActionResult::Reference(output)) = mcp_replay.result else {
            panic!("Missing MCP replay export");
        };
        let target = resource_target(&output.result_ref);
        let read_input = json!({"fileRef": output.result_ref, "offset":"0", "maxBytes":"65536"});
        let replay_file: FileReadResult = serde_json::from_value(parity_clients::structured(
            call_tool(MCP_READ, &target, read_input.clone()).await,
        ))
        .unwrap();
        assert!(replay_file.at_end);
        assert_eq!(replay_file.fingerprint, file.fingerprint);
        assert_eq!(STANDARD.decode(replay_file.bytes_base64.as_str()).unwrap(), saved);
        invoke_control(
            &bridge,
            "main",
            desktop.generation,
            "auth.revoke",
            json!({
                "actorId": mcp_actor,
                "permissions": ["content.read"],
                "targets": [capture_authority],
            }),
        )
        .await
        .unwrap();
        assert_mcp_mdf4_denied(call_tool(MCP_READ, &target, read_input).await);
        assert_mcp_mdf4_denied(
            call_tool(
                "swb_operation_x2E_get",
                &resource_target(&ObjectRef {
                    kind: ResourceKind::try_from("operation").unwrap(),
                    id: mcp_replay.operation_id.clone(),
                    host_id: business.host_id.clone(),
                    revision: None,
                }),
                json!({"operationId": mcp_replay.operation_id}),
            )
            .await,
        );

        let revoked_path = profile.join("revoked-chart.mf4");
        let revoked = crate::file_commands::save_chart_artifact(
            &bridge,
            "main",
            desktop.generation,
            replay_result.operation_id,
            |_| async {
                invoke_control(
                    &bridge,
                    "main",
                    desktop.generation,
                    "auth.revoke",
                    json!({
                        "actorId": business.actor_id,
                        "permissions": ["content.read"],
                        "targets": [capture_authority],
                    }),
                )
                .await
                .unwrap();
                Ok(Some(revoked_path.clone()))
            },
        )
        .await
        .unwrap_err();
        assert_eq!(revoked.code, "PERMISSION_DENIED");
        assert!(!revoked_path.exists());
        if let Some(output) = std::env::var_os("SWB_TEST_MDF4_RESULT") {
            std::fs::write(output, &saved).unwrap();
        }
        timeout(Duration::from_secs(12), sdk.cancel())
            .await
            .unwrap()
            .unwrap();
        eprintln!(
            "reference_mdf4 package={} unauthorized_denied=true cancelled_without_file=true distinct_operations=true byte_equal=true replay_byte_equal=true replay_permission_revoked=true picker_revoke_without_file=true bytes={} sha256={}",
            digest.as_str(),
            saved.len(),
            file.fingerprint.as_str(),
        );
    })
    .await;
}

fn assert_mcp_mdf4_denied(reply: rmcp::model::CallToolResult) {
    assert_eq!(reply.is_error, Some(true), "{reply:?}");
    let error: HostError = serde_json::from_str(&reply.content[0].as_text().unwrap().text).unwrap();
    assert_eq!(error.code, "PERMISSION_DENIED");
}

fn assert_mdf4_package(operation: &Operation, digest: &Digest) {
    assert_eq!(operation.action_id.as_str(), ACTION);
    assert_eq!(operation.state, OperationState::Succeeded);
    assert!(operation.dependencies.as_ref().is_some_and(|dependencies| {
        dependencies
            .iter()
            .any(|dependency| dependency.id.as_str() == PACKAGE && &dependency.digest == digest)
    }));
}
