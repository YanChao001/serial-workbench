use super::{
    AuthService, AuthenticatedActor, HostClient, Ipv4Addr, Ipv6Addr, SocketAddr, Target, WAIT,
    call, completed, grant, json, open_session, plugin_open_failure, query, query_result, success,
    tx_call,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::Value;
use serial_workbench_core::{
    ActionResult, OperationState, QueryResult, RawPayload, RpcRequest, SerialConfiguration,
    TxOutcome,
};
use socket2::{Domain, Protocol, Socket, Type};
use std::{
    net::{IpAddr, SocketAddrV6},
    time::Duration,
};
use tokio::{net::UdpSocket, time::timeout};

#[derive(Deserialize)]
pub(super) struct Fixture {
    ipv4: Ipv4Addr,
    broadcast: Ipv4Addr,
    ipv6: Ipv6Addr,
    index: u32,
}

impl Fixture {
    pub(super) fn from_environment() -> Option<Self> {
        let value = match std::env::var("SWB_UDP_INTERFACE_FIXTURE") {
            Ok(value) => value,
            Err(std::env::VarError::NotPresent) => return None,
            Err(error) => panic!("Invalid isolated UDP interface fixture: {error}"),
        };
        let fixture: Self = serde_json::from_str(&value).expect("Invalid UDP interface fixture");
        assert!(!fixture.ipv4.is_loopback() && !fixture.ipv4.is_unspecified());
        assert!(fixture.ipv6.is_unicast_link_local() && fixture.index > 0);
        Some(fixture)
    }
}

struct Case {
    name: &'static str,
    destination: SocketAddr,
    bind: IpAddr,
}

impl Case {
    fn params(&self, fixture: &Fixture, port: u16, local_port: u16) -> Value {
        let family = if self.destination.is_ipv4() {
            "ipv4"
        } else {
            "ipv6"
        };
        let group = self.destination.ip().is_multicast();
        let mut params = json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {
                "family": family,
                "mode": if group { "multicast" } else { "broadcast" },
                "host": self.destination.ip(),
                "port": port,
                "localAddress": self.bind,
                "localPort": local_port,
            },
        });
        if group {
            params["transportParams"]["multicastInterface"] =
                json!(if self.destination.is_ipv4() {
                    fixture.ipv4.to_string()
                } else {
                    fixture.index.to_string()
                });
        }
        params
    }

    fn wildcard(&self) -> IpAddr {
        if self.destination.is_ipv4() {
            Ipv4Addr::UNSPECIFIED.into()
        } else {
            Ipv6Addr::UNSPECIFIED.into()
        }
    }

    fn peer(&self, fixture: &Fixture, bind: IpAddr) -> UdpSocket {
        let socket = Socket::new(
            Domain::for_address(self.destination),
            Type::DGRAM,
            Some(Protocol::UDP),
        )
        .expect("create independent datagram peer");
        if self.destination.is_ipv6() {
            socket.set_only_v6(true).unwrap();
        }
        socket.bind(&SocketAddr::new(bind, 0).into()).unwrap();
        match self.destination.ip() {
            IpAddr::V4(group) if group.is_multicast() => {
                socket.join_multicast_v4(&group, &fixture.ipv4).unwrap();
                socket.set_multicast_if_v4(&fixture.ipv4).unwrap();
                socket.set_multicast_loop_v4(true).unwrap();
                socket.set_multicast_ttl_v4(1).unwrap();
            }
            IpAddr::V6(group) => {
                socket.join_multicast_v6(&group, fixture.index).unwrap();
                socket.set_multicast_if_v6(fixture.index).unwrap();
                socket.set_multicast_loop_v6(true).unwrap();
            }
            IpAddr::V4(_) => socket.set_broadcast(true).unwrap(),
        }
        socket.set_nonblocking(true).unwrap();
        UdpSocket::from_std(socket.into()).unwrap()
    }
}

fn interface_cases(fixture: &Fixture) -> [Case; 4] {
    [
        Case {
            name: "directed-broadcast",
            destination: SocketAddr::from((fixture.broadcast, 0)),
            bind: fixture.ipv4.into(),
        },
        Case {
            name: "limited-broadcast",
            destination: SocketAddr::from((Ipv4Addr::BROADCAST, 0)),
            bind: Ipv4Addr::UNSPECIFIED.into(),
        },
        Case {
            name: "ipv4-multicast",
            destination: SocketAddr::from((Ipv4Addr::new(239, 255, 15, 42), 0)),
            bind: Ipv4Addr::UNSPECIFIED.into(),
        },
        Case {
            name: "ipv6-multicast",
            destination: SocketAddrV6::new("ff02::114".parse().unwrap(), 0, 0, fixture.index)
                .into(),
            bind: Ipv6Addr::UNSPECIFIED.into(),
        },
    ]
}

#[tokio::test]
#[ignore = "Requires a dedicated isolated UDP interface fixture"]
async fn native_udp_interface_probe() {
    let fixture = Fixture::from_environment().expect("expected an isolated UDP fixture");
    let mut failures = Vec::new();
    for case in interface_cases(&fixture) {
        let receiver = case.peer(&fixture, case.wildcard());
        let sender = case.peer(&fixture, case.bind);
        let mut destination = case.destination;
        destination.set_port(receiver.local_addr().unwrap().port());
        match sender.send_to(b"@\0", destination).await {
            Ok(2) => {
                let mut bytes = [0; 3];
                match timeout(Duration::from_secs(2), receiver.recv_from(&mut bytes)).await {
                    Ok(Ok((2, _))) if &bytes[..2] == b"@\0" => {
                        eprintln!("native_udp_probe {} sent=2 received=2", case.name);
                        continue;
                    }
                    result => eprintln!("native_udp_probe {} receive={result:?}", case.name),
                }
            }
            Ok(count) => eprintln!("native_udp_probe {} unexpected count={count}", case.name),
            Err(error) => eprintln!("native_udp_probe {} send={error}", case.name),
        }
        failures.push(case.name);
    }
    assert!(
        failures.is_empty(),
        "Native UDP interface failures: {failures:?}"
    );
}

pub(super) async fn check(
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
    fixture: &Fixture,
) {
    let mut previous = None;
    for case in interface_cases(fixture) {
        let peer = case.peer(fixture, case.wildcard());
        let port = peer.local_addr().unwrap().port();
        let reserved = UdpSocket::bind((case.bind, 0)).await.unwrap();
        let local = reserved.local_addr().unwrap();
        drop(reserved);
        let params = case.params(fixture, port, local.port());
        if case.name == "directed-broadcast" || case.destination.is_ipv6() {
            let mut invalid = params.clone();
            if case.destination.is_ipv6() {
                invalid["transportParams"]["multicastInterface"] = json!("2147483647");
            } else {
                invalid["transportParams"]["host"] = json!(Ipv4Addr::LOCALHOST);
            }
            plugin_open_failure(client, host, device, invalid).await;
        }
        let session = open_session(client, host, device, params).await;
        assert!(session.session_epoch > previous);
        previous = session.session_epoch;
        grant(
            auth,
            operator,
            client,
            &session,
            &["metadata.read", "content.read", "device.modify"],
        );
        let raw = client.connect_raw().await.unwrap();

        let payload = [0x19, 0, 0xff];
        let sent = completed(client, host, tx_call(client, &session, &payload)).await;
        assert!(
            matches!(sent.result, Some(ActionResult::Tx(result)) if result.outcome == TxOutcome::Accepted)
        );
        let mut packet = [0; 16];
        let (count, sender) = timeout(WAIT, peer.recv_from(&mut packet))
            .await
            .unwrap_or_else(|_| panic!("{} did not reach the independent peer", case.name))
            .unwrap();
        assert_eq!(&packet[..count], &payload);
        assert_eq!(sender.port(), local.port());
        let source = if case.destination.is_ipv4() {
            IpAddr::V4(fixture.ipv4)
        } else {
            IpAddr::V6(fixture.ipv6)
        };
        assert_eq!(sender.ip(), source, "{}", case.name);

        let mut reply_to = if case.bind.is_unspecified() {
            case.destination
        } else {
            local
        };
        reply_to.set_port(local.port());
        let reply = [0x51, 0, 0xfe, 0x89];
        assert_eq!(peer.send_to(&[], reply_to).await.unwrap(), 0);
        assert_eq!(peer.send_to(&reply, reply_to).await.unwrap(), reply.len());
        let received = timeout(WAIT, async {
            loop {
                let QueryResult::StreamRead(page) = query_result(success(
                    raw.request(RpcRequest::Query(query(
                        client,
                        "stream.read",
                        &session,
                        json!({
                            "sessionId": session.session_id,
                            "sessionEpoch": session.session_epoch,
                            "startEventSeq": "1", "maxEvents": "20", "maxBytes": "65536",
                        }),
                    )))
                    .await
                    .unwrap(),
                )) else {
                    panic!("Expected the UDP Raw page")
                };
                let received: Vec<_> = page
                    .events
                    .into_iter()
                    .filter_map(|event| match event.payload {
                        RawPayload::Rx(rx) => Some(rx),
                        _ => None,
                    })
                    .collect();
                if received.len() >= 2 {
                    break received;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{} replies did not enter Raw", case.name));
        let [empty, data] = received.as_slice() else {
            panic!("Expected exactly two datagrams")
        };
        let empty_message = empty.message.as_ref().expect("empty datagram metadata");
        let data_message = data.message.as_ref().expect("nonempty datagram metadata");
        assert_eq!(empty_message.message_type, "datagram");
        assert_eq!(empty_message.message_length.get(), 0);
        assert_eq!(data_message.message_type, "datagram");
        assert_eq!(data_message.message_length.get(), reply.len() as u64);
        assert_ne!(empty_message.message_id, data_message.message_id);
        assert!(
            STANDARD
                .decode(empty.bytes_base64.as_str())
                .unwrap()
                .is_empty()
        );
        assert_eq!(STANDARD.decode(data.bytes_base64.as_str()).unwrap(), reply);

        raw.close().await.unwrap();
        let closed = completed(
            client,
            host,
            call(client, "session.close", &session, json!({})),
        )
        .await;
        assert_eq!(closed.state, OperationState::Succeeded);
        UdpSocket::bind(local)
            .await
            .expect("UDP session left its port open");
        eprintln!(
            "bundled_udp_{} sent={} received={} empty_events=1 source_matches=true port_rebound=true",
            case.name,
            count,
            reply.len()
        );
    }
}
