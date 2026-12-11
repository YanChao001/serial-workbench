use std::{fs, path::Path, sync::Arc};

use rusqlite::{Connection, OpenFlags, TransactionBehavior, params};
use serial_workbench_core::{Clock, HostError, HostResult, Id, U64};

use super::{
    hot_rollback::{RollbackSnapshot, check_profile_files},
    unavailable,
};
use crate::auth::{AuthenticatedActor, ContextSigner, HostIdentity, RequestContext};
use crate::ipc::host_mismatch;

pub(super) const SCHEMA_VERSION: i64 = 1;
// Version 2 was already readable by macOS Hosts that do not restore these guards.
#[cfg(target_os = "macos")]
pub(super) const GUARDED_SCHEMA_VERSION: i64 = 3;
#[cfg(not(target_os = "macos"))]
pub(super) const GUARDED_SCHEMA_VERSION: i64 = 2;

pub(super) enum ProfileAccess {
    Standalone,
    Instance(Option<Id>),
}

pub(super) struct Database {
    pub connection: Connection,
    pub clock: Arc<dyn Clock>,
    pub signer: ContextSigner,
    identity: Option<HostIdentity>,
    pub retention: RetentionClock,
    // 只包含本实例真实派发的任务；重开数据库不会复活旧执行owner。
    pub live_dispatches: std::collections::BTreeSet<Id>,
    pub task_admissions: std::collections::BTreeSet<Id>,
}

/// 仅累计已确认的 Host 存活时间，重启时沿用已持久的基值。
pub(super) struct RetentionClock {
    base_ns: u64,
    mono_origin_ns: u64,
}

impl RetentionClock {
    pub fn now(&self, clock: &dyn Clock) -> HostResult<u64> {
        clock
            .mono_ns()
            .checked_sub(self.mono_origin_ns)
            .and_then(|elapsed| self.base_ns.checked_add(elapsed))
            .ok_or_else(|| HostError::new("COUNTER_EXHAUSTED", "Retention clock exhausted"))
    }
}

impl Database {
    pub(super) fn open(
        path: &Path,
        clock: Arc<dyn Clock>,
        access: ProfileAccess,
    ) -> HostResult<Self> {
        let (mut connection, version) = open_checked_database(path, access)?;
        connection
            .execute_batch(
                "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;",
            )
            .map_err(|_| unavailable())?;
        if version == 0 {
            let transaction = connection
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|_| unavailable())?;
            transaction.execute_batch(
                "CREATE TABLE host_identity (
                    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                    host_id TEXT NOT NULL,
                    instance_epoch TEXT NOT NULL,
                    catalog_version TEXT NOT NULL,
                    retention_clock_ns TEXT NOT NULL
                );
                CREATE TABLE operations (
                    operation_id TEXT PRIMARY KEY,
                    actor_id TEXT NOT NULL,
                    context_digest TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    digest TEXT NOT NULL,
                    input_json TEXT NOT NULL,
                    operation_json TEXT NOT NULL,
                    dispatched INTEGER NOT NULL CHECK(dispatched IN (0,1)),
                    terminal INTEGER NOT NULL CHECK(terminal IN (0,1)),
                    expires_at_retention_ns TEXT,
                    UNIQUE(actor_id,context_digest,request_id)
                );
                CREATE INDEX operation_expiration ON operations(length(expires_at_retention_ns), expires_at_retention_ns) WHERE terminal=1;
                CREATE TABLE documents (id TEXT PRIMARY KEY, revision TEXT NOT NULL, value_json TEXT NOT NULL);
                PRAGMA user_version=1;"
            ).map_err(|_| unavailable())?;
            transaction
                .execute(
                    "INSERT INTO host_identity VALUES(1,?1,'0','1','0')",
                    [uuid::Uuid::new_v4().to_string()],
                )
                .map_err(|_| unavailable())?;
            transaction.commit().map_err(|_| unavailable())?;
        }
        // 独立的增量表不改变旧表解释，允许签名套件回滚到能读取原库的版本。
        {
            let transaction = connection
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|_| unavailable())?;
            transaction
                .execute_batch(super::command_library::CREATE_COMMAND_LIBRARY)
                .map_err(|_| unavailable())?;
            transaction
                .execute_batch(super::serial_tool_guards::CREATE_SERIAL_TOOL_GUARDS)
                .map_err(|_| unavailable())?;
            transaction.commit().map_err(|_| unavailable())?;
        }
        connection.execute_batch("CREATE INDEX IF NOT EXISTS operation_active ON operations(operation_id) WHERE terminal=0;").map_err(|_| unavailable())?;
        connection.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS operation_child_identity ON operations(json_extract(operation_json,'$.admission.parentOperationId'),json_extract(operation_json,'$.admission.childKey')) WHERE json_extract(operation_json,'$.admission.kind')='child';").map_err(|_| unavailable())?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS workspace_directory (workspace_id TEXT PRIMARY KEY, document_id TEXT NOT NULL UNIQUE REFERENCES documents(id));").map_err(|_| unavailable())?;
        let retention: String = connection
            .query_row(
                "SELECT retention_clock_ns FROM host_identity WHERE singleton=1",
                [],
                |row| row.get(0),
            )
            .map_err(|_| unavailable())?;
        let retention_base_ns = counter(&retention)?.get();
        let mono_origin_ns = clock.mono_ns();
        Ok(Self {
            connection,
            clock,
            signer: ContextSigner::new(),
            live_dispatches: Default::default(),
            task_admissions: Default::default(),
            identity: None,
            retention: RetentionClock {
                base_ns: retention_base_ns,
                mono_origin_ns,
            },
        })
    }

    pub fn begin_instance(&mut self) -> HostResult<HostIdentity> {
        if self.identity.is_some() {
            return Err(HostError::new("HOST_BUSY", "Host instance already started"));
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| unavailable())?;
        let retention = self.retention.now(self.clock.as_ref())?;
        let (host_id, epoch, catalog): (String, String, String) = transaction.query_row("SELECT host_id,instance_epoch,catalog_version FROM host_identity WHERE singleton=1", [], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?))).map_err(|_| unavailable())?;
        let identity = HostIdentity {
            host_id: Id::try_from(host_id.as_str()).map_err(|_| unavailable())?,
            instance_epoch: counter(&epoch)?.checked_next()?,
            catalog_version: counter(&catalog)?,
        };
        transaction.execute("UPDATE host_identity SET instance_epoch=?1,retention_clock_ns=?2 WHERE singleton=1", params![identity.instance_epoch.to_string(), retention.to_string()]).map_err(|_| unavailable())?;
        transaction.commit().map_err(|_| unavailable())?;
        self.identity = Some(identity.clone());
        Ok(identity)
    }

    pub fn identity(&self) -> HostResult<HostIdentity> {
        self.identity
            .clone()
            .ok_or_else(|| HostError::new("OPERATION_NOT_RUNNING", "Host instance has not started"))
    }

    pub fn synchronize_catalog(
        &mut self,
        digest: serial_workbench_core::Digest,
    ) -> HostResult<U64> {
        use rusqlite::OptionalExtension;
        let mut identity = self.identity()?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| unavailable())?;
        let prior: Option<String> = transaction
            .query_row(
                "SELECT value_json FROM documents WHERE id='host:catalog-digest'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| unavailable())?;
        let encoded = serde_json::json!({"digest":digest}).to_string();
        if prior.as_ref() != Some(&encoded) {
            identity.catalog_version = identity.catalog_version.checked_next()?;
            transaction
                .execute(
                    "UPDATE host_identity SET catalog_version=?1 WHERE singleton=1",
                    [identity.catalog_version.to_string()],
                )
                .map_err(|_| unavailable())?;
            transaction.execute("INSERT INTO documents(id,revision,value_json) VALUES('host:catalog-digest','1',?1) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json", [encoded]).map_err(|_| unavailable())?;
        }
        transaction.commit().map_err(|_| unavailable())?;
        self.identity = Some(identity.clone());
        Ok(identity.catalog_version)
    }

    pub fn issue_context(&self, actor: &AuthenticatedActor) -> HostResult<RequestContext> {
        self.signer
            .issue(actor, &self.identity()?, self.clock.as_ref())
    }

    pub fn retention_now(&self) -> HostResult<u64> {
        self.retention.now(self.clock.as_ref())
    }

    pub fn checkpoint(&mut self) -> HostResult<()> {
        let now = self.retention_now()?;
        save_retention(&self.connection, now)
    }
}

fn open_checked_database(path: &Path, access: ProfileAccess) -> HostResult<(Connection, i64)> {
    let parent = path.parent().ok_or_else(unavailable)?;
    let mut flags = OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let (path, pinned_host) = match &access {
        ProfileAccess::Standalone => {
            fs::create_dir_all(parent).map_err(|_| unavailable())?;
            (path.to_path_buf(), None)
        }
        ProfileAccess::Instance(pinned_host) => {
            check_profile_files(path)?;
            flags |= OpenFlags::SQLITE_OPEN_NOFOLLOW;
            // Resolve the selected profile (including macOS system path aliases)
            // without resolving the checked database filename itself.
            let parent = parent.canonicalize().map_err(|_| unavailable())?;
            (
                parent.join(path.file_name().ok_or_else(unavailable)?),
                pinned_host.as_ref(),
            )
        }
    };
    let writable = flags | OpenFlags::SQLITE_OPEN_READ_WRITE;
    let existing = path.try_exists().map_err(|_| unavailable())?;
    let checked = if existing {
        // 先只读检查已提交格式和身份。热日志需要 SQLite 在隔离副本中先执行回滚。
        let mut probe =
            Connection::open_with_flags(&path, flags | OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(|_| unavailable())?;
        let state = checked_schema_version(&mut probe, pinned_host)?;
        drop(probe);
        let version = match state {
            SchemaProbe::Verified(version) => version,
            SchemaProbe::NeedsRollback => {
                let pinned_host = pinned_host.ok_or_else(unavailable)?;
                let snapshot = RollbackSnapshot::capture(&path)?;
                let mut copy = Connection::open_with_flags(snapshot.path(), writable)
                    .map_err(|_| unavailable())?;
                let version = checked_schema_version(&mut copy, Some(pinned_host))?.verified()?;
                drop(copy);
                check_profile_files(snapshot.path())?;
                snapshot.verify_source(&path)?;
                version
            }
        };
        Some(version)
    } else {
        if pinned_host.is_some() {
            return Err(host_mismatch());
        }
        None
    };
    let mut connection = Connection::open_with_flags(
        &path,
        if existing {
            writable
        } else {
            writable | OpenFlags::SQLITE_OPEN_CREATE
        },
    )
    .map_err(|_| unavailable())?;
    let version = checked_schema_version(&mut connection, pinned_host)?.verified()?;
    if checked.is_some_and(|previous| previous != version) {
        return Err(unavailable());
    }
    Ok((connection, version))
}

enum SchemaProbe {
    Verified(i64),
    NeedsRollback,
}

impl SchemaProbe {
    fn verified(self) -> HostResult<i64> {
        match self {
            Self::Verified(version) => Ok(version),
            Self::NeedsRollback => Err(unavailable()),
        }
    }
}

fn checked_schema_version(
    connection: &mut Connection,
    pinned_host: Option<&Id>,
) -> HostResult<SchemaProbe> {
    let snapshot = connection.transaction().map_err(|_| unavailable())?;
    let version: i64 = match snapshot.pragma_query_value(None, "user_version", |row| row.get(0)) {
        Ok(version) => version,
        Err(rusqlite::Error::SqliteFailure(error, _))
            if error.extended_code == rusqlite::ffi::SQLITE_READONLY_ROLLBACK =>
        {
            return Ok(SchemaProbe::NeedsRollback);
        }
        Err(_) => return Err(unavailable()),
    };
    match version {
        0 | SCHEMA_VERSION | GUARDED_SCHEMA_VERSION => {
            super::serial_tool_guards::require_consistent_version(&snapshot, version)?;
            if let Some(expected) = pinned_host {
                if version == 0 {
                    return Err(host_mismatch());
                }
                let actual: String = snapshot
                    .query_row(
                        "SELECT host_id FROM host_identity WHERE singleton=1",
                        [],
                        |row| row.get(0),
                    )
                    .map_err(|_| unavailable())?;
                if actual != expected.as_str() {
                    return Err(host_mismatch());
                }
            }
            snapshot.commit().map_err(|_| unavailable())?;
            Ok(SchemaProbe::Verified(version))
        }
        version if version > GUARDED_SCHEMA_VERSION => Err(HostError::new(
            "FUTURE_FORMAT",
            "Host database requires a newer version",
        )),
        _ => Err(HostError::new(
            "FUTURE_FORMAT",
            "Unsupported Host database version",
        )),
    }
}

pub(super) fn save_retention(connection: &Connection, now: u64) -> HostResult<()> {
    connection
        .execute(
            "UPDATE host_identity SET retention_clock_ns=?1 WHERE singleton=1",
            [now.to_string()],
        )
        .map_err(|_| unavailable())?;
    Ok(())
}
pub(super) fn counter(value: &str) -> HostResult<U64> {
    U64::try_from(value).map_err(|_| unavailable())
}
