use super::{
    AuthService, AuthenticatedActor, HostClient, Ipv4Addr, Ipv6Addr, SocketAddr, Target, WAIT,
    call, completed, grant, json, open_session, plugin_open_failure, query, query_result, success,
    tx_call, wait_for_terminal,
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
    collections::HashSet,
    net::{IpAddr, SocketAddrV6},
    time::Duration,
};
use tokio::{net::UdpSocket, time::timeout};

const REPLY: [u8; 4] = [0x51, 0, 0xfe, 0x89];
const EXTRA_DATAGRAM_WAIT: Duration = Duration::from_millis(100);

#[derive(Deserialize)]
pub(super) struct Fixture {
    ipv4: Ipv4Addr,
    broadcast: Ipv4Addr,
    ipv6: Ipv6Addr,
    index: u32,
    #[serde(default, rename = "duplicateLimitedBroadcast")]
    duplicate_limited_broadcast: bool,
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

    fn reply_address(&self, local: SocketAddr) -> SocketAddr {
        if self.bind.is_unspecified() {
            let mut destination = self.destination;
            destination.set_port(local.port());
            destination
        } else {
            local
        }
    }

    fn reply_copies(&self, fixture: &Fixture) -> usize {
        if fixture.duplicate_limited_broadcast
            && self.destination.ip() == IpAddr::V4(Ipv4Addr::BROADCAST)
        {
            2
        } else {
            1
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
        let mut bytes = [0; 16];
        let sent = sender.send_to(b"@\0", destination).await;
        if !matches!(sent, Ok(2)) {
            eprintln!("native_udp_probe {} send={sent:?}", case.name);
            failures.push(case.name);
            continue;
        }
        let got = timeout(Duration::from_secs(2), receiver.recv_from(&mut bytes)).await;
        if !matches!(got, Ok(Ok((2, _)))) || &bytes[..2] != b"@\0" {
            eprintln!("native_udp_probe {} receive={got:?}", case.name);
            failures.push(case.name);
            continue;
        }
        let reply_to = case.reply_address(sender.local_addr().unwrap());
        assert_eq!(receiver.send_to(&[], reply_to).await.unwrap(), 0);
        assert_eq!(
            receiver.send_to(&REPLY, reply_to).await.unwrap(),
            REPLY.len()
        );
        let mut replies = Vec::new();
        let copies = case.reply_copies(&fixture);
        let expected_replies = copies * 2;
        for index in 0..=expected_replies {
            let wait = if index < expected_replies {
                Duration::from_secs(2)
            } else {
                EXTRA_DATAGRAM_WAIT
            };
            match timeout(wait, sender.recv_from(&mut bytes)).await {
                Ok(Ok((len, source))) => replies.push((bytes[..len].to_vec(), source)),
                Ok(Err(error)) => panic!("{} native reply receive failed: {error}", case.name),
                Err(_) => break,
            }
        }
        eprintln!("native_udp_probe {} replies={replies:?}", case.name);
        if replies.len() == expected_replies
            && replies.iter().filter(|(bytes, _)| bytes.is_empty()).count() == copies
            && replies.iter().filter(|(bytes, _)| bytes == &REPLY).count() == copies
        {
            eprintln!("native_udp_probe {} sent=2 received=2", case.name);
        } else {
            failures.push(case.name);
        }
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
                for address in ["ff::1", "ff1::1", "00ff::1", "0FF1::1"] {
                    let mut wrong_group = params.clone();
                    wrong_group["transportParams"]["host"] = json!(address);
                    let request = call(client, "device.open", device, wrong_group);
                    let accepted =
                        success(client.request(RpcRequest::Invoke(request)).await.unwrap());
                    let terminal = wait_for_terminal(client, host, accepted).await;
                    assert_eq!(terminal.state, OperationState::Failed, "{terminal:?}");
                    assert_eq!(
                        terminal.error.unwrap().code,
                        "INVALID_ARGUMENT",
                        "{address}"
                    );
                }
                eprintln!("udp_ipv6 rejected_non_groups=4");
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

        let reply_to = case.reply_address(local);
        assert_eq!(peer.send_to(&[], reply_to).await.unwrap(), 0);
        assert_eq!(peer.send_to(&REPLY, reply_to).await.unwrap(), REPLY.len());
        let copies = case.reply_copies(fixture);
        let expected_replies = copies * 2;
        let received = timeout(WAIT, async {
            let mut wait_for_extra = true;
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
                if received.len() >= expected_replies {
                    if !wait_for_extra {
                        break received;
                    }
                    wait_for_extra = false;
                    tokio::time::sleep(EXTRA_DATAGRAM_WAIT).await;
                } else {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{} replies did not enter Raw", case.name));
        assert_eq!(
            received.len(),
            expected_replies,
            "{}: {received:?}",
            case.name
        );
        let mut message_ids = HashSet::new();
        let mut byte_offset = 0;
        let mut empty_events = 0;
        for datagram in &received {
            let message = datagram.message.as_ref().expect("datagram metadata");
            let payload = STANDARD.decode(datagram.bytes_base64.as_str()).unwrap();
            assert_eq!(message.message_type, "datagram");
            assert_eq!(message.fragment_offset.get(), 0);
            assert_eq!(message.message_length.get(), payload.len() as u64);
            assert!(
                message_ids.insert(&message.message_id),
                "duplicate message ID"
            );
            assert_eq!(datagram.byte_start.get(), byte_offset);
            byte_offset += payload.len() as u64;
            assert_eq!(datagram.byte_end.get(), byte_offset);
            if payload.is_empty() {
                empty_events += 1;
            } else {
                assert_eq!(payload, REPLY);
            }
        }
        assert_eq!(empty_events, copies, "{}: {received:?}", case.name);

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
            "bundled_udp_{} sent={count} received={byte_offset} empty_events={empty_events} source_matches=true port_rebound=true",
            case.name
        );
    }
}
