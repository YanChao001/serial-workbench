use std::{
    fs,
    io::{Seek, SeekFrom, Write},
    path::Path,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

use rusqlite::{Connection, OpenFlags, ffi};
use serial_workbench_core::{Id, U64};
use uuid::Uuid;

use super::db::{GUARDED_SCHEMA_VERSION, SCHEMA_VERSION};
use super::{SerialToolAddress, Store, StoredDocument};
use crate::ipc::{HostServer, InstanceGuard};

const DATABASE: &str = "host-v0/state.sqlite3";
const JOURNAL: &str = "host-v0/state.sqlite3-journal";
const READY: &str = "sqlite-writer-ready";
const CHILD_PROFILE: &str = "SWB_HOT_ROLLBACK_TEST_PROFILE";
const CHILD_TEST: &str = "storage::hot_rollback_tests::sqlite_writer_child";
const VERSION_OFFSET: u64 = 60;
const JOURNAL_MAGIC: [u8; 8] = [0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7];

fn isolated_profile() -> tempfile::TempDir {
    tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap()
}

struct CrashWriter(Child);

impl Drop for CrashWriter {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[test]
#[ignore = "仅由 SQLite 热日志恢复测试启动的隔离子进程"]
fn sqlite_writer_child() {
    let Some(profile) = std::env::var_os(CHILD_PROFILE) else {
        return;
    };
    let profile = Path::new(&profile);
    let _guard = InstanceGuard::acquire(profile).unwrap();
    let connection = Connection::open(profile.join(DATABASE)).unwrap();
    connection
        .execute_batch(
            "PRAGMA journal_mode=DELETE;
             PRAGMA synchronous=FULL;
             BEGIN IMMEDIATE;
             PRAGMA user_version=1;
             UPDATE documents SET revision='2', value_json='{}' WHERE id='settings';
             DELETE FROM serial_tool_guards;
             UPDATE rollback_fixture_spill SET payload=randomblob(4000);",
        )
        .unwrap();
    // Flush dirty pages together. A two-page cache forces hundreds of FULL
    // journal syncs on slow CI disks before the crash can be simulated.
    connection.cache_flush().unwrap();
    assert!(!connection.is_autocommit());
    fs::write(profile.join(READY), b"uncommitted").unwrap();
    loop {
        std::thread::park();
    }
}

fn crash_writer(profile: &Path) {
    let database = profile.join(DATABASE);
    let committed = fs::read(&database).unwrap();
    let mut child = CrashWriter(
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "--ignored", CHILD_TEST, "--nocapture"])
            .env(CHILD_PROFILE, profile)
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(20);
    while !profile.join(READY).exists() {
        if let Some(status) = child.0.try_wait().unwrap() {
            panic!("SQLite writer exited before reaching its uncommitted transaction: {status}");
        }
        assert!(
            Instant::now() < deadline,
            "SQLite writer did not reach its uncommitted transaction"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    child
        .0
        .kill()
        .expect("force-kill the uncommitted SQLite writer");
    let status = child.0.wait().expect("reap the killed SQLite writer");
    assert!(!status.success(), "unexpected SQLite writer exit: {status}");

    assert!(
        fs::read(&database).unwrap() != committed,
        "uncommitted pages never reached the database"
    );
    let journal_size = fs::metadata(profile.join(JOURNAL)).unwrap().len();
    assert!(
        journal_size > 512,
        "SQLite rollback journal has no page data"
    );
    let probe =
        Connection::open_with_flags(profile.join(DATABASE), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .unwrap();
    let error = probe
        .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
        .expect_err("SQLite must require rollback after the writer was killed");
    assert!(
        matches!(&error, rusqlite::Error::SqliteFailure(sqlite, _)
            if sqlite.extended_code == ffi::SQLITE_READONLY_ROLLBACK),
        "the writer left a different SQLite condition: {error}"
    );
    eprintln!("killed SQLite writer ({status}); {journal_size}-byte journal requires rollback");
}

async fn seed_profile(profile: &Path, guarded: bool) -> (Id, StoredDocument) {
    let host = HostServer::prepare(profile).await.unwrap();
    let host_id = host.identity().host_id.clone();
    let store = host.store();
    let saved = store
        .compare_and_swap_document(
            &Id::try_from("settings").unwrap(),
            U64::from(0),
            serde_json::from_value(serde_json::json!({"theme": "dark"})).unwrap(),
        )
        .unwrap();
    if guarded {
        store
            .save_serial_tool_guard(
                &Id::try_from("committed-guard").unwrap(),
                Uuid::new_v4(),
                &[SerialToolAddress::Locator("fixture-serial".into())],
            )
            .unwrap();
    }
    drop(store);
    drop(host);

    // Exercise multi-page rollback without relying on page 1 being flushed.
    Connection::open(profile.join(DATABASE))
        .unwrap()
        .execute_batch(
            "CREATE TABLE rollback_fixture_spill (payload BLOB NOT NULL);
             WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM rows WHERE n<256)
             INSERT INTO rollback_fixture_spill SELECT zeroblob(4000) FROM rows;",
        )
        .unwrap();
    (host_id, saved)
}

async fn assert_rejected_without_changes(profile: &Path, expected_error: &str) {
    let database = profile.join(DATABASE);
    let journal = profile.join(JOURNAL);
    let original_database = fs::read(&database).unwrap();
    let original_journal = fs::read(&journal).unwrap();
    let error = match HostServer::prepare(profile).await {
        Ok(_) => panic!("Host accepted SQLite recovery that should return {expected_error}"),
        Err(error) => error,
    };
    assert_eq!(
        error.code, expected_error,
        "unexpected recovery error: {error:?}"
    );
    assert!(
        fs::read(&database).unwrap() == original_database,
        "database bytes changed"
    );
    assert!(
        fs::read(&journal).unwrap() == original_journal,
        "journal bytes changed"
    );
    eprintln!("{expected_error}; database and rollback journal bytes preserved");
}

#[tokio::test]
async fn startup_rolls_back_uncommitted_pages_and_preserves_committed_data() {
    for (guarded, expected_version) in [(false, SCHEMA_VERSION), (true, GUARDED_SCHEMA_VERSION)] {
        let profile = isolated_profile();
        let (host_id, saved) = seed_profile(profile.path(), guarded).await;
        crash_writer(profile.path());

        let before = fs::read(profile.path().join(DATABASE)).unwrap();
        let journal = fs::read(profile.path().join(JOURNAL)).unwrap();
        let error = match Store::open(profile.path()) {
            Ok(_) => panic!("standalone store unexpectedly recovered the journal"),
            Err(error) => error,
        };
        assert_eq!(error.code, "STORAGE_UNAVAILABLE");
        assert!(fs::read(profile.path().join(DATABASE)).unwrap() == before);
        assert!(fs::read(profile.path().join(JOURNAL)).unwrap() == journal);

        let host = HostServer::prepare(profile.path()).await.unwrap();
        assert_eq!(host.identity().host_id, host_id);
        let store = host.store();
        assert_eq!(
            store
                .read_document(&Id::try_from("settings").unwrap())
                .unwrap(),
            Some(saved)
        );
        let guards = store.recover_serial_tool_guards(None).unwrap();
        if guarded {
            assert_eq!(
                guards,
                vec![(
                    Id::try_from("committed-guard").unwrap(),
                    vec![SerialToolAddress::Locator("fixture-serial".into())]
                )]
            );
        } else {
            assert!(guards.is_empty());
        }
        drop(store);
        drop(host);

        assert!(!profile.path().join(JOURNAL).exists());
        let connection = Connection::open_with_flags(
            profile.path().join(DATABASE),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        let version: i64 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, expected_version);
        let committed_pages: u32 = connection
            .query_row(
                "SELECT count(*) FROM rollback_fixture_spill WHERE payload=zeroblob(4000)",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(committed_pages, 256);
        eprintln!("recovered committed v{version} profile, document, and serial guards");
    }
}

#[tokio::test]
async fn startup_preserves_future_database_and_journal_even_with_supported_header() {
    let profile = isolated_profile();
    seed_profile(profile.path(), false).await;
    let database = profile.path().join(DATABASE);
    Connection::open(&database)
        .unwrap()
        .pragma_update(None, "user_version", 999)
        .unwrap();
    crash_writer(profile.path());

    // Model interruption after page 1 is written. Flushing dirty pages may leave it untouched.
    let mut primary = fs::OpenOptions::new().write(true).open(database).unwrap();
    primary.seek(SeekFrom::Start(VERSION_OFFSET)).unwrap();
    primary.write_all(&1_u32.to_be_bytes()).unwrap();
    primary.sync_all().unwrap();
    drop(primary);
    assert_rejected_without_changes(profile.path(), "FUTURE_FORMAT").await;
}

#[tokio::test]
async fn startup_preserves_hot_database_when_committed_identity_differs_from_pin() {
    let profile = isolated_profile();
    seed_profile(profile.path(), false).await;
    Connection::open(profile.path().join(DATABASE))
        .unwrap()
        .execute(
            "UPDATE host_identity SET host_id=?1",
            [Uuid::new_v4().to_string()],
        )
        .unwrap();
    crash_writer(profile.path());
    assert_rejected_without_changes(profile.path(), "HOST_ID_MISMATCH").await;
}

#[tokio::test]
async fn startup_rejects_super_journal_without_touching_referenced_file() {
    let profile = isolated_profile();
    seed_profile(profile.path(), false).await;
    crash_writer(profile.path());

    let sentinel = profile.path().join("sqlite-test-super-journal");
    let sentinel_contents = b"outside the rollback snapshot";
    fs::write(&sentinel, sentinel_contents).unwrap();
    let name = sentinel.as_os_str().as_encoded_bytes();
    let checksum = name.iter().map(|&byte| u32::from(byte)).sum::<u32>();
    let database = fs::read(profile.path().join(DATABASE)).unwrap();
    let page_size = match u16::from_be_bytes(database[16..18].try_into().unwrap()) {
        1 => 65_536,
        size => u32::from(size),
    };
    let pending_byte_page = 0x4000_0000 / page_size + 1;
    let mut journal = fs::OpenOptions::new()
        .append(true)
        .open(profile.path().join(JOURNAL))
        .unwrap();
    journal.write_all(&pending_byte_page.to_be_bytes()).unwrap();
    journal.write_all(name).unwrap();
    journal
        .write_all(&u32::try_from(name.len()).unwrap().to_be_bytes())
        .unwrap();
    journal.write_all(&checksum.to_be_bytes()).unwrap();
    journal.write_all(&JOURNAL_MAGIC).unwrap();
    journal.sync_all().unwrap();
    drop(journal);

    assert_rejected_without_changes(profile.path(), "STORAGE_UNAVAILABLE").await;
    assert_eq!(fs::read(sentinel).unwrap(), sentinel_contents);
}

#[tokio::test]
async fn startup_preserves_journal_beside_an_empty_database() {
    let profile = isolated_profile();
    seed_profile(profile.path(), false).await;
    crash_writer(profile.path());
    fs::write(profile.path().join(DATABASE), []).unwrap();

    assert_rejected_without_changes(profile.path(), "STORAGE_UNAVAILABLE").await;
}

#[tokio::test]
async fn startup_preserves_wal_sidecars_and_database() {
    let profile = isolated_profile();
    seed_profile(profile.path(), false).await;
    let database = profile.path().join(DATABASE);
    let wal = profile.path().join("host-v0/state.sqlite3-wal");
    let shm = profile.path().join("host-v0/state.sqlite3-shm");
    let connection = Connection::open(&database).unwrap();
    connection
        .execute_batch("PRAGMA journal_mode=WAL; INSERT INTO rollback_fixture_spill VALUES(x'ab');")
        .unwrap();
    let expected = [&database, &wal, &shm].map(|file| fs::read(file).unwrap());

    let error = match HostServer::prepare(profile.path()).await {
        Ok(_) => panic!("Host accepted a WAL-mode profile"),
        Err(error) => error,
    };
    assert_eq!(error.code, "STORAGE_UNAVAILABLE");
    for (file, bytes) in [&database, &wal, &shm].into_iter().zip(expected) {
        assert!(fs::read(file).unwrap() == bytes, "SQLite file changed");
    }
}
