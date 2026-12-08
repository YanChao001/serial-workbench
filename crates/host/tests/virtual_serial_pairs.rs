use serde_json::json;
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::*;
use serial_workbench_host::{Host, auth::AuthenticatedActor, ipc::HostServer, storage::Store};
use serial_workbench_ipc::identity::new_request_id;
use std::{sync::Arc, time::Duration};
use tokio::sync::oneshot;

fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}

fn query(client: &HostClient, action: BuiltinAction, params: serde_json::Value) -> Query {
    let context = client.attachment();
    Query {
        protocol_version: context.protocol_version,
        host_id: context.host_id.clone(),
        instance_epoch: context.instance_epoch,
        actor_id: context.actor_id.clone(),
        request_id: new_request_id(),
        action_id: id(action.action_id()),
        target: Target {
            host_id: context.host_id.clone(),
            id: context.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            session_id: None,
            session_epoch: None,
        },
        params: serde_json::from_value(params).unwrap(),
        reveal_target: action.spec().reveal_target.clone(),
    }
}

fn call(client: &HostClient, query: Query) -> Call {
    Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id: query.request_id,
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        request_context: client.attachment().request_context.clone(),
        expected_revision: None,
        lease_id: None,
        execution_mode: None,
        workspace_startup: None,
    }
}

async fn list(client: &HostClient) -> VirtualSerialPairs {
    let reply = client
        .request(RpcRequest::Query(query(
            client,
            BuiltinAction::VirtualSerialPairList,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("pair list failed: {reply:?}")
    };
    let RpcResult::Query(QueryResult::VirtualSerialPairs(pairs)) = *result else {
        panic!("missing pair list")
    };
    pairs
}

async fn invoke(client: &HostClient, call: Call) -> Id {
    let reply = client.request(RpcRequest::Invoke(call)).await.unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("pair request failed: {reply:?}")
    };
    let RpcResult::Operation(result) = *result else {
        panic!("missing operation")
    };
    result.operation.operation_id
}

async fn terminal(store: &Store, actor: &AuthenticatedActor, operation_id: &Id) -> Operation {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let operation = store.get(actor, operation_id).unwrap();
            if operation.state.is_terminal() {
                return operation;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn native_pair_management_requires_the_local_operator_and_returns_actual_terminal_state() {
    let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let mut server = HostServer::bind(profile.path()).await.unwrap();
    let store = server.store();
    let auth = server.auth();
    let credential = read_user_control_credential(profile.path()).unwrap();
    let actor = auth
        .authenticate_user_control(&id("operator"), &credential)
        .unwrap();
    let host = Host::new(store.clone(), auth).await.unwrap();
    let (stop, done) = oneshot::channel();
    let running = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = done.await;
            })
            .await
    });
    let guest = HostClient::connect(ConnectOptions::new(
        profile.path().into(),
        id("guest"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let denied = guest
        .request(RpcRequest::Invoke(call(
            &guest,
            query(&guest, BuiltinAction::VirtualSerialPairCreate, json!({})),
        )))
        .await
        .unwrap();
    let RpcReply::Failure { error, .. } = denied else {
        panic!("a regular attachment submitted a pair: {denied:?}")
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert_eq!(error.operation_id, None);

    let mut options = ConnectOptions::new(profile.path().into(), id("operator"), ClientKind::Cli);
    options.user_control_credential = Some(credential);
    let operator = HostClient::connect(options).await.unwrap();
    let before = list(&operator).await;
    assert_eq!(before.can_create_pty, cfg!(unix));
    assert!(before.pairs.is_empty());
    let request = call(
        &operator,
        query(&operator, BuiltinAction::VirtualSerialPairCreate, json!({})),
    );
    let operation_id = invoke(&operator, request.clone()).await;
    let result = terminal(&store, &actor, &operation_id).await;
    if before.can_create_pty {
        let Some(ActionResult::VirtualSerialPair(pair)) = result.result else {
            panic!("pair create did not complete: {result:?}")
        };
        assert_eq!(result.state, OperationState::Succeeded);
        assert!(pair.active);
        assert_ne!(pair.endpoints[0], pair.endpoints[1]);
        assert_eq!(invoke(&operator, request).await, operation_id);
        assert_eq!(list(&operator).await.pairs, std::slice::from_ref(&pair));
        let release = invoke(
            &operator,
            call(
                &operator,
                query(
                    &operator,
                    BuiltinAction::VirtualSerialPairRelease,
                    json!({"pairId":pair.pair_id}),
                ),
            ),
        )
        .await;
        let released = terminal(&store, &actor, &release).await;
        assert_eq!(released.state, OperationState::Succeeded);
        assert_eq!(
            released.result,
            Some(ActionResult::VirtualSerialPair(VirtualSerialPair {
                active: false,
                ..pair
            }))
        );
        assert!(list(&operator).await.pairs.is_empty());
    } else {
        assert_eq!(result.state, OperationState::Failed);
        assert_eq!(result.error.unwrap().code, "UNSUPPORTED_CAPABILITY");
        assert!(list(&operator).await.pairs.is_empty());
    }
    drop(guest);
    drop(operator);
    stop.send(()).unwrap();
    running.await.unwrap().unwrap();
}
