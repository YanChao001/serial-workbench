//! 共享文档协调；Store 领域服务仍是唯一解码与 CAS 写入入口。
#[path = "command_archive_api.rs"]
mod command_archive_api;
use crate::{
    auth::{AuthService, AuthenticatedActor},
    files::FileService,
    settings::{SettingsService, export_document, import_document},
    state::ProjectionStore,
    storage::{Settlement, Store},
    workspace::WorkspaceService,
};
use serde::{Serialize, de::DeserializeOwned};
use serial_workbench_core::*;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
};

pub(crate) struct DocumentService {
    store: Store,
    auth: AuthService,
    projections: ProjectionStore,
    locks: Mutex<HashMap<Id, Weak<Mutex<()>>>>,
    #[cfg(test)]
    pub(crate) before_commit: crate::node_test_gates::GateSlot,
    #[cfg(test)]
    pub(crate) after_commit: crate::node_test_gates::GateSlot,
}
enum Document {
    Settings(SettingsDocumentResult),
    Workspace(WorkspaceDocumentResult),
}
impl Document {
    fn state(&self) -> HostResult<JsonObject> {
        match self {
            Self::Settings(value) => object(value),
            Self::Workspace(value) => object(value),
        }
    }
    fn reference(&self) -> &StateScopeRef {
        match self {
            Self::Settings(value) => &value.scope,
            Self::Workspace(value) => &value.scope,
        }
    }
    fn event(&self) -> Id {
        Id::try_from(match self {
            Self::Settings(_) => "settings.changed",
            Self::Workspace(_) => "workspace.changed",
        })
        .expect("event")
    }
    fn query(self) -> QueryResult {
        match self {
            Self::Settings(value) => QueryResult::Settings(value),
            Self::Workspace(value) => QueryResult::Workspace(value),
        }
    }
    fn export_json(&self) -> HostResult<String> {
        match self {
            Self::Settings(value) => export_document(&value.document.value),
            Self::Workspace(value) => {
                let mut document = value.document.value.clone();
                document.archived = false;
                export_document(&document)
            }
        }
    }
    fn result(self) -> ActionResult {
        match self {
            Self::Settings(value) => ActionResult::Settings(value),
            Self::Workspace(value) => ActionResult::Workspace(value),
        }
    }
}
impl DocumentService {
    pub(crate) fn resolve_device_binding(
        &self,
        actor: &AuthenticatedActor,
        reference: &DeviceBindingReference,
    ) -> HostResult<DeviceBinding> {
        let identity = self.store.identity()?;
        let target = Target {
            host_id: identity.host_id,
            kind: ResourceKind::try_from("workspace")?,
            id: reference.workspace_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let stamp = {
            let authorization = self.auth.snapshot(actor)?;
            authorization.require("metadata.read", &target)?;
            authorization.capture_grants()
        };
        let document =
            WorkspaceService::new(self.store.clone(), reference.workspace_id.clone()).read()?;
        let binding = document
            .value
            .bindings
            .into_iter()
            .find(|binding| binding.binding_id == reference.binding_id)
            .ok_or_else(|| HostError::new("NOT_FOUND", "Workspace device binding was not found"))?;
        let authorization = self.auth.snapshot(actor)?;
        if let Some(stamp) = stamp {
            authorization.validate_grants(&stamp)?;
        }
        authorization.require("metadata.read", &target)?;
        Ok(binding)
    }
    pub(crate) fn new(store: Store, auth: AuthService, projections: ProjectionStore) -> Self {
        Self {
            store,
            auth,
            projections,
            locks: Mutex::new(HashMap::new()),
            #[cfg(test)]
            before_commit: crate::node_test_gates::GateSlot::default(),
            #[cfg(test)]
            after_commit: crate::node_test_gates::GateSlot::default(),
        }
    }
    pub(crate) fn reference(target: &Target) -> HostResult<StateScopeRef> {
        if target.session_id.is_some() || target.session_epoch.is_some() {
            return Err(invalid());
        }
        let scope = match target.kind.as_str() {
            "settings" if target.id.as_str() == "shared" => "settings:shared".to_owned(),
            "workspace" => format!("workspace:{}", target.id),
            _ => return Err(invalid()),
        };
        Ok(StateScopeRef {
            scope_id: Id::try_from(scope.as_str())?,
            target: target.clone(),
        })
    }
    fn document_lock(&self, reference: &StateScopeRef) -> HostResult<Arc<Mutex<()>>> {
        // 锁表只保护身份查找；获取文档锁与数据库 IO 之前释放全局表锁。
        let mut locks = self.locks.lock().map_err(|_| unavailable())?;
        locks.retain(|_, value| value.strong_count() > 0);
        if let Some(existing) = locks.get(&reference.scope_id).and_then(Weak::upgrade) {
            return Ok(existing);
        }
        if locks.len() >= crate::limits::NORMAL_OPERATIONS {
            return Err(HostError::new(
                "HOST_BUSY",
                "Document coordination capacity is exhausted",
            ));
        }
        let lock = Arc::new(Mutex::new(()));
        locks.insert(reference.scope_id.clone(), Arc::downgrade(&lock));
        Ok(lock)
    }
    fn load(&self, reference: StateScopeRef) -> HostResult<Document> {
        match reference.target.kind.as_str() {
            "settings" => Ok(Document::Settings(SettingsDocumentResult {
                document: SettingsService::new(self.store.clone()).read()?,
                scope: reference,
            })),
            "workspace" => Ok(Document::Workspace(WorkspaceDocumentResult {
                document: WorkspaceService::new(self.store.clone(), reference.target.id.clone())
                    .read()?,
                scope: reference,
            })),
            _ => Err(invalid()),
        }
    }
    fn synchronize(&self, document: &Document) -> HostResult<()> {
        let state = document.state()?;
        wire_budget(&state)?;
        self.projections
            .synchronize_document(document.reference(), document.event(), state)
    }
    pub(crate) fn preview_workspace_import(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: DocumentImportParams,
    ) -> HostResult<WorkspaceDocument> {
        if target.kind.as_str() != "workspace" {
            return Err(invalid());
        }
        Self::reference(target)?;
        let stamp = {
            let authorization = self.auth.snapshot(actor)?;
            authorization.require("metadata.read", target)?;
            authorization.capture_grants()
        };
        let mut value = import_document::<WorkspaceDocument>(&params.json)?;
        value.archived = false;
        value.validate()?;
        wire_budget(&value)?;
        let authorization = self.auth.snapshot(actor)?;
        if let Some(stamp) = stamp {
            authorization.validate_grants(&stamp)?;
        }
        authorization.require("metadata.read", target)?;
        Ok(value)
    }
    pub(crate) fn query(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
        action: BuiltinAction,
    ) -> HostResult<QueryResult> {
        if action == BuiltinAction::WorkspaceList {
            if query.target.kind.as_str() != "host" || query.target.id != query.host_id {
                return Err(invalid());
            }
            let params: WorkspaceListParams = decode(&query.params)?;
            let stamp = self.auth.snapshot(actor)?.capture_grants();
            let rows = self.store.workspace_page(params.after)?;
            let next_cursor = (rows.len() == 64).then(|| rows.last().expect("full page").0.clone());
            let authorization = self.auth.snapshot(actor)?;
            if let Some(stamp) = &stamp {
                authorization.validate_grants(stamp)?;
            }
            let mut workspaces = Vec::new();
            for (_, id, revision, name) in rows {
                let target = Target {
                    host_id: query.host_id.clone(),
                    kind: ResourceKind::try_from("workspace")?,
                    id,
                    session_id: None,
                    session_epoch: None,
                };
                match authorization.require("metadata.read", &target) {
                    Ok(()) => workspaces.push(WorkspaceSummary {
                        scope: Self::reference(&target)?,
                        name,
                        revision,
                    }),
                    Err(error) if error.code == "PERMISSION_DENIED" => continue,
                    Err(error) => return Err(error),
                }
            }
            let result = QueryResult::Workspaces(WorkspaceListResult {
                workspaces,
                next_cursor,
            });
            wire_budget(&result)?;
            let authorization = self.auth.snapshot(actor)?;
            if let Some(stamp) = &stamp {
                authorization.validate_grants(stamp)?;
            }
            return Ok(result);
        }
        if action == BuiltinAction::CommandLibraryRead {
            Self::reference(&query.target)?;
            let params: CommandLibraryReadParams = decode(&query.params)?;
            let stamp = {
                let authorization = self.auth.snapshot(actor)?;
                authorization.require("content.read", &query.target)?;
                authorization.capture_grants()
            };
            let result = QueryResult::CommandLibrary(
                self.store
                    .command_library_page(query.target.id.clone(), params)?,
            );
            wire_budget(&result)?;
            let authorization = self.auth.snapshot(actor)?;
            if let Some(stamp) = stamp {
                authorization.validate_grants(&stamp)?;
            }
            authorization.require("content.read", &query.target)?;
            return Ok(result);
        }
        let _: EmptyParams = decode(&query.params)?;
        let reference = Self::reference(&query.target)?;
        let lock = self.document_lock(&reference)?;
        let _document = lock.lock().map_err(|_| unavailable())?;
        let stamp = {
            let authorization = self.auth.snapshot(actor)?;
            authorization.require("metadata.read", &query.target)?;
            authorization.capture_grants()
        };
        let document = self.load(reference)?;
        self.synchronize(&document)?;
        let result = match action {
            BuiltinAction::SettingsRead | BuiltinAction::WorkspaceRead => document.query(),
            BuiltinAction::SettingsExport | BuiltinAction::WorkspaceExport => {
                QueryResult::DocumentJson(DocumentJsonResult {
                    json: document.export_json()?,
                })
            }
            _ => return Err(invalid()),
        };
        wire_budget(&result)?;
        let authorization = self.auth.snapshot(actor)?;
        if let Some(stamp) = &stamp {
            authorization.validate_grants(stamp)?;
        }
        authorization.require("metadata.read", &query.target)?;
        Ok(result)
    }
    pub(crate) fn execute(
        &self,
        files: &FileService,
        actor: &AuthenticatedActor,
        call: &Call,
        action: BuiltinAction,
        descriptor: Option<DeviceDescriptor>,
        operation_id: &Id,
    ) -> Settlement {
        let outcome = match action {
            BuiltinAction::CommandLibraryChange => self
                .save_command_library(actor, call, operation_id)
                .map(|revision| (ActionResult::CommandLibraryRevision(revision), None)),
            BuiltinAction::CommandLibraryImport => self
                .import_command_archive(files, actor, call, operation_id)
                .map(|revision| (ActionResult::CommandLibraryRevision(revision), None)),
            BuiltinAction::WorkspaceConfigurationImport => {
                self.import_workspace_configuration(actor, call, operation_id)
            }
            BuiltinAction::CommandLibraryExport => self
                .export_command_archive(files, actor, call)
                .map(|result_ref| {
                    (
                        ActionResult::Reference(ResultReference { result_ref }),
                        None,
                    )
                }),
            _ => self.save(actor, call, action, descriptor),
        };
        match outcome {
            Ok((result, error)) => Settlement {
                state: if error.is_some() {
                    OperationState::Failed
                } else {
                    OperationState::Succeeded
                },
                result: Some(result),
                error,
            },
            Err(error) => Settlement {
                state: OperationState::Failed,
                result: None,
                error: Some(error),
            },
        }
    }
    fn save_command_library(
        &self,
        actor: &AuthenticatedActor,
        call: &Call,
        operation_id: &Id,
    ) -> HostResult<CommandLibraryRevision> {
        let reference = Self::reference(&call.target)?;
        let lock = self.document_lock(&reference)?;
        let _document = lock.lock().map_err(|_| unavailable())?;
        WorkspaceService::new(self.store.clone(), call.target.id.clone()).ensure_editable()?;
        let expected = call.expected_revision.ok_or_else(invalid)?;
        let change: CommandLibraryChange = decode(&call.params)?;
        let spec = BuiltinAction::CommandLibraryChange.spec();
        self.auth
            .commit_authorized(actor, &spec.permissions, &call.target, || {
                if self.store.identity()?.instance_epoch != call.instance_epoch {
                    return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
                }
                self.store.change_command_library(
                    call.target.id.clone(),
                    expected,
                    change,
                    operation_id.clone(),
                )
            })
    }
    fn import_workspace_configuration(
        &self,
        actor: &AuthenticatedActor,
        call: &Call,
        operation_id: &Id,
    ) -> HostResult<(ActionResult, Option<HostError>)> {
        let params: WorkspaceConfigurationImportParams = decode(&call.params)?;
        let configuration = WorkspaceConfiguration::parse(&params.json)?;
        let reference = Self::reference(&call.target)?;
        let lock = self.document_lock(&reference)?;
        let _document = lock.lock().map_err(|_| unavailable())?;
        let expected = call.expected_revision.ok_or_else(invalid)?;
        let service = WorkspaceService::new(self.store.clone(), call.target.id.clone());
        let Document::Workspace(current) = self.load(reference.clone())? else {
            return Err(invalid());
        };
        if current.document.value.archived {
            return Err(HostError::new("WORKSPACE_DELETED", "Workspace was removed"));
        }
        let mut value = configuration.workspace.clone();
        value.captures.clone_from(&current.document.value.captures);
        self.synchronize(&Document::Workspace(current))?;
        let document = WorkspaceDocumentResult {
            scope: reference,
            document: WorkspaceSnapshot {
                revision: expected.checked_next()?,
                value,
            },
        };
        let state = object(&document)?;
        wire_budget(&state)?;
        self.projections.preflight_document(
            &document.scope.scope_id,
            Id::try_from("workspace.changed").expect("event"),
            &state,
        )?;

        let write = service.prepare_configuration(
            expected,
            params.command_revision,
            configuration,
            document,
            operation_id.clone(),
        )?;
        let spec = BuiltinAction::WorkspaceConfigurationImport.spec();
        let saved = self
            .auth
            .commit_authorized(actor, &spec.permissions, &call.target, || {
                if self.store.identity()?.instance_epoch != call.instance_epoch {
                    return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
                }
                self.store.commit_workspace_configuration(write)
            })?;
        let error =
            self.publish_saved_document(&Document::Workspace(saved.workspace.clone()), state);
        Ok((
            ActionResult::WorkspaceConfigurationImport(Box::new(saved)),
            error,
        ))
    }

    fn save(
        &self,
        actor: &AuthenticatedActor,
        call: &Call,
        action: BuiltinAction,
        descriptor: Option<DeviceDescriptor>,
    ) -> HostResult<(ActionResult, Option<HostError>)> {
        let reference = Self::reference(&call.target)?;
        let lock = self.document_lock(&reference)?;
        let _document = lock.lock().map_err(|_| unavailable())?;
        let expected = call.expected_revision.ok_or_else(invalid)?;
        // 先识别持久文档版本与损坏，再解析替换数据，避免覆盖无法读取的原件。
        let current = self.load(reference.clone())?;
        self.synchronize(&current)?;
        let next = expected.checked_next()?;
        let candidate = match action {
            BuiltinAction::DeviceRebind | BuiltinAction::FavoritesSave => {
                let Document::Workspace(current) = &current else {
                    return Err(invalid());
                };
                let mut value = current.document.value.clone();
                if action == BuiltinAction::FavoritesSave {
                    value.favorite_binding_ids =
                        decode::<FavoritesSaveParams>(&call.params)?.binding_ids;
                } else {
                    let params: RebindParams = decode(&call.params)?;
                    let descriptor = descriptor.ok_or_else(invalid)?;
                    if descriptor.device_id != params.device_id
                        || descriptor.host_id != call.target.host_id
                    {
                        return Err(invalid());
                    }
                    if params.expected_device.as_ref().is_some_and(|expected| {
                        expected.system_name != descriptor.system_name
                            || expected.fingerprint != descriptor.fingerprint
                    }) {
                        return Err(HostError::new(
                            "REBIND_TARGET_CHANGED",
                            "The confirmed device no longer matches the directory",
                        ));
                    }
                    let binding = value
                        .bindings
                        .iter_mut()
                        .find(|binding| binding.binding_id == params.binding_id)
                        .ok_or_else(invalid)?;
                    binding.host_id = descriptor.host_id;
                    binding.device_id = descriptor.device_id;
                    binding.port_name = Some(descriptor.system_name);
                    binding.fingerprint = descriptor.fingerprint;
                }
                value.validate()?;
                Document::Workspace(WorkspaceDocumentResult {
                    document: WorkspaceSnapshot {
                        revision: next,
                        value,
                    },
                    scope: reference,
                })
            }
            BuiltinAction::SettingsSave | BuiltinAction::SettingsImport => {
                let value: SharedSettings = if action == BuiltinAction::SettingsSave {
                    decode::<SettingsSaveParams>(&call.params)?.value
                } else {
                    import_document(&decode::<DocumentImportParams>(&call.params)?.json)?
                };
                Document::Settings(SettingsDocumentResult {
                    document: SettingsSnapshot {
                        revision: next,
                        value,
                    },
                    scope: reference,
                })
            }
            BuiltinAction::WorkspaceSave | BuiltinAction::WorkspaceImport => {
                let mut value: WorkspaceDocument = if action == BuiltinAction::WorkspaceSave {
                    decode::<WorkspaceSaveParams>(&call.params)?.value
                } else {
                    import_document(&decode::<DocumentImportParams>(&call.params)?.json)?
                };
                if action == BuiltinAction::WorkspaceImport {
                    value.archived = false;
                }
                value.validate()?;
                Document::Workspace(WorkspaceDocumentResult {
                    document: WorkspaceSnapshot {
                        revision: next,
                        value,
                    },
                    scope: reference,
                })
            }
            _ => return Err(invalid()),
        };
        let state = candidate.state()?;
        wire_budget(&state)?;
        self.projections.preflight_document(
            &candidate.reference().scope_id,
            candidate.event(),
            &state,
        )?;
        #[cfg(test)]
        self.before_commit.arrive();
        // 撤权先提交则拒绝写入；已进入同步CAS的提交完成后，撤权才可返回。
        let saved =
            self.auth
                .commit_authorized(actor, &action.spec().permissions, &call.target, || {
                    if self.store.identity()?.instance_epoch != call.instance_epoch {
                        return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
                    }
                    Ok(match candidate {
                        Document::Settings(mut result) => {
                            result.document = SettingsService::new(self.store.clone())
                                .save(expected, result.document.value)?;
                            Document::Settings(result)
                        }
                        Document::Workspace(mut result) => {
                            result.document =
                                WorkspaceService::new(self.store.clone(), call.target.id.clone())
                                    .save(expected, result.document.value)?;
                            Document::Workspace(result)
                        }
                    })
                })?;
        #[cfg(test)]
        self.after_commit.arrive();
        let error = self.publish_saved_document(&saved, state);
        Ok((saved.result(), error))
    }

    fn publish_saved_document(&self, saved: &Document, state: JsonObject) -> Option<HostError> {
        self.projections.commit(&saved.reference().scope_id, saved.event(), state.clone(), state).err().map(|mut error| {
            error.message = "Document persisted, but projection publication failed; read the document to recover".into();
            error.details = Some(Box::new([("documentPersisted".into(), JsonValue::Bool(true))].into()));
            error
        })
    }
}
pub(crate) fn normalize(action: BuiltinAction, call: &Call) -> HostResult<JsonObject> {
    DocumentService::reference(&call.target)?;
    call.expected_revision.ok_or_else(invalid)?;
    match action {
        BuiltinAction::CommandLibraryChange => {
            let change: CommandLibraryChange = decode(&call.params)?;
            change.validate()?;
            object(&change)
        }
        BuiltinAction::CommandLibraryImport | BuiltinAction::CommandLibraryExport => {
            let params: CommandLibraryFileParams = decode(&call.params)?;
            if params.file_ref.host_id != call.target.host_id
                || params.file_ref.kind.as_str() != "file"
            {
                return Err(invalid());
            }
            object(&params)
        }
        BuiltinAction::DeviceRebind => object(&decode::<RebindParams>(&call.params)?),
        BuiltinAction::FavoritesSave => object(&decode::<FavoritesSaveParams>(&call.params)?),
        BuiltinAction::SettingsSave => object(&decode::<SettingsSaveParams>(&call.params)?),
        BuiltinAction::WorkspaceConfigurationImport => {
            object(&decode::<WorkspaceConfigurationImportParams>(&call.params)?)
        }
        BuiltinAction::WorkspaceSave => {
            let params: WorkspaceSaveParams = decode(&call.params)?;
            params.value.validate()?;
            object(&params)
        }
        BuiltinAction::SettingsImport | BuiltinAction::WorkspaceImport => {
            object(&decode::<DocumentImportParams>(&call.params)?)
        }
        _ => Err(invalid()),
    }
}
fn decode<T: DeserializeOwned>(params: &JsonObject) -> HostResult<T> {
    serde_json::from_value(serde_json::to_value(params).map_err(|_| invalid())?)
        .map_err(|_| invalid())
}
fn object(value: &impl Serialize) -> HostResult<JsonObject> {
    serde_json::from_value(serde_json::to_value(value).map_err(|_| invalid())?)
        .map_err(|_| invalid())
}
fn wire_budget(value: &impl Serialize) -> HostResult<()> {
    // 为 RpcReply/Operation 信封预留空间；大结果的 ObjectRef 导出由后续 FileService 集成接入。
    serial_workbench_ipc::frame::encoded_length(
        value,
        serial_workbench_ipc::frame::MAX_FRAME_BYTES - 16 * 1024,
    )
    .map_err(|_| {
        HostError::new(
            "LIMIT_EXCEEDED",
            "Document result exceeds the inline response budget",
        )
    })?;
    Ok(())
}
fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Document action parameters or target are invalid",
    )
}
fn unavailable() -> HostError {
    HostError::new(
        "STORAGE_UNAVAILABLE",
        "Document coordination is unavailable",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn document_export_checks_each_phase_once_and_exports_the_loaded_value() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path()).unwrap();
        let identity = store.begin_instance().unwrap();
        let auth = AuthService::new(
            store.clone(),
            ContextToken::try_from("document-control").unwrap(),
        );
        let actor = auth
            .authenticate(&Id::try_from("document-reader").unwrap(), None)
            .unwrap()
            .actor;
        let projections = ProjectionStore::new(
            identity.clone(),
            auth.clone(),
            crate::state::ProjectionLimits::default(),
        );
        let documents = DocumentService::new(store.clone(), auth.clone(), projections);
        let action = BuiltinAction::SettingsExport;
        let query = Query {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: action.spec().action_id.clone(),
            target: Target {
                host_id: identity.host_id,
                kind: ResourceKind::try_from("settings").unwrap(),
                id: Id::try_from("shared").unwrap(),
                session_id: None,
                session_epoch: None,
            },
            params: JsonObject::new(),
            reveal_target: action.spec().reveal_target.clone(),
        };
        let expected = SettingsService::new(store).export_json().unwrap();
        let before = auth.document_reads();
        let QueryResult::DocumentJson(exported) = documents.query(&actor, &query, action).unwrap()
        else {
            panic!("expected a document export")
        };
        assert_eq!(exported.json, expected);
        assert_eq!(auth.document_reads() - before, 2);
    }
}
