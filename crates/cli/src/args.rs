use serial_workbench_core::*;
use serial_workbench_ipc::{identity::new_request_id, serial_credentials};
use std::{
    collections::BTreeMap,
    ffi::OsString,
    io::Read,
    path::{Path, PathBuf},
};

pub const HELP: &str = "Usage: serial-workbench-cli <command> [--profile <directory>] [--json]

Commands:
  config show
  catalog [--page-size <1..100>] [--page-token <token> --catalog-version <u64>]
  run --mode attach|offline --batch-json <file> --timeout-ms <ms>
    [--context-out <new-file> | --request-context-json <file>]
  fixture create --capture <directory> --definition <file> --out <new-file>
  fixture export --fixture <file> --out <new-file>
  fixture run --fixture <file>
  context --out <file>
  query <actionId> --target-json <file> --params-json <file>
  virtual-pair list
  virtual-pair create [--request-id <uuid> --request-context-json <file>]
  virtual-pair release <pairId> [--request-id <uuid> --request-context-json <file>]
  virtual-pair status <operationId>
  virtual-pair context --out <new-file>
  dfu targets --params-json <file>
  openocd adapters --params-json <file>
  openocd target --params-json <file>
  openocd register --firmware <path>
  openocd context --out <new-file>
  openocd flash --params-json <file> [--request-id <uuid> --request-context-json <file>]
  openocd status <operationId>
  openocd status --request-id <uuid> --request-context-json <file>
  openocd cancel <operationId>
  dfu register --firmware <path>
  dfu context --out <new-file>
  dfu flash --params-json <file> [--request-id <uuid> --request-context-json <file>]
  dfu status <operationId>
  dfu status --request-id <uuid> --request-context-json <file>
  dfu cancel <operationId>
  market search [--text <query>] [--after <packageId> --catalog-digest <sha256>]
  market context --out <file>
  market install --params-json <file> --expected-revision <u64>
    [--request-id <uuid> --request-context-json <file>]
  market cancel <operationId>
  invoke <actionId> --target-json <file> --params-json <file> --request-id <uuid> --request-context-json <file>
    [--expected-revision <u64>] [--lease-id <id>] [--execution-mode interactive|independent]
  operation get <id>
  operation get --request-id <uuid> --request-context-json <file>
  operation cancel <id> [--request-id <uuid>]
  authorize --params-json <file> [--request-id <uuid>]
  revoke --params-json <file> [--request-id <uuid>]
  lan status
  lan enable <ip:port>
  lan disable
  lan --params-json <file>
  serial-bridge --params-json <file>
  http-push-credential --profile <directory> --params-json <file>
  mqtt-credential --profile <directory> --params-json <file>
  host stop [--request-id <uuid>]

Config show previews local CLI startup settings without connecting to a Host or creating a profile.
Profile priority: --profile, SWB_PROFILE, platform default. SWB_LOG_LEVEL defaults to info.
All results are JSON. Fixture commands use local files and do not accept a profile or LAN route. Authorize/revoke accept the Core AuthorizeParams/RevokeParams JSON.
Authorize, revoke, virtual-pair, DFU, OpenOCD and market commands, LAN and serial bridge management, and host stop use local user-control credentials.
LAN and serial bridge settings accept the Core LanAccessParams and SerialBridgeParams JSON, respectively.
HTTP push credentials require local user control. The JSON file contains only url (canonical HTTPS) and name.
Pipe one bearer token (1 to 256 token68 bytes) to stdin and close the pipe. Use a new name to rotate.
MQTT credentials require local user control. The JSON file contains only url (mqtts://host:port), username and name.
Pipe one password (1 to 256 bytes, no CR or LF) to stdin and close the pipe. Spaces are preserved.
For a paired Host, add --lan-peer <hostId> and --lan-address <ip:port> to ordinary commands.
Host stop waits for the attached Host instance to end; another instance may start.
When the profile lock is free, host stop reports alreadyStopped without starting a Host.
Invoke returns the accepted Operation without waiting or retrying; use operation get.
Context saves the Host-issued AttachResult as a new UTF-8 JSON file; it never overwrites.
Reuse the same context file and request Id for retries. Old/expired contexts are not refreshed.
After restart, use operation get with the original request Id and context file to find prior work.
Exiting this CLI does not cancel an Operation. Use its matching cancel command.
Exit codes: 0 success, 1 other failure, 2 invalid input/unsupported action,
3 authentication/permission, 4 conflict/stale state, 5 unavailable/busy/timeout.
Batch exits also use 6 for partial transmission, 7 for unconfirmed results, and 130 for cancellation.
Use --help to show this help.";

pub struct Args {
    pub profile: Option<PathBuf>,
    pub lan_route: Option<LanRoute>,
    pub command: Command,
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HttpPushCredential {
    pub url: String,
    pub name: String,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MqttCredential {
    pub url: String,
    pub username: String,
    pub name: String,
}

pub enum ServiceCredential {
    HttpPush(HttpPushCredential),
    Mqtt(MqttCredential),
}

pub enum Command {
    ConfigShow,
    Catalog(CatalogListParams),
    VirtualPairList,
    VirtualPairStatus(Id),
    VirtualPairChange {
        release: Option<Id>,
        request_id: RequestId,
        context: Option<Box<AttachResult>>,
    },
    MarketSearch(NodeMarketSearchParams),
    OpenOcdAdapters(OpenOcdAdaptersParams),
    OpenOcdTarget(OpenOcdTargetParams),
    UsbDfuTargets(UsbDfuTargetsParams),
    FirmwareRegister(PathBuf),
    FirmwareFlash {
        action: BuiltinAction,
        params: JsonObject,
        request_id: RequestId,
        context: Option<Box<AttachResult>>,
    },
    MarketInstall {
        params: NodeMarketInstallParams,
        revision: U64,
        request_id: RequestId,
        context: Option<Box<AttachResult>>,
    },
    Batch(Box<crate::batch::Options>),
    OfflineFixture(Vec<OsString>),
    Context {
        out: PathBuf,
        user_control: bool,
    },
    Query {
        action_id: Id,
        target: Target,
        params: JsonObject,
    },
    Invoke {
        action_id: Id,
        target: Target,
        params: JsonObject,
        context: Box<AttachResult>,
        options: InvokeOptions,
    },
    OperationGet {
        id: Id,
        control_action: Option<BuiltinAction>,
    },
    OperationGetByRequest {
        request_id: RequestId,
        context: Box<AttachResult>,
        control_action: Option<BuiltinAction>,
    },
    OperationCancel {
        id: Id,
        request_id: RequestId,
        control_action: Option<BuiltinAction>,
    },
    UserControl {
        action: UserControl,
        params: JsonObject,
        request_id: RequestId,
    },
    Lan(LanAccessParams),
    SerialBridge(SerialBridgeParams),
    SaveCredential(ServiceCredential),
    HostStop {
        request_id: RequestId,
    },
}
pub enum UserControl {
    Authorize,
    Revoke,
}
impl UserControl {
    pub fn action_id(&self) -> &'static str {
        match self {
            Self::Authorize => "auth.authorize",
            Self::Revoke => "auth.revoke",
        }
    }
}
pub struct InvokeOptions {
    pub request_id: RequestId,
    pub expected_revision: Option<U64>,
    pub lease_id: Option<Id>,
    pub execution_mode: Option<ExecutionMode>,
}
impl InvokeOptions {
    pub fn new(request_id: RequestId) -> Self {
        Self {
            request_id,
            expected_revision: None,
            lease_id: None,
            execution_mode: None,
        }
    }
}

pub fn parse(arguments: impl IntoIterator<Item = OsString>) -> HostResult<Option<Args>> {
    let mut words = Vec::new();
    let mut options = BTreeMap::new();
    let mut json = false;
    let mut arguments = arguments.into_iter();
    while let Some(argument) = arguments.next() {
        match argument.to_str() {
            Some("--help" | "-h") => return Ok(None),
            Some("--json") if !json => json = true,
            Some(key) if key.starts_with('-') => {
                if ![
                    "--profile",
                    "--lan-peer",
                    "--lan-address",
                    "--out",
                    "--target-json",
                    "--params-json",
                    "--firmware",
                    "--text",
                    "--after",
                    "--catalog-digest",
                    "--page-size",
                    "--page-token",
                    "--catalog-version",
                    "--request-id",
                    "--request-context-json",
                    "--expected-revision",
                    "--lease-id",
                    "--execution-mode",
                    "--mode",
                    "--batch-json",
                    "--timeout-ms",
                    "--context-out",
                    "--capture",
                    "--definition",
                    "--fixture",
                ]
                .contains(&key)
                {
                    return Err(invalid("Unknown or repeated option; use --help"));
                }
                let value = arguments
                    .next()
                    .ok_or_else(|| invalid("Option requires a value"))?;
                if value.to_str().is_some_and(|value| value.starts_with("--"))
                    || options.insert(key.to_owned(), value).is_some()
                {
                    return Err(invalid("Missing option value or duplicate option"));
                }
            }
            _ => words.push(
                argument
                    .into_string()
                    .map_err(|_| invalid("Command names must be UTF-8"))?,
            ),
        }
    }
    let profile = options.remove("--profile").map(PathBuf::from);
    let lan_route = match (
        text(&mut options, "--lan-peer")?,
        text(&mut options, "--lan-address")?,
    ) {
        (Some(peer), Some(address)) => Some(LanRoute::parse(&peer, address)?),
        (None, None) => None,
        _ => {
            return Err(invalid(
                "--lan-peer and --lan-address are required together",
            ));
        }
    };
    let command = match words
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["fixture", action @ ("create" | "export" | "run")] => {
            if profile.is_some() || lan_route.is_some() {
                return Err(invalid(
                    "Fixture commands use local files without a profile or LAN route",
                ));
            }
            let paths: &[&str] = match *action {
                "create" => &["--capture", "--definition", "--out"],
                "export" => &["--fixture", "--out"],
                _ => &["--fixture"],
            };
            allowed(&options, paths)?;
            let mut arguments = vec![OsString::from(*action)];
            for path in paths {
                arguments.push(
                    options
                        .remove(*path)
                        .ok_or_else(|| invalid(format!("Missing {path}")))?,
                );
            }
            Command::OfflineFixture(arguments)
        }
        ["run"] => {
            allowed(
                &options,
                &[
                    "--mode",
                    "--batch-json",
                    "--timeout-ms",
                    "--context-out",
                    "--request-context-json",
                ],
            )?;
            let mode = crate::batch::Mode::parse(&required_text(&mut options, "--mode")?)?;
            if mode == crate::batch::Mode::Offline && (profile.is_none() || lan_route.is_some()) {
                return Err(invalid(
                    "Offline runs require an explicit local --profile and no LAN route",
                ));
            }
            let timeout = required_text(&mut options, "--timeout-ms")?
                .parse::<u64>()
                .ok()
                .filter(|ms| (1..=1_800_000).contains(ms))
                .ok_or_else(|| invalid("--timeout-ms must be between 1 and 1800000"))?;
            let batch = file(&mut options, "--batch-json")?;
            let output = options.remove("--context-out").map(PathBuf::from);
            let saved = if options.contains_key("--request-context-json") {
                Some(file(&mut options, "--request-context-json")?)
            } else {
                None
            };
            Command::Batch(Box::new(crate::batch::Options::new(
                mode, timeout, batch, output, saved,
            )?))
        }
        ["config", "show"] => {
            allowed(&options, &[])?;
            if lan_route.is_some() {
                return Err(invalid("Config show only describes local CLI settings"));
            }
            Command::ConfigShow
        }
        ["catalog"] => {
            allowed(
                &options,
                &["--page-size", "--page-token", "--catalog-version"],
            )?;
            let page_size = text(&mut options, "--page-size")?
                .map(|v| U64::try_from(v.as_str()))
                .transpose()?
                .unwrap_or_else(|| 100.into());
            if !(1..=100).contains(&page_size.get()) {
                return Err(invalid("--page-size must be between 1 and 100"));
            }
            let page_token = text(&mut options, "--page-token")?;
            let catalog_version = text(&mut options, "--catalog-version")?
                .map(|v| U64::try_from(v.as_str()))
                .transpose()?;
            if page_token.is_some() != catalog_version.is_some()
                || page_token.as_ref().is_some_and(|token| token.is_empty())
            {
                return Err(invalid(
                    "Supply --page-token and --catalog-version together",
                ));
            }
            Command::Catalog(CatalogListParams {
                page_size,
                page_token,
                catalog_version,
            })
        }
        ["virtual-pair", "list"] => {
            allowed(&options, &[])?;
            Command::VirtualPairList
        }
        ["virtual-pair", "context"] => {
            allowed(&options, &["--out"])?;
            Command::Context {
                out: options
                    .remove("--out")
                    .ok_or_else(|| invalid("Missing --out"))?
                    .into(),
                user_control: true,
            }
        }
        pattern @ (["virtual-pair", "create"] | ["virtual-pair", "release", _]) => {
            allowed(&options, &["--request-id", "--request-context-json"])?;
            Command::VirtualPairChange {
                release: match pattern {
                    [_, "release", pair_id] => Some(Id::try_from(*pair_id)?),
                    _ => None,
                },
                context: optional_context(&mut options)?,
                request_id: request_id(&mut options)?,
            }
        }
        ["virtual-pair", "status", operation_id] => {
            allowed(&options, &[])?;
            Command::VirtualPairStatus(Id::try_from(*operation_id)?)
        }
        ["openocd", "adapters"] => {
            allowed(&options, &["--params-json"])?;
            Command::OpenOcdAdapters(file(&mut options, "--params-json")?)
        }
        ["openocd", "target"] => {
            allowed(&options, &["--params-json"])?;
            Command::OpenOcdTarget(file(&mut options, "--params-json")?)
        }
        ["dfu", "targets"] => {
            allowed(&options, &["--params-json"])?;
            Command::UsbDfuTargets(file(&mut options, "--params-json")?)
        }
        ["dfu" | "openocd", "register"] => {
            allowed(&options, &["--firmware"])?;
            Command::FirmwareRegister(
                options
                    .remove("--firmware")
                    .ok_or_else(|| invalid("Missing --firmware"))?
                    .into(),
            )
        }
        [domain @ ("dfu" | "openocd"), "flash"] => {
            allowed(
                &options,
                &["--params-json", "--request-id", "--request-context-json"],
            )?;
            let context = optional_context(&mut options)?;
            let (action, params) = if *domain == "openocd" {
                (
                    BuiltinAction::OpenOcdFlash,
                    object(file::<OpenOcdFlashParams>(&mut options, "--params-json")?)?,
                )
            } else {
                (
                    BuiltinAction::UsbDfuFlash,
                    object(file::<UsbDfuFlashParams>(&mut options, "--params-json")?)?,
                )
            };
            Command::FirmwareFlash {
                action,
                params,
                request_id: request_id(&mut options)?,
                context,
            }
        }
        ["market", "search"] => {
            allowed(&options, &["--text", "--after", "--catalog-digest"])?;
            let after = text(&mut options, "--after")?
                .as_deref()
                .map(NodePackageId::try_from)
                .transpose()?;
            let catalog_digest = text(&mut options, "--catalog-digest")?
                .as_deref()
                .map(Digest::try_from)
                .transpose()?;
            if after.is_some() != catalog_digest.is_some() {
                return Err(invalid(
                    "--after and --catalog-digest must be used together",
                ));
            }
            Command::MarketSearch(NodeMarketSearchParams {
                text: text(&mut options, "--text")?.unwrap_or_default(),
                after,
                catalog_digest,
            })
        }
        ["market", "install"] => {
            allowed(
                &options,
                &[
                    "--params-json",
                    "--expected-revision",
                    "--request-id",
                    "--request-context-json",
                ],
            )?;
            let context = optional_context(&mut options)?;
            Command::MarketInstall {
                params: file(&mut options, "--params-json")?,
                revision: U64::try_from(
                    required_text(&mut options, "--expected-revision")?.as_str(),
                )?,
                request_id: request_id(&mut options)?,
                context,
            }
        }
        ["context"] | ["market" | "dfu" | "openocd", "context"] => {
            allowed(&options, &["--out"])?;
            Command::Context {
                out: options
                    .remove("--out")
                    .ok_or_else(|| invalid("Missing --out"))?
                    .into(),
                user_control: words.len() == 2,
            }
        }
        ["query", action] => {
            allowed(&options, &["--target-json", "--params-json"])?;
            Command::Query {
                action_id: Id::try_from(*action)?,
                target: file(&mut options, "--target-json")?,
                params: file(&mut options, "--params-json")?,
            }
        }
        ["invoke", action] => {
            allowed(
                &options,
                &[
                    "--target-json",
                    "--params-json",
                    "--request-id",
                    "--request-context-json",
                    "--expected-revision",
                    "--lease-id",
                    "--execution-mode",
                ],
            )?;
            let request_id =
                RequestId::try_from(required_text(&mut options, "--request-id")?.as_str())?;
            let expected_revision = text(&mut options, "--expected-revision")?
                .map(|v| U64::try_from(v.as_str()))
                .transpose()?;
            let lease_id = text(&mut options, "--lease-id")?
                .map(|v| Id::try_from(v.as_str()))
                .transpose()?;
            let execution_mode = text(&mut options, "--execution-mode")?
                .map(|v| {
                    serde_json::from_value(serde_json::Value::String(v))
                        .map_err(|_| invalid("Invalid execution mode"))
                })
                .transpose()?;
            Command::Invoke {
                action_id: Id::try_from(*action)?,
                target: file(&mut options, "--target-json")?,
                params: file(&mut options, "--params-json")?,
                context: Box::new(file(&mut options, "--request-context-json")?),
                options: InvokeOptions {
                    request_id,
                    expected_revision,
                    lease_id,
                    execution_mode,
                },
            }
        }
        ["operation", "get", id] | ["dfu" | "openocd", "status", id] => {
            allowed(&options, &[])?;
            Command::OperationGet {
                id: Id::try_from(*id)?,
                control_action: control_action(&words[0]),
            }
        }
        ["operation", "get"] | ["dfu" | "openocd", "status"] => {
            allowed(&options, &["--request-id", "--request-context-json"])?;
            Command::OperationGetByRequest {
                request_id: RequestId::try_from(
                    required_text(&mut options, "--request-id")?.as_str(),
                )?,
                context: Box::new(file(&mut options, "--request-context-json")?),
                control_action: control_action(&words[0]),
            }
        }
        ["operation", "cancel", id] => {
            allowed(&options, &["--request-id"])?;
            Command::OperationCancel {
                id: Id::try_from(*id)?,
                request_id: request_id(&mut options)?,
                control_action: None,
            }
        }
        [domain @ ("market" | "dfu" | "openocd"), "cancel", id] => {
            allowed(&options, &[])?;
            Command::OperationCancel {
                id: Id::try_from(*id)?,
                request_id: new_request_id(),
                control_action: control_action(domain),
            }
        }
        [action @ ("authorize" | "revoke")] => {
            allowed(&options, &["--params-json", "--request-id"])?;
            let (action, params) = if *action == "authorize" {
                let params: AuthorizeParams = file(&mut options, "--params-json")?;
                (UserControl::Authorize, object(params)?)
            } else {
                let params: RevokeParams = file(&mut options, "--params-json")?;
                (UserControl::Revoke, object(params)?)
            };
            Command::UserControl {
                action,
                params,
                request_id: request_id(&mut options)?,
            }
        }
        ["lan", "status"] => {
            allowed(&options, &[])?;
            Command::Lan(LanAccessParams::Status {})
        }
        ["lan", "enable", address] => {
            allowed(&options, &[])?;
            Command::Lan(LanAccessParams::Enable {
                address: (*address).into(),
            })
        }
        ["lan", "disable"] => {
            allowed(&options, &[])?;
            Command::Lan(LanAccessParams::Disable {})
        }
        ["lan"] => {
            allowed(&options, &["--params-json"])?;
            Command::Lan(file(&mut options, "--params-json")?)
        }
        ["serial-bridge"] => {
            allowed(&options, &["--params-json"])?;
            Command::SerialBridge(file(&mut options, "--params-json")?)
        }
        [service @ ("http-push-credential" | "mqtt-credential")] => {
            allowed(&options, &["--params-json"])?;
            if profile
                .as_ref()
                .is_none_or(|path| path.as_os_str().is_empty())
                || lan_route.is_some()
            {
                return Err(invalid(
                    "Service credentials require an explicit local --profile and no LAN route",
                ));
            }
            Command::SaveCredential(if *service == "mqtt-credential" {
                let params: MqttCredential = file(&mut options, "--params-json")?;
                serial_credentials::validate_mqtt_broker(&params.url)?;
                serial_credentials::validate_mqtt_username(&params.username)?;
                serial_credentials::validate_mqtt_reference(&params.name)?;
                ServiceCredential::Mqtt(params)
            } else {
                let params: HttpPushCredential = file(&mut options, "--params-json")?;
                serial_credentials::validate_http_receiver(&params.url)?;
                serial_credentials::validate_http_reference(&params.name)?;
                ServiceCredential::HttpPush(params)
            })
        }
        ["host", "stop"] => {
            allowed(&options, &["--request-id"])?;
            Command::HostStop {
                request_id: request_id(&mut options)?,
            }
        }
        _ => return Err(invalid("Invalid command or missing argument; use --help")),
    };
    if lan_route.is_some() && command.requires_user_control() {
        return Err(invalid(
            "Local user control commands do not accept a LAN route",
        ));
    }
    Ok(Some(Args {
        profile,
        lan_route,
        command,
    }))
}
impl Command {
    pub(super) fn requires_user_control(&self) -> bool {
        matches!(
            self,
            Command::UserControl { .. }
                | Command::Lan(_)
                | Command::SerialBridge(_)
                | Command::SaveCredential(_)
                | Command::VirtualPairList
                | Command::VirtualPairStatus(_)
                | Command::VirtualPairChange { .. }
                | Command::HostStop { .. }
                | Command::Context {
                    user_control: true,
                    ..
                }
                | Command::MarketSearch(_)
                | Command::OpenOcdAdapters(_)
                | Command::OpenOcdTarget(_)
                | Command::UsbDfuTargets(_)
                | Command::FirmwareRegister(_)
                | Command::FirmwareFlash { .. }
                | Command::MarketInstall { .. }
                | Command::OperationCancel {
                    control_action: Some(_),
                    ..
                }
                | Command::OperationGet {
                    control_action: Some(_),
                    ..
                }
                | Command::OperationGetByRequest {
                    control_action: Some(_),
                    ..
                }
        )
    }
}

fn optional_context(
    options: &mut BTreeMap<String, OsString>,
) -> HostResult<Option<Box<AttachResult>>> {
    let has_context = options.contains_key("--request-context-json");
    if has_context != options.contains_key("--request-id") {
        return Err(invalid(
            "--request-id and --request-context-json must be used together",
        ));
    }
    if has_context {
        Ok(Some(Box::new(file(options, "--request-context-json")?)))
    } else {
        Ok(None)
    }
}
fn allowed(options: &BTreeMap<String, OsString>, allowed: &[&str]) -> HostResult<()> {
    if options.keys().any(|key| !allowed.contains(&key.as_str())) {
        return Err(invalid("Option is not valid for this command"));
    }
    Ok(())
}
fn text(options: &mut BTreeMap<String, OsString>, key: &str) -> HostResult<Option<String>> {
    options
        .remove(key)
        .map(|v| {
            v.into_string()
                .map_err(|_| invalid("Option value must be UTF-8"))
        })
        .transpose()
}
fn required_text(options: &mut BTreeMap<String, OsString>, key: &str) -> HostResult<String> {
    text(options, key)?.ok_or_else(|| invalid(format!("Missing {key}")))
}
fn file<T: serde::de::DeserializeOwned>(
    options: &mut BTreeMap<String, OsString>,
    key: &str,
) -> HostResult<T> {
    let path = options
        .remove(key)
        .ok_or_else(|| invalid(format!("Missing {key}")))?;
    let mut bytes = Vec::new();
    std::fs::File::open(Path::new(&path))
        .and_then(|file| {
            file.take(serial_workbench_ipc::frame::MAX_FRAME_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|_| invalid(format!("Cannot read {key} file")))?;
    if bytes.len() > serial_workbench_ipc::frame::MAX_FRAME_BYTES {
        return Err(invalid(format!("{key} file exceeds the IPC frame budget")));
    }
    // 反序列化错误可能包含用户输入的键名或值，只返回文件选项与错误位置。
    serde_json::from_slice(&bytes).map_err(|error| {
        invalid(format!(
            "Invalid {key} JSON at line {} column {}",
            error.line(),
            error.column()
        ))
    })
}
fn control_action(domain: &str) -> Option<BuiltinAction> {
    match domain {
        "dfu" => Some(BuiltinAction::UsbDfuFlash),
        "openocd" => Some(BuiltinAction::OpenOcdFlash),
        "market" => Some(BuiltinAction::NodeMarketInstall),
        _ => None,
    }
}

pub fn object(value: impl serde::Serialize) -> HostResult<JsonObject> {
    serde_json::from_value(
        serde_json::to_value(value).map_err(|_| invalid("Cannot encode parameters"))?,
    )
    .map_err(|_| invalid("Parameters must be a JSON object"))
}
fn request_id(options: &mut BTreeMap<String, OsString>) -> HostResult<RequestId> {
    text(options, "--request-id")?
        .map(|v| RequestId::try_from(v.as_str()))
        .unwrap_or_else(|| Ok(new_request_id()))
}
fn invalid(message: impl Into<String>) -> HostError {
    HostError::new("INVALID_ARGUMENT", message)
}

#[cfg(test)]
mod tests {
    #[test]
    fn http_push_credential_requires_local_control_and_public_parameters_only() {
        let params = serde_json::from_str::<HttpPushCredential>(
            r#"{"url":"https://receiver.example/rx","name":"batch"}"#,
        )
        .unwrap();
        assert!(
            Command::SaveCredential(ServiceCredential::HttpPush(params)).requires_user_control()
        );
        assert!(
            serde_json::from_str::<HttpPushCredential>(
                r#"{"url":"https://receiver.example/rx","name":"batch","token":"mock"}"#,
            )
            .is_err()
        );
        rejects_non_local_credentials("http-push-credential", "--token");
    }

    #[test]
    fn mqtt_credential_requires_local_control_and_public_parameters_only() {
        let params = serde_json::from_str::<MqttCredential>(
            r#"{"url":"mqtts://broker.example:8883","username":"sensor","name":"batch"}"#,
        )
        .unwrap();
        assert!(Command::SaveCredential(ServiceCredential::Mqtt(params)).requires_user_control());
        for invalid in [
            r#"{"url":"mqtts://broker.example:8883","name":"batch"}"#,
            r#"{"url":"mqtts://broker.example:8883","username":"sensor","name":"batch","password":"mock"}"#,
        ] {
            assert!(serde_json::from_str::<MqttCredential>(invalid).is_err());
        }
        rejects_non_local_credentials("mqtt-credential", "--password");
    }

    fn rejects_non_local_credentials(command: &str, secret_option: &str) {
        let parse_args = |args: &[&str]| parse(args.iter().map(OsString::from));
        for args in [
            &[command, "--params-json", "unused"][..],
            &[
                command,
                "--profile",
                "local",
                "--lan-peer",
                "peer",
                "--lan-address",
                "127.0.0.1:9000",
                "--params-json",
                "unused",
            ],
        ] {
            let Err(error) = parse_args(args) else {
                panic!("Expected local profile error")
            };
            assert!(error.message.contains("explicit local --profile"));
        }
        assert!(parse_args(&[command, "--profile", "local", secret_option, "mock"]).is_err());
    }

    #[test]
    fn virtual_pair_commands_require_explicit_local_control() {
        let parse_args = |args: &[&str]| parse(args.iter().map(OsString::from));
        let parsed = parse_args(&["virtual-pair", "release", "example-pair"])
            .unwrap()
            .unwrap();
        assert!(parsed.command.requires_user_control());
        assert!(
            matches!(parsed.command, Command::VirtualPairChange { release: Some(id), .. } if id.as_str() == "example-pair")
        );
        assert!(parse_args(&["virtual-pair", "release"]).is_err());
        assert!(
            parse_args(&[
                "virtual-pair",
                "list",
                "--lan-peer",
                "peer",
                "--lan-address",
                "127.0.0.1:9000"
            ])
            .is_err()
        );
    }

    #[test]
    fn catalog_pagination_preserves_defaults_and_requires_a_complete_cursor() {
        let parse_args = |args: &[&str]| parse(args.iter().map(OsString::from));
        let Command::Catalog(first) = parse_args(&["catalog"]).unwrap().unwrap().command else {
            panic!("expected catalog")
        };
        assert_eq!(first.page_size.get(), 100);
        assert_eq!((first.page_token, first.catalog_version), (None, None));
        let Command::Catalog(next) = parse_args(&[
            "catalog",
            "--page-size",
            "2",
            "--page-token",
            "cursor",
            "--catalog-version",
            "42",
        ])
        .unwrap()
        .unwrap()
        .command
        else {
            panic!("expected catalog")
        };
        assert_eq!(next.page_size.get(), 2);
        assert_eq!(next.page_token.as_deref(), Some("cursor"));
        assert_eq!(next.catalog_version, Some(42.into()));
        for args in [
            &["catalog", "--page-size", "0"][..],
            &["catalog", "--page-size", "101"],
            &["catalog", "--page-token", "cursor"],
            &["catalog", "--catalog-version", "42"],
            &["catalog", "--page-token", "", "--catalog-version", "42"],
            &[
                "catalog",
                "--page-token",
                "cursor",
                "--catalog-version",
                "bad",
            ],
            &["config", "show", "--page-size", "1"],
        ] {
            assert!(parse_args(args).is_err(), "{args:?}");
        }
    }

    #[test]
    fn dfu_register_parses_a_firmware_path_and_rejects_lan_routes() {
        let parse_args = |args: &[&str]| parse(args.iter().map(OsString::from));
        let valid = parse_args(&["dfu", "register", "--firmware", "firmware image.bin"])
            .unwrap()
            .unwrap();
        assert!(
            matches!(valid.command, Command::FirmwareRegister(path) if path == Path::new("firmware image.bin"))
        );
        assert!(parse_args(&["catalog", "--firmware", "firmware image.bin"]).is_err());
        let Err(error) = parse_args(&[
            "dfu",
            "register",
            "--firmware",
            "firmware image.bin",
            "--lan-peer",
            "another-host",
            "--lan-address",
            "127.0.0.1:9000",
        ]) else {
            panic!("DFU registration must reject a LAN route");
        };
        assert_eq!(
            error.message,
            "Local user control commands do not accept a LAN route"
        );
    }

    use super::*;

    #[test]
    fn openocd_uses_local_control_for_its_own_operations() {
        let command = |args: &[&str]| {
            parse(args.iter().map(OsString::from))
                .unwrap()
                .unwrap()
                .command
        };
        assert!(matches!(
            command(&["openocd", "context", "--out", "context.json"]),
            Command::Context {
                user_control: true,
                ..
            }
        ));
        assert!(matches!(
            command(&["openocd", "status", "flash-operation"]),
            Command::OperationGet {
                control_action: Some(BuiltinAction::OpenOcdFlash),
                ..
            }
        ));
        assert!(matches!(
            command(&["openocd", "cancel", "flash-operation"]),
            Command::OperationCancel {
                control_action: Some(BuiltinAction::OpenOcdFlash),
                ..
            }
        ));
        assert!(
            parse(
                [
                    "openocd",
                    "status",
                    "flash-operation",
                    "--lan-peer",
                    "another-host",
                    "--lan-address",
                    "127.0.0.1:9000",
                ]
                .into_iter()
                .map(OsString::from)
            )
            .is_err()
        );
    }

    #[test]
    fn market_search_accepts_search_text_and_pagination_arguments() {
        let digest = "a".repeat(64);
        let parsed = parse(
            [
                "market",
                "search",
                "--text",
                "统计",
                "--after",
                "example.terminal",
                "--catalog-digest",
                digest.as_str(),
            ]
            .into_iter()
            .map(OsString::from),
        )
        .unwrap()
        .unwrap();
        let Command::MarketSearch(params) = parsed.command else {
            panic!("Expected market search");
        };
        assert_eq!(params.text, "统计");
        assert_eq!(params.after.unwrap().as_str(), "example.terminal");
        assert_eq!(
            params.catalog_digest,
            Some(Digest::try_from(digest.as_str()).unwrap())
        );

        let error = parse(
            ["market", "search", "--after", "example.terminal"]
                .into_iter()
                .map(OsString::from),
        )
        .err()
        .expect("A continuation must include the catalog digest");
        assert!(error.message.contains("must be used together"));
    }

    #[test]
    fn json_file_enforces_actual_byte_budget_and_accepts_boundary() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("params.json");
        let mut bytes = vec![b' '; serial_workbench_ipc::frame::MAX_FRAME_BYTES];
        bytes[..2].copy_from_slice(b"{}");
        std::fs::write(&path, &bytes).unwrap();
        let options = || BTreeMap::from([("--params-json".into(), path.clone().into_os_string())]);
        assert!(file::<JsonObject>(&mut options(), "--params-json").is_ok());
        bytes.push(b' ');
        std::fs::write(&path, &bytes).unwrap();
        let error = file::<JsonObject>(&mut options(), "--params-json").unwrap_err();
        assert_eq!(error.code, "INVALID_ARGUMENT");
        assert!(error.message.contains("budget"));
    }
}
