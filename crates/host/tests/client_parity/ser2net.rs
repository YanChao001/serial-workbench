//! 隔离 Linux 上的第三方 RFC 2217 服务器和内核 PTY。
use super::*;
use std::{
    ffi::CStr,
    fs::File,
    io::{Read, Write},
    mem::MaybeUninit,
    os::fd::{AsRawFd, FromRawFd},
};
use tokio::io::{Interest, unix::AsyncFd};

#[tokio::test]
#[ignore = "Requires an independent ser2net and SWB_NODE_RUNTIME_TEST_ROOT on Linux"]
async fn ser2net_bundled_rfc2217_reaches_real_serial_endpoint() {
    signed_transport(TransportScenario::BundledRfc2217).await;
}

struct SerialPeer {
    master: AsyncFd<File>,
    slave: File,
    path: String,
}

impl SerialPeer {
    fn new() -> Self {
        let mut master = -1;
        let mut slave = -1;
        let mut path = [0; 256];
        assert_eq!(
            unsafe {
                libc::openpty(
                    &mut master,
                    &mut slave,
                    path.as_mut_ptr(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            },
            0
        );
        let master = unsafe { File::from_raw_fd(master) };
        let slave = unsafe { File::from_raw_fd(slave) };
        for fd in [master.as_raw_fd(), slave.as_raw_fd()] {
            assert_eq!(
                unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) },
                0
            );
        }
        assert_eq!(
            unsafe { libc::fcntl(master.as_raw_fd(), libc::F_SETFL, libc::O_NONBLOCK) },
            0
        );
        Self {
            // SAFETY: File owns this nonblocking descriptor and never replaces it.
            master: unsafe { AsyncFd::register(master) }.unwrap(),
            slave,
            path: unsafe { CStr::from_ptr(path.as_ptr()) }
                .to_str()
                .unwrap()
                .to_owned(),
        }
    }

    fn baud_rate(&self) -> libc::speed_t {
        let mut settings = MaybeUninit::uninit();
        assert_eq!(
            unsafe { libc::tcgetattr(self.slave.as_raw_fd(), settings.as_mut_ptr()) },
            0
        );
        unsafe { libc::cfgetispeed(settings.as_ptr()) }
    }

    async fn read_exact(&self, mut bytes: &mut [u8]) {
        while !bytes.is_empty() {
            let read = self
                .master
                .async_io(Interest::READABLE, |mut file| file.read(bytes))
                .await
                .unwrap();
            assert_ne!(read, 0, "Unexpected serial EOF");
            bytes = &mut bytes[read..];
        }
    }

    async fn write_all(&self, mut bytes: &[u8]) {
        while !bytes.is_empty() {
            let written = self
                .master
                .async_io(Interest::WRITABLE, |mut file| file.write(bytes))
                .await
                .unwrap();
            assert_ne!(written, 0, "Serial peer stopped accepting bytes");
            bytes = &bytes[written..];
        }
    }
}

async fn socket_state(port: u16, mode: &[&str]) -> String {
    let report = Command::new("ss")
        .args(mode)
        .args(["sport", "=", &format!(":{port}")])
        .kill_on_drop(true)
        .output()
        .await
        .expect("Run the system socket inventory");
    assert!(report.status.success(), "{:?}", report);
    String::from_utf8(report.stdout).unwrap()
}

pub(super) async fn check(
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
) {
    let binary = std::env::var_os("SWB_TEST_SER2NET_BIN")
        .expect("Select the independent ser2net executable");
    let fixture = tempfile::tempdir().unwrap();
    let serial = SerialPeer::new();
    let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let configuration = fixture.path().join("ser2net.yaml");
    std::fs::write(&configuration, format!(
        "%YAML 1.1\n---\nconnection: &serial\n  accepter: telnet(rfc2217),tcp,127.0.0.1,{port}\n  connector: serialdev,{},9600n81,local\n",
        serial.path
    )).unwrap();
    let mut server = Command::new(binary)
        .args(["-d", "-c"])
        .arg(configuration)
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let owner = format!("pid={},", server.id().unwrap());
    timeout(WAIT, async {
        loop {
            assert!(
                server.try_wait().unwrap().is_none(),
                "ser2net exited before listening"
            );
            let sockets = socket_state(port, &["-Hltnp"]).await;
            if sockets.contains(&owner) {
                assert!(sockets.contains(&format!("127.0.0.1:{port}")), "{sockets}");
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("ser2net did not bind the loopback listener");

    let params = |baud_rate| {
        json!({
            "configuration":SerialConfiguration::default(),
            "transportParams":{"host":"127.0.0.1","port":port,"baudRate":baud_rate},
        })
    };
    denied(
        client
            .request(RpcRequest::Invoke(call(
                client,
                "device.open",
                device,
                params(115_200),
            )))
            .await
            .unwrap(),
    );
    assert!(
        !socket_state(port, &["-Htnp", "state", "established"])
            .await
            .contains(&owner)
    );
    grant(auth, operator, client, device, &["device.modify"]);
    let raw = client.connect_raw().await.unwrap();
    let mut previous: Option<Target> = None;
    for (baud_rate, serial_rate) in [(115_200, libc::B115200), (38_400, libc::B38400)] {
        let session = open_session(client, host, device, params(baud_rate)).await;
        if let Some(previous) = previous.as_ref() {
            assert_eq!(session.id, previous.id);
            assert!(session.session_epoch > previous.session_epoch);
        }
        assert_eq!(serial.baud_rate(), serial_rate);
        grant(
            auth,
            operator,
            client,
            &session,
            &["device.modify", "content.read", "metadata.read"],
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
                panic!("Expected a live RFC 2217 session")
            };
            snapshot
        };
        assert_eq!(snapshot().await.configuration.baud_rate.get(), baud_rate);

        let request = [0x00, 0xff, 0x0d, 0x0a, 0x11];
        let reply = [0x13, 0xff, 0x00, 0x0a, 0xfe];
        let tx = completed(client, host, tx_call(client, &session, &request)).await;
        let Some(ActionResult::Tx(receipt)) = tx.result else {
            panic!("Expected RFC 2217 TX receipt")
        };
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(
            receipt.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: (request.len() as u64).into()
            }]
        );
        assert!(receipt.unknown_ranges.is_empty());
        let mut observed = [0; 5];
        timeout(WAIT, serial.read_exact(&mut observed))
            .await
            .expect("PTY did not receive the network TX");
        assert_eq!(observed, request);
        timeout(WAIT, serial.write_all(&reply)).await.unwrap();
        let read_params = json!({"sessionId":session.session_id,"sessionEpoch":session.session_epoch,
            "startEventSeq":"1","maxEvents":"20","maxBytes":"65536"});
        let observed = timeout(WAIT, async {
            loop {
                let QueryResult::StreamRead(page) = query_result(success(
                    raw.request(RpcRequest::Query(query(
                        client,
                        "stream.read",
                        &session,
                        read_params.clone(),
                    )))
                    .await
                    .unwrap(),
                )) else {
                    panic!("Expected a Raw page")
                };
                let received = rx_bytes(&page.events);
                if received.len() >= reply.len() {
                    assert!(
                        page.events
                            .iter()
                            .all(|event| event.session_id == session.id
                                && Some(event.session_epoch) == session.session_epoch)
                    );
                    break received;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("Host did not receive serial bytes from ser2net");
        assert_eq!(observed, reply);

        if previous.is_none() {
            completed(
                client,
                host,
                call(client, "session.close", &session, json!({})),
            )
            .await;
            timeout(WAIT, async {
                while socket_state(port, &["-Htnp", "state", "established"])
                    .await
                    .contains(&owner)
                {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .expect("ser2net still owns the closed connection");
        } else {
            server.kill().await.unwrap();
            timeout(WAIT, async {
                while snapshot().await.state != SessionState::Disconnected {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await
            .expect("Host did not observe the actual ser2net disconnect");
        }
        println!(
            "ser2net_rfc2217 requested_baud={baud_rate} kernel_speed_verified=true tx=00ff0d0a11 rx=13ff000afe session_epoch={:?}",
            session.session_epoch
        );
        previous = Some(session);
    }
    assert!(!socket_state(port, &["-Hltnp"]).await.contains(&owner));
    println!(
        "ser2net_rfc2217 denied_before_connect=true reopened=true disconnect_observed=true listener_released=true"
    );
}
