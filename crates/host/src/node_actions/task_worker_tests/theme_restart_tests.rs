use super::runtime;
use crate::test_support::{id, node_theme::*};
use serde_json::json;
use serial_workbench_core::*;
use std::time::Duration;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_theme_restart_preserves_selection_and_restores_configuration() {
    let fixture = fixture().await;
    let client = &fixture.client;
    let marker = fixture.dir.path().join("theme-queries");
    let program = format!(
        r#"import {{appendFileSync,existsSync}} from 'node:fs';
export function register(context) {{
  context.configuration.registerQuery({configuration}, () => {{
    const first = !existsSync({marker});
    appendFileSync({marker}, String(process.pid)+'\n');
    if (first) process.exit(47);
    return {{}};
  }});
  context.contributions.register({{
    actions: [], queries: [], transports: [], parsers: [], views: [],
    themes: [{theme}], configuration: []
  }});
  return () => {{}};
}}"#,
        configuration = serde_json::to_string(CONFIGURATION).unwrap(),
        theme = serde_json::to_string(THEME).unwrap(),
        marker = serde_json::to_string(&marker).unwrap()
    );
    let signed = install_program(&fixture, true, MANIFEST, TOKENS, program.as_bytes()).await;
    let confirmed = changed(confirm(&fixture, &signed).await);
    let digest = &signed.package.archive_sha256;
    let enabled = changed(enable(&fixture, digest, true, confirmed.revision.get()).await);
    let before = runtime(&fixture, ID).await;
    let listed = themes(&fixture, client).await;
    assert_eq!(listed.len(), 1);
    assert_eq!(&listed[0].archive_sha256, digest);
    let read = || read_selection(&fixture, client);
    let initial = read().await;
    let selected = save_selection(&fixture, client, &initial, &listed[0]).await;

    let query = || async {
        let mut call = fixture.query_call(client, &fixture.target, CONFIGURATION, json!({}));
        call.reveal_target.page_id = id("settings");
        client.request(RpcRequest::Query(call)).await.unwrap()
    };
    let mut gate = fixture
        .host
        .inner
        .node_test_gates
        .recovery_before_restore
        .arm();
    let failed = query().await;
    assert!(
        matches!(&failed, RpcReply::Failure {error,..} if error.code == "NODE_BACKEND_INTERRUPTED"),
        "{failed:?}"
    );
    gate.entered().await;
    let exit = fixture
        .host
        .inner
        .node_test_gates
        .exited
        .borrow()
        .clone()
        .expect("expected backend exit");
    assert!(exit.reaped);
    assert!(themes(&fixture, client).await.is_empty());
    assert_eq!(read().await, selected);
    gate.release();

    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let current = runtime(&fixture, ID).await;
            if current.phase == NodePackageRuntimePhase::Active
                && current.generation.get() > before.generation.get()
            {
                assert_eq!(current.archive_sha256, before.archive_sha256);
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Theme backend did not recover");
    assert_eq!(themes(&fixture, client).await, listed);
    assert_eq!(read().await, selected);
    let calls = || {
        std::fs::read_to_string(&marker)
            .unwrap()
            .lines()
            .map(|s| s.parse::<u32>().unwrap())
            .collect::<Vec<_>>()
    };
    assert_eq!(calls(), [exit.process_id]);
    let reply = query().await;
    assert!(
        matches!(&reply, RpcReply::Success {result,..} if matches!(result.as_ref(), RpcResult::Query(QueryResult::Extension(_)))),
        "{reply:?}"
    );
    let pids = calls();
    assert_eq!(pids.len(), 2);
    assert_ne!(pids[0], pids[1]);
    changed(enable(&fixture, digest, false, enabled.revision.get()).await);
    assert!(themes(&fixture, client).await.is_empty());
    assert_eq!(read().await, selected);
    let _ = fixture.finish().await;
    eprintln!(
        "theme_restart old_pid={} new_pid={} absent_during_recovery=true settings_unchanged=true query_replayed=false disabled_after_recovery=true",
        pids[0], pids[1]
    );
}
