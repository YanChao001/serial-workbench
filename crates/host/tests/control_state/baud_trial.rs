//! Exercise the workbench orchestrator and SDK handler against actual Host receipts and Raw pages.
use super::*;
use serde_json::{Value, json};
use std::{
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Invocation {
    action_id: String,
    target: Target,
    params: Value,
    expected_revision: Option<U64>,
    lease_id: Option<Id>,
    execution_mode: ExecutionMode,
}

async fn dispatch(h: &support::Harness, target: &Target, request: Value) -> Value {
    match request["kind"].as_str().unwrap() {
        "session" => json!(h.host.devices().snapshot(target).await.unwrap()),
        "invoke" => {
            let input: Invocation = serde_json::from_value(request["input"].clone()).unwrap();
            assert_eq!(&input.target, target);
            assert!(matches!(
                input.action_id.as_str(),
                "lease.acquire" | "session.configure" | "lease.release"
            ));
            assert_eq!(input.execution_mode, ExecutionMode::Interactive);
            let mut call = h.call(target, &input.action_id, input.params);
            call.lease_id = input.lease_id;
            call.expected_revision = input.expected_revision;
            call.execution_mode = Some(input.execution_mode);
            json!(h.invoke(call).await)
        }
        "wait" => {
            let id: Id = serde_json::from_value(request["operationId"].clone()).unwrap();
            let running = request["running"].as_bool().unwrap();
            let op = h
                .wait_for_operation(&h.actor, &id, |op| {
                    op.state.is_terminal() || (running && op.state == OperationState::Running)
                })
                .await;
            assert_eq!(&op.target, target);
            assert_eq!(
                op.state,
                if running {
                    OperationState::Running
                } else {
                    OperationState::Succeeded
                },
                "{op:?}"
            );
            json!(op)
        }
        "read" => {
            let params: StreamReadParams =
                serde_json::from_value(request["params"].clone()).unwrap();
            assert_eq!(params.session_id, target.id);
            assert_eq!(Some(params.session_epoch), target.session_epoch);
            let page = h
                .host
                .streams()
                .read_prepared(&h.actor, params)
                .await
                .unwrap();
            json!(page.into_parts().0)
        }
        _ => panic!("Unexpected trial request {request}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires the pinned Node runtime and pnpm dependencies"]
async fn configuration_trial_workbench_recognizes_sync_and_restores() {
    let applied = Arc::new(Mutex::new(Vec::new()));
    let history = applied.clone();
    let pending = Arc::new(Mutex::new(None));
    let incoming = pending.clone();
    let h = support::Harness::with_probe(support::Probe {
        on_configured: Some(Box::new(move |config| {
            let rate = config.baud_rate.get();
            history.lock().unwrap().push(rate);
            *pending.lock().unwrap() = match rate {
                19200 => Some(b"UUUX"),
                115200 => Some(b"UUUU"),
                _ => None,
            };
        })),
        read_source: Some(Box::new(move |_, wait| {
            let next = incoming.lock().unwrap().take();
            if next.is_none() {
                std::thread::sleep(wait);
            }
            Ok(ReadBlock {
                bytes: next
                    .map(|data| Arc::from(data.as_slice()))
                    .unwrap_or_default(),
                message: None,
            })
        })),
        ..Default::default()
    })
    .await;
    let target = h.open("sync-peer").await;
    let session = h.host.devices().snapshot(&target).await.unwrap();
    let initial = json!({"session":session,"target":target,"instanceEpoch":h.store.identity().unwrap().instance_epoch});
    let mut node = tokio::process::Command::new("node")
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .arg("scripts/baud-trial-host.mjs")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let result = tokio::time::timeout(Duration::from_secs(30), async {
        let mut input = node.stdin.take().unwrap();
        let mut replies = BufReader::new(node.stdout.take().unwrap()).lines();
        let mut reply = initial;
        loop {
            input
                .write_all(format!("{reply}\n").as_bytes())
                .await
                .unwrap();
            let line = replies
                .next_line()
                .await
                .unwrap()
                .expect("workbench exited before reporting restoration");
            let request: Value = serde_json::from_str(&line).unwrap();
            if request["kind"] == "done" {
                drop(input);
                assert!(node.wait().await.unwrap().success());
                break request["result"].clone();
            }
            reply = dispatch(&h, &target, request).await;
        }
    })
    .await
    .expect("baud trial timed out");
    let restored = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(
        result,
        json!({"status":"detected","baud":"115200","configurationRevision":restored.configuration_revision})
    );
    assert_eq!(*applied.lock().unwrap(), [19200, 115200, 9600]);
    assert_eq!(restored.configuration, session.configuration);
    assert_eq!(restored.tx_gate, TxGate::Ready);
    assert_eq!(h.write_count(), 0);
    h.host.shutdown().await.unwrap();
}
