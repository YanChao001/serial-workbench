//! 原生选择的文件只授权给当前 LAN 会话，票据使用后立即失效。

use crate::{
    file_resource_commands::{pick_transfer_source, query, reply},
    host_bridge::DesktopHostBridge,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    path::Path,
    sync::Mutex,
    time::{Duration, Instant, SystemTime},
};
use tauri::Manager;
use tokio::io::AsyncReadExt;

const TICKET_LIFETIME: Duration = Duration::from_secs(15);
const HANDOFF_CHUNK_BYTES: usize = 64 * 1024;

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LanTransferSource {
    ticket: U64,
    length: U64,
}

struct Source {
    file: File,
    length: U64,
    modified: SystemTime,
}

impl Source {
    fn open(path: &Path) -> HostResult<Self> {
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
            options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
        }
        let file = options.open(path).map_err(|_| source_unavailable())?;
        let metadata = file.metadata().map_err(|_| source_unavailable())?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
            if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return Err(source_unavailable());
            }
        }
        if !metadata.is_file() || metadata.len() == 0 {
            return Err(source_unavailable());
        }
        Ok(Self {
            file,
            length: metadata.len().into(),
            modified: metadata.modified().map_err(|_| source_unavailable())?,
        })
    }
}

struct PendingSource {
    ticket: U64,
    generation: U64,
    target: Target,
    source: Source,
    created: Instant,
}

#[derive(Default)]
struct Sources {
    last_ticket: u64,
    pending: HashMap<u64, PendingSource>,
}

impl Sources {
    fn insert(
        &mut self,
        instance: u64,
        generation: U64,
        target: Target,
        source: Source,
    ) -> HostResult<LanTransferSource> {
        self.last_ticket = self.last_ticket.checked_add(1).ok_or_else(|| {
            HostError::new("COUNTER_EXHAUSTED", "File selection tickets exhausted")
        })?;
        let ticket = self.last_ticket.into();
        let length = source.length;
        self.pending.insert(
            instance,
            PendingSource {
                ticket,
                generation,
                target,
                source,
                created: Instant::now(),
            },
        );
        Ok(LanTransferSource { ticket, length })
    }

    fn take(&mut self, instance: u64, generation: U64, ticket: U64) -> HostResult<PendingSource> {
        if self.pending.get(&instance).is_some_and(|entry| {
            entry.ticket == ticket
                && entry.generation == generation
                && entry.created.elapsed() < TICKET_LIFETIME
        }) {
            return self
                .pending
                .remove(&instance)
                .ok_or_else(source_unavailable);
        }
        Err(source_unavailable())
    }

    fn discard(&mut self, instance: u64, ticket: U64) {
        if self
            .pending
            .get(&instance)
            .is_some_and(|entry| entry.ticket == ticket)
        {
            self.pending.remove(&instance);
        }
    }
}

#[derive(Default)]
pub(crate) struct SourceTickets(Mutex<Sources>);

fn source_unavailable() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "The selected transfer source is unavailable",
    )
}

fn invalid_response() -> HostError {
    HostError::new("INTERNAL", "Invalid LAN file handoff response")
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn choose_lan_transfer_source(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    generation: U64,
    target: Target,
) -> HostResult<Option<LanTransferSource>> {
    let bridge = app.state::<DesktopHostBridge>().inner().clone();
    let instance = bridge.bind_window(&window)?;
    let label = window.label().to_owned();
    let attachment = bridge
        .lan_attachment_at_generation(&label, generation)
        .await?;
    if target.host_id != attachment.host_id
        || target.kind.as_str() != "session"
        || target.session_id.as_ref() != Some(&target.id)
        || target.session_epoch.is_none()
    {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Invalid LAN transfer session",
        ));
    }
    let mut connection_end = bridge.watch_view_generation_end(&label, generation).await?;
    let picker_app = app.clone();
    let source = tauri::async_runtime::spawn_blocking(move || {
        pick_transfer_source(&picker_app, &window)?
            .as_deref()
            .map(Source::open)
            .transpose()
    })
    .await
    .map_err(|_| source_unavailable())??;
    let Some(source) = source else {
        return Ok(None);
    };
    let selected = bridge
        .with_current_generation(&label, generation, || {
            app.state::<SourceTickets>()
                .0
                .lock()
                .expect("source tickets")
                .insert(instance, generation, target, source)
        })
        .await?;
    let ticket = selected.ticket;
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = tokio::time::sleep(TICKET_LIFETIME) => {}
            _ = connection_end.changed() => {}
        }
        app.state::<SourceTickets>()
            .0
            .lock()
            .expect("source tickets")
            .discard(instance, ticket);
    });
    Ok(Some(selected))
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn send_lan_transfer_source(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    generation: U64,
    ticket: U64,
    write_wait_ms: DurationMs,
) -> HostResult<Operation> {
    let bridge = app.state::<DesktopHostBridge>().inner().clone();
    let instance = bridge.bind_window(&window)?;
    let label = window.label();
    let attachment = bridge
        .lan_attachment_at_generation(label, generation)
        .await?;
    let PendingSource { target, source, .. } = app
        .state::<SourceTickets>()
        .0
        .lock()
        .expect("source tickets")
        .take(instance, generation, ticket)?;
    let handoff = Handoff {
        bridge: &bridge,
        label,
        generation,
    };
    handoff
        .send(&attachment, target, source, write_wait_ms)
        .await
}

struct Handoff<'a> {
    bridge: &'a DesktopHostBridge,
    label: &'a str,
    generation: U64,
}

impl Handoff<'_> {
    async fn request(&self, params: BrowserFileHandoffParams) -> HostResult<RpcResult> {
        reply(
            self.bridge
                .request_at_generation(
                    self.label,
                    self.generation,
                    RpcRequest::BrowserFileHandoff(params),
                )
                .await?,
        )
    }

    async fn progress(
        &self,
        params: BrowserFileHandoffParams,
    ) -> HostResult<BrowserFileHandoffProgress> {
        match self.request(params).await? {
            RpcResult::BrowserFileHandoff(progress) => Ok(progress),
            _ => Err(invalid_response()),
        }
    }

    async fn send(
        &self,
        attachment: &AttachResult,
        target: Target,
        source: Source,
        write_wait_ms: DurationMs,
    ) -> HostResult<Operation> {
        let length = source.length;
        let initial = self
            .progress(BrowserFileHandoffParams::Begin {
                target: target.clone(),
                length,
            })
            .await?;
        let result = async {
            let digest = self.stage(&initial.upload_id, source).await?;
            let sealed = self
                .progress(BrowserFileHandoffParams::Seal {
                    upload_id: initial.upload_id.clone(),
                })
                .await?;
            if sealed.upload_id != initial.upload_id
                || sealed.received_bytes != length
                || sealed.total_bytes != length
                || sealed.sealed_fingerprint != Some(digest)
            {
                return Err(invalid_response());
            }
            let params = FileTransferParams {
                source_ref: ObjectRef {
                    host_id: attachment.host_id.clone(),
                    kind: ResourceKind::try_from("file")?,
                    id: initial.upload_id.clone(),
                    revision: Some(1.into()),
                },
                offset: 0.into(),
                length,
                chunk_bytes: 4096.into(),
                bytes_per_second: 1048576.into(),
                inter_chunk_ms: 0.into(),
                write_wait_ms,
            };
            let request = query(
                attachment,
                "transfer.file",
                target,
                serde_json::to_value(params).map_err(|_| source_unavailable())?,
            )?;
            let session_id = request.target.session_id.clone();
            let call = Call {
                protocol_version: request.protocol_version,
                host_id: request.host_id,
                instance_epoch: request.instance_epoch,
                actor_id: request.actor_id,
                request_id: request.request_id,
                request_context: attachment.request_context.clone(),
                action_id: request.action_id,
                target: request.target,
                params: request.params,
                reveal_target: RevealTarget {
                    page_id: Id::try_from("workbench")?,
                    session_id,
                    ..request.reveal_target
                },
                expected_revision: None,
                lease_id: None,
                execution_mode: Some(ExecutionMode::Independent),
                workspace_startup: None,
            };
            match self
                .request(BrowserFileHandoffParams::Submit {
                    upload_id: initial.upload_id.clone(),
                    call: Box::new(call),
                })
                .await?
            {
                RpcResult::Operation(result) => Ok(result.operation),
                _ => Err(invalid_response()),
            }
        }
        .await;
        if result.is_err() {
            let _ = self
                .request(BrowserFileHandoffParams::Discard {
                    upload_id: initial.upload_id,
                })
                .await;
        }
        result
    }

    async fn stage(&self, upload_id: &Id, source: Source) -> HostResult<Digest> {
        let mut file = tokio::fs::File::from_std(source.file);
        let mut buffer = vec![0; HANDOFF_CHUNK_BYTES];
        let mut hash = Sha256::new();
        let mut offset = 0;
        while offset < source.length.get() {
            let size = (source.length.get() - offset).min(HANDOFF_CHUNK_BYTES as u64) as usize;
            let chunk = &mut buffer[..size];
            file.read_exact(chunk)
                .await
                .map_err(|_| source_unavailable())?;
            hash.update(&*chunk);
            let bytes_base64 = Bytes::try_from(STANDARD.encode(chunk).as_str())?;
            let progress = self
                .progress(BrowserFileHandoffParams::Append {
                    upload_id: upload_id.clone(),
                    offset: offset.into(),
                    bytes_base64,
                })
                .await?;
            offset += size as u64;
            if progress.upload_id != *upload_id
                || progress.received_bytes.get() != offset
                || progress.total_bytes != source.length
            {
                return Err(invalid_response());
            }
        }
        let metadata = file.metadata().await.map_err(|_| source_unavailable())?;
        if metadata.len() != source.length.get()
            || metadata.modified().map_err(|_| source_unavailable())? != source.modified
        {
            return Err(HostError::new(
                "SOURCE_CHANGED",
                "The selected transfer source changed",
            ));
        }
        Digest::try_from(format!("{:x}", hash.finalize()).as_str())
    }
}

#[cfg(test)]
pub(crate) async fn submit_selected_fixture(
    bridge: &DesktopHostBridge,
    instance: u64,
    generation: U64,
    target: Target,
    path: &Path,
) -> HostResult<Operation> {
    let label = "main";
    let attachment = bridge
        .lan_attachment_at_generation(label, generation)
        .await?;
    let mut tickets = Sources::default();
    let selected = tickets.insert(instance, generation, target.clone(), Source::open(path)?)?;
    assert!(
        tickets
            .take(instance + 1, generation, selected.ticket)
            .is_err()
    );
    assert!(
        tickets
            .take(
                instance,
                generation.checked_next().unwrap(),
                selected.ticket
            )
            .is_err()
    );
    let pending = tickets.take(instance, generation, selected.ticket)?;
    assert_eq!(pending.target, target);
    assert!(tickets.take(instance, generation, selected.ticket).is_err());
    Handoff {
        bridge,
        label,
        generation,
    }
    .send(
        &attachment,
        pending.target,
        pending.source,
        DurationMs::try_from(U64::from(2_000))?,
    )
    .await
}
