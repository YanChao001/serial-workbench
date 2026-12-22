use serial_workbench_core::{ContextToken, HostError, HostResult};
use serial_workbench_host::{Host, ipc::HostServer};
use serial_workbench_ipc::startup_config;
use std::{ffi::OsString, path::PathBuf, process::ExitCode, sync::Arc};

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1).peekable();
    #[cfg(target_os = "linux")]
    if args
        .next_if(|arg| arg == "--internal-linux-tool-owner")
        .is_some()
    {
        return serial_workbench_host::linux_tool_owner::supervise(args);
    }
    #[cfg(target_os = "macos")]
    if args
        .next_if(|arg| arg == "--internal-macos-tool-owner")
        .is_some()
    {
        return serial_workbench_host::macos_tool_owner::supervise(args);
    }
    serve(&mut args)
}

#[tokio::main]
async fn serve(mut args: impl Iterator<Item = OsString>) -> ExitCode {
    let mut args = args.by_ref().peekable();
    if args.next_if(|arg| arg == "--offline-fixture").is_some() {
        return ExitCode::from(serial_workbench_host::capture::replay::fixture::main(
            &args.collect::<Vec<_>>(),
        ));
    }
    match run(args).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{}: {}", error.code, error.message);
            ExitCode::FAILURE
        }
    }
}
enum StartupTransfer {
    None,
    Bootstrap,
    UserControl,
    Browser(PathBuf),
    HttpControl,
}

async fn run(mut args: impl Iterator<Item = OsString>) -> HostResult<()> {
    let mut profile: Option<PathBuf> = None;
    let mut transfer = StartupTransfer::None;
    let mut owned_run = false;
    #[cfg(all(debug_assertions, feature = "virtual-e2e"))]
    let mut virtual_only = false;
    while let Some(arg) = args.next() {
        match arg.to_str() {
            #[cfg(all(debug_assertions, feature = "virtual-e2e"))]
            Some("--e2e-virtual-only") if !virtual_only => {
                if !cfg!(any(
                    windows,
                    all(
                        target_os = "macos",
                        any(target_arch = "x86_64", target_arch = "aarch64")
                    ),
                    all(
                        target_os = "linux",
                        target_arch = "x86_64",
                        target_env = "gnu"
                    )
                )) {
                    return Err(invalid_args());
                }
                virtual_only = true;
            }
            Some("--profile") if profile.is_none() => {
                profile = Some(args.next().ok_or_else(invalid_args)?.into())
            }
            Some("--owned-run-stdio") if !owned_run => owned_run = true,
            Some("--bootstrap-stdio") if matches!(transfer, StartupTransfer::None) => {
                transfer = StartupTransfer::Bootstrap;
            }
            Some("--user-control-stdio") if matches!(transfer, StartupTransfer::None) => {
                transfer = StartupTransfer::UserControl;
            }
            Some("--browser-pair-stdio") if matches!(transfer, StartupTransfer::None) => {
                transfer = StartupTransfer::Browser(args.next().ok_or_else(invalid_args)?.into());
            }
            Some("--http-control-stdio") if matches!(transfer, StartupTransfer::None) => {
                transfer = StartupTransfer::HttpControl;
            }
            Some("--help") => {
                println!(
                    "Usage: serial-workbench-host [--profile <directory>] [--browser-pair-stdio <assets-directory> | --http-control-stdio]\nCredential transfers require an inherited stdout pipe."
                );
                return Ok(());
            }
            _ => return Err(invalid_args()),
        }
    }
    if !matches!(transfer, StartupTransfer::None) {
        if owned_run {
            return Err(invalid_args());
        }
        serial_workbench_ipc::require_bootstrap_pipe()?;
    }
    #[cfg(all(debug_assertions, feature = "virtual-e2e"))]
    if virtual_only || std::env::var_os("STARTER_E2E_VIRTUAL_ONLY").is_some() {
        // 旧二进制拒绝新参数。桌面或 CLI 意外自启时缺少该参数，也不能切回原生发现。
        if !virtual_only
            || std::env::var("STARTER_E2E_VIRTUAL_ONLY").as_deref() != Ok("1")
            || std::env::var_os("SWB_FIRMWARE_E2E").is_some()
            || !matches!(transfer, StartupTransfer::None)
            || owned_run
        {
            return Err(invalid_args());
        }
        let workspace = std::env::var_os("STARTER_TEST_DATA_DIR").ok_or_else(invalid_args)?;
        check_virtual_profile(
            std::path::Path::new(&workspace),
            profile.as_deref().ok_or_else(invalid_args)?,
        )?;
    }
    let stopped = if owned_run {
        Some(watch_owned_run()?)
    } else {
        None
    };
    let startup = startup_config::resolve(profile)?;
    startup_config::init_stderr_logging(startup.log_filter())?;
    startup_config::log_startup_configuration(&startup.snapshot());
    let profile = startup.profile();
    if matches!(transfer, StartupTransfer::UserControl) {
        // 明确本地用户控制入口，普通 IPC 无领取此凭据的方法。
        let secret =
            serial_workbench_ipc::read_secret(&profile.join("host-v0/user-control.secret"))?
                .ok_or_else(|| {
                    HostError::new(
                        "UNAUTHENTICATED",
                        "Local user-control credential is unavailable",
                    )
                })?;
        let token =
            ContextToken::try_from(std::str::from_utf8(&secret).map_err(|_| invalid_args())?)?;
        return serial_workbench_ipc::write_bootstrap_capability(token.as_str().as_bytes());
    }
    let mut host = HostServer::prepare(profile).await?;
    let handler = host_handler(
        &host,
        startup.snapshot(),
        owned_run,
        #[cfg(all(debug_assertions, feature = "virtual-e2e"))]
        virtual_only,
    )
    .await?;
    #[cfg(all(debug_assertions, feature = "marketplace-e2e"))]
    initialize_marketplace_e2e_ca(&handler)?;
    let entry = match &transfer {
        StartupTransfer::Browser(assets) => {
            Some(serde_json::to_vec(&host.enable_browser(assets).await?))
        }
        StartupTransfer::HttpControl => {
            Some(serde_json::to_vec(&host.enable_http_control().await?))
        }
        _ => None,
    };
    host.publish_discovery().await?;
    if matches!(transfer, StartupTransfer::Bootstrap) {
        host.write_bootstrap_capability()?;
    }
    if let Some(encoded) = entry {
        serial_workbench_ipc::write_bootstrap_capability(&encoded.map_err(|_| invalid_args())?)?;
    }
    host.serve_until(Arc::new(handler), async move {
        if let Some(stopped) = stopped {
            tokio::select! {
                _ = stopped => {},
                _ = tokio::signal::ctrl_c() => {},
            }
        } else {
            let _ = tokio::signal::ctrl_c().await;
        }
    })
    .await
}
#[cfg(all(debug_assertions, feature = "virtual-e2e"))]
fn check_virtual_profile(workspace: &std::path::Path, profile: &std::path::Path) -> HostResult<()> {
    let root = workspace.canonicalize().map_err(|_| invalid_args())?;
    let temp = std::env::temp_dir()
        .canonicalize()
        .map_err(|_| invalid_args())?;
    if root.parent() != Some(temp.as_path())
        || !root
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("starter-e2e-"))
        || profile.canonicalize().map_err(|_| invalid_args())? != root.join("host-profile")
    {
        return Err(invalid_args());
    }
    Ok(())
}

async fn host_handler(
    host: &HostServer,
    snapshot: serial_workbench_core::StartupConfigSnapshot,
    _owned_run: bool,
    #[cfg(all(debug_assertions, feature = "virtual-e2e"))] virtual_only: bool,
) -> HostResult<Host> {
    #[cfg(all(debug_assertions, feature = "virtual-e2e"))]
    if virtual_only {
        use serial_workbench_host::node_runtime::{
            NodeRuntimeLimits, installed_node_resource_root, verify_node_runtime,
        };
        let runtime = tokio::task::spawn_blocking(|| {
            verify_node_runtime(
                &installed_node_resource_root()?,
                &NodeRuntimeLimits::default(),
                &std::sync::atomic::AtomicBool::new(false),
            )
        })
        .await
        .map_err(|_| HostError::new("HOST_START_FAILED", "Cannot verify virtual E2E runtime"))??;
        return Host::with_bundled_virtual_devices(host.store(), host.auth(), snapshot, runtime)
            .await;
    }
    #[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
    if std::env::var_os("SWB_FIRMWARE_E2E").is_some() {
        let workspace = std::env::var_os("STARTER_TEST_DATA_DIR").ok_or_else(invalid_args)?;
        return Host::with_firmware_e2e_device(
            host.store(),
            host.auth(),
            snapshot,
            std::path::Path::new(&workspace),
        )
        .await;
    }
    #[cfg(all(target_os = "linux", debug_assertions, feature = "firmware-e2e"))]
    if let Some(fixture) = std::env::var_os("SWB_FIRMWARE_E2E_TTY0TTY") {
        if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
            || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted")
        {
            return Err(invalid_args());
        }
        return Host::with_tty0tty_firmware_fixture(host.store(), host.auth(), snapshot, &fixture)
            .await;
    }
    #[cfg(all(target_os = "macos", debug_assertions, feature = "firmware-e2e"))]
    if let Some(fixture) = std::env::var_os("SWB_FIRMWARE_E2E_MACOS_PTY") {
        if !_owned_run {
            return Err(invalid_args());
        }
        return Host::with_macos_pty_firmware_fixture(
            host.store(),
            host.auth(),
            snapshot,
            &fixture,
        )
        .await;
    }
    Host::with_startup_config(host.store(), host.auth(), snapshot).await
}

#[cfg(all(debug_assertions, feature = "marketplace-e2e"))]
fn initialize_marketplace_e2e_ca(host: &Host) -> HostResult<()> {
    use rustls::pki_types::pem::PemObject;
    use rustls::{ClientConfig, crypto::ring::default_provider, pki_types::CertificateDer};
    use rustls_platform_verifier::Verifier;

    let Some(certificate_path) = std::env::var_os("SWB_MARKETPLACE_E2E_CA").map(PathBuf::from)
    else {
        return Ok(());
    };
    if std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted")
        || !certificate_path.is_absolute()
    {
        return Err(invalid_args());
    }
    let configuration_error = || {
        HostError::new(
            "HOST_START_FAILED",
            "Cannot configure marketplace E2E certificate",
        )
    };
    let certificate =
        CertificateDer::from_pem_file(certificate_path).map_err(|_| configuration_error())?;
    let provider = Arc::new(default_provider());
    let verifier = Verifier::new_with_extra_roots([certificate], provider.clone())
        .map_err(|_| configuration_error())?;
    let tls = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|_| configuration_error())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier))
        .with_no_client_auth();
    host.initialize_market_tls(tls)
}

fn watch_owned_run() -> HostResult<tokio::sync::oneshot::Receiver<()>> {
    use std::io::Read;
    let (stopped, receiver) = tokio::sync::oneshot::channel();
    // A private stdin pipe is the CLI's lifetime token. EOF also handles abrupt CLI exit.
    // Use an ordinary thread so Ctrl+C does not leave a Tokio blocking worker on console stdin.
    std::thread::Builder::new()
        .name("owned-run-stdio".into())
        .spawn(move || {
            let _ = std::io::stdin().lock().read(&mut [0u8; 1]);
            let _ = stopped.send(());
        })
        .map_err(|_| HostError::new("HOST_START_FAILED", "Cannot watch the CLI Host lifetime"))?;
    Ok(receiver)
}
fn invalid_args() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid Host startup arguments")
}
