use super::{id, request_id};
use serde_json::{Value, json};
use serial_workbench_core::*;
use std::time::Duration;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

pub(super) fn query(
    attachment: &AttachResult,
    target: Target,
    action: &str,
    params: Value,
) -> Query {
    Query {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: request_id(),
        action_id: id(action),
        target,
        params: serde_json::from_value(params).unwrap(),
        reveal_target: RevealTarget {
            page_id: id("workbench"),
            workspace_id: None,
            session_id: None,
            panel_id: None,
            result_ref: None,
        },
    }
}

pub(super) async fn post(
    endpoint: &str,
    authority: &str,
    origin: Option<&str>,
    credential: &ContextToken,
    request_id: &RequestId,
    request: &RpcRequest,
) -> (u16, RpcReply) {
    let (address, path) = endpoint
        .strip_prefix("http://")
        .unwrap()
        .split_once('/')
        .unwrap();
    assert_eq!(path, "api/rpc");
    let body = serde_json::to_string(&json!({
        "requestId": request_id,
        "request": request,
    }))
    .unwrap();
    let origin_header = origin.map_or_else(String::new, |value| format!("Origin: {value}\r\n"));
    let mut stream = TcpStream::connect(address).await.unwrap();
    let headers = format!(
        "POST /{path} HTTP/1.1\r\nHost: {authority}\r\n{origin_header}\
         Authorization: bEaReR  {}\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n",
        credential.as_str(),
        body.len(),
    );
    timeout(Duration::from_secs(5), async {
        stream.write_all(headers.as_bytes()).await.unwrap();
        stream.write_all(body.as_bytes()).await.unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).await.unwrap();
        let (head, payload) = response.split_once("\r\n\r\n").unwrap();
        let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(payload).unwrap())
    })
    .await
    .expect("HTTP request did not settle")
}

pub(super) async fn rpc(
    endpoint: &str,
    credential: &ContextToken,
    request_id: &RequestId,
    request: &RpcRequest,
) -> RpcReply {
    let authority = endpoint
        .strip_prefix("http://")
        .unwrap()
        .split('/')
        .next()
        .unwrap();
    let (status, reply) = post(endpoint, authority, None, credential, request_id, request).await;
    assert_eq!(status, 200);
    reply
}
