//! 真实签名的公开 SDK 连接通过 Host 的设备、会话和 Raw 合同工作。
use super::*;
use ed25519_dalek::SigningKey;
use serial_workbench_client::read_user_control_credential;
use serial_workbench_host::{
    auth::{AuthService, AuthenticatedActor},
    clock::SystemClock,
    node_runtime::{NodeRuntimeLimits, verify_node_runtime},
};
use sha2::{Digest as _, Sha256};
use std::{
    collections::BTreeMap,
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    path::Path,
    sync::atomic::AtomicBool,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

use support::node_package::{archive, with_metadata};

#[path = "../../examples/support/package_toggle.rs"]
mod package_toggle;

#[path = "paired_pipe.rs"]
mod paired_pipe;

#[path = "ble_simulator.rs"]
mod ble_simulator;

#[path = "udp_interfaces.rs"]
mod udp_interfaces;

#[cfg(target_os = "linux")]
#[path = "ser2net.rs"]
mod ser2net;

const PACKAGE: &str = "reference.transport";
const PROVIDER: &str = "reference.transport.tcp";
const OWNER_EXIT_MARKER: &str = "transport-owner-exit.marker";
const WAIT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, PartialEq, Eq)]
enum TransportScenario {
    Normal,
    BleSimulator,
    Mqtt,
    PairedPipe,
    Server,
    Rfc2217,
    OwnerExit,
    MappedFaults,
    Messages,
    BundledUdp,
    BundledWebsocket,
    BundledRfc2217,
    #[cfg(target_os = "linux")]
    Ser2net,
}

const EXIT_DURING_WRITE: &str = r#"
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { register as registerTransport } from "./transport.mjs";

const marker = __SWB_TEST_OWNER_EXIT_MARKER__;

export const register = (context) => {
  if (existsSync(marker)) {
    if (readFileSync(marker, "utf8") === "recovered") return registerTransport(context);
    throw new Error("Fixture refuses recovery after forced owner exit");
  }
  return registerTransport({
    ...context,
    transports: {
      register(id, open) {
        context.transports.register(id, async (options) => {
          const connection = await open(options);
          return {
            ...connection,
            async write(input) {
              await connection.write(input);
              writeFileSync(marker, "", { flag: "wx" });
              process.exit(47);
            },
          };
        });
      },
    },
  });
};
"#;

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_owns_tcp_session_source_and_closes_peer() {
    signed_transport(TransportScenario::Normal).await;
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_listens_for_one_peer_per_generation() {
    signed_transport(TransportScenario::Server).await;
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_owner_exit_preserves_unknown_tx() {
    signed_transport(TransportScenario::OwnerExit).await;
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_preserves_mapped_tx_on_partial_and_unknown_writes() {
    signed_transport(TransportScenario::MappedFaults).await;
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_rfc2217_requires_confirmed_serial_settings() {
    signed_transport(TransportScenario::Rfc2217).await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_bundled_rfc2217_requires_confirmed_serial_settings() {
    signed_transport(TransportScenario::BundledRfc2217).await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_keeps_message_boundaries_in_raw_and_recording() {
    signed_transport(TransportScenario::Messages).await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_opens_bundled_udp_and_preserves_datagrams() {
    signed_transport(TransportScenario::BundledUdp).await;
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_opens_bundled_websocket_and_preserves_frames() {
    signed_transport(TransportScenario::BundledWebsocket).await;
}

#[tokio::test]
#[ignore = "Requires pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_dynamic_transport_ble_simulator() {
    signed_transport(TransportScenario::BleSimulator).await;
}

#[tokio::test]
#[ignore = "Requires the MQTT fixture, SWB_NODE_RUNTIME_TEST_ROOT and SWB_MQTT_URL"]
async fn mqtt_loopback_transport() {
    signed_transport(TransportScenario::Mqtt).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires dist-web, Chromium, pnpm plugin-sdk:fixture and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn paired_browser_opens_installed_pipe() {
    signed_transport(TransportScenario::PairedPipe).await;
}

async fn signed_transport(scenario: TransportScenario) {
    let rfc2217 = matches!(
        scenario,
        TransportScenario::Rfc2217 | TransportScenario::BundledRfc2217
    );
    let bundled_rfc2217 = (
        "swb.builtin.rfc2217",
        "swb.builtin.rfc2217.transport",
        "",
        Some(include_str!("../../resources/node-packages/rfc2217.json")),
    );
    let (package_id, provider_id, example, bundled_descriptor) = match scenario {
        TransportScenario::BundledUdp => (
            "swb.builtin.udp",
            "swb.builtin.udp.transport",
            "",
            Some(include_str!("../../resources/node-packages/udp.json")),
        ),
        TransportScenario::BundledWebsocket => (
            "swb.builtin.websocket",
            "swb.builtin.websocket.transport",
            "",
            Some(include_str!("../../resources/node-packages/websocket.json")),
        ),
        TransportScenario::BundledRfc2217 => bundled_rfc2217,
        #[cfg(target_os = "linux")]
        TransportScenario::Ser2net => bundled_rfc2217,
        TransportScenario::PairedPipe => (
            "reference.pipe",
            "reference.pipe.transport",
            "reference-pipe/main.mjs",
            None,
        ),
        TransportScenario::BleSimulator => (
            "swb.market.ble-simulator",
            "swb.market.ble-simulator.transport",
            "reference-ble-simulator/main.mjs",
            None,
        ),
        TransportScenario::Mqtt => (
            "swb.market.mqtt",
            "swb.market.mqtt.connect",
            "reference-mqtt/main.mjs",
            None,
        ),
        TransportScenario::Rfc2217 => (
            "reference.rfc2217",
            "reference.rfc2217.transport",
            "reference-rfc2217/main.js",
            None,
        ),
        _ => (PACKAGE, PROVIDER, "reference-transport/main.js", None),
    };
    let package_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let virtual_only = matches!(
        scenario,
        TransportScenario::BleSimulator | TransportScenario::PairedPipe | TransportScenario::Mqtt
    );
    let program = if bundled_descriptor.is_some() {
        None
    } else if scenario == TransportScenario::Messages {
        Some(include_bytes!("message_provider.mjs").to_vec())
    } else {
        Some(
            std::fs::read(
                package_root
                    .join(".cache/plugin-sdk/examples")
                    .join(example),
            )
            .expect("Compile the public SDK transport fixture"),
        )
    };
    let profile = support::Profile::isolated("host-node-transport-public-");
    let runtime = tokio::task::spawn_blocking(|| {
        let root = std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT")
            .expect("Set the verified fixed Node runtime root");
        verify_node_runtime(
            Path::new(&root),
            &NodeRuntimeLimits::default(),
            &AtomicBool::new(false),
        )
        .unwrap()
    })
    .await
    .unwrap();
    let path = profile.path().to_path_buf();
    if bundled_descriptor.is_some() {
        let provision = HostServer::bind(&path).await.unwrap();
        let config = serial_workbench_ipc::startup_config::resolve(Some(path.clone())).unwrap();
        Host::with_startup_config(provision.store(), provision.auth(), config.snapshot())
            .await
            .unwrap()
            .shutdown()
            .await
            .unwrap();
    }
    let mut server = HostServer::bind(&path).await.unwrap();
    let auth = server.auth();
    let credential = read_user_control_credential(&path).unwrap();
    let operator_id = id("transport-operator");
    let operator = auth
        .authenticate_user_control(&operator_id, &credential)
        .unwrap();
    let host = if virtual_only {
        let config = serial_workbench_ipc::startup_config::resolve(Some(path.clone())).unwrap();
        Host::with_bundled_virtual_devices(server.store(), auth.clone(), config.snapshot(), runtime)
            .await
    } else {
        Host::with_verified_node_runtime_native(
            server.store(),
            auth.clone(),
            Arc::new(SystemClock::new().unwrap()),
            runtime,
        )
        .await
    }
    .unwrap();
    let (stop, done) = oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = done.await;
            })
            .await
    });

    // 断言失败仍由外层等 Host 收回自有的 Node 和套接字。
    let checked = tokio::spawn(async move {
        let mut admin_options =
            ConnectOptions::new(path.clone(), operator_id.clone(), ClientKind::Desktop);
        admin_options.user_control_credential = Some(credential);
        let admin = HostClient::connect(admin_options).await.unwrap();
        let manager = HostClient::connect(ConnectOptions::new(
            path.clone(),
            id("transport-manager"),
            ClientKind::Cli,
        ))
        .await
        .unwrap();
        let (client_name, client_kind) = if matches!(
            scenario,
            TransportScenario::Messages | TransportScenario::MappedFaults
        ) {
            // The desktop action uses the same file-selection client with a non-control context.
            (operator_id, ClientKind::Desktop)
        } else {
            (id("transport-driver"), ClientKind::Cli)
        };
        let client =
            HostClient::connect(ConnectOptions::new(path.clone(), client_name, client_kind))
                .await
                .unwrap();
        let host_id = client.attachment().host_id.clone();
        let host_target = Target {
            host_id: host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            id: host_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        grant(
            &auth,
            &operator,
            &manager,
            &host_target,
            &["plugins.manage", "content.read", "metadata.read"],
        );
        let mut enabled = if let Some(program) = program {
            Some(
                install_signed_provider(
                    &admin,
                    &manager,
                    &host_target,
                    &path,
                    program,
                    scenario,
                    package_id,
                )
                .await,
            )
        } else {
            None
        };
        let runtime_status = active_runtime(&manager, &host_target, package_id).await;
        let archive = runtime_status
            .archive_sha256
            .expect("Signed runtime archive");
        if let Some(enabled) = &enabled {
            assert_eq!(archive, enabled.package.archive_sha256);
        }
        grant(&auth, &operator, &client, &host_target, &["metadata.read"]);
        let device = discover_provider(&client, &host_target, package_id, provider_id).await;
        if let Some(descriptor) = bundled_descriptor {
            let descriptor: Value = serde_json::from_str(descriptor).unwrap();
            assert_eq!(
                archive.as_str(),
                descriptor["archiveSha256"].as_str().unwrap()
            );
            match scenario {
                TransportScenario::BundledUdp => {
                    check_bundled_udp(&client, &auth, &operator, &host_target, &device).await;
                    return;
                }
                TransportScenario::BundledWebsocket => {
                    check_bundled_websocket(&client, &auth, &operator, &host_target, &device).await;
                    check_bundled_websocket_tls(
                        &admin,
                        &client,
                        &auth,
                        &operator,
                        &host_target,
                        &device,
                        &path,
                    )
                    .await;
                    return;
                }
                #[cfg(target_os = "linux")]
                TransportScenario::Ser2net => {
                    ser2net::check(&client, &auth, &operator, &host_target, &device).await;
                    return;
                }
                TransportScenario::BundledRfc2217 => {}
                _ => unreachable!("Expected a bundled transport"),
            }
        }
        if scenario == TransportScenario::PairedPipe {
            paired_pipe::check(&admin, &host_target, &device, package_root).await;
            return;
        }
        if scenario == TransportScenario::BleSimulator {
            ble_simulator::check(&client, &auth, &operator, &host_target, &device).await;
            return;
        }
        let uninstall = |revision| {
            let mut request = call(
                &manager,
                "node.packages.uninstall",
                &host_target,
                json!({"id":package_id,"archiveSha256":archive}),
            );
            request.expected_revision = Some(revision);
            request
        };
        let reinstall = async |before: NodePackageListResult| {
            // Only this isolated test profile may stop other packages to release the shared runtime.
            let mut revision = before.revision;
            for package in before.packages.iter().filter(|p| p.enabled) {
                let params = NodePackageSetEnabledParams {
                    id: package.id.clone(),
                    archive_sha256: package.archive_sha256.clone(),
                    enabled: false,
                };
                revision = package_toggle::set_enabled(
                    &params,
                    revision,
                    || async {
                        let mut stop = call(
                            &manager,
                            "node.packages.setEnabled",
                            &host_target,
                            json!(params),
                        );
                        stop.expected_revision = Some(revision);
                        let admitted =
                            success(manager.request(RpcRequest::Invoke(stop)).await.unwrap());
                        wait_for_terminal(&manager, &host_target, admitted).await
                    },
                    || async { package_list(&manager, &host_target).await.revision },
                )
                .await;
            }
            let removed = completed(&manager, &host_target, uninstall(revision)).await;
            let Some(ActionResult::NodePackageUninstalled(removed)) = removed.result else {
                panic!("Expected transport uninstall receipt");
            };
            assert_eq!(removed.archive_sha256, archive);
            if scenario == TransportScenario::OwnerExit {
                std::fs::write(path.join(OWNER_EXIT_MARKER), "recovered").unwrap();
            }
            let restored = install_archive(
                &admin,
                &manager,
                &host_target,
                &path.join("signed-reference-transport.zip"),
                package_id,
            )
            .await;
            assert_eq!(restored.package.archive_sha256, archive);
            let active = active_runtime(&manager, &host_target, package_id).await;
            assert_eq!(active.archive_sha256.as_ref(), Some(&archive));
            let restored_device =
                discover_provider(&client, &host_target, package_id, provider_id).await;
            assert_eq!(restored_device.id, device.id);
            (restored_device, restored)
        };
        if scenario == TransportScenario::Mqtt {
            let installed = enabled.expect("MQTT reference package requires trusted installation");
            assert!(installed.package.source_verified && installed.package.execution_approved);
            let session =
                check_mqtt(&admin, &client, &auth, &operator, &host_target, &device).await;
            let current = if std::env::var("SWB_MQTT_URL")
                .unwrap()
                .starts_with("mqtts://")
            {
                let revoked = package_change(
                    &admin,
                    &host_target,
                    "node.packages.revokeExecutionTrust",
                    json!({"id":package_id, "archiveSha256":archive}),
                    installed.revision,
                )
                .await;
                assert!(!revoked.package.execution_approved && !revoked.package.enabled);
                assert_stale_tx(&client, &session).await;
                assert_provider_removed(&client, &host_target, &device).await;
                let before = package_list(&manager, &host_target).await;
                let admitted = success(
                    manager
                        .request(RpcRequest::Invoke(uninstall(revoked.revision)))
                        .await
                        .unwrap(),
                );
                let busy = wait_for_terminal(&manager, &host_target, admitted).await;
                assert_eq!(busy.state, OperationState::Failed, "{busy:?}");
                assert!(
                    busy.error
                        .as_ref()
                        .is_some_and(|error| error.code == "HOST_BUSY" && error.retryable),
                    "{busy:?}"
                );
                assert_eq!(package_list(&manager, &host_target).await, before);
                assert_eq!(before.revision, revoked.revision);
                // Reinstall stops all providers to release the shared runtime. Restore only
                // the exact TCP archive previously used by this isolated bridge fixture.
                let tcp = before
                    .packages
                    .iter()
                    .find(|package| package.enabled && package.id.as_str() == "swb.builtin.tcp")
                    .map(|package| package.archive_sha256.clone());
                let (restored_device, restored) = reinstall(before).await;
                if mqtt_tagged() {
                    let digest = tcp.expect("First bridge must have an enabled TCP provider");
                    let enabled = package_change(
                        &manager,
                        &host_target,
                        "node.packages.setEnabled",
                        json!({"id":"swb.builtin.tcp","archiveSha256":digest,"enabled":true}),
                        restored.revision,
                    )
                    .await;
                    assert!(enabled.package.enabled);
                    assert_eq!(enabled.package.archive_sha256, digest);
                    let tcp = active_runtime(&manager, &host_target, "swb.builtin.tcp").await;
                    assert_eq!(tcp.archive_sha256.as_ref(), Some(&digest));
                }
                let next = check_mqtt(
                    &admin,
                    &client,
                    &auth,
                    &operator,
                    &host_target,
                    &restored_device,
                )
                .await;
                assert_eq!(next.id, session.id);
                assert!(next.session_epoch > session.session_epoch);
                assert_stale_tx(&client, &session).await;
                eprintln!(
                    "mqtt signed_archive={archive} trust_revoked=true stale_tx_denied=true provider_removed=true shared_busy_preserved=true reinstall_reapproved=true new_epoch=true before_grant_denied=true"
                );
                next
            } else {
                session
            };
            completed(
                &client,
                &host_target,
                call(&client, "session.close", &current, json!({})),
            )
            .await;
            return;
        }
        if scenario == TransportScenario::Messages {
            check_messages(
                &admin,
                &client,
                &auth,
                &operator,
                &host_target,
                &device,
                &path,
            )
            .await;
            return;
        }
        let scoped = if rfc2217 {
            support::scoped_ipv6_test_endpoint()
        } else {
            None
        };
        let bind = scoped.as_ref().map_or(
            SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            |(address, _)| *address,
        );
        let reserved = TcpListener::bind(bind).await.unwrap();
        let mut endpoint = bind;
        endpoint.set_port(reserved.local_addr().unwrap().port());
        let (listener, mut transport_params) = if scenario == TransportScenario::Server {
            drop(reserved);
            (None, json!({"role":"server","port":endpoint.port()}))
        } else {
            let params = if rfc2217 {
                json!({"port": endpoint.port(), "baudRate": 115200})
            } else {
                json!({"port":endpoint.port()})
            };
            (Some(reserved), params)
        };
        if let Some((_, ref address)) = scoped {
            transport_params["host"] = json!(address);
        }
        let mut requested = SerialConfiguration::default();
        if rfc2217 {
            requested.data_bits = DataBits::Seven;
            requested.parity = Parity::Odd;
            requested.stop_bits = StopBits::Two;
            requested.flow_control = FlowControl::RtsCts;
        }
        let open_params = json!({
            "configuration": requested,
            "transportParams": transport_params,
        });
        denied(
            client
                .request(RpcRequest::Invoke(call(
                    &client,
                    "device.open",
                    &device,
                    open_params.clone(),
                )))
                .await
                .unwrap(),
        );
        if let Some(listener) = &listener {
            assert!(
                timeout(Duration::from_millis(100), listener.accept())
                    .await
                    .is_err()
            );
        } else {
            let unused = TcpListener::bind(endpoint)
                .await
                .expect("Unauthorized open reserved the TCP port");
            drop(unused);
        }

        grant(&auth, &operator, &client, &device, &["device.modify"]);
        if rfc2217 {
            let listener = listener.as_ref().unwrap();
            let open_failure = |params| plugin_open_failure(&client, &host_target, &device, params);
            let peer = async {
                let mut peer = accept_rfc2217(listener, true).await;
                peer_eof(&mut peer).await;
            };
            let (mismatch, ()) = tokio::join!(open_failure(open_params.clone()), peer);
            assert!(!mismatch.retryable);
            assert_eq!(
                serde_json::to_value(mismatch.details.unwrap()).unwrap(),
                json!({"protocol":"rfc2217","reason":"different_value","field":"baudRate","requestedValue":115200,"reportedValue":9600})
            );
            eprintln!("rfc2217_mismatched_baud requested=115200 reported=9600 closed=true");

            let silent_peer = async {
                let mut peer = timeout(WAIT, listener.accept()).await.unwrap().unwrap().0;
                let mut options = [0; 9];
                timeout(WAIT, peer.read_exact(&mut options))
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(options, [255, 251, 0, 255, 253, 0, 255, 251, 44]);
                peer_eof(&mut peer).await;
            };
            let (expired, ()) = tokio::join!(open_failure(open_params.clone()), silent_peer);
            assert!(expired.retryable);
            assert_eq!(
                serde_json::to_value(expired.details.unwrap()).unwrap(),
                json!({"protocol":"rfc2217","reason":"timeout","field":"options"})
            );
            eprintln!("rfc2217_silent_peer reason=timeout field=options closed=true");
        }
        let crashed = if scenario == TransportScenario::OwnerExit {
            let first = open_session(&client, &host_target, &device, open_params.clone()).await;
            grant(
                &auth,
                &operator,
                &client,
                &first,
                &["content.read", "device.modify", "metadata.read"],
            );
            let mut peer = connect_peer(listener.as_ref(), endpoint).await;
            let unknown =
                verify_owner_exit(&client, &manager, &host_target, &device, &first, &mut peer)
                    .await;
            assert!(path.join(OWNER_EXIT_MARKER).is_file());
            let attempt = client
                .request(RpcRequest::Invoke(call(
                    &client,
                    "device.open",
                    &device,
                    open_params.clone(),
                )))
                .await
                .unwrap();
            let fault = match attempt {
                RpcReply::Failure { error, .. } => error,
                reply => wait_for_terminal(&client, &host_target, success(reply))
                    .await
                    .error
                    .expect("Open must fail for a disappeared provider"),
            };
            assert_eq!(fault.code, "DEVICE_NOT_FOUND");
            assert!(
                timeout(
                    Duration::from_millis(100),
                    listener.as_ref().unwrap().accept()
                )
                .await
                .is_err()
            );
            let before = package_list(&manager, &host_target).await;
            let (_, restored) = reinstall(before).await;
            enabled = Some(restored);
            Some((first, unknown))
        } else {
            None
        };
        let opening = open_session(&client, &host_target, &device, open_params.clone());
        let (first, configured_peer) = if rfc2217 {
            let (session, peer) =
                tokio::join!(opening, accept_rfc2217(listener.as_ref().unwrap(), false));
            (session, Some(peer))
        } else {
            (opening.await, None)
        };
        if let Some((previous, _)) = &crashed {
            assert_eq!(first.id, previous.id);
            assert!(first.session_epoch > previous.session_epoch);
            assert_stale_tx(&client, previous).await;
            denied(
                client
                    .request(RpcRequest::Invoke(tx_call(
                        &client,
                        &first,
                        b"before-grant",
                    )))
                    .await
                    .unwrap(),
            );
            eprintln!(
                "transport owner_exit signed_archive={archive} status=failed directory_unloaded=true open_rejected=true fixture_reactivation_gated=true reinstall_reapproved=true stale_tx_denied=true new_epoch=true"
            );
        }
        let raw = client.connect_raw().await.unwrap();
        let read_params = json!({
            "sessionId":first.session_id, "sessionEpoch":first.session_epoch,
            "startEventSeq":"1", "maxEvents":"20", "maxBytes":"65536",
        });
        denied(
            raw.request(RpcRequest::Query(query(
                &client,
                "stream.read",
                &first,
                read_params.clone(),
            )))
            .await
            .unwrap(),
        );
        grant(
            &auth,
            &operator,
            &client,
            &first,
            &["content.read", "device.modify", "metadata.read"],
        );

        if rfc2217 {
            let QueryResult::Session(snapshot) = query_result(success(
                client
                    .request(RpcRequest::Query(query(
                        &client,
                        "session.get",
                        &first,
                        json!({}),
                    )))
                    .await
                    .unwrap(),
            )) else {
                panic!("Expected the confirmed serial configuration");
            };
            assert_eq!(
                snapshot.configuration,
                SerialConfiguration {
                    baud_rate: PositiveU64::try_from(U64::from(115_200)).unwrap(),
                    ..SerialConfiguration::default()
                }
            );
            eprintln!(
                "rfc2217_session_configuration baud=115200 data_bits=8 parity=none stop_bits=1 flow=none"
            );
        }

        if scenario == TransportScenario::Server {
            let empty = wait_for_terminal(
                &client,
                &host_target,
                success(
                    client
                        .request(RpcRequest::Invoke(tx_call(&client, &first, &[0xEE])))
                        .await
                        .unwrap(),
                ),
            )
            .await;
            let Some(ActionResult::Tx(receipt)) = empty.result else {
                panic!("Expected an explicit no-peer TX receipt: {empty:?}");
            };
            assert!(
                receipt.accepted_ranges.is_empty() && receipt.unknown_ranges.is_empty(),
                "{receipt:?}"
            );
        }
        let mut peer = if let Some(peer) = configured_peer {
            peer
        } else {
            connect_peer(listener.as_ref(), endpoint).await
        };
        if scenario == TransportScenario::MappedFaults {
            let probe = b"probe";
            let settled = completed(&client, &host_target, tx_call(&client, &first, probe)).await;
            let Some(ActionResult::Tx(prefix)) = settled.result else {
                panic!("Expected offset probe");
            };
            let mut observed = [0; 5];
            timeout(WAIT, peer.read_exact(&mut observed))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(&observed, probe);
            let recording = start_test_recording(
                &admin,
                &client,
                &auth,
                &operator,
                &host_target,
                &first,
                &path.join("mapped-fault-recording"),
            )
            .await;
            verify_mapped_faults(
                &client,
                &host_target,
                &first,
                &raw,
                &mut peer,
                recording,
                prefix.byte_end.get(),
            )
            .await;
            raw.close().await.unwrap();
            return;
        }
        let sent = [0, b'T', 13, 10, 255, 128, b'C'];
        let expected_wire = if rfc2217 {
            vec![0, b'T', 13, 10, 255, 255, 128, b'C']
        } else {
            sent.to_vec()
        };
        let accepted = success(
            client
                .request(RpcRequest::Invoke(tx_call(&client, &first, &sent)))
                .await
                .unwrap(),
        );
        let (settled, ()) = tokio::join!(settlement(&client, &host_target, accepted), async {
            let mut received = vec![0; expected_wire.len()];
            timeout(WAIT, peer.read_exact(&mut received))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(received, expected_wire);
            timeout(WAIT, peer.write_all(&received))
                .await
                .unwrap()
                .unwrap();
        },);
        let Some(ActionResult::Tx(receipt)) = settled.result else {
            panic!("Expected the Host's actual TX receipt");
        };
        assert_eq!(receipt.operation_id, settled.operation_id);
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(receipt.session_id, first.id);
        assert_eq!(Some(receipt.session_epoch), first.session_epoch);
        assert!(receipt.unknown_ranges.is_empty());
        assert_eq!(
            receipt.accepted_ranges,
            vec![ByteRange {
                start: 0.into(),
                end: (sent.len() as u64).into()
            }],
        );
        assert_eq!(
            STANDARD.decode(receipt.bytes_base64.as_str()).unwrap(),
            sent
        );
        let events = timeout(WAIT, async {
            loop {
                let RpcResult::Query(QueryResult::StreamRead(page)) = success(
                    raw.request(RpcRequest::Query(query(
                        &client,
                        "stream.read",
                        &first,
                        read_params.clone(),
                    )))
                    .await
                    .unwrap(),
                ) else {
                    panic!("Expected the original byte stream");
                };
                if rx_bytes(&page.events).len() >= sent.len() {
                    break page.events;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("TCP RX did not arrive in the Host Raw source");
        assert_eq!(rx_bytes(&events), sent);
        assert!(
            events
                .windows(2)
                .all(|pair| pair[0].event_seq < pair[1].event_seq)
        );
        for event in &events {
            assert_eq!(event.host_id, host_id);
            assert_eq!(event.instance_epoch, client.attachment().instance_epoch);
            assert_eq!(event.session_id, first.id);
            assert_eq!(Some(event.session_epoch), first.session_epoch);
        }
        assert!(
            events.iter().any(
                |event| matches!(&event.payload, RawPayload::Tx(tx) if tx.as_ref() == &receipt)
            )
        );
        if let Some((previous, unknown)) = crashed {
            assert_stale_tx(&client, &previous).await;
            let reply = client
                .request(RpcRequest::OperationGet(query(
                    &client,
                    "operation.get",
                    &host_target,
                    json!({"operationId":unknown.operation_id}),
                )))
                .await
                .unwrap();
            let RpcResult::Operation(current) = success(reply) else {
                panic!("Expected the original write receipt after reinstall");
            };
            assert_eq!(current.operation.state, OperationState::Unknown);
            assert_eq!(current.operation.result, unknown.result);
        }
        if rfc2217 {
            let dtr = |actor: &HostClient| {
                call(
                    actor,
                    "session.control",
                    &first,
                    json!({"line":"dtr","value":true}),
                )
            };
            denied(
                manager
                    .request(RpcRequest::Invoke(dtr(&manager)))
                    .await
                    .unwrap(),
            );
            let admitted = success(
                client
                    .request(RpcRequest::Invoke(dtr(&client)))
                    .await
                    .unwrap(),
            );
            let settle = wait_for_terminal(&client, &host_target, admitted);
            let observe = async {
                let mut command = [0; 7];
                timeout(WAIT, peer.read_exact(&mut command))
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(command, [255, 250, 44, 5, 8, 255, 240]);
                peer.write_all(&[b'L', 255, 255, 10]).await.unwrap();
                timeout(Duration::from_millis(900), async {
                    loop {
                        let RpcResult::Query(QueryResult::StreamRead(page)) = success(
                            raw.request(RpcRequest::Query(query(
                                &client,
                                "stream.read",
                                &first,
                                read_params.clone(),
                            )))
                            .await
                            .unwrap(),
                        ) else {
                            panic!("Expected an active Raw page")
                        };
                        if rx_bytes(&page.events).ends_with(&[b'L', 255, 10]) {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                })
                .await
                .expect("Raw reception must keep advancing before the line reply");
                peer.write_all(&[255, 250, 44, 105, 9, 255, 240])
                    .await
                    .unwrap();
            };
            let (result, ()) = tokio::join!(settle, observe);
            assert_eq!(result.state, OperationState::Succeeded, "{result:?}");
            assert!(
                matches!(
                    result.result,
                    Some(ActionResult::Control(ControlReceipt {
                        line: ControlLine::Dtr,
                        requested: true,
                        status: ControlStatus::Confirmed,
                        actual: Some(false)
                    }))
                ),
                "{result:?}"
            );
            let confirmed_rts = async {
                completed(
                    &client,
                    &host_target,
                    call(
                        &client,
                        "session.control",
                        &first,
                        json!({"line":"rts","value":true}),
                    ),
                )
                .await
            };
            let observe_rts = async {
                let mut command = [0; 7];
                timeout(WAIT, peer.read_exact(&mut command))
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(command, [255, 250, 44, 5, 11, 255, 240]);
                peer.write_all(&[255, 250, 44, 105, 11, 255, 240])
                    .await
                    .unwrap();
            };
            let (result, ()) = tokio::join!(confirmed_rts, observe_rts);
            assert!(
                matches!(
                    result.result,
                    Some(ActionResult::Control(ControlReceipt {
                        line: ControlLine::Rts,
                        requested: true,
                        status: ControlStatus::Confirmed,
                        actual: Some(true)
                    }))
                ),
                "{result:?}"
            );
            eprintln!(
                "rfc2217_live_controls denial_before_wire=true dtr_requested=true dtr_actual=false rts_actual=true raw_before_ack=true"
            );
        }
        completed(
            &client,
            &host_target,
            call(&client, "session.close", &first, json!({})),
        )
        .await;
        peer_eof(&mut peer).await;

        let reopening = open_session(&client, &host_target, &device, open_params.clone());
        let (second, mut peer) = if rfc2217 {
            tokio::join!(reopening, accept_rfc2217(listener.as_ref().unwrap(), false))
        } else {
            (
                reopening.await,
                connect_peer(listener.as_ref(), endpoint).await,
            )
        };
        assert_eq!(second.id, first.id);
        assert!(second.session_epoch > first.session_epoch);
        grant(
            &auth,
            &operator,
            &client,
            &second,
            &["content.read", "device.modify"],
        );
        let cursor_query = query(&client, "stream.cursor", &second, json!({}));
        let RpcResult::Query(QueryResult::StreamCursor(result)) = success(
            raw.request(RpcRequest::Query(cursor_query.clone()))
                .await
                .unwrap(),
        ) else {
            panic!("Expected the reopened Raw source cursor");
        };
        assert_eq!(result.target, second);
        assert_eq!(result.cursor.host_id, host_id);
        assert_eq!(
            result.cursor.instance_epoch,
            client.attachment().instance_epoch
        );
        let RpcResult::Subscription(subscription) = success(
            raw.request(RpcRequest::StreamSubscribe(query(
                &client,
                "stream.subscribe",
                &second,
                json!({
                    "scopeId": result.cursor.scope_id,
                    "after": result.cursor,
                    "queueBytes":"65536",
                    "initialCreditBytes":"0",
                    "overflowPolicy":"drop_with_gap",
                }),
            )))
            .await
            .unwrap(),
        ) else {
            panic!("Expected a live Raw subscription");
        };

        auth.revoke(
            &operator,
            RevokeParams {
                actor_id: client.attachment().actor_id.clone(),
                permissions: vec!["content.read".into(), "device.modify".into()],
                targets: vec![device.clone(), second.clone()],
            },
        )
        .unwrap();
        denied(raw.request(RpcRequest::Query(cursor_query)).await.unwrap());
        denied(
            client
                .request(RpcRequest::Invoke(tx_call(&client, &second, &[1])))
                .await
                .unwrap(),
        );
        let ended = timeout(WAIT, raw.next_event())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(
            matches!(&ended.body, IpcMessage::SubscriptionEnded { subscription_id, error }
                if subscription_id == &subscription.subscription_id && error.code == "PERMISSION_DENIED"),
            "{ended:?}",
        );

        // 其他获准调用仍可使用同一实际连接，停用包后由对端核对关闭。
        grant(&auth, &operator, &manager, &second, &["device.modify"]);
        let survived = completed(&manager, &host_target, tx_call(&manager, &second, &[0x5a])).await;
        assert!(
            matches!(survived.result, Some(ActionResult::Tx(ref tx)) if tx.outcome == TxOutcome::Accepted)
        );
        let mut payload = [0];
        timeout(WAIT, peer.read_exact(&mut payload))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(payload, [0x5a]);
        if rfc2217 {
            let control = async {
                let request = call(
                    &manager,
                    "session.control",
                    &second,
                    json!({"line":"dtr","value":false}),
                );
                let admitted = success(manager.request(RpcRequest::Invoke(request)).await.unwrap());
                wait_for_terminal(&manager, &host_target, admitted).await
            };
            let silent = async {
                let mut command = [0; 7];
                timeout(WAIT, peer.read_exact(&mut command))
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(command, [255, 250, 44, 5, 9, 255, 240]);
                peer_eof(&mut peer).await;
            };
            let (result, ()) = tokio::join!(control, silent);
            assert_eq!(result.state, OperationState::Unknown, "{result:?}");
            assert!(
                matches!(
                    result.result,
                    Some(ActionResult::Control(ControlReceipt {
                        line: ControlLine::Dtr,
                        requested: false,
                        status: ControlStatus::Unknown,
                        actual: None
                    }))
                ),
                "{result:?}"
            );
            grant(&auth, &operator, &manager, &device, &["device.modify"]);
            let (third, new_peer) = tokio::join!(
                open_session(&manager, &host_target, &device, open_params),
                accept_rfc2217(listener.as_ref().unwrap(), false),
            );
            assert!(third.session_epoch > second.session_epoch);
            peer = new_peer;
            eprintln!("rfc2217_live_control_unknown closed=true new_session_epoch=true");
        }
        let revision = if let Some(enabled) = enabled {
            enabled.revision
        } else {
            let packages = package_list(&manager, &host_target).await;
            assert!(packages.packages.iter().any(|package| {
                package.id.as_str() == package_id
                    && package.archive_sha256 == archive
                    && package.enabled
            }));
            packages.revision
        };
        let disabled = package_change(
            &manager,
            &host_target,
            "node.packages.setEnabled",
            json!({"id":package_id,"archiveSha256":archive,"enabled":false}),
            revision,
        )
        .await;
        assert!(!disabled.package.enabled);
        peer_eof(&mut peer).await;
        if rfc2217 {
            eprintln!(
                "rfc2217_verified scoped_ipv6={} configured_baud=115200 raw_bytes=7 telnet_bytes=8 rejected_mismatch_before_session=true reopened_and_peer_closed=true",
                scoped.is_some()
            );
        }
        if listener.is_none() {
            TcpListener::bind(endpoint)
                .await
                .expect("The provider left the TCP port open");
        }
        eprintln!(
            "transport role={} signed_archive={} device={} session={} epochs={:?}/{:?} tcp_tx_rx_bytes={} peer_closed=true",
            if listener.is_some() {
                "client"
            } else {
                "server"
            },
            archive,
            device.id,
            first.id,
            first.session_epoch,
            second.session_epoch,
            sent.len(),
        );
    });
    let result = checked.await;
    let _ = stop.send(());
    timeout(Duration::from_secs(15), running)
        .await
        .expect("Host did not finish transport teardown")
        .unwrap()
        .unwrap();
    result.unwrap();
}

fn denied(reply: RpcReply) {
    assert!(
        matches!(&reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
        "{reply:?}",
    );
}

async fn wait_for_rx_chunks(
    client: &HostClient,
    raw: &serial_workbench_client::RawConnection,
    session: &Target,
    count: usize,
) -> Vec<RxPayload> {
    timeout(WAIT, async {
        loop {
            let QueryResult::StreamRead(page) = query_result(success(
                raw.request(RpcRequest::Query(query(
                    client,
                    "stream.read",
                    session,
                    json!({
                        "sessionId":session.session_id, "sessionEpoch":session.session_epoch,
                        "startEventSeq":"1", "maxEvents":"20", "maxBytes":"65536",
                    }),
                )))
                .await
                .unwrap(),
            )) else {
                panic!("Expected Raw events");
            };
            let chunks = page
                .events
                .into_iter()
                .filter_map(|event| match event.payload {
                    RawPayload::Rx(rx) => Some(rx),
                    _ => None,
                })
                .collect::<Vec<_>>();
            if chunks.len() >= count {
                break chunks;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("Timed out waiting for RX messages")
}

async fn active_runtime(
    manager: &HostClient,
    host_target: &Target,
    package_id: &str,
) -> NodePackageRuntimeStatus {
    timeout(Duration::from_secs(25), async {
        loop {
            let QueryResult::NodePackageRuntime(status) = query_result(success(
                manager
                    .request(RpcRequest::Query(query(
                        manager,
                        "node.packages.runtime",
                        host_target,
                        json!({"id": package_id}),
                    )))
                    .await
                    .unwrap(),
            )) else {
                panic!("Expected the signed provider runtime status");
            };
            assert_ne!(status.phase, NodePackageRuntimePhase::Failed, "{status:?}");
            if status.phase == NodePackageRuntimePhase::Active {
                break status;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Signed transport registration")
}

pub(super) async fn discover_provider(
    client: &HostClient,
    host_target: &Target,
    package_id: &str,
    provider_id: &str,
) -> Target {
    // Active describes the package; the device becomes observable through discovery.
    let provider = timeout(WAIT, async {
        loop {
            let QueryResult::Devices(devices) = query_result(success(
                client
                    .request(RpcRequest::Query(query(
                        client,
                        "device.refresh",
                        host_target,
                        json!({}),
                    )))
                    .await
                    .unwrap(),
            )) else {
                panic!("Expected the refreshed product device directory");
            };
            let mut providers = devices.devices.into_iter().filter(|device| {
                device.fingerprint.transport == DeviceTransportKind::Plugin
                    && device.system_name == provider_id
            });
            if let Some(provider) = providers.next() {
                assert!(providers.next().is_none(), "Duplicate transport provider");
                break provider;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("Transport provider {provider_id} was not discovered"));
    assert_eq!(provider.host_id, host_target.host_id);
    assert_eq!(provider.driver.as_deref(), Some(package_id));
    assert_eq!(provider.capabilities.semantics, TransportSemantics::Stream);
    Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: provider.device_id.clone(),
        ..host_target.clone()
    }
}

async fn assert_stale_tx(client: &HostClient, session: &Target) {
    let reply = client
        .request(RpcRequest::Invoke(tx_call(
            client,
            session,
            b"after-revoke",
        )))
        .await
        .unwrap();
    assert!(
        matches!(&reply, RpcReply::Failure { error, .. } if error.code == "EPOCH_MISMATCH"),
        "{reply:?}"
    );
}

fn mqtt_tagged() -> bool {
    std::env::var("SWB_TEST_MQTT_ORIGIN_TAG").as_deref() == Ok("1")
}

async fn bridge_state(admin: &HostClient, params: SerialBridgeParams) -> SerialBridgeState {
    bridge_result(admin, params).await.unwrap()
}

async fn bridge_result(
    admin: &HostClient,
    params: SerialBridgeParams,
) -> Result<SerialBridgeState, HostError> {
    match admin
        .request(RpcRequest::SerialBridge(params))
        .await
        .unwrap()
    {
        RpcReply::Failure { error, .. } => Err(error),
        reply => {
            let RpcResult::SerialBridge(status) = success(reply) else {
                panic!("Expected a session bridge status")
            };
            Ok(status.serial_bridge)
        }
    }
}

async fn link_mqtt_stream(
    admin: &HostClient,
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    mqtt: &Target,
) -> (Target, TcpStream) {
    // A real stream provider and a controlled, non-echoing peer. Never enumerate system ports.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let endpoint = listener.local_addr().unwrap();
    let device =
        discover_provider(client, host, "swb.builtin.tcp", "swb.builtin.tcp.transport").await;
    grant(auth, operator, client, &device, &["device.modify"]);
    let stream = open_session(
        client,
        host,
        &device,
        json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {"role":"client","host":"127.0.0.1","port":endpoint.port()}
        }),
    )
    .await;
    grant(
        auth,
        operator,
        client,
        &stream,
        &["metadata.read", "content.read", "device.modify"],
    );
    let peer = connect_peer(Some(&listener), endpoint).await;
    assert_eq!(
        bridge_state(
            admin,
            SerialBridgeParams::Link {
                target: stream.clone(),
                peer: mqtt.clone()
            }
        )
        .await,
        SerialBridgeState::Linked {
            peer: mqtt.clone(),
            stopping: false
        }
    );
    (stream, peer)
}

async fn session_state(client: &HostClient, session: &Target) -> SessionState {
    let QueryResult::Session(current) = query_result(success(
        client
            .request(RpcRequest::Query(query(
                client,
                "session.get",
                session,
                json!({}),
            )))
            .await
            .unwrap(),
    )) else {
        panic!("Expected session state");
    };
    current.state
}

async fn check_mqtt(
    admin: &HostClient,
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
) -> Target {
    let url = std::env::var("SWB_MQTT_URL").expect("Set the loopback broker URL");
    let tagged = mqtt_tagged();
    let endpoint: SocketAddr = url
        .strip_prefix("mqtts://")
        .or_else(|| url.strip_prefix("mqtt://"))
        .unwrap()
        .parse()
        .unwrap();
    assert!(endpoint.ip().is_loopback());
    grant(auth, operator, client, device, &["device.modify"]);
    let session = open_session(
        client,
        host,
        device,
        json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {
                "url": url, "subscribeTopic": "swb/rx", "publishTopic": "swb/tx", "qos": 1,
                "ignoreRetained": url.starts_with("mqtts://"), "originTag": tagged
            }
        }),
    )
    .await;
    // Device open permission and earlier session grants cannot authorize this epoch.
    denied(
        client
            .request(RpcRequest::Invoke(tx_call(
                client,
                &session,
                b"before-grant",
            )))
            .await
            .unwrap(),
    );
    grant(
        auth,
        operator,
        client,
        &session,
        &["metadata.read", "content.read", "device.modify"],
    );
    let raw = client.connect_raw().await.unwrap();
    let bridge = if tagged {
        Some(link_mqtt_stream(admin, client, auth, operator, host, &session).await)
    } else {
        None
    };
    let messages: [&[u8]; 2] = [&[0, 255, 128], b"A\0B\n"];
    for bytes in messages {
        let sent = completed(client, host, tx_call(client, &session, bytes)).await;
        let Some(ActionResult::Tx(receipt)) = sent.result else {
            panic!("Expected MQTT TX receipt");
        };
        assert_eq!(receipt.outcome, TxOutcome::Accepted, "{receipt:?}");
        assert!(receipt.unknown_ranges.is_empty());
        assert_eq!(
            receipt.accepted_ranges,
            vec![ByteRange {
                start: 0.into(),
                end: (bytes.len() as u64).into(),
            }]
        );
    }
    let expected: &[&[u8]] = if tagged {
        &[messages[0], messages[0], &[0xa7; 20_001], messages[1]]
    } else {
        &messages
    };
    let chunks = wait_for_rx_chunks(client, &raw, &session, if tagged { 5 } else { 2 }).await;
    let mut remaining = chunks.iter();
    let mut ids = Vec::new();
    let mut offset = 0;
    for bytes in expected {
        let mut current = None;
        for (index, part) in bytes.chunks(16_384).enumerate() {
            let chunk = remaining.next().expect("missing MQTT fragment");
            assert_eq!(chunk.byte_start.get(), offset);
            offset += part.len() as u64;
            assert_eq!(chunk.byte_end.get(), offset);
            assert_eq!(STANDARD.decode(chunk.bytes_base64.as_str()).unwrap(), part);
            let message = chunk.message.as_ref().expect("MQTT message metadata");
            assert_eq!(message.message_type, "binary");
            assert_eq!(message.fragment_offset.get(), (index * 16_384) as u64);
            assert_eq!(message.message_length.get(), bytes.len() as u64);
            if index == 0 {
                assert!(!ids.contains(&&message.message_id));
                ids.push(&message.message_id);
                current = Some(&message.message_id);
            }
            assert_eq!(current, Some(&message.message_id));
        }
    }
    assert!(remaining.next().is_none(), "unexpected MQTT echo");
    if let Some((stream, mut peer)) = bridge {
        let mut received = vec![0; offset as usize];
        timeout(WAIT, peer.read_exact(&mut received))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(received, expected.concat(), "MQTT to stream");
        // One byte has a deterministic chunk boundary. The broker reflects our
        // tagged publish before sending a distinct peer reply.
        peer.write_all(&[0x5c]).await.unwrap();
        let mut reply = [0; 1];
        timeout(WAIT, peer.read_exact(&mut reply))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(reply, [0x33]);
        assert_eq!(
            bridge_state(
                admin,
                SerialBridgeParams::Stop {
                    target: session.clone()
                }
            )
            .await,
            SerialBridgeState::Stopped {}
        );
        assert_eq!(
            bridge_state(
                admin,
                SerialBridgeParams::Status {
                    target: stream.clone()
                }
            )
            .await,
            SerialBridgeState::Stopped {}
        );
        completed(
            client,
            host,
            call(client, "session.close", &stream, json!({})),
        )
        .await;
        assert_eq!(
            timeout(WAIT, peer.read(&mut reply)).await.unwrap().unwrap(),
            0,
            "unexpected trailing bytes"
        );
        // A second stream ends remotely, without a bridge stop or a local close.
        let (stream, mut peer) =
            link_mqtt_stream(admin, client, auth, operator, host, &session).await;
        peer.shutdown().await.unwrap();
        timeout(WAIT, async {
            while session_state(client, &stream).await != SessionState::Disconnected {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            // The reader can report EOF once before the session termination wins the race.
            let status = || SerialBridgeParams::Status {
                target: session.clone(),
            };
            loop {
                match bridge_result(admin, status()).await {
                    Ok(SerialBridgeState::Linked { peer, .. }) => assert_eq!(peer, stream),
                    Ok(SerialBridgeState::Stopped {}) => break,
                    Err(error) if error.code == "BACKEND_DISCONNECTED" => break,
                    other => panic!("Unexpected bridge state after TCP EOF: {other:?}"),
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert_eq!(
                bridge_state(admin, status()).await,
                SerialBridgeState::Stopped {}
            );
        })
        .await
        .expect("TCP EOF must stop the MQTT bridge");
        assert_eq!(session_state(client, &session).await, SessionState::Open);
        let sent = completed(client, host, tx_call(client, &session, &[0x6d])).await;
        let Some(ActionResult::Tx(receipt)) = sent.result else {
            panic!("Expected MQTT TX after TCP EOF");
        };
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(
            timeout(WAIT, peer.read(&mut reply)).await.unwrap().unwrap(),
            0,
            "TCP received data after EOF"
        );
        eprintln!(
            "mqtt bridge stream_received={offset} reverse=1 stopped=true stream_eof=true mqtt_open=true"
        );
    }
    eprintln!(
        "mqtt tagged={tagged} messages={} chunks={} rx_bytes={offset}",
        ids.len(),
        chunks.len()
    );
    raw.close().await.unwrap();
    session
}

async fn check_bundled_websocket(
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
) {
    use futures_util::{SinkExt, StreamExt};
    use std::net::Ipv6Addr;
    use tokio_tungstenite::{
        accept_async, client_async,
        tungstenite::{Message, client::IntoClientRequest, http::HeaderValue},
    };

    let mut prior_epoch = None;
    for listening in [false, true] {
        let listener = if listening {
            TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap()
        } else {
            TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).await.unwrap()
        };
        let address = listener.local_addr().unwrap();
        let url = format!("ws://{address}/device");
        let transport = if listening {
            json!({"role":"server","port":address.port(),"path":"/device","browserOrigin":"http://127.0.0.1:5173"})
        } else {
            json!({"role":"client","url":url,"sendType":"text"})
        };
        let params =
            json!({"configuration":SerialConfiguration::default(),"transportParams":transport});
        if !listening {
            denied(
                client
                    .request(RpcRequest::Invoke(call(
                        client,
                        "device.open",
                        device,
                        params.clone(),
                    )))
                    .await
                    .unwrap(),
            );
            grant(auth, operator, client, device, &["device.modify"]);
            let mut pinned = params.clone();
            pinned["transportParams"]["peerCertificateSha256"] = json!(["a1".repeat(32)]);
            plugin_open_failure(client, host, device, pinned).await;
            assert!(
                timeout(Duration::from_millis(100), listener.accept())
                    .await
                    .is_err()
            );
            println!("bundled_websocket pinned_plaintext_refused=true peer_connections=0");
        }
        let remote = if listening {
            drop(listener);
            None
        } else {
            Some(tokio::spawn(async move {
                let (socket, _) = listener.accept().await.unwrap();
                accept_async(socket).await.unwrap()
            }))
        };
        let session = open_session(client, host, device, params).await;
        assert!(session.session_epoch > prior_epoch);
        prior_epoch = session.session_epoch;
        let mut peer = if let Some(remote) = remote {
            timeout(WAIT, remote).await.unwrap().unwrap()
        } else {
            let mut request = url.into_client_request().unwrap();
            request
                .headers_mut()
                .insert("origin", HeaderValue::from_static("http://127.0.0.1:5173"));
            let stream = TcpStream::connect(address).await.unwrap();
            timeout(WAIT, client_async(request, stream))
                .await
                .unwrap()
                .unwrap()
                .0
        };

        grant(
            auth,
            operator,
            client,
            &session,
            &["metadata.read", "content.read", "device.modify"],
        );
        let snapshot = || async {
            let QueryResult::Session(snapshot) = query_result(success(
                client
                    .request(RpcRequest::Query(query(
                        client,
                        "session.get",
                        &session,
                        json!({}),
                    )))
                    .await
                    .unwrap(),
            )) else {
                panic!("Expected the WebSocket session");
            };
            snapshot
        };
        assert_eq!(
            snapshot().await.capabilities.semantics,
            TransportSemantics::Message
        );
        let raw = client.connect_raw().await.unwrap();
        let tx = completed(client, host, tx_call(client, &session, b"probe")).await;
        assert!(matches!(
            tx.result,
            Some(ActionResult::Tx(TxReceipt {
                outcome: TxOutcome::Accepted,
                ..
            }))
        ));
        let wire = timeout(WAIT, peer.next()).await.unwrap().unwrap().unwrap();
        if listening {
            assert_eq!(wire, Message::Binary(b"probe".as_slice().into()));
        } else {
            assert_eq!(wire, Message::Text("probe".into()));
        }

        let text = "device \u{6d4b}\u{8bd5}";
        let binary = vec![0xa7; 20_001];
        peer.send(Message::Text(text.into())).await.unwrap();
        peer.send(Message::Text("".into())).await.unwrap();
        peer.send(Message::Binary(binary.clone().into()))
            .await
            .unwrap();
        let chunks = wait_for_rx_chunks(client, &raw, &session, 4).await;
        let [short, empty, first, last] = chunks.as_slice() else {
            panic!("Expected text, empty text and two binary fragments");
        };
        let decode = |rx: &RxPayload| STANDARD.decode(rx.bytes_base64.as_str()).unwrap();
        let message = |rx: &RxPayload| rx.message.clone().expect("WebSocket message metadata");
        assert_eq!(decode(short), text.as_bytes());
        assert_eq!(message(short).message_type, "text");
        assert_eq!(message(empty).message_type, "text");
        assert_eq!(message(empty).message_length.get(), 0);
        assert_eq!(empty.byte_start, empty.byte_end);
        assert_eq!(message(first).message_type, "binary");
        assert_eq!(message(first).message_id, message(last).message_id);
        assert_eq!(message(last).fragment_offset.get(), 16384);
        assert_eq!(message(last).message_length.get(), binary.len() as u64);
        assert_eq!([decode(first), decode(last)].concat(), binary);

        peer.close(None).await.unwrap();
        assert!(matches!(
            timeout(WAIT, peer.next()).await.unwrap(),
            Some(Ok(Message::Close(_)))
        ));
        timeout(WAIT, async {
            while snapshot().await.state != SessionState::Disconnected {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        raw.close().await.unwrap();
        if listening {
            let reclaimed = TcpListener::bind(address).await.unwrap();
            drop(reclaimed);
        }
        eprintln!(
            "bundled_websocket listening={listening} raw_messages=3 empty_events=1 binary_bytes={} peer_closed=true",
            binary.len()
        );
    }
}

async fn check_bundled_websocket_tls(
    admin: &HostClient,
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
    profile: &Path,
) {
    use futures_util::{SinkExt, StreamExt};
    use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, pem::PemObject};
    use tokio_tungstenite::{accept_async, tungstenite::Message};

    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../scripts/test-fixtures/device-websocket-certificates.json"
    ))
    .unwrap();
    let ca = fixture["ca"].as_str().unwrap();
    let leaf =
        CertificateDer::from_pem_slice(fixture["current"].as_str().unwrap().as_bytes()).unwrap();
    // The key is a public test fixture and applies only to the loopback peer.
    let mut key = vec![
        0x30, 0x2e, 0x02, 0x01, 0, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
    ];
    key.extend([0x37; 32]);
    let pins = format!("{:x}", Sha256::digest(leaf.as_ref()));
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(
        vec![leaf],
        PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
    )
    .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let url = format!("wss://{}/device", listener.local_addr().unwrap());
    let ca_path = profile.join("device-ca.pem");
    std::fs::write(&ca_path, ca).unwrap();
    let registered = completed(
        admin,
        host,
        call(
            admin,
            "file.register",
            host,
            json!({"path":ca_path,"purpose":"read_file"}),
        ),
    )
    .await;
    let Some(ActionResult::FileMetadata(file)) = registered.result else {
        panic!("Expected CA file reference")
    };
    let file_target = capture_target(host, &file.file_ref);
    let pinned = json!({"configuration":SerialConfiguration::default(),"transportParams":{
        "url":url,"peerCertificateSha256":[pins],"caCertificateRef":file.file_ref,
    }});
    let failed_ca_open = |expected| {
        let params = pinned.clone();
        let listener = &listener;
        async move {
            let reply = client
                .request(RpcRequest::Invoke(call(
                    client,
                    "device.open",
                    device,
                    params,
                )))
                .await
                .unwrap();
            let operation = wait_for_terminal(client, host, success(reply)).await;
            assert_eq!(operation.state, OperationState::Failed, "{operation:?}");
            assert_eq!(operation.error.unwrap().code, expected);
            assert!(
                timeout(Duration::from_millis(100), listener.accept())
                    .await
                    .is_err()
            );
        }
    };
    failed_ca_open("PERMISSION_DENIED").await;
    grant(
        auth,
        operator,
        client,
        &file_target,
        &["metadata.read", "content.read"],
    );

    let next_tls = || async {
        let (socket, _) = listener.accept().await.unwrap();
        acceptor.accept(socket).await
    };
    let default_params =
        json!({"configuration":SerialConfiguration::default(),"transportParams":{"url":url}});
    let (_, refused) = tokio::join!(
        plugin_open_failure(client, host, device, default_params),
        timeout(WAIT, next_tls()),
    );
    assert!(refused.unwrap().is_err());
    let (session, peer) = tokio::join!(
        open_session(client, host, device, pinned.clone()),
        timeout(WAIT, async {
            accept_async(next_tls().await.unwrap()).await.unwrap()
        }),
    );
    let mut peer = peer.unwrap();
    grant(
        auth,
        operator,
        client,
        &session,
        &["metadata.read", "content.read", "device.modify"],
    );
    completed(client, host, tx_call(client, &session, &[0, 255])).await;
    assert_eq!(
        timeout(WAIT, peer.next()).await.unwrap().unwrap().unwrap(),
        Message::Binary([0, 255].as_slice().into())
    );
    peer.send(Message::Text("verified".into())).await.unwrap();
    let raw = client.connect_raw().await.unwrap();
    let echoed = timeout(WAIT, async {
        loop {
            let QueryResult::StreamRead(page) = query_result(success(raw.request(RpcRequest::Query(query(
                client, "stream.read", &session,
                json!({"sessionId":session.session_id,"sessionEpoch":session.session_epoch,"startEventSeq":"1","maxEvents":"20","maxBytes":"65536"}),
            ))).await.unwrap())) else { panic!("Expected TLS Raw events") };
            if let Some(rx) = page.events.into_iter().find_map(|event| match event.payload {
                RawPayload::Rx(rx) => Some(rx),
                _ => None,
            }) {
                break rx;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.unwrap();
    assert_eq!(
        STANDARD.decode(echoed.bytes_base64.as_str()).unwrap(),
        b"verified"
    );
    raw.close().await.unwrap();
    tokio::join!(
        completed(
            client,
            host,
            call(client, "session.close", &session, json!({}))
        ),
        async {
            assert!(matches!(
                timeout(WAIT, peer.next()).await.unwrap(),
                Some(Ok(Message::Close(_)))
            ));
            peer.flush().await.unwrap();
            peer.get_mut().shutdown().await.unwrap();
        },
    );
    drop(peer);

    auth.revoke(
        operator,
        RevokeParams {
            actor_id: client.attachment().actor_id.clone(),
            permissions: vec!["content.read".into()],
            targets: vec![file_target.clone()],
        },
    )
    .unwrap();
    failed_ca_open("PERMISSION_DENIED").await;
    grant(auth, operator, client, &file_target, &["content.read"]);
    std::fs::write(&ca_path, format!("{ca}\n")).unwrap();
    failed_ca_open("SOURCE_CHANGED").await;
    println!(
        "bundled_websocket_tls trusted_ca=true tx=00ff rx=verified default_ca_refused=true denied_or_revoked_zero=true changed_source_zero=true"
    );

    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    check_system_client_identity_admission(admin, client, host, device, listener).await;
}

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
async fn check_system_client_identity_admission(
    admin: &HostClient,
    client: &HostClient,
    host: &Target,
    device: &Target,
    listener: TcpListener,
) {
    let endpoint = format!("wss://{}/device", listener.local_addr().unwrap());
    let params = json!({"configuration":SerialConfiguration::default(),"transportParams":{
        "url":endpoint,"clientCertificateSha256":"0".repeat(64)
    }});
    let run = |call: Call| async move {
        let reply = client.request(RpcRequest::Invoke(call)).await.unwrap();
        let operation = wait_for_terminal(client, host, success(reply)).await;
        assert_eq!(operation.state, OperationState::Failed, "{operation:?}");
        operation.error.unwrap().code
    };
    assert_eq!(
        run(call(client, "device.open", device, params.clone())).await,
        "PERMISSION_DENIED"
    );

    let authorize = |open: &Call| {
        let request: OpenParams =
            serde_json::from_value(serde_json::to_value(&open.params).unwrap()).unwrap();
        json!({
            "actorId":client.attachment().actor_id,
            "clientId":client.attachment().client_id,
            "deviceId":device.id,
            "openRequestId":open.request_id,
            "openParamsDigest":format!("{:x}", Sha256::digest(serde_json::to_vec(&request).unwrap())),
        })
    };
    let open = call(client, "device.open", device, params.clone());
    let rejected = client
        .request(RpcRequest::Invoke(call(
            client,
            "auth.authorizeDeviceIdentity",
            host,
            authorize(&open),
        )))
        .await
        .unwrap();
    assert!(
        matches!(rejected, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
    );

    let mut changed = call(client, "device.open", device, params.clone());
    let original = authorize(&changed);
    let operation = completed(
        admin,
        host,
        call(admin, "auth.authorizeDeviceIdentity", host, original),
    )
    .await;
    assert!(
        matches!(operation.result, Some(ActionResult::DeviceIdentityGranted(grant)) if grant.open_request_id == changed.request_id)
    );
    let mut different = params.clone();
    different["transportParams"]["url"] = json!(format!("{endpoint}/other"));
    changed.params = serde_json::from_value(different).unwrap();
    assert_eq!(run(changed).await, "PERMISSION_DENIED");

    completed(
        admin,
        host,
        call(
            admin,
            "auth.authorizeDeviceIdentity",
            host,
            authorize(&open),
        ),
    )
    .await;
    assert_eq!(run(open).await, "TLS_CLIENT_IDENTITY_UNAVAILABLE");
    assert_eq!(
        run(call(client, "device.open", device, params)).await,
        "PERMISSION_DENIED"
    );
    assert!(
        timeout(Duration::from_millis(150), listener.accept())
            .await
            .is_err()
    );
    println!(
        "bundled_system_client_identity platform={} local_control_only=true endpoint_bound=true missing_system_identity_refused=true peer_connections=0",
        std::env::consts::OS
    );
}

async fn check_bundled_udp(
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
) {
    use tokio::net::UdpSocket;

    let scoped = support::scoped_ipv6_test_endpoint();
    let endpoints = [
        (
            "ipv4",
            SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            "127.0.0.1",
        ),
        ("ipv6", SocketAddr::from((Ipv6Addr::LOCALHOST, 0)), "::1"),
    ]
    .into_iter()
    .chain(
        scoped
            .as_ref()
            .map(|(bind, address)| ("ipv6", *bind, address.as_str())),
    );
    let mut prior_epoch = None;
    for (family, bind, address) in endpoints {
        let peer = bind_udp_test_peer(bind).await;
        let port = peer.local_addr().unwrap().port();
        let params = json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {
                "family": family, "mode": "unicast", "host": address,
                "port": port, "localAddress": address,
            },
        });
        if prior_epoch.is_none() {
            denied(
                client
                    .request(RpcRequest::Invoke(call(
                        client,
                        "device.open",
                        device,
                        params.clone(),
                    )))
                    .await
                    .unwrap(),
            );
            grant(auth, operator, client, device, &["device.modify"]);
        }
        let session = open_session(client, host, device, params).await;
        assert!(session.session_epoch > prior_epoch);
        prior_epoch = session.session_epoch;
        grant(
            auth,
            operator,
            client,
            &session,
            &["metadata.read", "content.read", "device.modify"],
        );
        let raw = client.connect_raw().await.unwrap();
        let QueryResult::Session(snapshot) = query_result(success(
            client
                .request(RpcRequest::Query(query(
                    client,
                    "session.get",
                    &session,
                    json!({}),
                )))
                .await
                .unwrap(),
        )) else {
            panic!("Expected the UDP session");
        };
        assert_eq!(snapshot.capabilities.semantics, TransportSemantics::Message);
        let sample = [0, 255, 13, 10];
        let sent = completed(client, host, tx_call(client, &session, &sample)).await;
        assert!(matches!(
            sent.result,
            Some(ActionResult::Tx(TxReceipt {
                outcome: TxOutcome::Accepted,
                ..
            }))
        ));
        let mut packet = [0; 16];
        let (length, source) = timeout(WAIT, peer.recv_from(&mut packet))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(&packet[..length], &sample);
        assert_eq!(source.ip(), bind.ip());
        let mut sender = bind;
        sender.set_port(source.port());

        let payload = vec![0x81; 20_001];
        assert_eq!(peer.send_to(&[], sender).await.unwrap(), 0);
        assert_eq!(peer.send_to(&payload, sender).await.unwrap(), payload.len());
        let fragments = wait_for_rx_chunks(client, &raw, &session, 3).await;
        let [empty, first, last] = fragments.as_slice() else {
            panic!("Expected the empty datagram and two fragments");
        };
        let message = |rx: &RxPayload| rx.message.clone().expect("Datagram metadata");
        assert_eq!(message(empty).message_length.get(), 0);
        assert_eq!(empty.byte_start, empty.byte_end);
        assert_eq!(message(empty).message_type, "datagram");
        assert_ne!(message(empty).message_id, message(first).message_id);
        assert_eq!(message(first).message_id, message(last).message_id);
        assert_eq!(message(last).fragment_offset.get(), 16384);
        assert_eq!(message(last).message_length.get(), payload.len() as u64);
        let received = [first, last]
            .into_iter()
            .flat_map(|rx| STANDARD.decode(rx.bytes_base64.as_str()).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(received, payload);
        raw.close().await.unwrap();
        completed(
            client,
            host,
            call(client, "session.close", &session, json!({})),
        )
        .await;
        let reclaimed = UdpSocket::bind(sender).await.unwrap();
        drop(reclaimed);
        eprintln!(
            "bundled_udp family={family} scoped={} sent_bytes={length} datagram_bytes={} empty_events=1 raw_fragments=2 port_rebound=true",
            address.contains('%'),
            payload.len(),
        );
    }
    if let Some(fixture) = udp_interfaces::Fixture::from_environment() {
        udp_interfaces::check(client, auth, operator, host, device, &fixture).await;
    }
}

async fn bind_udp_test_peer(address: impl tokio::net::ToSocketAddrs) -> tokio::net::UdpSocket {
    let peer = tokio::net::UdpSocket::bind(address).await.unwrap();
    #[cfg(target_os = "macos")]
    {
        use std::os::fd::AsRawFd;

        // Darwin's default send buffer is smaller than the 20,001-byte test datagram.
        let capacity: libc::c_int = 32 * 1024;
        // SAFETY: the live socket borrows a correctly sized integer for this synchronous call.
        let result = unsafe {
            libc::setsockopt(
                peer.as_raw_fd(),
                libc::SOL_SOCKET,
                libc::SO_SNDBUF,
                std::ptr::from_ref(&capacity).cast(),
                std::mem::size_of_val(&capacity) as libc::socklen_t,
            )
        };
        assert_eq!(result, 0, "{}", std::io::Error::last_os_error());
    }
    peer
}

fn capture_target(host: &Target, reference: &ObjectRef) -> Target {
    Target {
        kind: reference.kind.clone(),
        id: reference.id.clone(),
        ..host.clone()
    }
}

async fn start_test_recording(
    admin: &HostClient,
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    session: &Target,
    path: &Path,
) -> (Box<OperationResult>, ObjectRef) {
    let registered = completed(
        admin,
        host,
        call(
            admin,
            "file.register",
            host,
            json!({
                "path": path, "purpose": "capture_target",
            }),
        ),
    )
    .await;
    let Some(ActionResult::FileMetadata(archive)) = registered.result else {
        panic!("Expected archive reference");
    };
    let destination = capture_target(host, &archive.file_ref);
    grant(
        auth,
        operator,
        client,
        &destination,
        &["workspace.modify", "content.read", "metadata.read"],
    );
    let mut record = call(
        client,
        "capture.start",
        &destination,
        json!({
            "sessionRefs": [session], "targetRef": archive.file_ref, "overflowPolicy": "stop",
        }),
    );
    record.execution_mode = Some(ExecutionMode::Independent);
    let RpcResult::Operation(owner) =
        success(client.request(RpcRequest::Invoke(record)).await.unwrap())
    else {
        panic!("Expected capture operation");
    };
    let owner_id = owner.operation.operation_id.clone();
    let live = timeout(WAIT, async {
        loop {
            let RpcResult::Operation(observed) = success(
                client
                    .request(RpcRequest::OperationGet(query(
                        client,
                        "operation.get",
                        host,
                        json!({"operationId":owner_id}),
                    )))
                    .await
                    .unwrap(),
            ) else {
                panic!("Expected capture status");
            };
            if let Some(ActionResult::Reference(result)) = observed.operation.result {
                break result.result_ref;
            }
            assert!(
                !observed.operation.state.is_terminal(),
                "{:?}",
                observed.operation.error
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();

    (owner, live)
}

async fn seal_test_recording(
    client: &HostClient,
    raw: &serial_workbench_client::RawConnection,
    host: &Target,
    owner: Box<OperationResult>,
    live: &ObjectRef,
    minimum: u64,
) -> CaptureTailResult {
    timeout(WAIT, async {
        loop {
            let QueryResult::CaptureStatus(progress) = query_result(success(
                client
                    .request(RpcRequest::Query(query(
                        client,
                        "capture.status",
                        &capture_target(host, live),
                        json!({"captureRef":live}),
                    )))
                    .await
                    .unwrap(),
            )) else {
                panic!("Expected live capture");
            };
            if progress.summary.watermarks.written.get() >= minimum {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    completed(
        client,
        host,
        call(
            client,
            "capture.stop",
            &capture_target(host, live),
            json!({"captureRef":live}),
        ),
    )
    .await;
    let finished = wait_for_terminal(client, host, RpcResult::Operation(owner)).await;
    assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
    let Some(ActionResult::CaptureStatus(status)) = finished.result else {
        panic!("Expected finished recording reference");
    };
    assert!(status.summary.container_complete && status.summary.source_continuous);
    let QueryResult::CaptureTail(capture) = query_result(success(
        raw.request(RpcRequest::Query(query(
            client,
            "capture.tail",
            &capture_target(host, &status.capture_ref),
            json!({"captureRef":status.capture_ref,"maxRecords":"30","maxBytes":"65536"}),
        )))
        .await
        .unwrap(),
    )) else {
        panic!("Expected recorded instances");
    };
    capture
}

async fn check_messages(
    admin: &HostClient,
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
    path: &Path,
) {
    assert_eq!(admin.attachment().client_id, client.attachment().client_id);
    let peer = bind_udp_test_peer((Ipv4Addr::LOCALHOST, 0)).await;
    grant(auth, operator, client, device, &["device.modify"]);
    let session = open_session(
        client,
        host,
        device,
        json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {"port": peer.local_addr().unwrap().port()},
        }),
    )
    .await;
    grant(
        auth,
        operator,
        client,
        &session,
        &["metadata.read", "content.read", "device.modify"],
    );
    let QueryResult::Session(snapshot) = query_result(success(
        client
            .request(RpcRequest::Query(query(
                client,
                "session.get",
                &session,
                json!({}),
            )))
            .await
            .unwrap(),
    )) else {
        panic!("Expected negotiated message session");
    };
    assert_eq!(snapshot.capabilities.semantics, TransportSemantics::Message);
    let (owner, live) = start_test_recording(
        admin,
        client,
        auth,
        operator,
        host,
        &session,
        &path.join("message-recording"),
    )
    .await;

    let sent = completed(client, host, tx_call(client, &session, b"probe")).await;
    assert!(matches!(
        sent.result,
        Some(ActionResult::Tx(TxReceipt {
            outcome: TxOutcome::Accepted,
            ..
        }))
    ));
    let mut packet = [0; 16];
    let (length, address) = timeout(WAIT, peer.recv_from(&mut packet))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(&packet[..length], b"probe");
    let text = "T测试".as_bytes();
    let binary = vec![0xa5; 20_001];
    for bytes in [text, &[][..], &binary] {
        assert_eq!(peer.send_to(bytes, address).await.unwrap(), bytes.len());
    }
    let raw = client.connect_raw().await.unwrap();
    let chunks = wait_for_rx_chunks(client, &raw, &session, 4).await;
    assert_eq!(chunks.len(), 4, "Idle reads must not create RX events");
    let [short, zero, head, tail] = chunks.as_slice() else {
        unreachable!()
    };
    let decode = |chunk: &RxPayload| STANDARD.decode(chunk.bytes_base64.as_str()).unwrap();
    assert_eq!(decode(short), text);
    assert!(decode(zero).is_empty());
    assert_eq!(zero.byte_start, zero.byte_end);
    let second = tail.message.as_ref().unwrap();
    let first = head.message.as_ref().unwrap();
    assert_eq!(short.message.as_ref().unwrap().message_type, "text");
    let empty = zero.message.as_ref().unwrap();
    assert_eq!(empty.message_type, "datagram");
    assert_eq!(empty.message_length.get(), 0);
    assert_eq!(head.byte_start, zero.byte_end);
    assert_eq!(first.message_id, second.message_id);
    assert_ne!(first.message_id, empty.message_id);
    assert_eq!(first.message_type, "binary");
    assert_eq!(second.message_type, "binary");
    assert_eq!(first.fragment_offset.get(), 0);
    assert_eq!(second.fragment_offset.get(), 16384);
    assert_eq!(first.message_length.get(), 20_001);
    assert_eq!(first.message_length, second.message_length);
    assert_eq!([decode(head), decode(tail)].concat(), binary);
    assert_eq!(head.byte_end, tail.byte_start);

    let ambiguous = wait_for_terminal(
        client,
        host,
        success(
            client
                .request(RpcRequest::Invoke(tx_call(client, &session, b"partial")))
                .await
                .unwrap(),
        ),
    )
    .await;
    let Some(ActionResult::Tx(receipt)) = ambiguous.result else {
        panic!("Expected unknown write evidence");
    };
    assert_eq!(receipt.outcome, TxOutcome::Unknown);
    assert_eq!(
        receipt.unknown_ranges,
        vec![ByteRange {
            start: 0.into(),
            end: 7.into()
        }]
    );

    let capture = seal_test_recording(client, &raw, host, owner, &live, 8).await;
    for expected in [short, zero] {
        assert!(capture.records.iter().any(|record| matches!(record, ReplayRecord::Inline { record, .. }
            if matches!(&record.entry, CaptureEntry::Event(event) if matches!(&event.payload, RawPayload::Rx(rx) if rx == expected)))),
            "Recorded message is missing its original metadata");
    }
    assert_eq!(session_state(client, &session).await, SessionState::Open);
    peer.send_to(&[0xfa, 0xce], address).await.unwrap();
    timeout(WAIT, async {
        loop {
            if session_state(client, &session).await == SessionState::Disconnected {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    raw.close().await.unwrap();
    eprintln!(
        "node_message fixture=udp text_bytes={} empty_events=1 binary_bytes={} fragments=2 recorded_metadata=true partial_write_unknown=true eof_disconnected=true",
        text.len(),
        binary.len()
    );
}
fn grant(
    auth: &AuthService,
    operator: &AuthenticatedActor,
    client: &HostClient,
    target: &Target,
    permissions: &[&str],
) {
    auth.authorize(
        operator,
        AuthorizeParams {
            client_id: client.attachment().client_id.clone(),
            permissions: permissions
                .iter()
                .map(|value| (*value).to_owned())
                .collect(),
            targets: vec![target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
}

fn call(client: &HostClient, action: &str, target: &Target, params: Value) -> Call {
    let query = query(client, action, target, params);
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
        expected_revision: None,
        lease_id: None,
        execution_mode: None,
        workspace_startup: None,
        reveal_target: query.reveal_target,
    }
}

pub(super) fn tx_call(client: &HostClient, session: &Target, bytes: &[u8]) -> Call {
    call(
        client,
        "session.tx",
        session,
        json!({"bytesBase64":STANDARD.encode(bytes),"writeWaitMs":"1000"}),
    )
}

async fn settlement(client: &HostClient, host: &Target, result: RpcResult) -> Operation {
    let settled = wait_for_terminal(client, host, result).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    settled
}

async fn wait_for_terminal(client: &HostClient, host: &Target, result: RpcResult) -> Operation {
    let RpcResult::Operation(result) = result else {
        panic!("Expected accepted Operation")
    };
    let operation_id = result.operation.operation_id;
    let action = result.operation.action_id;
    let mut state = result.operation.state;
    // 安装与启动恢复共用管理名额，排队也计入 Host 的安装期限。
    let budget = if action.as_str() == "node.packages.install" {
        serial_workbench_host::node_packages::NodePackageLimits::default().timeout
    } else {
        WAIT
    };
    let started = tokio::time::Instant::now();
    timeout(budget, async {
        loop {
            let reply = client
                .request(RpcRequest::OperationGet(query(
                    client,
                    "operation.get",
                    host,
                    json!({"operationId":operation_id}),
                )))
                .await
                .unwrap();
            let RpcResult::Operation(result) = success(reply) else {
                panic!("Expected operation.get receipt")
            };
            state = result.operation.state;
            if state.is_terminal() {
                if action.as_str() == "node.packages.install" {
                    eprintln!("transport install operation={operation_id} elapsed_ms={} state={state:?}", started.elapsed().as_millis());
                }
                break result.operation;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("Transport operation {action} ({operation_id}) did not settle within {budget:?}, last state {state:?}"))
}

pub(super) async fn completed(client: &HostClient, host: &Target, call: Call) -> Operation {
    settlement(
        client,
        host,
        success(client.request(RpcRequest::Invoke(call)).await.unwrap()),
    )
    .await
}

pub(super) async fn open_session(
    client: &HostClient,
    host: &Target,
    device: &Target,
    params: Value,
) -> Target {
    let opened = completed(client, host, call(client, "device.open", device, params)).await;
    let Some(ActionResult::Opened(opened)) = opened.result else {
        panic!("Expected a Host-owned session");
    };
    assert!(!opened.reused);
    Target {
        host_id: host.host_id.clone(),
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
    }
}

async fn connect_peer(listener: Option<&TcpListener>, endpoint: std::net::SocketAddr) -> TcpStream {
    if let Some(listener) = listener {
        let (peer, address) = timeout(WAIT, listener.accept()).await.unwrap().unwrap();
        assert!(address.ip().is_loopback());
        peer
    } else {
        timeout(WAIT, TcpStream::connect(endpoint))
            .await
            .unwrap()
            .unwrap()
    }
}

pub(super) async fn plugin_open_failure(
    client: &HostClient,
    host_target: &Target,
    device: &Target,
    open_params: Value,
) -> HostError {
    let request = call(client, "device.open", device, open_params);
    let attempt = client
        .request(RpcRequest::Invoke(request.clone()))
        .await
        .unwrap();
    let terminal = wait_for_terminal(client, host_target, success(attempt)).await;
    assert_eq!(terminal.state, OperationState::Failed, "{terminal:?}");
    assert!(terminal.result.is_none(), "{terminal:?}");
    let repeated = client.request(RpcRequest::Invoke(request)).await.unwrap();
    let RpcResult::Operation(repeated) = success(repeated) else {
        panic!("Expected the replayed operation");
    };
    assert_eq!(repeated.operation.operation_id, terminal.operation_id);
    assert_eq!(repeated.operation.error, terminal.error);
    let error = terminal.error.unwrap();
    assert_eq!(error.code, "PLUGIN_TRANSPORT_OPEN_FAILED");
    error
}

async fn accept_rfc2217(listener: &TcpListener, different_baud: bool) -> TcpStream {
    let (mut peer, address) = timeout(WAIT, listener.accept()).await.unwrap().unwrap();
    assert_eq!(address.ip(), listener.local_addr().unwrap().ip());
    let mut options = [0; 9];
    timeout(WAIT, peer.read_exact(&mut options))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(options, [255, 251, 0, 255, 253, 0, 255, 251, 44]);
    timeout(
        WAIT,
        peer.write_all(&[255, 253, 0, 255, 251, 0, 255, 253, 44]),
    )
    .await
    .unwrap()
    .unwrap();
    let expected: &[&[u8]] = &[&[1, 0, 1, 194, 0], &[2, 8], &[3, 1], &[4, 1], &[5, 1]];
    for &setting in expected {
        let mut frame = vec![255, 250, 44];
        frame.extend_from_slice(setting);
        frame.extend_from_slice(&[255, 240]);
        let mut received = vec![0; frame.len()];
        timeout(WAIT, peer.read_exact(&mut received))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(received, frame);
        if different_baud {
            timeout(
                WAIT,
                peer.write_all(&[255, 250, 44, 101, 0, 0, 37, 128, 255, 240]),
            )
            .await
            .unwrap()
            .unwrap();
            return peer;
        }
        frame[3] += 100;
        timeout(WAIT, peer.write_all(&frame))
            .await
            .unwrap()
            .unwrap();
    }
    peer
}

async fn peer_eof(peer: &mut TcpStream) {
    let mut byte = [0];
    assert_eq!(
        timeout(WAIT, peer.read(&mut byte))
            .await
            .expect("Peer did not close")
            .unwrap(),
        0
    );
}

async fn verify_mapped_faults(
    client: &HostClient,
    host: &Target,
    session: &Target,
    raw: &serial_workbench_client::RawConnection,
    peer: &mut TcpStream,
    recording: (Box<OperationResult>, ObjectRef),
    mut source_offset: u64,
) {
    let (owner, live) = recording;
    let mapping = CharacterRemapRules {
        newline: CharacterRemapNewline::Crlf,
        backspace: CharacterRemapBackspace::Keep,
        letter_case: CharacterRemapCase::Upper,
        replacements: vec![],
    };
    let digest = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&mapping).unwrap())
    );
    let mut receipts = Vec::new();
    for (original, mapped, on_wire, outcome) in [
        (
            "\n",
            b"\r\n".as_slice(),
            b"\r".as_slice(),
            TxOutcome::Partial,
        ),
        (
            "q\n",
            b"Q\r\n".as_slice(),
            b"Q\r\n".as_slice(),
            TxOutcome::Unknown,
        ),
    ] {
        let params = json!({
            "bytesBase64":STANDARD.encode(mapped), "writeWaitMs":"1000",
            "sourceText":{"utf8Base64":STANDARD.encode(original),"encoding":"utf-8","mapping":mapping},
            "transforms":[{"id":CHARACTER_REMAP_TRANSFORM_ID, "version":CHARACTER_REMAP_TRANSFORM_VERSION,
                "configurationDigest":digest}],
        });
        let request = call(client, "session.tx", session, params.clone());
        let accepted = success(
            client
                .request(RpcRequest::Invoke(request.clone()))
                .await
                .unwrap(),
        );
        let settled = wait_for_terminal(client, host, accepted).await;
        let Some(ActionResult::Tx(receipt)) = settled.result else {
            panic!("Mapped TX must retain its receipt");
        };
        assert_eq!(receipt.operation_id, settled.operation_id);
        assert_eq!(receipt.outcome, outcome);
        assert_eq!(receipt.byte_start.get(), source_offset);
        source_offset += mapped.len() as u64;
        assert_eq!(receipt.byte_end.get(), source_offset);
        assert_eq!(
            STANDARD.decode(receipt.bytes_base64.as_str()).unwrap(),
            mapped
        );
        if outcome == TxOutcome::Partial {
            assert_eq!(settled.state, OperationState::Succeeded);
            assert_eq!(
                receipt.accepted_ranges,
                vec![ByteRange {
                    start: 0.into(),
                    end: 1.into()
                }]
            );
            assert!(receipt.unknown_ranges.is_empty());
            assert_eq!(
                receipt.backend_error.as_ref().unwrap().code,
                "PARTIAL_WRITE"
            );
        } else {
            assert_eq!(settled.state, OperationState::Unknown);
            assert!(receipt.accepted_ranges.is_empty());
            assert_eq!(
                receipt.unknown_ranges,
                vec![ByteRange {
                    start: 0.into(),
                    end: (mapped.len() as u64).into()
                }]
            );
        }

        let mut received = vec![0; on_wire.len()];
        timeout(WAIT, peer.read_exact(&mut received))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(received, on_wire);
        let duplicate = success(client.request(RpcRequest::Invoke(request)).await.unwrap());
        let RpcResult::Operation(duplicate) = duplicate else {
            panic!("Expected same-request receipt");
        };
        assert_eq!(duplicate.operation.operation_id, settled.operation_id);
        let input = query(
            client,
            "operation.input",
            host,
            json!({"operationId":settled.operation_id}),
        );
        let QueryResult::OperationInput(OperationInput::Tx(input)) = query_result(success(
            raw.request(RpcRequest::Query(input)).await.unwrap(),
        )) else {
            panic!("Expected the retained mapped request");
        };
        assert_eq!(serde_json::to_value(input).unwrap(), params);
        receipts.push(receipt);
    }
    let mut extra = [0];
    assert!(
        timeout(Duration::from_millis(120), peer.read(&mut extra))
            .await
            .is_err()
    );
    let QueryResult::StreamRead(page) = query_result(success(
        raw.request(RpcRequest::Query(query(
            client,
            "stream.read",
            session,
            json!({
                "sessionId":session.session_id, "sessionEpoch":session.session_epoch,
                "startEventSeq":"1", "maxEvents":"20", "maxBytes":"65536",
            }),
        )))
        .await
        .unwrap(),
    )) else {
        panic!("Expected Raw events");
    };
    let raw_writes = page
        .events
        .into_iter()
        .filter(|event| match &event.payload {
            RawPayload::Tx(receipt) => receipts
                .iter()
                .any(|entry| entry.operation_id == receipt.operation_id),
            RawPayload::TxIntent(intent) => receipts
                .iter()
                .any(|entry| entry.operation_id == intent.operation_id),
            _ => false,
        })
        .collect::<Vec<_>>();
    assert_eq!(raw_writes.len(), 4);
    for receipt in &receipts {
        assert!(raw_writes.iter().any(
            |event| matches!(&event.payload, RawPayload::Tx(result) if result.as_ref() == receipt)
        ));
        assert!(raw_writes.iter().any(|event| matches!(&event.payload, RawPayload::TxIntent(intent)
            if intent.operation_id == receipt.operation_id && intent.bytes_base64 == receipt.bytes_base64
               && intent.byte_start == receipt.byte_start && intent.byte_end == receipt.byte_end)));
    }
    let capture =
        seal_test_recording(client, raw, host, owner, &live, raw_writes.len() as u64).await;
    let archived = capture
        .records
        .into_iter()
        .filter_map(|record| match record {
            ReplayRecord::Inline { record, .. } => match record.entry {
                CaptureEntry::Event(event)
                    if matches!(event.payload, RawPayload::Tx(_) | RawPayload::TxIntent(_)) =>
                {
                    Some(*event)
                }
                _ => None,
            },
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(archived, raw_writes);
    completed(
        client,
        host,
        call(client, "session.close", session, json!({})),
    )
    .await;
    peer_eof(peer).await;
    eprintln!(
        "mapped_faults partial_peer_hex=0D unknown_peer_hex=510D0A source_ranges=5..7,7..10 raw_and_archive_exact=true same_request_reused=true"
    );
}

async fn verify_owner_exit(
    client: &HostClient,
    manager: &HostClient,
    host: &Target,
    device: &Target,
    session: &Target,
    peer: &mut TcpStream,
) -> Operation {
    let payload = [0, 0x7e, 0x80, 0xff];
    let accepted = success(
        client
            .request(RpcRequest::Invoke(tx_call(client, session, &payload)))
            .await
            .unwrap(),
    );
    let (operation, ()) = tokio::join!(wait_for_terminal(client, host, accepted), async {
        let mut observed = [0; 4];
        timeout(WAIT, peer.read_exact(&mut observed))
            .await
            .expect("TCP peer did not receive the dispatched bytes")
            .unwrap();
        assert_eq!(observed, payload);
        let mut extra = [0];
        match timeout(WAIT, peer.read(&mut extra)).await.unwrap() {
            Ok(0) => {}
            Err(error) if error.kind() == std::io::ErrorKind::ConnectionReset => {}
            other => panic!("Expected peer closure without extra bytes: {other:?}"),
        }
    });
    let Some(ActionResult::Tx(receipt)) = operation.result.as_ref() else {
        panic!("Expected a durable TX receipt: {operation:?}");
    };
    assert_eq!(operation.state, OperationState::Unknown);
    assert_eq!(receipt.outcome, TxOutcome::Unknown);
    assert!(receipt.accepted_ranges.is_empty());
    assert_eq!(
        receipt.unknown_ranges,
        vec![ByteRange {
            start: 0.into(),
            end: (payload.len() as u64).into()
        }]
    );

    let stopped = timeout(WAIT, async {
        loop {
            let RpcResult::Query(QueryResult::NodePackageRuntime(status)) = success(
                manager
                    .request(RpcRequest::Query(query(
                        manager,
                        "node.packages.runtime",
                        host,
                        json!({"id":PACKAGE}),
                    )))
                    .await
                    .unwrap(),
            ) else {
                panic!("Expected the package runtime status");
            };
            if status.phase == NodePackageRuntimePhase::Failed {
                break status;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Host did not observe the provider process exit");
    assert!(stopped.error.is_some(), "{stopped:?}");
    assert_provider_removed(client, host, device).await;
    eprintln!(
        "transport tx={} actual_peer_bytes={} accepted_bytes=0 unknown_bytes={} provider_process_exited=true",
        operation.operation_id,
        payload.len(),
        payload.len(),
    );
    operation
}

async fn assert_provider_removed(client: &HostClient, host: &Target, device: &Target) {
    for action in ["device.list", "device.refresh"] {
        let RpcResult::Query(QueryResult::Devices(directory)) = success(
            client
                .request(RpcRequest::Query(query(client, action, host, json!({}))))
                .await
                .unwrap(),
        ) else {
            panic!("Expected device directory from {action}");
        };
        assert!(
            !directory
                .devices
                .iter()
                .any(|item| item.device_id == device.id),
            "Retired provider returned by {action}: {directory:?}"
        );
    }
}

async fn package_list(manager: &HostClient, host: &Target) -> NodePackageListResult {
    let QueryResult::NodePackages(packages) = query_result(success(
        manager
            .request(RpcRequest::Query(query(
                manager,
                "node.packages.list",
                host,
                json!({}),
            )))
            .await
            .unwrap(),
    )) else {
        panic!("Expected the package registry revision")
    };
    packages
}

async fn install_signed_provider(
    admin: &HostClient,
    manager: &HostClient,
    host: &Target,
    profile: &Path,
    program: Vec<u8>,
    scenario: TransportScenario,
    package_id: &str,
) -> NodePackageChangeResult {
    let key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let key_digest = format!("{:x}", Sha256::digest(key));
    let mut approve = call(
        admin,
        "node.sources.approveKey",
        host,
        json!({"source":"test-source","keyId":"test-key","publicKey":key,"publicKeySha256":key_digest}),
    );
    approve.expected_revision = Some(0.into());
    completed(admin, host, approve).await;
    let (entry, wrapped) = if scenario == TransportScenario::OwnerExit {
        (
            EXIT_DURING_WRITE
                .replace(
                    "__SWB_TEST_OWNER_EXIT_MARKER__",
                    &serde_json::to_string(&profile.join(OWNER_EXIT_MARKER)).unwrap(),
                )
                .into_bytes(),
            Some(program),
        )
    } else if scenario == TransportScenario::MappedFaults {
        (
            include_bytes!("mapped_faults_provider.mjs").to_vec(),
            Some(program),
        )
    } else {
        (program, None)
    };
    let mut payload = BTreeMap::from([
        (
            "manifest.json".into(),
            if scenario == TransportScenario::PairedPipe {
                include_bytes!(
                    "../../../../packages/plugin-sdk/examples/reference-pipe/manifest.json"
                )
                .to_vec()
            } else if scenario == TransportScenario::BleSimulator {
                include_bytes!(
                    "../../../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json"
                )
                .to_vec()
            } else if scenario == TransportScenario::Mqtt {
                include_bytes!(
                    "../../../../packages/plugin-sdk/examples/reference-mqtt/manifest.json"
                )
                .to_vec()
            } else if scenario == TransportScenario::Rfc2217 {
                include_bytes!(
                    "../../../../packages/plugin-sdk/examples/reference-rfc2217/manifest.json"
                )
                .to_vec()
            } else {
                include_bytes!(
                    "../../../../packages/plugin-sdk/examples/reference-transport/manifest.json"
                )
                .to_vec()
            },
        ),
        ("dist/main.mjs".into(), entry),
        (
            "LICENSE".into(),
            include_bytes!("../../../../LICENSE").to_vec(),
        ),
        (
            "NOTICE".into(),
            include_bytes!("../../../../NOTICE").to_vec(),
        ),
    ]);
    if let Some(wrapped) = wrapped {
        payload.insert("dist/transport.mjs".into(), wrapped);
    }
    let archive_path = profile.join("signed-reference-transport.zip");
    std::fs::write(&archive_path, archive(&with_metadata(payload, true))).unwrap();
    install_archive(admin, manager, host, &archive_path, package_id).await
}

async fn install_archive(
    admin: &HostClient,
    manager: &HostClient,
    host: &Target,
    archive_path: &Path,
    package_id: &str,
) -> NodePackageChangeResult {
    let registered = completed(
        admin,
        host,
        call(
            admin,
            "file.register",
            host,
            json!({"path":archive_path,"purpose":"read_file"}),
        ),
    )
    .await;
    let Some(ActionResult::FileMetadata(reference)) = registered.result else {
        panic!("Expected a registered signed archive");
    };
    let installed = package_change(
        manager, host, "node.packages.install",
        json!({"archiveRef":reference.file_ref,"source":{"kind":"trusted","source":"test-source","keyId":"test-key"}}),
        package_list(manager,host).await.revision,
    ).await;
    assert!(installed.package.source_verified);
    assert!(!installed.package.enabled && !installed.package.execution_approved);
    assert_eq!(installed.package.id.as_str(), package_id);
    let trust = package_change(
        admin,
        host,
        "node.packages.confirmExecutionTrust",
        json!({"id":package_id,"archiveSha256":installed.package.archive_sha256}),
        installed.revision,
    )
    .await;
    assert!(trust.package.execution_approved);
    let enabled = package_change(
        manager,
        host,
        "node.packages.setEnabled",
        json!({"id":package_id,"archiveSha256":trust.package.archive_sha256,"enabled":true}),
        trust.revision,
    )
    .await;
    assert!(enabled.package.enabled);
    enabled
}

async fn package_change(
    admin: &HostClient,
    host: &Target,
    action: &str,
    params: Value,
    revision: U64,
) -> NodePackageChangeResult {
    let mut call = call(admin, action, host, params);
    call.expected_revision = Some(revision);
    let result = completed(admin, host, call).await;
    match result.result {
        Some(
            ActionResult::NodePackageChanged(value) | ActionResult::NodePackageInstalled(value),
        ) => *value,
        other => panic!("Expected a package change receipt: {other:?}"),
    }
}
