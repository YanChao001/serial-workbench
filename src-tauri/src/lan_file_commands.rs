//! 原生选择的文件只授权给当前 LAN 会话，票据使用后立即失效。

use crate::{
    file_resource_commands::{pick_transfer_source, query},
    host_bridge::{DesktopHostBridge, reply_result},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io::SeekFrom,
    path::Path,
    sync::{Arc, Mutex},
    time::SystemTime,
};
use tauri::Manager;
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt},
    sync::{Mutex as AsyncMutex, oneshot},
};

const SAMPLE_BYTES: u64 = 16;
const HANDOFF_CHUNK_BYTES: usize = 64 * 1024;

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LanTransferSource {
    ticket: U64,
    name: String,
    length: U64,
}

#[derive(serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LanTransferOptions {
    offset: U64,
    length: U64,
    chunk_bytes: U64,
    bytes_per_second: U64,
    inter_chunk_ms: U64,
    write_wait_ms: DurationMs,
}

impl LanTransferOptions {
    fn validate(&self, source: &Source) -> HostResult<()> {
        source.validate_range(self.offset, self.length)?;
        if self.chunk_bytes.get() == 0 || self.bytes_per_second.get() == 0 {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid file transfer pacing",
            ));
        }
        Ok(())
    }
}

struct Source {
    file: AsyncMutex<tokio::fs::File>,
    name: String,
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
        let name = crate::file_resource_commands::selected_name(path)?;
        Ok(Self {
            file: AsyncMutex::new(tokio::fs::File::from_std(file)),
            name,
            length: metadata.len().into(),
            modified: metadata.modified().map_err(|_| source_unavailable())?,
        })
    }

    fn validate_range(&self, offset: U64, length: U64) -> HostResult<()> {
        if length.get() == 0
            || !offset
                .get()
                .checked_add(length.get())
                .is_some_and(|end| end <= self.length.get())
        {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid source file range",
            ));
        }
        Ok(())
    }

    async fn check_unchanged(&self, file: &tokio::fs::File) -> HostResult<()> {
        let metadata = file.metadata().await.map_err(|_| source_unavailable())?;
        if metadata.len() != self.length.get()
            || metadata.modified().map_err(|_| source_unavailable())? != self.modified
        {
            return Err(HostError::new(
                "SOURCE_CHANGED",
                "The selected transfer source changed",
            ));
        }
        Ok(())
    }

    async fn sample(&self, offset: U64, length: U64) -> HostResult<Bytes> {
        self.validate_range(offset, length)?;
        if length.get() > SAMPLE_BYTES {
            return Err(HostError::new(
                "LIMIT_EXCEEDED",
                "File preview is limited to 16 bytes",
            ));
        }
        let mut file = self.file.lock().await;
        self.check_unchanged(&file).await?;
        let mut bytes = vec![0; length.get() as usize];
        file.seek(SeekFrom::Start(offset.get()))
            .await
            .map_err(|_| source_unavailable())?;
        file.read_exact(&mut bytes)
            .await
            .map_err(|_| source_unavailable())?;
        self.check_unchanged(&file).await?;
        Bytes::try_from(STANDARD.encode(bytes).as_str())
    }
}

struct PendingSource {
    ticket: U64,
    generation: U64,
    target: Target,
    source: Arc<Source>,
    _retired: oneshot::Sender<()>,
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
    ) -> HostResult<(LanTransferSource, oneshot::Receiver<()>)> {
        self.last_ticket = self.last_ticket.checked_add(1).ok_or_else(|| {
            HostError::new("COUNTER_EXHAUSTED", "File selection tickets exhausted")
        })?;
        let ticket = self.last_ticket.into();
        let selected = LanTransferSource {
            ticket,
            name: source.name.clone(),
            length: source.length,
        };
        let (retired, invalidated) = oneshot::channel();
        self.pending.insert(
            instance,
            PendingSource {
                ticket,
                generation,
                target,
                source: Arc::new(source),
                _retired: retired,
            },
        );
        Ok((selected, invalidated))
    }

    fn get(&self, instance: u64, generation: U64, ticket: U64) -> HostResult<&PendingSource> {
        self.pending
            .get(&instance)
            .filter(|entry| entry.ticket == ticket && entry.generation == generation)
            .ok_or_else(source_unavailable)
    }

    fn take(&mut self, instance: u64, generation: U64, ticket: U64) -> HostResult<PendingSource> {
        self.get(instance, generation, ticket)?;
        self.pending
            .remove(&instance)
            .ok_or_else(source_unavailable)
    }

    fn discard(&mut self, instance: u64, generation: U64, ticket: U64) {
        if self.get(instance, generation, ticket).is_ok() {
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
    let (selected, retired) = bridge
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
            _ = retired => {}
            _ = connection_end.changed() => {
                app.state::<SourceTickets>()
                    .0
                    .lock()
                    .expect("source tickets")
                    .discard(instance, generation, ticket);
            }
        }
    });
    Ok(Some(selected))
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn read_lan_transfer_sample(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    generation: U64,
    ticket: U64,
    offset: U64,
    length: U64,
) -> HostResult<Bytes> {
    let bridge = app.state::<DesktopHostBridge>().inner().clone();
    let instance = bridge.bind_window(&window)?;
    let label = window.label();
    bridge
        .lan_attachment_at_generation(label, generation)
        .await?;
    let source = app
        .state::<SourceTickets>()
        .0
        .lock()
        .expect("source tickets")
        .get(instance, generation, ticket)?
        .source
        .clone();
    let sample = source.sample(offset, length).await?;
    bridge
        .lan_attachment_at_generation(label, generation)
        .await?;
    app.state::<SourceTickets>()
        .0
        .lock()
        .expect("source tickets")
        .get(instance, generation, ticket)?;
    Ok(sample)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn release_lan_transfer_source(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    generation: U64,
    ticket: U64,
) -> HostResult<()> {
    let bridge = app.state::<DesktopHostBridge>();
    let instance = bridge.bind_window(&window)?;
    app.state::<SourceTickets>()
        .0
        .lock()
        .expect("source tickets")
        .discard(instance, generation, ticket);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn send_lan_transfer_source(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    generation: U64,
    ticket: U64,
    options: LanTransferOptions,
    expected_revision: Option<U64>,
) -> HostResult<Operation> {
    let bridge = app.state::<DesktopHostBridge>().inner().clone();
    let instance = bridge.bind_window(&window)?;
    let label = window.label();
    let attachment = bridge
        .lan_attachment_at_generation(label, generation)
        .await?;
    let PendingSource { target, source, .. } = {
        let tickets = app.state::<SourceTickets>();
        let mut tickets = tickets.0.lock().expect("source tickets");
        options.validate(&tickets.get(instance, generation, ticket)?.source)?;
        tickets.take(instance, generation, ticket)?
    };
    let handoff = Handoff {
        bridge: &bridge,
        label,
        generation,
    };
    handoff
        .send(&attachment, target, &source, options, expected_revision)
        .await
}

struct Handoff<'a> {
    bridge: &'a DesktopHostBridge,
    label: &'a str,
    generation: U64,
}

impl Handoff<'_> {
    async fn request(&self, params: BrowserFileHandoffParams) -> HostResult<RpcResult> {
        reply_result(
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
        source: &Source,
        options: LanTransferOptions,
        expected_revision: Option<U64>,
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
                offset: options.offset,
                length: options.length,
                chunk_bytes: options.chunk_bytes,
                bytes_per_second: options.bytes_per_second,
                inter_chunk_ms: options.inter_chunk_ms,
                write_wait_ms: options.write_wait_ms,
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
                expected_revision,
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

    async fn stage(&self, upload_id: &Id, source: &Source) -> HostResult<Digest> {
        let mut file = source.file.lock().await;
        source.check_unchanged(&file).await?;
        file.seek(SeekFrom::Start(0))
            .await
            .map_err(|_| source_unavailable())?;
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
        source.check_unchanged(&file).await?;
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
    range: std::ops::Range<usize>,
) -> HostResult<Operation> {
    let label = "main";
    let attachment = bridge
        .lan_attachment_at_generation(label, generation)
        .await?;
    let mut tickets = Sources::default();
    let (selected, _retired) =
        tickets.insert(instance, generation, target.clone(), Source::open(path)?)?;
    let source = &tickets.get(instance, generation, selected.ticket)?.source;
    assert_eq!(source.sample(1.into(), 3.into()).await?.as_str(), "AQID");
    assert!(source.sample(0.into(), 17.into()).await.is_err());
    let options = LanTransferOptions {
        offset: (range.start as u64).into(),
        length: (range.len() as u64).into(),
        chunk_bytes: 4096.into(),
        bytes_per_second: 512_000.into(),
        inter_chunk_ms: 2.into(),
        write_wait_ms: DurationMs::try_from(U64::from(2_000))?,
    };
    options.validate(source)?;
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
    .send(&attachment, pending.target, &pending.source, options, None)
    .await
}
