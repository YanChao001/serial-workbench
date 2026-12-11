use super::{
    ConnectOptions, Duration, HostClient, HostServer, Profile, accepted, allow_write,
    assert_tx_remains_usable, id, inspect_operation, invoke, native_tty, operation_target, query,
    register_firmware, settle, start_native_host, stop_native_host,
    tool_handoff_package::SignedHandoffFixture,
};
use serde_json::json;
use serial_workbench_core::*;
use std::{
    ffi::CStr,
    fs::{self, File},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::process::ExitStatusExt,
    },
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{UnixListener, UnixStream},
    process::Child,
};

const FIXTURE_ENV: &str = "SWB_FIRMWARE_E2E_MACOS_PTY";
const PRIMARY: &str = "SWB-MACOS-PTY-FIRMWARE";
const OTHER: &str = "SWB-MACOS-PTY-UNRELATED";
const IMAGE: [u8; 8] = [0, 4, 10, 13, 85, 128, 254, 255];
const VERSION_MARKER: &str = "fixture version 1.0.0";

struct Terminal {
    path: String,
    master: File,
    _slave: File,
}

impl Terminal {
    fn allocate() -> Self {
        let mut master = -1;
        let mut slave = -1;
        let mut name = [0 as libc::c_char; 256];
        assert_eq!(
            unsafe {
                libc::openpty(
                    &mut master,
                    &mut slave,
                    name.as_mut_ptr(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            },
            0,
            "openpty: {}",
            io::Error::last_os_error()
        );
        let master = unsafe { File::from_raw_fd(master) };
        let slave = unsafe { File::from_raw_fd(slave) };
        assert_eq!(unsafe { libc::fchmod(slave.as_raw_fd(), 0o600) }, 0);
        for fd in [master.as_raw_fd(), slave.as_raw_fd()] {
            assert_eq!(
                unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) },
                0
            );
        }
        let fd = master.as_raw_fd();
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        assert!(flags >= 0);
        assert_eq!(
            unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) },
            0
        );
        let path = unsafe { CStr::from_ptr(name.as_ptr()) }
            .to_str()
            .unwrap()
            .to_owned();
        assert!(
            path.strip_prefix("/dev/ttys").is_some_and(|index| {
                index.len() == 3 && index.bytes().all(|byte| byte.is_ascii_digit())
            }),
            "unexpected PTY locator {path}"
        );
        Self {
            path,
            master,
            _slave: slave,
        }
    }

    async fn read(&mut self, mut buffer: &mut [u8]) -> io::Result<()> {
        while !buffer.is_empty() {
            match self.master.read(buffer) {
                Ok(0) => tokio::time::sleep(Duration::from_millis(5)).await,
                Ok(count) => buffer = &mut buffer[count..],
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    async fn receive(&mut self, expected: &[u8]) {
        let mut bytes = vec![0; expected.len()];
        tokio::time::timeout(Duration::from_secs(4), self.read(&mut bytes))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(bytes, expected);
    }
}

fn require_isolated_runner() {
    assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
    assert_eq!(
        std::env::var("RUNNER_ENVIRONMENT").as_deref(),
        Ok("github-hosted")
    );
    assert_ne!(unsafe { libc::getuid() }, 0);
    assert_eq!(unsafe { libc::getuid() }, unsafe { libc::geteuid() });
}

fn require_command(output: Output, tool: &str) -> Output {
    assert!(
        output.status.success(),
        "{tool}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    output
}

fn build_probe(profile: &Profile, name: &str, hardened: bool, guard: Option<&Path>) -> PathBuf {
    let output = profile.path().canonicalize().unwrap().join(name);
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/support/macos_serial_probe.c");
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x86_64",
        other => panic!("unexpected Darwin architecture {other}"),
    };
    let mut compiler = Command::new("/usr/bin/clang");
    compiler.args([
        "-std=c11",
        "-O2",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-arch",
        arch,
        "-mmacosx-version-min=14.0",
    ]);
    if let Some(guard) = guard {
        compiler.arg(format!(
            "-DSWB_FIXTURE_GUARD={}",
            json!(guard.to_str().unwrap())
        ));
    }
    require_command(
        compiler
            .arg(source)
            .arg("-o")
            .arg(&output)
            .output()
            .unwrap(),
        "clang",
    );
    let mut codesign = Command::new("/usr/bin/codesign");
    codesign.args([
        "--force",
        "--sign",
        "-",
        "--digest-algorithm=sha256",
        "--timestamp=none",
        "--identifier",
        "org.serial-workbench.test.serial-probe",
    ]);
    if hardened {
        codesign.args(["--options", "runtime,hard,kill"]);
    }
    require_command(codesign.arg(&output).output().unwrap(), "codesign");
    require_command(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--strict"])
            .arg(&output)
            .output()
            .unwrap(),
        "codesign --verify",
    );
    output
}

fn host_target(client: &HostClient) -> Target {
    let host_id = client.attachment().host_id.clone();
    Target {
        host_id: host_id.clone(),
        kind: ResourceKind::try_from("host").unwrap(),
        id: host_id,
        session_id: None,
        session_epoch: None,
    }
}

async fn fixture_device(
    control: &HostClient,
    host: &Target,
    pty: &Terminal,
    serial: &str,
) -> Target {
    let device = native_tty(control, host, &pty.path).await;
    assert_eq!(device.driver.as_deref(), Some("macos-firmware-pty"));
    assert_eq!(device.fingerprint.transport, DeviceTransportKind::Serial);
    assert_eq!(device.fingerprint.evidence, IdentityEvidence::SerialNumber);
    assert_eq!(device.fingerprint.serial_number.as_deref(), Some(serial));
    assert!(
        device
            .fingerprint
            .topology_path
            .as_deref()
            .is_some_and(|name| name.starts_with("macos-firmware-pty:"))
    );
    Target {
        id: device.device_id,
        kind: ResourceKind::try_from("device").unwrap(),
        ..host.clone()
    }
}

async fn open_device(
    control: &HostClient,
    data: &HostClient,
    host: &Target,
    device: &Target,
) -> Operation {
    allow_write(control, data, host, device).await;
    settle(
        data,
        accepted(
            invoke(
                data,
                "device.open",
                device,
                json!({"configuration": SerialConfiguration::default()}),
            )
            .await,
        ),
    )
    .await
}

fn opened_session(open: Operation, device: &Target) -> Target {
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("failed to open real macOS PTY: {open:?}");
    };
    Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device.clone()
    }
}

async fn data_client(profile: &Profile) -> HostClient {
    HostClient::connect(ConnectOptions::new(
        profile.path().into(),
        id("macos-serial-data"),
        ClientKind::Desktop,
    ))
    .await
    .unwrap()
}

async fn send_after_open(
    control: &HostClient,
    data: &HostClient,
    host: &Target,
    session: &Target,
    pty: &mut Terminal,
) {
    allow_write(control, data, host, session).await;
    assert_tx_remains_usable(data, session).await;
    pty.receive(&[1, 2, 3]).await;
}

async fn submit(control: &HostClient, session: &Target, params: &ToolHandoffParams) -> Operation {
    accepted(invoke(control, "session.toolHandoff", session, json!(params)).await)
}

async fn bind_current_recipe(
    control: &HostClient,
    session: &Target,
    params: &mut ToolHandoffParams,
) {
    let recipes = control
        .request(RpcRequest::Query(query(
            control,
            "session.toolRecipes",
            session,
            json!({}),
        )))
        .await
        .unwrap();
    let RpcReply::Success { result, .. } = recipes else {
        panic!("signed macOS recipe query failed: {recipes:?}")
    };
    let RpcResult::Query(QueryResult::SerialToolRecipes(recipes)) = *result else {
        panic!("unexpected recipe query response: {result:?}")
    };
    let [recipe] = recipes.recipes.as_slice() else {
        panic!("expected one approved recipe: {recipes:?}")
    };
    assert_eq!(recipe.archive_sha256, params.archive_sha256);
    assert_eq!(
        Some(&recipe.recipe_id),
        params.recipe.as_ref().map(|value| &value.recipe_id)
    );
    params.expected_install_revision = recipes.install_revision;
}

#[tokio::test]
#[ignore = "requires the fixed signed macOS AVRDUDE archive and isolated native PTYs"]
async fn official_macos_avrdude_writes_and_verifies_optiboot_pages() {
    run_reference(ReferenceTool::Avrdude, ReferenceScenario::Write).await;
}

#[tokio::test]
#[ignore = "requires the fixed signed macOS AVRDUDE archive and isolated native PTYs"]
async fn official_macos_avrdude_rejects_corrupt_readback_and_returns_port() {
    run_reference(ReferenceTool::Avrdude, ReferenceScenario::Corrupt).await;
}

#[tokio::test]
#[ignore = "requires the fixed signed macOS AVRDUDE archive and isolated native PTYs"]
async fn official_macos_avrdude_cancels_mid_write_and_returns_port() {
    run_reference(ReferenceTool::Avrdude, ReferenceScenario::Cancel).await;
}

#[tokio::test]
#[ignore = "requires the fixed signed macOS BOSSA archive and isolated native PTYs"]
async fn official_macos_bossac_writes_and_verifies_due() {
    run_reference(ReferenceTool::Bossac, ReferenceScenario::Write).await;
}

#[tokio::test]
#[ignore = "requires the fixed signed macOS BOSSA archive and isolated native PTYs"]
async fn official_macos_bossac_rejects_corrupt_readback_and_returns_port() {
    run_reference(ReferenceTool::Bossac, ReferenceScenario::Corrupt).await;
}

#[tokio::test]
#[ignore = "requires the fixed signed macOS BOSSA archive and isolated native PTYs"]
async fn official_macos_bossac_cancels_mid_write_and_returns_port() {
    run_reference(ReferenceTool::Bossac, ReferenceScenario::Cancel).await;
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ReferenceTool {
    Avrdude,
    Bossac,
}

impl ReferenceTool {
    fn name(self) -> &'static str {
        match self {
            Self::Avrdude => "avrdude",
            Self::Bossac => "bossac",
        }
    }

    fn erase_end(self) -> u32 {
        match self {
            Self::Avrdude => 256,
            Self::Bossac => super::sam_ba_peer::FLASH_BYTES as u32,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ReferenceScenario {
    Write,
    Corrupt,
    Cancel,
}

async fn run_reference(tool: ReferenceTool, scenario: ReferenceScenario) {
    use sha2::{Digest as _, Sha256};

    require_isolated_runner();
    let name = tool.name();
    let profile = Profile::isolated(&format!("macos-signed-{name}-"));
    let mut primary = Terminal::allocate();
    let unrelated = Terminal::allocate();
    let seed = HostServer::prepare(profile.path()).await.unwrap();
    let fixture = SignedHandoffFixture::install_reference(
        &seed.store(),
        profile.path(),
        &name.to_ascii_uppercase(),
    );
    drop(seed);
    let mode = if tool == ReferenceTool::Bossac {
        "arduino-due:"
    } else {
        ""
    };
    let pair = format!("{mode}{},{}", primary.path, unrelated.path);
    let (host, control) = start_native_host(
        &profile,
        "macos-reference-control",
        Some((FIXTURE_ENV, &pair)),
    )
    .await;
    let host_target = host_target(&control);
    let data = data_client(&profile).await;
    let device = fixture_device(&control, &host_target, &primary, PRIMARY).await;
    let descriptor = native_tty(&control, &host_target, &primary.path).await;
    let usb = if tool == ReferenceTool::Bossac {
        (Some(0x2341), Some(0x003d))
    } else {
        (None, None)
    };
    assert_eq!(
        (descriptor.fingerprint.vid, descriptor.fingerprint.pid),
        usb
    );
    let session = opened_session(
        open_device(&control, &data, &host_target, &device).await,
        &device,
    );
    send_after_open(&control, &data, &host_target, &session, &mut primary).await;

    let image: Vec<u8> = match tool {
        ReferenceTool::Avrdude => (0..=255).collect(),
        ReferenceTool::Bossac => (0..377).map(|index| (index % 251) as u8).collect(),
    };
    let firmware = profile.path().join("two pages.bin");
    fs::write(&firmware, &image).unwrap();
    let source = register_firmware(&control, &host_target, &firmware).await;
    let mut params = fixture.params(15_000, Some(source));
    let recipe = params.recipe.as_mut().unwrap();
    recipe.offset = 0;
    recipe.confirmed_erase_start = 0;
    recipe.confirmed_erase_end = tool.erase_end();
    bind_current_recipe(&control, &session, &mut params).await;
    if tool == ReferenceTool::Bossac && scenario == ReferenceScenario::Write {
        let mut shortened = params.clone();
        shortened.recipe.as_mut().unwrap().confirmed_erase_end = image.len() as u32;
        let rejected = settle(&control, submit(&control, &session, &shortened).await).await;
        assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
        assert!(rejected.started_at.is_none() && rejected.result.is_none());
        assert_eq!(rejected.error.unwrap().code, "INVALID_ARGUMENT");
        send_after_open(&control, &data, &host_target, &session, &mut primary).await;
    }
    let operation = submit(&control, &session, &params).await;
    let peer = tokio::time::timeout(
        Duration::from_secs(12),
        program_reference(&mut primary.master, tool, scenario),
    );
    let (finished, proof) = if scenario == ReferenceScenario::Cancel {
        let proof = match peer.await {
            Ok(proof) => proof,
            Err(error) => {
                let observed = inspect_operation(&control, &operation).await;
                panic!("{name} did not reach its second page: {error}; {observed:?}");
            }
        };
        let cancellation = accepted(
            invoke(
                &control,
                "operation.cancel",
                &operation_target(&operation),
                json!({"reason":"user"}),
            )
            .await,
        );
        assert_eq!(
            settle(&control, cancellation).await.state,
            OperationState::Succeeded
        );
        (settle(&control, operation).await, proof)
    } else {
        let (finished, proof) = tokio::join!(settle(&control, operation), peer);
        let proof = proof.unwrap_or_else(|error| {
            panic!("{name} did not finish its protocol exchange: {error}; {finished:?}");
        });
        (finished, proof)
    };
    let (state, error, marker) = match scenario {
        ReferenceScenario::Write => (OperationState::Succeeded, None, "write"),
        ReferenceScenario::Corrupt => (OperationState::Failed, Some("TOOL_FAILED"), "corrupt"),
        ReferenceScenario::Cancel => (OperationState::Cancelled, Some("CANCELLED"), "cancel"),
    };
    assert_eq!(finished.state, state, "{finished:?}");
    assert_eq!(
        finished.error.as_ref().map(|error| error.code.as_str()),
        error
    );
    let verified = state == OperationState::Succeeded;
    let Some(ActionResult::ToolHandoff(receipt)) = finished.result else {
        panic!("missing {name} receipt: {finished:?}");
    };
    assert!(!receipt.ownership_unconfirmed);
    match state {
        OperationState::Succeeded => assert_eq!(receipt.exit_code, Some(0)),
        OperationState::Cancelled => assert_eq!(receipt.exit_code, None),
        _ => assert!(receipt.exit_code.is_some_and(|code| code != 0)),
    }
    let recipe = receipt.recipe.unwrap();
    assert!(recipe.process_started);
    let (version, recipe_id) = match tool {
        ReferenceTool::Avrdude => ("8.2", "swb.reference.avrdude.uno-optiboot"),
        ReferenceTool::Bossac => ("1.9.1+g3532de82", "swb.reference.bossac.due-programming"),
    };
    assert_eq!(recipe.tool_version, version);
    assert_eq!(recipe.recipe_id.as_str(), recipe_id);
    assert_eq!(
        recipe.firmware_sha256.as_str(),
        format!("{:x}", Sha256::digest(&image))
    );
    assert_eq!(recipe.byte_length, image.len() as u32);
    assert_eq!(
        (recipe.erase_start, recipe.erase_end),
        (0, tool.erase_end())
    );
    assert_eq!(recipe.write_verified, verified);
    assert_eq!(recipe.reopen_error_code, None);
    let written = proof.check(scenario, &image);
    let reopened = receipt
        .reopened
        .expect("the reference tool did not return the native PTY");
    assert_eq!(Some(&reopened.session_id), session.session_id.as_ref());
    assert_eq!(
        reopened.session_epoch,
        session.session_epoch.unwrap().checked_next().unwrap()
    );
    let returned = Target {
        session_epoch: Some(reopened.session_epoch),
        ..session
    };
    assert_eq!(
        unsafe { libc::tcflush(primary.master.as_raw_fd(), libc::TCIFLUSH) },
        0
    );
    send_after_open(&control, &data, &host_target, &returned, &mut primary).await;
    eprintln!(
        "macos_{name}={marker} written_bytes={written} write_verified={verified} port_returned=true"
    );
    stop_native_host(host).await;
}

enum ReferenceProof {
    Avrdude(super::optiboot_peer::ProgramProof),
    Bossac(super::sam_ba_peer::Proof),
}

async fn program_reference(
    port: &mut File,
    tool: ReferenceTool,
    scenario: ReferenceScenario,
) -> ReferenceProof {
    use super::{optiboot_peer, sam_ba_peer};
    match tool {
        ReferenceTool::Avrdude => ReferenceProof::Avrdude(
            optiboot_peer::program(
                port,
                match scenario {
                    ReferenceScenario::Write => optiboot_peer::Scenario::ExactReadback,
                    ReferenceScenario::Corrupt => optiboot_peer::Scenario::CorruptReadback,
                    ReferenceScenario::Cancel => optiboot_peer::Scenario::CancelAtSecondPage,
                },
            )
            .await,
        ),
        ReferenceTool::Bossac => ReferenceProof::Bossac(
            sam_ba_peer::program(
                port,
                match scenario {
                    ReferenceScenario::Write => sam_ba_peer::Scenario::Verified,
                    ReferenceScenario::Corrupt => sam_ba_peer::Scenario::CorruptReadback,
                    ReferenceScenario::Cancel => sam_ba_peer::Scenario::CancelSecondPage,
                },
            )
            .await,
        ),
    }
}

impl ReferenceProof {
    fn check(self, scenario: ReferenceScenario, image: &[u8]) -> usize {
        let cancelled = scenario == ReferenceScenario::Cancel;
        let verified = scenario == ReferenceScenario::Write;
        let (flash, written) = match self {
            Self::Avrdude(proof) => {
                let written = if let Some((address, pending)) = proof.pending_write {
                    assert!(cancelled);
                    assert_eq!(proof.written_pages, [0]);
                    assert!(proof.read_pages.is_empty());
                    assert_eq!(address, 128);
                    assert_eq!(pending, image[128..]);
                    address
                } else {
                    assert!(!cancelled);
                    assert_eq!(proof.written_pages, [0, 128]);
                    if verified {
                        assert_eq!(proof.read_pages, [0, 128]);
                    } else {
                        assert_eq!(proof.read_pages.first(), Some(&0));
                    }
                    image.len()
                };
                (proof.flash, written)
            }
            Self::Bossac(proof) => {
                assert_eq!(proof.erased, [0, 1]);
                assert_eq!(proof.booted, verified);
                let written = if let Some(pending) = proof.pending_input {
                    assert!(cancelled);
                    assert_eq!(proof.programmed, [0]);
                    assert!(proof.readback.is_empty());
                    assert_eq!(pending.len(), 256);
                    assert_eq!(&pending[..image.len() - 256], &image[256..]);
                    assert!(
                        pending[image.len() - 256..]
                            .iter()
                            .all(|byte| *byte == 0xff)
                    );
                    256
                } else {
                    assert!(!cancelled);
                    assert_eq!(proof.programmed, [0, 1]);
                    assert_eq!(proof.readback, [0, 1]);
                    image.len()
                };
                (proof.flash, written)
            }
        };
        assert_eq!(&flash[..written], &image[..written]);
        assert!(flash[written..].iter().all(|byte| *byte == 0xff));
        written
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scenario {
    Write,
    Reject,
    Cancel,
}

#[tokio::test]
#[ignore = "requires an isolated GitHub-hosted macOS runner and firmware-e2e"]
async fn macos_signed_recipe_writes_and_returns_pty() {
    run(Scenario::Write).await;
}

#[tokio::test]
#[ignore = "requires an isolated GitHub-hosted macOS runner and firmware-e2e"]
async fn macos_signed_recipe_rejects_non_hardened_image() {
    run(Scenario::Reject).await;
}

#[tokio::test]
#[ignore = "requires an isolated GitHub-hosted macOS runner and firmware-e2e"]
async fn macos_signed_recipe_cancels_and_reaps_tool() {
    run(Scenario::Cancel).await;
}

async fn run(scenario: Scenario) {
    require_isolated_runner();
    let profile = Profile::isolated("macos-signed-serial-");
    let gate = (scenario == Scenario::Cancel).then(|| {
        let directory = tempfile::Builder::new().prefix("swb-").tempdir().unwrap();
        let path = directory.path().join("ready.sock");
        let listener = UnixListener::bind(&path).unwrap();
        (directory, path, listener)
    });
    let executable = build_probe(
        &profile,
        "serial-probe",
        scenario != Scenario::Reject,
        gate.as_ref().map(|(_, path, _)| path.as_path()),
    );
    if scenario == Scenario::Reject {
        let valid = build_probe(&profile, "signed-kernel-probe", true, None);
        verify_wrong_kernel_identity(&valid).await;
    }
    let seed = HostServer::prepare(profile.path()).await.unwrap();
    let fixture = SignedHandoffFixture::install_archive(
        &seed.store(),
        profile.path(),
        profile.path().into(),
        "bin/serial-probe",
        fs::read(executable).unwrap(),
        true,
    );
    drop(seed);

    let mut tty = Terminal::allocate();
    let mut unrelated = Terminal::allocate();
    assert_ne!(tty.path, unrelated.path);
    let roster = format!("{},{}", tty.path, unrelated.path);
    let (host, control) = start_native_host(
        &profile,
        "macos-serial-control",
        Some((FIXTURE_ENV, &roster)),
    )
    .await;
    let host_target = host_target(&control);
    let data = data_client(&profile).await;
    let device = fixture_device(&control, &host_target, &tty, PRIMARY).await;
    let other = fixture_device(&control, &host_target, &unrelated, OTHER).await;
    assert_ne!(device.id, other.id);
    let session = opened_session(
        open_device(&control, &data, &host_target, &device).await,
        &device,
    );
    send_after_open(&control, &data, &host_target, &session, &mut tty).await;

    let firmware = profile.path().join("eight bytes.bin");
    fs::write(&firmware, IMAGE).unwrap();
    let source = register_firmware(&control, &host_target, &firmware).await;
    let mut params = fixture.params(45_000, Some(source));
    bind_current_recipe(&control, &session, &mut params).await;
    let operation = submit(&control, &session, &params).await;

    if scenario == Scenario::Reject {
        let rejected = settle(&control, operation).await;
        assert_eq!(rejected.state, OperationState::Interrupted, "{rejected:?}");
        assert_eq!(
            rejected.error.as_ref().map(|error| error.code.as_str()),
            Some("INTEGRITY_FAILED"),
            "{rejected:?}"
        );
        assert!(
            rejected.started_at.is_none() && rejected.result.is_none(),
            "{rejected:?}"
        );
        send_after_open(&control, &data, &host_target, &session, &mut tty).await;
        eprintln!(
            "macos_signed_serial=reject image_policy=INTEGRITY_FAILED original_session_usable=true"
        );
        stop_native_host(host).await;
        return;
    }

    let announced = if let Some((_, _, gate)) = &gate {
        let (mut peer, pids) = accept_gate(gate, &host).await;
        peer.write_all(b"G").await.unwrap();
        Some(pids)
    } else {
        None
    };

    let mut wire = [0; 8 + IMAGE.len()];
    let ready = tokio::time::timeout(Duration::from_secs(10), tty.read(&mut wire)).await;
    if !matches!(ready, Ok(Ok(()))) {
        let observed = inspect_operation(&control, &operation).await;
        panic!(
            "real tool did not open its PTY: {ready:?}; {observed:?}; Host: {}",
            fs::read_to_string(profile.path().join("host.log")).unwrap_or_default()
        );
    }
    let probe_pid = i32::from_le_bytes(wire[..4].try_into().unwrap());
    let owner_pid = u32::from_le_bytes(wire[4..8].try_into().unwrap());
    assert!(probe_pid > 1 && owner_pid > 1 && (probe_pid as u32) != owner_pid);
    assert_ne!(owner_pid, host.id().unwrap());
    assert_eq!(wire[8..], IMAGE);
    if let Some((announced_probe, announced_owner)) = announced {
        assert_eq!(
            (probe_pid, owner_pid as i32),
            (announced_probe, announced_owner)
        );
    }

    if scenario == Scenario::Cancel {
        let other_session = opened_session(
            open_device(&control, &data, &host_target, &other).await,
            &other,
        );
        send_after_open(
            &control,
            &data,
            &host_target,
            &other_session,
            &mut unrelated,
        )
        .await;
        let cancel = accepted(
            invoke(
                &control,
                "operation.cancel",
                &operation_target(&operation),
                json!({"reason":"user"}),
            )
            .await,
        );
        assert_eq!(
            settle(&control, cancel).await.state,
            OperationState::Succeeded
        );
    } else {
        // Independently echo the bytes that the signed child actually programmed.
        tty.master.write_all(&wire[8..]).unwrap();
    }
    let finished = settle(&control, operation).await;
    let verified = scenario == Scenario::Write;
    let expected_state = if verified {
        OperationState::Succeeded
    } else {
        OperationState::Cancelled
    };
    assert_eq!(finished.state, expected_state, "{finished:?}");
    if !verified {
        assert_eq!(
            finished.error.as_ref().map(|error| error.code.as_str()),
            Some("CANCELLED")
        );
    }
    let Some(ActionResult::ToolHandoff(receipt)) = finished.result.as_ref() else {
        panic!("missing Mac handoff receipt: {finished:?}")
    };
    assert!(!receipt.ownership_unconfirmed);
    assert_eq!(receipt.exit_code, verified.then_some(0));
    let recorded = receipt.recipe.as_ref().unwrap();
    assert!(recorded.process_started);
    assert_eq!(recorded.write_verified, verified);
    assert_eq!(recorded.reopen_error_code, None);
    assert_eq!(recorded.byte_length, IMAGE.len() as u32);
    assert_eq!((recorded.erase_start, recorded.erase_end), (256, 512));
    let returned = receipt
        .reopened
        .as_ref()
        .expect("macOS did not reopen the real PTY");
    assert_eq!(Some(&returned.session_id), session.session_id.as_ref());
    assert_eq!(
        returned.session_epoch,
        session.session_epoch.unwrap().checked_next().unwrap()
    );
    let returned_target = Target {
        session_epoch: Some(returned.session_epoch),
        ..session
    };
    assert_eq!(
        unsafe { libc::kill(probe_pid, 0) },
        -1,
        "the external tool still exists after verified settlement"
    );
    assert_eq!(io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
    send_after_open(&control, &data, &host_target, &returned_target, &mut tty).await;
    let marker = if verified { "write" } else { "cancel" };
    eprintln!(
        "macos_signed_serial={marker} firmware_bytes={} child_fork_denied=true child_reaped=true session_returned=true",
        IMAGE.len()
    );
    if let Some((_, _, gate)) = &gate {
        drop(data);
        verify_restart(
            &profile,
            host,
            control,
            (gate, &returned_target, &params),
            (&mut tty, &mut unrelated),
        )
        .await;
    } else {
        stop_native_host(host).await;
    }
}

async fn verify_wrong_kernel_identity(image: &Path) {
    let mut monitor = tokio::process::Command::new(env!("CARGO_BIN_EXE_serial-workbench-host"));
    let mut monitor = monitor
        .arg("--internal-macos-tool-owner")
        .arg(image)
        .arg("0000000000000000000000000000000000000000")
        .arg(u128::MAX.to_string())
        .arg("identify")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    // Keep the control pipe open until the supervised child was rejected and reaped.
    let _control = monitor.stdin.take().unwrap();
    let output = tokio::time::timeout(Duration::from_secs(6), monitor.wait_with_output())
        .await
        .unwrap()
        .unwrap();
    assert!(!output.status.success());
    assert_eq!(output.stdout, [3, 0, 0, 0, 0]);
    let diagnostic = String::from_utf8(output.stderr).unwrap();
    assert!(
        diagnostic.contains("Unverified running macOS tool image"),
        "{diagnostic}"
    );
    assert!(
        !diagnostic.contains(VERSION_MARKER),
        "tool ran before kernel identity authentication"
    );
    eprintln!("macos_signed_serial=kernel-reject no_user_code=true");
}

async fn accept_gate(listener: &UnixListener, host: &Child) -> (UnixStream, (i32, i32)) {
    let (mut stream, _) = tokio::time::timeout(Duration::from_secs(10), listener.accept())
        .await
        .expect("signed tool did not enter the pre-open private socket")
        .unwrap();
    let mut announced = [0; 8];
    tokio::time::timeout(Duration::from_secs(3), stream.read_exact(&mut announced))
        .await
        .unwrap()
        .unwrap();
    let tool = i32::from_le_bytes(announced[..4].try_into().unwrap());
    let owner = i32::from_le_bytes(announced[4..].try_into().unwrap());
    assert!(tool > 1 && owner > 1 && tool != owner);
    let mut peer_pid = 0i32;
    let mut length = size_of::<i32>() as libc::socklen_t;
    assert_eq!(
        unsafe {
            libc::getsockopt(
                stream.as_raw_fd(),
                libc::SOL_LOCAL,
                libc::LOCAL_PEERPID,
                (&raw mut peer_pid).cast(),
                &mut length,
            )
        },
        0,
        "private gate peer PID: {}",
        io::Error::last_os_error()
    );
    assert_eq!(length as usize, size_of::<i32>());
    assert_eq!(peer_pid, tool);
    assert_eq!(parent_pid(tool), owner as u32);
    assert_eq!(parent_pid(owner), host.id().unwrap());
    (stream, (tool, owner))
}

fn parent_pid(pid: i32) -> u32 {
    let mut info = std::mem::MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let size = size_of::<libc::proc_bsdinfo>() as libc::c_int;
    assert_eq!(
        unsafe {
            libc::proc_pidinfo(
                pid,
                libc::PROC_PIDTBSDINFO,
                0,
                info.as_mut_ptr().cast(),
                size,
            )
        },
        size,
        "proc_pidinfo({pid}): {}",
        io::Error::last_os_error()
    );
    let info = unsafe { info.assume_init() };
    assert_eq!(info.pbi_pid, pid as u32);
    info.pbi_ppid
}

async fn require_process_reaped(pid: i32) {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if unsafe { libc::kill(pid, 0) } == -1 {
                assert_eq!(io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("PID {pid} was not reaped"));
}

async fn verify_restart(
    profile: &Profile,
    mut host: Child,
    control: HostClient,
    (listener, session, params): (&UnixListener, &Target, &ToolHandoffParams),
    (primary, unrelated): (&mut Terminal, &mut Terminal),
) {
    let host_id = control.attachment().host_id.clone();
    let epoch = control.attachment().instance_epoch;
    let operation = submit(&control, session, params).await;
    let (mut peer, (tool, owner)) = accept_gate(listener, &host).await;
    assert_eq!(
        inspect_operation(&control, &operation).await.state,
        OperationState::Running
    );
    // The kernel-identified child is alive at the private gate and has not opened the PTY.
    assert!(
        tokio::time::timeout(Duration::from_millis(100), primary.read(&mut [0]))
            .await
            .is_err()
    );
    host.start_kill().unwrap();
    let status = tokio::time::timeout(Duration::from_secs(5), host.wait())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(status.signal(), Some(libc::SIGKILL));
    // Miss the Host finalization intentionally. The still-live owner must reap on lost control.
    let bytes = tokio::time::timeout(Duration::from_secs(5), peer.read(&mut [0]))
        .await
        .expect("tool stayed alive after Host death")
        .unwrap();
    assert_eq!(bytes, 0);
    require_process_reaped(tool).await;
    require_process_reaped(owner).await;
    drop(control);
    fs::rename(
        profile.path().join("host.log"),
        profile.path().join("crashed-host.log"),
    )
    .unwrap();

    let roster = format!("{},{}", primary.path, unrelated.path);
    let (restarted, control) = start_native_host(
        profile,
        "macos-serial-control",
        Some((FIXTURE_ENV, &roster)),
    )
    .await;
    assert_eq!(control.attachment().host_id, host_id);
    assert_eq!(
        control.attachment().instance_epoch,
        epoch.checked_next().unwrap()
    );
    let recovered = inspect_operation(&control, &operation).await;
    assert_eq!(recovered.state, OperationState::Unknown, "{recovered:?}");

    let host = host_target(&control);
    let data = data_client(profile).await;
    let target = fixture_device(&control, &host, primary, PRIMARY).await;
    let guarded = open_device(&control, &data, &host, &target).await;
    assert_eq!(
        guarded.error.as_ref().map(|error| error.code.as_str()),
        Some("TOOL_EXIT_UNCONFIRMED"),
        "{guarded:?}"
    );
    assert!(guarded.result.is_none());

    let other = fixture_device(&control, &host, unrelated, OTHER).await;
    let other_session = opened_session(open_device(&control, &data, &host, &other).await, &other);
    send_after_open(&control, &data, &host, &other_session, unrelated).await;
    assert!(
        tokio::time::timeout(Duration::from_millis(100), primary.read(&mut [0]))
            .await
            .is_err()
    );
    stop_native_host(restarted).await;
    eprintln!(
        "macos_signed_serial=restart-isolation host_sigkill=true owner_reaped_tool=true same_boot_target_blocked=true unrelated_bytes=3"
    );
}
