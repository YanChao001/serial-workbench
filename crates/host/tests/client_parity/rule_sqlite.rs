//! 只在隔离 Host 的 Virtual Echo 中触发真实规则与 SQLite 子动作。
use super::*;
use crate::lan_route::open_virtual_echo;

const PACKAGE: &str = "swb.market.rule-sqlite";
const WATCH: &str = "swb.market.rule-sqlite.watch";
const APPEND: &str = "swb.market.rule-sqlite.append";

fn row() -> Value {
    json!({"label":"ALARM","value":72})
}

async fn trigger(fixture: &Fixture, session: &Target, revoke_after_arm: bool) -> Operation {
    let client = &fixture.client;
    let raw = client.connect_raw().await.unwrap();
    let query = fixture.query_call(client, session, "stream.cursor", json!({}));
    let RpcResult::Query(QueryResult::StreamCursor(result)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected source cursor")
    };
    let definition = json!({
        "version":1,
        "observationMs":10_000,
        "condition":{"kind":"regex","pattern":"^ALARM$"},
        "effect":{"kind":"action","actionId":APPEND,"params":row()}
    });
    let params = json!({
        "definition":definition.to_string(),
        "startEventSeq":result.cursor.position.checked_next().unwrap()
    });
    let rule = fixture
        .invoke(client, fixture.call(client, session, WATCH, params))
        .await;
    timeout(Duration::from_secs(8), async {
        loop {
            let QueryResult::Operation(value) = fixture
                .query(
                    client,
                    &fixture.target,
                    "operation.get",
                    json!({"operationId":rule.operation_id}),
                )
                .await
            else {
                panic!("Expected rule operation")
            };
            let op = value.operation;
            assert!(!op.state.is_terminal(), "{op:?}");
            if op.progress.as_ref().is_some_and(|p| p.unit == "matches") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Rule armed at the current RX cursor");
    if revoke_after_arm {
        target_access(fixture, client, session, "workspace.modify", false).await;
    }
    let input = fixture
        .invoke(
            client,
            fixture.call(
                client,
                session,
                "session.tx",
                json!({"bytesBase64":STANDARD.encode(b"\nALARM\n"),"writeWaitMs":"1000"}),
            ),
        )
        .await;
    let sent = fixture.wait(client, &input.operation_id).await;
    assert!(
        matches!(&sent.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Accepted),
        "{sent:?}"
    );
    fixture.wait(client, &rule.operation_id).await
}

async fn exercise(fixture: &Fixture) {
    let digest = install_local_example(fixture, PACKAGE, "reference-rule-sqlite", "main.mjs").await;
    let client = &fixture.client;
    visibility(fixture, client, false).await;
    let session = open_virtual_echo(&fixture.host, fixture.target.host_id.clone()).await;
    for permission in ["content.read", "device.modify", "workspace.modify"] {
        target_access(fixture, client, &session, permission, true).await;
    }

    let parent = trigger(fixture, &session, false).await;
    assert_eq!(parent.state, OperationState::Succeeded, "{parent:?}");
    let report = fixture.result(client, &parent).await;
    assert_eq!(report["outcome"], "action_completed", "{report}");
    assert_eq!(report["source"]["sessionId"], json!(session.id));
    assert_eq!(
        report["source"]["sessionEpoch"],
        json!(session.session_epoch)
    );
    assert_eq!(report["source"]["direction"], "rx");
    assert_eq!(report["source"]["byteStart"], "1");
    assert_eq!(report["source"]["byteEnd"], "7");
    let id: Id = serde_json::from_value(report["operationId"].clone()).unwrap();
    let child = fixture.wait(client, &id).await;
    assert_eq!(child.action_id.as_str(), APPEND);
    assert_eq!(child.target, session);
    assert_eq!(child.root_operation_id, parent.operation_id);
    assert!(matches!(
        &child.admission,
        Admission::Child { parent_operation_id, .. } if parent_operation_id == &parent.operation_id
    ));
    assert_eq!(child.state, OperationState::Succeeded, "{child:?}");
    assert!(child.dependencies.as_ref().is_some_and(|deps| {
        deps.iter()
            .any(|dep| dep.id.as_str() == PACKAGE && dep.digest == digest)
    }));
    assert_eq!(
        fixture.result(client, &child).await,
        json!({"inserted":true})
    );

    let interrupted = trigger(fixture, &session, true).await;
    assert_eq!(
        interrupted.state,
        OperationState::Interrupted,
        "{interrupted:?}"
    );
    assert_eq!(interrupted.child_high_watermark.get(), 0);
    assert_eq!(interrupted.error.unwrap().code, "PERMISSION_DENIED");
    let rejected = trigger(fixture, &session, false).await;
    assert_eq!(rejected.state, OperationState::Failed, "{rejected:?}");
    assert_eq!(rejected.child_high_watermark.get(), 0);
    assert_eq!(rejected.error.unwrap().code, "NODE_ACTION_FAILED");
    let directory = std::path::PathBuf::from(std::env::var_os("SWB_RULE_SQLITE_DIR").unwrap());
    let database = rusqlite::Connection::open_with_flags(
        directory.join("rule-events.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let count:i64 = database.query_row(
        "SELECT count(*) FROM rule_events WHERE host_id=?1 AND session_id=?2 AND session_epoch=?3 AND actor_id=?4 AND request_id=?5",
        rusqlite::params![session.host_id.as_str(),session.id.as_str(),session.session_epoch.unwrap().get().to_string(),child.actor_id.as_str(),child.request_id.as_str()],
        |row| row.get(0)
    ).unwrap();
    assert_eq!(count, 1);
    drop(database);
    let call = fixture.call(client, &session, APPEND, row());
    let reply = client.request(RpcRequest::Invoke(call)).await.unwrap();
    assert!(
        matches!(&reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
        "{reply:?}"
    );
}

#[tokio::test]
#[ignore = "Requires the rule SQLite journal fixture and the fixed Node runtime"]
async fn rule_sqlite_journal() {
    use futures_util::FutureExt;
    let directory = std::path::PathBuf::from(
        std::env::var_os("SWB_RULE_SQLITE_DIR").expect("Use scripts/test-rule-sqlite-host.mjs"),
    );
    assert_eq!(directory.parent(), Some(std::env::temp_dir().as_path()));
    assert!(
        directory
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("swb-rule-journal-")
    );
    assert!(!directory.join("rule-events.sqlite").exists());
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        serial_workbench_host::device::DeviceService::virtual_opener(),
    )
    .await;
    let result = std::panic::AssertUnwindSafe(exercise(&fixture))
        .catch_unwind()
        .await;
    fixture.finish().await;
    if let Err(error) = result {
        std::panic::resume_unwind(error);
    }
}
