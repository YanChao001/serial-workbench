use std::{
    net::{Ipv4Addr, SocketAddrV4},
    path::Path,
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::{Child, Command},
    time::timeout,
};

pub(super) struct ExamplePeer {
    pub port: u16,
    pub request: Vec<u8>,
    pub response: Vec<u8>,
    child: Child,
}

impl ExamplePeer {
    pub(super) async fn start(node: &Path, mode: &str) -> Self {
        let examples: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../resources/examples/workbench/vectors.json"
        )))
        .unwrap();
        let example = &examples[mode];
        let wire = |field: &str| {
            let value = example[field].as_str().unwrap();
            match example["format"].as_str().unwrap() {
                "text" => format!("{value}\r\n").into_bytes(),
                "hex" => value
                    .split_ascii_whitespace()
                    .map(|byte| u8::from_str_radix(byte, 16).unwrap())
                    .collect(),
                other => panic!("unexpected example format: {other}"),
            }
        };
        let mut command = Command::new(node);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../resources/examples/workbench/swb-example-peer.mjs"
            ))
            .args([mode, "0"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let address = timeout(Duration::from_secs(10), lines.next_line())
            .await
            .expect("example peer startup timed out")
            .unwrap()
            .expect("example peer exited before listening")
            .parse::<SocketAddrV4>()
            .unwrap();
        assert_eq!(*address.ip(), Ipv4Addr::LOCALHOST);
        assert_ne!(address.port(), 0);
        Self {
            port: address.port(),
            request: wire("request"),
            response: wire("response"),
            child,
        }
    }

    pub(super) async fn stop(mut self) {
        assert!(
            self.child.try_wait().unwrap().is_none(),
            "example peer exited early"
        );
        timeout(Duration::from_secs(5), self.child.kill())
            .await
            .expect("example peer did not stop")
            .unwrap();
    }
}
