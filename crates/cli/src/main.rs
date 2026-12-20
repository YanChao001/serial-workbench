mod args;
mod batch;
mod output;

use args::{Command, InvokeOptions, ServiceCredential};
use serial_workbench_client::{
    ConnectOptions, HostClient, RawConnection, read_user_control_credential,
};
use serial_workbench_core::*;
use serial_workbench_ipc::{
    DiscoveryRecord, identity::new_request_id, serial_credentials, startup_config,
};
use std::{
    ffi::OsString,
    path::Path,
    process::{ExitCode, Stdio},
    time::Duration,
};

#[tokio::main]
async fn main() -> ExitCode {
    let result = match args::parse(std::env::args_os().skip(1)) {
        Ok(None) => {
            println!("{}", args::HELP);
            return ExitCode::SUCCESS;
        }
        Ok(Some(arguments)) => match arguments.command {
            Command::Batch(options) => {
                return batch::run(arguments.profile, arguments.lan_route, *options).await;
            }
            Command::OfflineFixture(arguments) => match run_fixture(arguments).await {
                Ok(code) => return code,
                Err(error) => Err(error),
            },
            _ => run(arguments).await,
        },
        Err(error) => Err(error),
    };
    match result {
        Ok(value) => match output::json(&value) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{error}");
                ExitCode::from(output::exit_code(&error))
            }
        },
        Err(error) => {
            eprintln!("{error}");
            let code = output::exit_code(&error);
            let _ = output::json(&RpcReply::Failure { ok: False, error });
            ExitCode::from(code)
        }
    }
}

async fn run_fixture(arguments: Vec<OsString>) -> HostResult<ExitCode> {
    let executable = serial_workbench_client::adjacent_host_executable()?;
    let mut child = tokio::process::Command::new(executable);
    #[cfg(windows)]
    child.creation_flags(0x08000000);
    let status = child
        .arg("--offline-fixture")
        .args(arguments)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .status()
        .await
        .map_err(|_| {
            HostError::new(
                "HOST_START_FAILED",
                "Cannot start the adjacent offline fixture executor",
            )
        })?;
    let code = status
        .code()
        .and_then(|code| u8::try_from(code).ok())
        .ok_or_else(|| {
            HostError::new(
                "HOST_UNAVAILABLE",
                "The offline fixture executor did not exit normally",
            )
        })?;
    Ok(ExitCode::from(code))
}

async fn run(arguments: args::Args) -> HostResult<serde_json::Value> {
    let startup = startup_config::resolve(arguments.profile)?;
    if matches!(arguments.command, Command::ConfigShow) {
        return serde_json::to_value(startup.snapshot()).map_err(|_| {
            HostError::new("OUTPUT_UNAVAILABLE", "Cannot encode startup configuration")
        });
    }
    startup_config::init_stderr_logging(startup.log_filter())?;
    startup_config::log_startup_configuration(&startup.snapshot());
    let profile = startup.profile();
    let mut options = host_options(profile, arguments.lan_route);
    if let Command::HostStop { request_id } = &arguments.command {
        return stop_existing_host(options, request_id.clone()).await;
    }
    let client = HostClient::connect_or_start(options.clone()).await?;
    let client = if arguments.command.requires_user_control() {
        drop(client);
        // 只有显式本地用户入口读取该凭据，clientKind 本身不授予权限。
        options.user_control_credential = Some(read_user_control_credential(profile)?);
        HostClient::connect(options).await?
    } else {
        client
    };
    let reply = match arguments.command {
        Command::SaveCredential(credential) => {
            let host_id = client.attachment().host_id.clone();
            let profile = profile.to_owned();
            return tokio::task::spawn_blocking(move || {
                let name = match credential {
                    ServiceCredential::HttpPush(params) => {
                        serial_credentials::save_http_bearer_from_stdin(
                            &profile,
                            &host_id,
                            &params.url,
                            &params.name,
                        )?;
                        params.name
                    }
                    ServiceCredential::Mqtt(params) => {
                        serial_credentials::save_mqtt_password_from_stdin(
                            &profile,
                            &host_id,
                            &params.url,
                            &params.username,
                            &params.name,
                        )?;
                        params.name
                    }
                };
                Ok(serde_json::json!({"hostId": host_id, "name": name, "saved": true}))
            })
            .await
            .map_err(|_| {
                HostError::new("CREDENTIAL_UNAVAILABLE", "Cannot save service credential")
            })?;
        }
        Command::Lan(params) => client.request(RpcRequest::LanAccess(params)).await?,
        Command::SerialBridge(params) => client.request(RpcRequest::SerialBridge(params)).await?,
        Command::VirtualPairList => {
            send(
                &client,
                RpcRequest::Query(query(
                    &client,
                    id(BuiltinAction::VirtualSerialPairList.action_id()),
                    host_target(&client),
                    args::object(EmptyParams {})?,
                )),
            )
            .await?
        }
        Command::VirtualPairStatus(operation_id) => {
            let reply = get_operation(&client, operation_id).await?;
            match &reply {
                RpcReply::Success { result, .. }
                    if matches!(result.as_ref(), RpcResult::Operation(value)
                    if matches!(BuiltinAction::find(value.operation.action_id.as_str()), Ok(BuiltinAction::VirtualSerialPairCreate | BuiltinAction::VirtualSerialPairRelease))) =>
                    {}
                RpcReply::Failure { error, .. } => return Err(error.clone()),
                _ => {
                    return Err(HostError::new(
                        "INVALID_ARGUMENT",
                        "Operation is not a virtual serial pair change",
                    ));
                }
            }
            reply
        }
        Command::VirtualPairChange {
            release,
            context,
            request_id,
        } => {
            let (action, params) = if let Some(pair_id) = release {
                (
                    BuiltinAction::VirtualSerialPairRelease,
                    args::object(VirtualSerialPairRelease { pair_id })?,
                )
            } else {
                (
                    BuiltinAction::VirtualSerialPairCreate,
                    args::object(EmptyParams {})?,
                )
            };
            let mut request = call(
                &client,
                id(action.action_id()),
                host_target(&client),
                params,
                InvokeOptions::new(request_id),
            );
            if let Some(context) = context {
                validate_context(&client, &context, false)?;
                request.request_context = context.request_context;
            }
            let reply = client.request(RpcRequest::Invoke(request)).await?;
            wait_for_short_action(&client, action, reply).await?
        }
        Command::OpenOcdAdapters(params) => {
            send(
                &client,
                RpcRequest::Query(query(
                    &client,
                    id(BuiltinAction::OpenOcdAdapters.action_id()),
                    host_target(&client),
                    args::object(params)?,
                )),
            )
            .await?
        }
        Command::OpenOcdTarget(params) => {
            send(
                &client,
                RpcRequest::Query(query(
                    &client,
                    id(BuiltinAction::OpenOcdTarget.action_id()),
                    host_target(&client),
                    args::object(params)?,
                )),
            )
            .await?
        }
        Command::UsbDfuTargets(params) => {
            send(
                &client,
                RpcRequest::Query(query(
                    &client,
                    id(BuiltinAction::UsbDfuTargets.action_id()),
                    host_target(&client),
                    args::object(params)?,
                )),
            )
            .await?
        }
        Command::FirmwareRegister(path) => {
            let absolute = std::path::absolute(path).map_err(|_| {
                HostError::new("INVALID_ARGUMENT", "Cannot resolve the firmware path")
            })?;
            let path = absolute
                .into_os_string()
                .into_string()
                .map_err(|_| HostError::new("INVALID_ARGUMENT", "Firmware path must be UTF-8"))?;
            let request = call(
                &client,
                id(BuiltinAction::FileRegister.action_id()),
                host_target(&client),
                args::object(RegisterFileParams {
                    path,
                    purpose: FilePurpose::ReadFile,
                })?,
                InvokeOptions::new(new_request_id()),
            );
            let reply = client.request(RpcRequest::Invoke(request)).await?;
            wait_for_short_action(&client, BuiltinAction::FileRegister, reply).await?
        }
        Command::FirmwareFlash {
            action,
            params,
            request_id,
            context,
        } => {
            let mut request = call(
                &client,
                id(action.action_id()),
                host_target(&client),
                params,
                InvokeOptions::new(request_id),
            );
            if let Some(context) = context {
                validate_context(&client, &context, false)?;
                request.request_context = context.request_context;
            }
            client.request(RpcRequest::Invoke(request)).await?
        }
        Command::MarketSearch(params) => {
            send(
                &client,
                RpcRequest::Query(query(
                    &client,
                    id("node.market.search"),
                    host_target(&client),
                    args::object(params)?,
                )),
            )
            .await?
        }
        Command::MarketInstall {
            params,
            revision,
            request_id,
            context,
        } => {
            let mut options = InvokeOptions::new(request_id);
            options.expected_revision = Some(revision);
            let mut request = call(
                &client,
                id("node.market.install"),
                host_target(&client),
                args::object(params)?,
                options,
            );
            if let Some(context) = context {
                validate_context(&client, &context, false)?;
                request.request_context = context.request_context;
            }
            client.request(RpcRequest::Invoke(request)).await?
        }
        Command::Context { out, .. } => {
            save_context(&out, client.attachment())?;
            return serde_json::to_value(client.attachment())
                .map_err(|_| HostError::new("OUTPUT_UNAVAILABLE", "Cannot encode Host context"));
        }
        Command::Catalog(params) => {
            client
                .request(RpcRequest::CatalogList(query(
                    &client,
                    id("catalog.list"),
                    host_target(&client),
                    args::object(params)?,
                )))
                .await?
        }
        Command::Query {
            action_id,
            target,
            params,
        } => {
            send(
                &client,
                RpcRequest::Query(query(&client, action_id, target, params)),
            )
            .await?
        }
        Command::Invoke {
            action_id,
            target,
            params,
            context,
            options,
        } => {
            validate_context(&client, &context, false)?;
            let mut call = call(&client, action_id, target, params, options);
            call.request_context = context.request_context;
            send(&client, RpcRequest::Invoke(call)).await?
        }
        Command::OperationGet { id, control_action } => {
            let reply = get_operation(&client, id).await?;
            check_operation_action(control_action, &reply)?;
            reply
        }
        Command::OperationGetByRequest {
            request_id,
            context,
            control_action,
        } => {
            validate_context(&client, &context, true)?;
            let reply = client
                .request(RpcRequest::OperationGet(query(
                    &client,
                    id("operation.get"),
                    host_target(&client),
                    args::object(OperationGetParams::ByRequest {
                        actor_id: context.actor_id,
                        request_id,
                        request_context: context.request_context,
                    })?,
                )))
                .await?;
            check_operation_action(control_action, &reply)?;
            reply
        }
        Command::OperationCancel {
            id: operation_id,
            request_id,
            control_action,
        } => {
            let target = operation_target(&client, operation_id.clone());
            if control_action.is_some() {
                let reply = get_operation(&client, operation_id).await?;
                check_operation_action(control_action, &reply)?;
            }
            client
                .request(RpcRequest::OperationCancel(call(
                    &client,
                    id("operation.cancel"),
                    target,
                    args::object(OperationCancelParams {
                        reason: CancelReason::User,
                    })?,
                    InvokeOptions::new(request_id),
                )))
                .await?
        }
        Command::UserControl {
            action,
            params,
            request_id,
        } => {
            client
                .request(RpcRequest::Invoke(call(
                    &client,
                    id(action.action_id()),
                    host_target(&client),
                    params,
                    InvokeOptions::new(request_id),
                )))
                .await?
        }
        Command::ConfigShow | Command::HostStop { .. } => {
            unreachable!("Handled before client bootstrap")
        }
        Command::Batch(_) => unreachable!("Batch owns its invocation and output"),
        Command::OfflineFixture(_) => unreachable!("Fixture owns its invocation and output"),
    };
    encode_reply(reply)
}
async fn get_operation(client: &HostClient, operation_id: Id) -> HostResult<RpcReply> {
    client
        .request(RpcRequest::OperationGet(query(
            client,
            id("operation.get"),
            operation_target(client, operation_id.clone()),
            args::object(OperationGetParams::ById {
                operation_id,
                request_context: None,
            })?,
        )))
        .await
}

fn check_operation_action(expected: Option<BuiltinAction>, reply: &RpcReply) -> HostResult<()> {
    let Some(expected) = expected else {
        return Ok(());
    };
    match reply {
        RpcReply::Failure { error, .. } => Err(error.clone()),
        RpcReply::Success { result, .. }
            if matches!(result.as_ref(), RpcResult::Operation(value)
            if value.operation.action_id.as_str() == expected.action_id()) =>
        {
            Ok(())
        }
        _ => Err(HostError::new(
            "INVALID_ARGUMENT",
            "Operation does not match this command",
        )),
    }
}

async fn wait_for_short_action(
    client: &HostClient,
    action: BuiltinAction,
    mut reply: RpcReply,
) -> HostResult<RpcReply> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        check_operation_action(Some(action), &reply)?;
        let RpcReply::Success { ref result, .. } = reply else {
            unreachable!()
        };
        let RpcResult::Operation(value) = result.as_ref() else {
            unreachable!()
        };
        if value.operation.state.is_terminal() || tokio::time::Instant::now() >= deadline {
            return Ok(reply);
        }
        let operation_id = value.operation.operation_id.clone();
        tokio::time::sleep(Duration::from_millis(50)).await;
        reply = get_operation(client, operation_id).await?;
    }
}

fn host_options(profile: &Path, lan_route: Option<LanRoute>) -> ConnectOptions {
    let mut options = ConnectOptions::new(
        profile.to_path_buf(),
        id("serial-workbench-cli"),
        ClientKind::Cli,
    );
    options.expected_host_executable =
        std::env::var_os("SWB_DEV_EXPECTED_HOST_EXECUTABLE").map(Into::into);
    options.lan_route = lan_route;
    options
}

async fn send(client: &HostClient, request: RpcRequest) -> HostResult<RpcReply> {
    send_with_raw(client, &mut None, request).await
}

async fn send_with_raw(
    client: &HostClient,
    raw: &mut Option<RawConnection>,
    request: RpcRequest,
) -> HostResult<RpcReply> {
    match request.required_channel()? {
        RequestChannel::Raw => {
            if raw.is_none() {
                *raw = Some(client.connect_raw().await?);
            }
            raw.as_ref()
                .expect("attached Raw connection")
                .request(request)
                .await
        }
        RequestChannel::Control | RequestChannel::Either => client.request(request).await,
    }
}
fn query(client: &HostClient, action_id: Id, target: Target, params: JsonObject) -> Query {
    let attached = client.attachment();
    Query {
        protocol_version: attached.protocol_version,
        host_id: attached.host_id.clone(),
        instance_epoch: attached.instance_epoch,
        actor_id: attached.actor_id.clone(),
        request_id: new_request_id(),
        reveal_target: reveal(&action_id, &target),
        action_id,
        target,
        params,
    }
}
fn call(
    client: &HostClient,
    action_id: Id,
    target: Target,
    params: JsonObject,
    options: InvokeOptions,
) -> Call {
    let query = query(client, action_id, target, params);
    Call {
        protocol_version: query.protocol_version,
        host_id: query.host_id,
        instance_epoch: query.instance_epoch,
        actor_id: query.actor_id,
        request_id: options.request_id,
        request_context: client.attachment().request_context.clone(),
        action_id: query.action_id,
        target: query.target,
        params: query.params,
        reveal_target: query.reveal_target,
        expected_revision: options.expected_revision,
        lease_id: options.lease_id,
        execution_mode: options.execution_mode,
        workspace_startup: None,
    }
}
fn reveal(action_id: &Id, target: &Target) -> RevealTarget {
    let mut reveal = BuiltinAction::find(action_id.as_str())
        .map(|action| action.spec().reveal_target.clone())
        .unwrap_or_else(|_| RevealTarget {
            page_id: id("workbench"),
            workspace_id: None,
            session_id: None,
            panel_id: None,
            result_ref: None,
        });
    reveal.session_id = target.session_id.clone();
    reveal
}
fn host_target(client: &HostClient) -> Target {
    Target {
        host_id: client.attachment().host_id.clone(),
        kind: ResourceKind::try_from("host").expect("host kind"),
        id: client.attachment().host_id.clone(),
        session_id: None,
        session_epoch: None,
    }
}
fn operation_target(client: &HostClient, operation_id: Id) -> Target {
    Target {
        kind: ResourceKind::try_from("operation").expect("operation kind"),
        id: operation_id,
        ..host_target(client)
    }
}
fn encode_reply(reply: RpcReply) -> HostResult<serde_json::Value> {
    if let RpcReply::Failure { error, .. } = reply {
        return Err(error);
    }
    serde_json::to_value(reply)
        .map_err(|_| HostError::new("OUTPUT_UNAVAILABLE", "Cannot encode Host response"))
}
fn id(value: &str) -> Id {
    Id::try_from(value).expect("builtin Id")
}

async fn stop_existing_host(
    mut options: ConnectOptions,
    request_id: RequestId,
) -> HostResult<serde_json::Value> {
    let already_stopped = || serde_json::json!({"stopped":true,"alreadyStopped":true});
    // 发现记录可能落后于进程退出；只有受保护的 OS 锁能确认当前无需停机。
    if !serial_workbench_ipc::profile_has_running_host(&options.profile)? {
        return Ok(already_stopped());
    }
    options.user_control_credential = Some(read_user_control_credential(&options.profile)?);
    match HostClient::connect(options.clone()).await {
        Ok(client) => stop_host(&client, &options.profile, request_id).await,
        // 探测后 Host 可能刚好退出；仅重核管道连接失败，不掩盖认证或目录错误。
        Err(error)
            if error.code == "HOST_BUSY"
                && !serial_workbench_ipc::profile_has_running_host(&options.profile)? =>
        {
            Ok(already_stopped())
        }
        Err(error) => Err(error),
    }
}

async fn stop_host(
    client: &HostClient,
    profile: &Path,
    request_id: RequestId,
) -> HostResult<serde_json::Value> {
    let host_id = client.attachment().host_id.clone();
    let instance_epoch = client.attachment().instance_epoch;
    let operation = client.request_shutdown(Some(request_id)).await?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    loop {
        let running = serial_workbench_ipc::profile_has_running_host(profile)?;
        let replaced = running
            && tokio::time::timeout_at(
                deadline,
                authenticated_replacement(client, profile, &host_id, instance_epoch),
            )
            .await
            .unwrap_or(false);
        if !running || replaced {
            let mut stopped =
                serde_json::json!({"hostId":host_id,"instanceEpoch":instance_epoch,"stopped":true});
            if let Some(operation) = operation {
                stopped["operation"] = serde_json::to_value(operation).map_err(|_| {
                    HostError::new("OUTPUT_UNAVAILABLE", "Cannot encode shutdown Operation")
                })?;
            }
            return Ok(stopped);
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(HostError::new(
                "HOST_STOP_TIMEOUT",
                "The attached Host instance has not stopped",
            ));
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

async fn authenticated_replacement(
    client: &HostClient,
    profile: &Path,
    host_id: &Id,
    instance_epoch: U64,
) -> bool {
    // 发现文件只决定何时尝试连接，真实换代仍由认证后的 Host 确认。
    // 旧代次持锁退出期间轮询锁，避免在关闭中的控制通道反复握手。
    let candidate = DiscoveryRecord::read(&profile.join("host-v0/discovery.json"));
    if !candidate.is_ok_and(|hint| &hint.host_id == host_id && hint.instance_epoch > instance_epoch)
    {
        return false;
    }
    client.reconnect().await.is_ok_and(|replacement| {
        let attached = replacement.attachment();
        &attached.host_id == host_id && attached.instance_epoch > instance_epoch
    })
}

fn validate_context(client: &HostClient, saved: &AttachResult, historical: bool) -> HostResult<()> {
    let current = client.attachment();
    if saved.host_id != current.host_id {
        return Err(HostError::new(
            "HOST_ID_MISMATCH",
            "Request context belongs to another Host",
        ));
    }
    if saved.actor_id != current.actor_id || saved.client_id != current.client_id {
        return Err(HostError::new(
            "ACTOR_MISMATCH",
            "Request context belongs to another client or actor",
        ));
    }
    if saved.protocol_version != current.protocol_version {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Request context uses a different protocol",
        ));
    }
    if !historical && saved.instance_epoch != current.instance_epoch {
        return Err(HostError::new(
            "EPOCH_MISMATCH",
            "Request context belongs to another Host instance",
        ));
    }
    Ok(())
}
fn save_context(path: &Path, attachment: &AttachResult) -> HostResult<()> {
    use std::io::Write;
    publish_context(path, |file| {
        let bytes = serde_json::to_vec(attachment).map_err(std::io::Error::other)?;
        file.write_all(&bytes)
    })
}

fn publish_context(
    path: &Path,
    write: impl FnOnce(&mut std::fs::File) -> std::io::Result<()>,
) -> HostResult<()> {
    let unavailable = || {
        HostError::new(
            "STORAGE_UNAVAILABLE",
            "Cannot create context file; the destination must be a new file",
        )
    };
    // 写入和同步完成后再发布，失败可原名重试，期间出现的同名文件仍归原主。
    let target = std::path::absolute(path).map_err(|_| unavailable())?;
    let parent = target.parent().ok_or_else(unavailable)?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(|_| unavailable())?;
    write(staged.as_file_mut())
        .and_then(|()| staged.as_file().sync_all())
        .map_err(|_| unavailable())?;
    staged
        .persist_noclobber(target)
        .map_err(|_| unavailable())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serial_workbench_host::{Host, ipc::HostServer};
    use std::sync::Arc;
    use tokio::sync::oneshot;

    #[test]
    fn context_file_partial_write_leaves_destination_free_for_retry() {
        use std::io::Write;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("context.json");
        let error = publish_context(&path, |file| {
            file.write_all(b"{")?;
            assert!(!path.exists());
            Err(std::io::Error::other("interrupted write"))
        })
        .unwrap_err();
        assert_eq!(error.code, "STORAGE_UNAVAILABLE");
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 0);

        publish_context(&path, |file| file.write_all(b"{}")).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{}");
    }

    #[test]
    fn context_file_keeps_a_concurrent_writers_result() {
        use std::io::Write;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("context.json");
        let error = publish_context(&path, |file| {
            file.write_all(b"new context")?;
            std::fs::write(&path, b"other context")
        })
        .unwrap_err();
        assert_eq!(error.code, "STORAGE_UNAVAILABLE");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "other context");
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn host_stop_authenticates_real_replacement_while_new_instance_lock_is_live() {
        let temp = std::env::temp_dir().canonicalize().unwrap();
        let directory = tempfile::tempdir_in(temp).unwrap();
        let mut original = HostServer::bind(directory.path()).await.unwrap();
        let host_id = original.identity().host_id.clone();
        let old_epoch = original.identity().instance_epoch;
        let host = Host::new(original.store(), original.auth()).await.unwrap();
        let (stop, stopped) = oneshot::channel();
        let running = tokio::spawn(async move {
            original
                .serve_until(Arc::new(host), async {
                    let _ = stopped.await;
                })
                .await
        });
        let mut options = ConnectOptions::new(
            directory.path().into(),
            id("stop-replacement-probe"),
            ClientKind::Cli,
        );
        options.user_control_credential =
            Some(read_user_control_credential(directory.path()).unwrap());
        let client = HostClient::connect(options).await.unwrap();
        let same_instance = tokio::time::timeout(
            Duration::from_secs(10),
            authenticated_replacement(&client, directory.path(), &host_id, old_epoch),
        )
        .await;
        let _ = stop.send(());
        tokio::time::timeout(Duration::from_secs(10), running)
            .await
            .unwrap()
            .unwrap()
            .unwrap();

        let mut replacement = HostServer::bind(directory.path()).await.unwrap();
        let new_epoch = replacement.identity().instance_epoch;
        let replacement_host_id = replacement.identity().host_id.clone();
        let host = Host::new(replacement.store(), replacement.auth())
            .await
            .unwrap();
        let (stop, stopped) = oneshot::channel();
        let running = tokio::spawn(async move {
            replacement
                .serve_until(Arc::new(host), async {
                    let _ = stopped.await;
                })
                .await
        });
        // 新实例在认证探测前已持有 OS 锁，明确覆盖非“锁空闲”的成功分支。
        let lock_before = serial_workbench_ipc::profile_has_running_host(directory.path());
        let authenticated = tokio::time::timeout(
            Duration::from_secs(10),
            authenticated_replacement(&client, directory.path(), &host_id, old_epoch),
        )
        .await;
        let lock_after = serial_workbench_ipc::profile_has_running_host(directory.path());
        let _ = stop.send(());
        tokio::time::timeout(Duration::from_secs(10), running)
            .await
            .unwrap()
            .unwrap()
            .unwrap();

        assert!(!same_instance.unwrap());
        assert_eq!(replacement_host_id, host_id);
        assert!(new_epoch > old_epoch);
        assert!(lock_before.unwrap());
        assert!(lock_after.unwrap());
        assert!(authenticated.unwrap());
    }
}
