//! 在操作保留期之外保存串口烧录预约，直到执行终态或系统重启得到确认。
use super::{Store, unavailable};
use crate::storage::db::{Database, GUARDED_SCHEMA_VERSION, SCHEMA_VERSION};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serial_workbench_core::{DeviceTransportKind, HostError, HostResult, Id};
use uuid::Uuid;

pub(super) const CREATE_SERIAL_TOOL_GUARDS: &str = "CREATE TABLE IF NOT EXISTS serial_tool_guards (
    id TEXT PRIMARY KEY NOT NULL,
    boot_id TEXT NOT NULL,
    addresses_json TEXT NOT NULL
);";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum SerialToolAddress {
    Locator(String),
    Fingerprint {
        transport: DeviceTransportKind,
        vid: Option<u16>,
        pid: Option<u16>,
        serial: String,
    },
}

impl SerialToolAddress {
    fn valid(&self) -> bool {
        match self {
            Self::Locator(locator) => !locator.trim().is_empty(),
            Self::Fingerprint {
                transport, serial, ..
            } => {
                matches!(
                    transport,
                    DeviceTransportKind::Serial | DeviceTransportKind::Pty
                ) && !serial.trim().is_empty()
            }
        }
    }
}

struct SerialToolGuard {
    boot_id: Uuid,
    addresses: Vec<SerialToolAddress>,
}

pub(super) fn require_consistent_version(connection: &Connection, version: i64) -> HostResult<()> {
    let table_exists: bool = connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='serial_tool_guards')",
            [],
            |row| row.get(0),
        )
        .map_err(|_| unavailable())?;
    if table_exists {
        // 检查已存在的表结构，不能用空的新表掩盖受保护库的损坏。
        connection
            .prepare("SELECT id,boot_id,addresses_json FROM serial_tool_guards LIMIT 0")
            .map_err(|_| unavailable())?;
    }
    let has_guards = table_exists && guards_exist(connection)?;
    if has_guards != (version == GUARDED_SCHEMA_VERSION) {
        return Err(unavailable());
    }
    Ok(())
}

fn guards_exist(connection: &Connection) -> HostResult<bool> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM serial_tool_guards)",
            [],
            |row| row.get(0),
        )
        .map_err(|_| unavailable())
}

fn synchronize_version(transaction: &Transaction<'_>) -> HostResult<()> {
    // 有不确定的预约时，让旧 Host 在尝试打开这份 profile 之前拒绝未来版本。
    let expected = if guards_exist(transaction)? {
        GUARDED_SCHEMA_VERSION
    } else {
        SCHEMA_VERSION
    };
    let current: i64 = transaction
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|_| unavailable())?;
    if !matches!(current, SCHEMA_VERSION | GUARDED_SCHEMA_VERSION) {
        return Err(unavailable());
    }
    if current != expected {
        transaction
            .pragma_update(None, "user_version", expected)
            .map_err(|_| unavailable())?;
    }
    Ok(())
}

fn decode_guard(boot_id: String, addresses: String) -> HostResult<SerialToolGuard> {
    let boot_id = Uuid::parse_str(&boot_id).map_err(|_| unavailable())?;
    let addresses =
        serde_json::from_str::<Vec<SerialToolAddress>>(&addresses).map_err(|_| unavailable())?;
    if addresses.is_empty() || !addresses.iter().all(SerialToolAddress::valid) {
        return Err(unavailable());
    }
    Ok(SerialToolGuard { boot_id, addresses })
}

fn load_guard(connection: &Connection, id: &Id) -> HostResult<Option<SerialToolGuard>> {
    let row: Option<(String, String)> = connection
        .query_row(
            "SELECT boot_id,addresses_json FROM serial_tool_guards WHERE id=?1",
            [id.as_str()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|_| unavailable())?;
    row.map(|(boot, addresses)| decode_guard(boot, addresses))
        .transpose()
}

impl Store {
    #[cfg(any(target_os = "linux", target_os = "macos", test))]
    pub(crate) fn recover_serial_tool_guards(
        &self,
        boot_id: Option<Uuid>,
    ) -> HostResult<Vec<(Id, Vec<SerialToolAddress>)>> {
        self.request(move |database| database.recover_serial_tool_guards(boot_id))
    }

    pub(crate) fn save_serial_tool_guard(
        &self,
        id: &Id,
        boot_id: Uuid,
        addresses: &[SerialToolAddress],
    ) -> HostResult<()> {
        let (id, addresses) = (id.clone(), addresses.to_vec());
        self.request(move |database| database.save_serial_tool_guard(&id, boot_id, &addresses))
    }

    pub(crate) fn remove_serial_tool_guard(&self, id: &Id) -> HostResult<()> {
        let id = id.clone();
        self.request(move |database| database.remove_serial_tool_guard(&id))
    }
}

impl Database {
    #[cfg(any(target_os = "linux", target_os = "macos", test))]
    fn recover_serial_tool_guards(
        &mut self,
        boot_id: Option<Uuid>,
    ) -> HostResult<Vec<(Id, Vec<SerialToolAddress>)>> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| unavailable())?;
        let guards = {
            let mut statement = transaction
                .prepare("SELECT id,boot_id,addresses_json FROM serial_tool_guards ORDER BY id")
                .map_err(|_| unavailable())?;
            let rows = statement
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get(1)?, row.get(2)?))
                })
                .map_err(|_| unavailable())?;
            rows.map(|row| {
                let (id, boot_id, addresses) = row.map_err(|_| unavailable())?;
                let id = Id::try_from(id.as_str()).map_err(|_| unavailable())?;
                Ok((id, decode_guard(boot_id, addresses)?))
            })
            .collect::<HostResult<Vec<_>>>()?
        };
        let mut retained = Vec::new();
        for (id, guard) in guards {
            if boot_id.is_some_and(|current| guard.boot_id != current) {
                transaction
                    .execute("DELETE FROM serial_tool_guards WHERE id=?1", [id.as_str()])
                    .map_err(|_| unavailable())?;
            } else {
                retained.push((id, guard.addresses));
            }
        }
        synchronize_version(&transaction)?;
        transaction.commit().map_err(|_| unavailable())?;
        Ok(retained)
    }

    fn save_serial_tool_guard(
        &mut self,
        id: &Id,
        boot_id: Uuid,
        addresses: &[SerialToolAddress],
    ) -> HostResult<()> {
        if addresses.is_empty() || !addresses.iter().all(SerialToolAddress::valid) {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid serial tool reservation",
            ));
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| unavailable())?;
        if let Some(existing) = load_guard(&transaction, id)? {
            if existing.boot_id != boot_id || existing.addresses != addresses {
                return Err(HostError::new(
                    "REVISION_CONFLICT",
                    "Serial tool reservation changed",
                ));
            }
        } else {
            let encoded = serde_json::to_string(addresses).map_err(|_| unavailable())?;
            transaction
                .execute(
                    "INSERT INTO serial_tool_guards(id,boot_id,addresses_json) VALUES(?1,?2,?3)",
                    params![id.as_str(), boot_id.to_string(), encoded],
                )
                .map_err(|_| unavailable())?;
        }
        synchronize_version(&transaction)?;
        transaction.commit().map_err(|_| unavailable())?;
        Ok(())
    }

    fn remove_serial_tool_guard(&mut self, id: &Id) -> HostResult<()> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| unavailable())?;
        if load_guard(&transaction, id)?.is_some() {
            transaction
                .execute("DELETE FROM serial_tool_guards WHERE id=?1", [id.as_str()])
                .map_err(|_| unavailable())?;
        }
        synchronize_version(&transaction)?;
        transaction.commit().map_err(|_| unavailable())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};

    fn state_connection(profile: &Path) -> Connection {
        Connection::open(profile.join("host-v0/state.sqlite3")).unwrap()
    }

    fn version(profile: &Path) -> i64 {
        state_connection(profile)
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap()
    }

    fn id(value: &str) -> Id {
        Id::try_from(value).unwrap()
    }

    fn addresses() -> Vec<SerialToolAddress> {
        vec![
            SerialToolAddress::Locator("/dev/example".into()),
            SerialToolAddress::Fingerprint {
                transport: DeviceTransportKind::Serial,
                vid: Some(0x1234),
                pid: None,
                serial: "signed-port".into(),
            },
        ]
    }

    #[test]
    fn guard_survives_reopening_without_a_boot_id_and_only_matching_boot_is_retained() {
        let profile = tempfile::tempdir().unwrap();
        let store = Store::open(profile.path()).unwrap();
        let old = id("old");
        let current = id("current");
        let old_boot = Uuid::new_v4();
        let boot = Uuid::new_v4();
        let addresses = addresses();
        store
            .save_serial_tool_guard(&old, old_boot, &addresses)
            .unwrap();
        store
            .save_serial_tool_guard(&current, boot, &addresses)
            .unwrap();
        drop(store);

        let store = Store::open(profile.path()).unwrap();
        assert_eq!(version(profile.path()), GUARDED_SCHEMA_VERSION);
        assert_eq!(
            store.recover_serial_tool_guards(None).unwrap(),
            vec![
                (current.clone(), addresses.clone()),
                (old, addresses.clone())
            ]
        );
        assert_eq!(
            store.recover_serial_tool_guards(Some(boot)).unwrap(),
            vec![(current, addresses)]
        );
        assert_eq!(version(profile.path()), GUARDED_SCHEMA_VERSION);
        assert!(
            store
                .recover_serial_tool_guards(Some(Uuid::new_v4()))
                .unwrap()
                .is_empty()
        );
        assert_eq!(version(profile.path()), SCHEMA_VERSION);
    }

    #[test]
    fn old_format_is_supported_until_a_reservation_exists_and_after_confirmed_release() {
        let profile = tempfile::tempdir().unwrap();
        drop(Store::open(profile.path()).unwrap());
        state_connection(profile.path())
            .execute("DROP TABLE serial_tool_guards", [])
            .unwrap();
        let store = Store::open(profile.path()).unwrap();
        assert_eq!(version(profile.path()), SCHEMA_VERSION);

        let guard = id("reservation");
        let boot = Uuid::new_v4();
        let addresses = addresses();
        store.remove_serial_tool_guard(&guard).unwrap();
        store
            .save_serial_tool_guard(&guard, boot, &addresses)
            .unwrap();
        store
            .save_serial_tool_guard(&guard, boot, &addresses)
            .unwrap();
        assert_eq!(version(profile.path()), GUARDED_SCHEMA_VERSION);
        assert_eq!(
            store
                .save_serial_tool_guard(&guard, Uuid::new_v4(), &addresses)
                .unwrap_err()
                .code,
            "REVISION_CONFLICT"
        );

        store.remove_serial_tool_guard(&guard).unwrap();
        store.remove_serial_tool_guard(&guard).unwrap();
        drop(store);
        let reopened = Store::open(profile.path()).unwrap();
        assert_eq!(version(profile.path()), SCHEMA_VERSION);
        assert!(
            reopened
                .recover_serial_tool_guards(Some(boot))
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn malformed_guard_rolls_back_recovery_and_is_not_deleted_as_old_boot() {
        let profile = tempfile::tempdir().unwrap();
        let store = Store::open(profile.path()).unwrap();
        let boot = Uuid::new_v4();
        let addresses = addresses();
        store
            .save_serial_tool_guard(&id("first"), boot, &addresses)
            .unwrap();
        store
            .save_serial_tool_guard(&id("malformed"), boot, &addresses)
            .unwrap();
        drop(store);
        state_connection(profile.path())
            .execute(
                "UPDATE serial_tool_guards SET addresses_json='invalid-json' WHERE id='malformed'",
                [],
            )
            .unwrap();

        let store = Store::open(profile.path()).unwrap();
        assert_eq!(
            store
                .recover_serial_tool_guards(Some(Uuid::new_v4()))
                .unwrap_err()
                .code,
            "STORAGE_UNAVAILABLE"
        );
        assert_eq!(version(profile.path()), GUARDED_SCHEMA_VERSION);
        let rows: i64 = state_connection(profile.path())
            .query_row("SELECT COUNT(*) FROM serial_tool_guards", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(rows, 2);
    }

    #[test]
    fn guarded_database_without_its_table_is_rejected_before_a_write() {
        let profile = tempfile::tempdir().unwrap();
        drop(Store::open(profile.path()).unwrap());
        let connection = state_connection(profile.path());
        connection
            .execute("DROP TABLE serial_tool_guards", [])
            .unwrap();
        connection
            .pragma_update(None, "user_version", GUARDED_SCHEMA_VERSION)
            .unwrap();
        drop(connection);
        let database = profile.path().join("host-v0/state.sqlite3");
        let original = fs::read(&database).unwrap();
        let error = match Store::open(profile.path()) {
            Ok(_) => panic!("guarded database was opened without its reservation table"),
            Err(error) => error,
        };
        assert_eq!(error.code, "STORAGE_UNAVAILABLE");
        assert_eq!(fs::read(database).unwrap(), original);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_reservation_is_newer_than_v2_and_rejects_guarded_v2_before_writing() {
        let profile = tempfile::tempdir().unwrap();
        let store = Store::open(profile.path()).unwrap();
        store
            .save_serial_tool_guard(&id("reservation"), Uuid::new_v4(), &addresses())
            .unwrap();
        drop(store);
        assert_eq!(version(profile.path()), 3);

        state_connection(profile.path())
            .pragma_update(None, "user_version", 2)
            .unwrap();
        let database = profile.path().join("host-v0/state.sqlite3");
        let original = fs::read(&database).unwrap();
        let error = match Store::open(profile.path()) {
            Ok(_) => panic!("macOS accepted the Linux reservation format"),
            Err(error) => error,
        };
        assert_eq!(error.code, "FUTURE_FORMAT");
        assert_eq!(fs::read(database).unwrap(), original);
    }
}
