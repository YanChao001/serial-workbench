use super::*;
use crate::device::{TransportOpener, plugin_transport::PendingPluginTransport};
use std::process::Stdio;
use tokio::{
    io::AsyncWriteExt,
    process::{Child, Command},
};

pub(super) struct PipeExchange {
    pub opener: TransportOpener,
    pub child: Child,
}

impl PipeExchange {
    pub async fn new(node: &Path) -> Self {
        let offer = PendingPluginTransport::listen().unwrap();
        let mut command = Command::new(node);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../scripts/pipe-session-peer.mjs"
            ))
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let config = json!({"address":offer.address().to_string(),"credential":offer.credential()});
        child
            .stdin
            .take()
            .unwrap()
            .write_all(&serde_json::to_vec(&config).unwrap())
            .await
            .unwrap();
        // Inject only this test's already paired SDK stream. Package installation is tested separately.
        let stream =
            tokio::task::spawn_blocking(move || offer.accept(Duration::from_secs(10), || Ok(())))
                .await
                .unwrap()
                .unwrap();
        let available = Mutex::new(Some(stream));
        let opener: TransportOpener = Arc::new(move |id, _| {
            assert_eq!(id.as_str(), "test:local-pipe");
            Ok(available
                .lock()
                .unwrap()
                .take()
                .expect("unexpected second open"))
        });
        Self { opener, child }
    }
}
