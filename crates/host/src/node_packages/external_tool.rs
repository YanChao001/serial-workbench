use super::{
    NodePackageInstaller, NodePackageLimits, NodePackageSources, VerifiedNodeInstallation,
    VerifiedNodePackageSource, failure, install::InstalledNodePackage,
};
#[cfg(target_os = "linux")]
use crate::reference_esptool::image::{LINUX_IMAGE_BYTES, LINUX_IMAGE_SHA256};
use serial_workbench_core::{
    DeviceFingerprint, Digest, HostResult, Id, NodePackageFile, NodePackageId,
    NodePackageResourceKind, NodeSerialToolArgument, SerialToolRecipeList, SerialToolRecipeSummary,
    U64,
};
#[cfg(target_os = "linux")]
use serial_workbench_core::{NodeLinuxToolLaunch, NodePackageHostProtocolVersion};
#[cfg(any(windows, target_os = "linux"))]
use serial_workbench_core::{
    NodeOpenOcdProbe, NodeOpenOcdTargetProfile, NodeUsbDfuProbe, OpenOcdAdaptersParams,
    OpenOcdProfileList, OpenOcdProfileSummary, UsbDfuProfileList, UsbDfuProfileSummary,
    UsbDfuTargetsParams,
};
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
use serial_workbench_core::{NodePackageResource, NodeSerialToolRecipe};
#[cfg(not(target_os = "macos"))]
use std::time::Instant;
use std::{
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

/// 保留安装证明及签名清单中的准确文件身份，供交接执行者复核。
pub(crate) struct VerifiedExternalTool {
    _installation: VerifiedNodeInstallation,
    path: PathBuf,
    file: NodePackageFile,
    #[cfg(target_os = "linux")]
    linux_launch: Option<NodeLinuxToolLaunch>,
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    version: String,
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    recipes: Vec<NodeSerialToolRecipe>,
    #[cfg(any(windows, target_os = "linux"))]
    usb_dfu_probes: Vec<NodeUsbDfuProbe>,
    #[cfg(any(windows, target_os = "linux"))]
    open_ocd_probes: Vec<NodeOpenOcdProbe>,
}

impl VerifiedExternalTool {
    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    pub(crate) fn size(&self) -> U64 {
        self.file.size
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn linux_launch(&self) -> Option<NodeLinuxToolLaunch> {
        self.linux_launch
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    pub(crate) fn version(&self) -> &str {
        &self.version
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    pub(crate) fn recipes(&self) -> &[NodeSerialToolRecipe] {
        &self.recipes
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    pub(crate) fn serial_recipe_legacy_firmware_first_byte(
        &self,
        recipe: &NodeSerialToolRecipe,
    ) -> HostResult<Option<u8>> {
        crate::reference_esptool::legacy_firmware_first_byte(
            self._installation.package().manifest.host_protocol_version,
            &self.file,
            recipe,
        )
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    pub(crate) fn serial_recipe_padding_alignment(&self, recipe: &NodeSerialToolRecipe) -> u32 {
        use serial_workbench_core::NodePackageHostProtocolVersion;

        if let Some(alignment) = recipe.firmware_padding_alignment {
            return alignment;
        }
        // 历史 BOSSA 签名归档没有补齐声明，沿用既有的 Due 页写入约定。
        if self._installation.package().manifest.host_protocol_version
            < NodePackageHostProtocolVersion::V0_4
            && recipe.id.as_str() == "swb.reference.bossac.due-programming"
            && recipe.tool_id.as_str() == "bossac"
        {
            return 256;
        }
        1
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(crate) fn is_usb_probe_tool(&self) -> bool {
        !self.open_ocd_probes.is_empty() || !self.usb_dfu_probes.is_empty()
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(crate) fn verified_source(&self) -> Option<&super::VerifiedNodePackageSource> {
        self._installation.package().verified_source.as_ref()
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(crate) fn usb_dfu_probe(&self, id: &Id) -> Option<&NodeUsbDfuProbe> {
        self.usb_dfu_probes.iter().find(|probe| &probe.id == id)
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(crate) fn open_ocd_probe(&self, id: &Id) -> Option<&NodeOpenOcdProbe> {
        self.open_ocd_probes.iter().find(|probe| &probe.id == id)
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    pub(crate) fn configuration_resource(
        &self,
        id: &Id,
    ) -> HostResult<(PathBuf, &NodePackageFile)> {
        self.tool_data(|resource| &resource.id == id)
    }

    #[cfg(windows)]
    pub(crate) fn runtime_resource(&self, path: &str) -> HostResult<(PathBuf, &NodePackageFile)> {
        self.tool_data(|resource| resource.path.as_str() == path)
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    fn tool_data(
        &self,
        matches: impl Fn(&NodePackageResource) -> bool,
    ) -> HostResult<(PathBuf, &NodePackageFile)> {
        let target = crate::node_runtime::current_node_target()?;
        let resource = self
            ._installation
            .package()
            .manifest
            .platform_resources
            .iter()
            .find(|resource| {
                matches(resource)
                    && resource.target == target
                    && resource.kind == NodePackageResourceKind::Data
            })
            .ok_or_else(|| failure("UNSUPPORTED_CAPABILITY", "externalToolConfiguration"))?;
        let proof = self
            ._installation
            .tool_input(&resource.path)
            .ok_or_else(|| super::installed::integrity("externalToolConfiguration"))?;
        Ok((
            self._installation
                .code_directory()
                .join(resource.path.as_str()),
            proof,
        ))
    }

    pub(crate) fn sha256(&self) -> &Digest {
        &self.file.sha256
    }
}

impl VerifiedExternalTool {
    pub(crate) fn require_serial_process_owner() -> HostResult<()> {
        #[cfg(target_os = "macos")]
        if crate::macos_tool_owner::check_identity().is_ok() {
            return Ok(());
        }
        Self::require_process_owner()
    }

    pub(crate) fn require_process_owner() -> HostResult<()> {
        if cfg!(windows) {
            return Ok(());
        }
        #[cfg(target_os = "linux")]
        if crate::linux_tool_owner::available() {
            return Ok(());
        }
        Err(process_owner_unavailable())
    }

    /// 排空串口前检查是否有可用的平台执行者和正常的设备地址。
    #[cfg(windows)]
    pub(crate) fn check_locator(&self, locator: &str) -> HostResult<()> {
        if !self
            .path()
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
        {
            return Err(failure("UNSUPPORTED_CAPABILITY", "externalToolExecutable"));
        }
        let name = locator.strip_prefix(r"\\.\").unwrap_or(locator);
        let is_port = name
            .get(..3)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("COM"))
            && name.get(3..).is_some_and(|number| {
                !number.is_empty()
                    && number.bytes().all(|byte| byte.is_ascii_digit())
                    && number.parse::<u32>().is_ok_and(|port| port != 0)
            });
        if !is_port {
            return Err(failure("INVALID_ARGUMENT", "externalToolDeviceLocator"));
        }
        Ok(())
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn check_locator(&self, locator: &str) -> HostResult<()> {
        use std::os::unix::fs::FileTypeExt;
        Self::require_process_owner()?;
        let path = Path::new(locator);
        if !path.starts_with("/dev")
            || path
                .components()
                .any(|part| matches!(part, std::path::Component::ParentDir))
            || !path
                .metadata()
                .is_ok_and(|info| info.file_type().is_char_device())
        {
            return Err(failure("INVALID_ARGUMENT", "externalToolDeviceLocator"));
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn check_locator(&self, locator: &str) -> HostResult<()> {
        use std::os::unix::fs::FileTypeExt;
        Self::require_serial_process_owner()?;
        let path = Path::new(locator);
        let callout = path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("cu."));
        #[cfg(all(debug_assertions, feature = "firmware-e2e"))]
        let callout =
            callout || crate::device::serial::macos_test_provider::configured_locator(locator);
        if path.parent() != Some(Path::new("/dev"))
            || !callout
            || !path
                .symlink_metadata()
                .is_ok_and(|info| info.file_type().is_char_device())
        {
            return Err(failure("INVALID_ARGUMENT", "externalToolDeviceLocator"));
        }
        Ok(())
    }

    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    pub(crate) fn check_locator(&self, _locator: &str) -> HostResult<()> {
        Self::require_process_owner()
    }

    /// 调用方在阻塞执行者持有串口预约和安装证明，直到可确认工具退出。
    #[cfg(windows)]
    pub(crate) fn run(
        &self,
        locator: &str,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        self.check_locator(locator)?;
        windows::run(
            self.path(),
            &[std::ffi::OsStr::new(locator)],
            None,
            deadline,
            cancel,
        )
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    pub(crate) fn run(
        &self,
        _locator: &str,
        _deadline: Instant,
        _cancel: &AtomicBool,
    ) -> HostResult<u32> {
        Err(process_owner_unavailable())
    }
}

fn process_owner_unavailable() -> serial_workbench_core::HostError {
    failure("UNSUPPORTED_CAPABILITY", "externalToolProcessOwner")
}

fn current_tool_source<'a>(
    sources: &NodePackageSources,
    package: &'a InstalledNodePackage,
) -> HostResult<Option<&'a VerifiedNodePackageSource>> {
    if !package.enabled || !package.execution_approved() {
        return Ok(None);
    }
    let Some(source) = package.verified_source.as_ref() else {
        return Ok(None);
    };
    match sources.require_current(source) {
        Ok(()) => Ok(Some(source)),
        Err(error) if error.code == "PERMISSION_DENIED" => Ok(None),
        Err(error) => Err(error),
    }
}

fn tool_licenses(package: &InstalledNodePackage) -> Vec<String> {
    let mut licenses = vec![package.manifest.license.clone()];
    for dependency in &package.manifest.dependencies {
        if !licenses.contains(&dependency.license) {
            licenses.push(dependency.license.clone());
        }
    }
    licenses
}

impl NodePackageInstaller {
    pub(crate) fn list_serial_tool_recipes(
        store: &crate::storage::Store,
        device: Option<&DeviceFingerprint>,
    ) -> HostResult<SerialToolRecipeList> {
        let snapshot = Self::read_snapshot(store)?;
        let mut result = SerialToolRecipeList {
            install_revision: snapshot.revision,
            recipes: Vec::new(),
        };
        if VerifiedExternalTool::require_serial_process_owner().is_err() {
            return Ok(result);
        }
        let Some(device) = device else {
            return Ok(result);
        };
        let target = crate::node_runtime::current_node_target()?;
        let sources = NodePackageSources::new(store.clone());
        for package in snapshot.packages {
            if package.manifest.contributes.tool_recipes.is_empty() {
                continue;
            }
            let Some(source) = current_tool_source(&sources, &package)? else {
                continue;
            };
            let manifest = &package.manifest;
            let licenses = tool_licenses(&package);
            for recipe in &manifest.contributes.tool_recipes {
                if (cfg!(target_os = "macos") && recipe.configuration.is_some())
                    || !recipe.matches_serial_device(device)
                    || !manifest
                        .permissions
                        .external_tools
                        .contains(&recipe.tool_id)
                {
                    continue;
                }
                let Some(resource) = manifest.platform_resources.iter().find(|resource| {
                    resource.target == target
                        && resource.kind == NodePackageResourceKind::Tool
                        && resource.id == recipe.tool_id
                }) else {
                    continue;
                };
                result.recipes.push(SerialToolRecipeSummary {
                    recipe_id: recipe.id.clone(),
                    package_id: manifest.id.clone(),
                    display_name: manifest.display_name.clone(),
                    package_version: manifest.version.clone(),
                    archive_sha256: package.archive_sha256.clone(),
                    tool_id: recipe.tool_id.clone(),
                    tool_version: resource.version.clone(),
                    source: source.source.clone(),
                    licenses: licenses.clone(),
                    sector_size: recipe.sector_size,
                    address_limit: recipe.address_limit,
                    accepts_offset: recipe
                        .write_arguments
                        .contains(&NodeSerialToolArgument::OffsetHex),
                });
            }
        }
        Ok(result)
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(crate) fn list_open_ocd_profiles(
        store: &crate::storage::Store,
    ) -> HostResult<OpenOcdProfileList> {
        VerifiedExternalTool::require_process_owner()?;
        let snapshot = Self::read_snapshot(store)?;
        let platform = crate::node_runtime::current_node_target()?;
        let sources = NodePackageSources::new(store.clone());
        let mut profiles = Vec::new();
        for package in snapshot.packages {
            let manifest = &package.manifest;
            if manifest.contributes.open_ocd_probes.is_empty() {
                continue;
            }
            let Some(source) = current_tool_source(&sources, &package)? else {
                continue;
            };
            let licenses = tool_licenses(&package);
            for probe in &manifest.contributes.open_ocd_probes {
                let Some(
                    profile @ NodeOpenOcdTargetProfile::Stm32f40x {
                        enable_flash: true, ..
                    },
                ) = &probe.target_profile
                else {
                    continue;
                };
                let Some(tool) = manifest.platform_resources.iter().find(|resource| {
                    resource.target == platform
                        && resource.kind == NodePackageResourceKind::Tool
                        && resource.id == probe.tool_id
                        && resource.version == "0.12.0"
                }) else {
                    continue;
                };
                profiles.push(OpenOcdProfileSummary {
                    probe: OpenOcdAdaptersParams {
                        package_id: manifest.id.clone(),
                        expected_install_revision: snapshot.revision,
                        archive_sha256: package.archive_sha256.clone(),
                        tool_id: tool.id.clone(),
                        probe_id: probe.id.clone(),
                    },
                    profile: profile.clone(),
                    display_name: manifest.display_name.clone(),
                    tool_version: tool.version.clone(),
                    source: source.source.clone(),
                    licenses: licenses.clone(),
                });
            }
        }
        Ok(OpenOcdProfileList { profiles })
    }

    #[cfg(any(windows, target_os = "linux"))]
    pub(crate) fn list_usb_dfu_profiles(
        store: &crate::storage::Store,
    ) -> HostResult<UsbDfuProfileList> {
        VerifiedExternalTool::require_process_owner()?;
        let snapshot = Self::read_snapshot(store)?;
        let platform = crate::node_runtime::current_node_target()?;
        let sources = NodePackageSources::new(store.clone());
        let mut profiles = Vec::new();
        for package in snapshot.packages {
            let manifest = &package.manifest;
            if manifest.contributes.usb_dfu_probes.is_empty() {
                continue;
            }
            let Some(source) = current_tool_source(&sources, &package)? else {
                continue;
            };
            let licenses = tool_licenses(&package);
            for probe in &manifest.contributes.usb_dfu_probes {
                let Some(profile) = &probe.flash else {
                    continue;
                };
                let Some(tool) = manifest.platform_resources.iter().find(|resource| {
                    resource.target == platform
                        && resource.kind == NodePackageResourceKind::Tool
                        && resource.id == probe.tool_id
                        && resource.version == "0.11"
                }) else {
                    continue;
                };
                profiles.push(UsbDfuProfileSummary {
                    probe: UsbDfuTargetsParams {
                        package_id: manifest.id.clone(),
                        expected_install_revision: snapshot.revision,
                        archive_sha256: package.archive_sha256.clone(),
                        tool_id: tool.id.clone(),
                        probe_id: probe.id.clone(),
                    },
                    profile: profile.clone(),
                    display_name: manifest.display_name.clone(),
                    tool_version: tool.version.clone(),
                    source: source.source.clone(),
                    licenses: licenses.clone(),
                });
            }
        }
        Ok(UsbDfuProfileList { profiles })
    }

    /// 调用方须核对本地用户控制和本次设备授权，并在提交执行前复核当前来源与授权。
    pub(crate) fn verify_external_tool(
        &self,
        package_id: &NodePackageId,
        expected_revision: U64,
        archive_sha256: &Digest,
        tool_id: &Id,
        limits: &NodePackageLimits,
        cancel: &AtomicBool,
    ) -> HostResult<VerifiedExternalTool> {
        let installation = self.verify_installed(
            package_id,
            expected_revision,
            archive_sha256,
            limits,
            cancel,
        )?;
        let package = installation.package();
        let approved = package.execution_trust.as_ref().is_some_and(|trust| {
            trust.archive_sha256 == package.archive_sha256
                && trust.permissions == package.manifest.permissions
                && trust.verified_source == package.verified_source
                && trust.permissions.external_tools.contains(tool_id)
        });
        if !package.enabled || package.verified_source.is_none() || !approved {
            return Err(failure("PERMISSION_DENIED", "externalToolExecutionTrust"));
        }

        let target = crate::node_runtime::current_node_target()?;
        let resource = package
            .manifest
            .platform_resources
            .iter()
            .find(|resource| {
                &resource.id == tool_id
                    && resource.target == target
                    && resource.kind == NodePackageResourceKind::Tool
            })
            .ok_or_else(|| failure("UNSUPPORTED_CAPABILITY", "externalToolTarget"))?;
        let file = installation
            .tool_input(&resource.path)
            .ok_or_else(|| super::installed::integrity("externalToolFile"))?
            .clone();
        let path = installation.code_directory().join(resource.path.as_str());
        #[cfg(target_os = "linux")]
        let linux_launch = resource.linux_launch.or_else(|| {
            // 已签发的官方 esptool 归档早于具名启动声明。
            (package.manifest.host_protocol_version < NodePackageHostProtocolVersion::V0_3
                && file.size.get() == LINUX_IMAGE_BYTES
                && file.sha256.as_str() == LINUX_IMAGE_SHA256)
                .then_some(NodeLinuxToolLaunch::NamedImage)
        });
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        let version = resource.version.clone();
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        let recipes = package
            .manifest
            .contributes
            .tool_recipes
            .iter()
            .filter(|recipe| &recipe.tool_id == tool_id)
            .cloned()
            .collect();
        #[cfg(any(windows, target_os = "linux"))]
        let usb_dfu_probes = package
            .manifest
            .contributes
            .usb_dfu_probes
            .iter()
            .filter(|probe| &probe.tool_id == tool_id)
            .cloned()
            .collect();
        #[cfg(any(windows, target_os = "linux"))]
        let open_ocd_probes = package
            .manifest
            .contributes
            .open_ocd_probes
            .iter()
            .filter(|probe| &probe.tool_id == tool_id)
            .cloned()
            .collect();
        Ok(VerifiedExternalTool {
            _installation: installation,
            path,
            file,
            #[cfg(target_os = "linux")]
            linux_launch,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            version,
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            recipes,
            #[cfg(any(windows, target_os = "linux"))]
            usb_dfu_probes,
            #[cfg(any(windows, target_os = "linux"))]
            open_ocd_probes,
        })
    }
}

#[cfg(windows)]
pub(crate) use windows::{ObservedOutput, run as run_observed_tool};

#[cfg(windows)]
mod windows {
    use crate::tool_process::{ToolOutput, exit_unconfirmed, start_failed, stop_reason};
    use serial_workbench_core::{HostError, HostResult};
    use std::{
        ffi::OsStr,
        os::windows::{
            ffi::OsStrExt,
            io::{AsRawHandle, FromRawHandle, OwnedHandle},
        },
        path::Path,
        ptr::{null, null_mut},
        sync::atomic::AtomicBool,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::{
            ERROR_BROKEN_PIPE, GetLastError, HANDLE, HANDLE_FLAG_INHERIT, SetHandleInformation,
            WAIT_OBJECT_0, WAIT_TIMEOUT,
        },
        Storage::FileSystem::ReadFile,
        System::{
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_ACTIVE_PROCESS,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicAccountingInformation,
                JobObjectExtendedLimitInformation, QueryInformationJobObject,
                SetInformationJobObject, TerminateJobObject,
            },
            Pipes::{CreatePipe, PeekNamedPipe},
            Threading::{
                CREATE_NO_WINDOW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessW,
                DeleteProcThreadAttributeList, EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess,
                InitializeProcThreadAttributeList, LPPROC_THREAD_ATTRIBUTE_LIST,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROCESS_INFORMATION, ResumeThread,
                STARTF_USESTDHANDLES, STARTUPINFOEXW, STARTUPINFOW, TerminateProcess,
                UpdateProcThreadAttribute, WaitForSingleObject,
            },
        },
    };

    const POLL: Duration = Duration::from_millis(20);
    const CLEANUP_BUDGET: Duration = Duration::from_secs(5);
    const STOP_EXIT_CODE: u32 = 0xc000013a;

    pub(crate) struct ObservedOutput<'a> {
        pub(crate) environment: &'a [u16],
        pub(crate) observe: &'a mut dyn FnMut(ToolOutput<'_>),
    }

    pub(crate) fn run(
        executable: &Path,
        args: &[&OsStr],
        mut output: Option<ObservedOutput<'_>>,
        deadline: Instant,
        cancel: &AtomicBool,
    ) -> HostResult<u32> {
        if let Some(error) = stop_reason(deadline, cancel) {
            return Err(error);
        }
        let job = job(if output.is_some() { 2 } else { 1 })?;
        let environment = output.as_ref().map(|output| output.environment);
        let (process, thread, pipe) = spawn_suspended(executable, args, environment)?;
        // 首线程未运行，加入 Job 失败时工具还不能打开设备或创建子进程。
        if unsafe { AssignProcessToJobObject(job.as_raw_handle(), process.as_raw_handle()) } == 0 {
            unsafe { TerminateProcess(process.as_raw_handle(), 1) };
            return if unsafe {
                WaitForSingleObject(process.as_raw_handle(), CLEANUP_BUDGET.as_millis() as u32)
            } == WAIT_OBJECT_0
            {
                Err(start_failed())
            } else {
                Err(exit_unconfirmed())
            };
        }
        if let Some(error) = stop_reason(deadline, cancel) {
            stop(&job, &process)?;
            return Err(error);
        }
        if unsafe { ResumeThread(thread.as_raw_handle()) } != 1 {
            stop(&job, &process)?;
            return Err(start_failed());
        }
        drop(thread);
        if let Some(output) = &mut output {
            (output.observe)(ToolOutput::Started);
        }

        loop {
            // 若期限或取消与退出并发，仍保留工具已经产生的真实结果。
            let completed = exited(&job, &process);
            if let (Some(pipe), Some(output)) = (&pipe, &mut output)
                && let Err(error) = pipe.drain(output.observe, completed == Some(true))
            {
                stop(&job, &process)?;
                return Err(error);
            }
            let reason = match completed {
                Some(true) => return exit_code(&process),
                Some(false) => stop_reason(deadline, cancel),
                None => Some(result_unavailable()),
            };
            if let Some(error) = reason {
                let code = stop(&job, &process)?;
                if let (Some(pipe), Some(output)) = (&pipe, &mut output) {
                    pipe.drain(output.observe, true)?;
                }
                return if code == STOP_EXIT_CODE {
                    Err(error)
                } else {
                    Ok(code)
                };
            }
            std::thread::sleep(POLL.min(deadline.saturating_duration_since(Instant::now())));
        }
    }

    fn job(process_limit: u32) -> HostResult<OwnedHandle> {
        let raw = unsafe { CreateJobObjectW(null(), null()) };
        if raw.is_null() {
            return Err(start_failed());
        }
        // 由 Host 单独持有，不把终止权限或其他 OS 句柄继承给工具。
        let job = unsafe { OwnedHandle::from_raw_handle(raw) };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        limits.BasicLimitInformation.ActiveProcessLimit = process_limit;
        if unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                std::mem::size_of_val(&limits) as u32,
            )
        } == 0
        {
            return Err(start_failed());
        }
        Ok(job)
    }

    fn spawn_suspended(
        executable: &Path,
        args: &[&OsStr],
        environment: Option<&[u16]>,
    ) -> HostResult<(OwnedHandle, OwnedHandle, Option<OutputPipe>)> {
        let directory = executable.parent().ok_or_else(start_failed)?;
        if !executable.is_absolute() {
            return Err(start_failed());
        }
        let directory = directory
            .as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>();
        let application = executable
            .as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>();
        let mut arguments = command_line(executable.as_os_str(), args)?;
        let empty_environment = [0u16; 2];
        let mut startup = STARTUPINFOEXW {
            StartupInfo: STARTUPINFOW {
                cb: std::mem::size_of::<STARTUPINFOW>() as u32,
                ..Default::default()
            },
            ..Default::default()
        };
        let stdio = environment.is_some().then(ChildStdio::create).transpose()?;
        let mut flags = CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT;
        if let Some(stdio) = &stdio {
            flags |= EXTENDED_STARTUPINFO_PRESENT;
            startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
            startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            startup.StartupInfo.hStdInput = stdio.input.as_raw_handle();
            startup.StartupInfo.hStdOutput = stdio.output.as_raw_handle();
            startup.StartupInfo.hStdError = stdio.output.as_raw_handle();
            startup.lpAttributeList = stdio.attributes.pointer();
        }
        let mut process = PROCESS_INFORMATION::default();
        // 应用路径已固定，继承时仅允许指定的标准输入输出句柄。
        if unsafe {
            CreateProcessW(
                application.as_ptr(),
                arguments.as_mut_ptr(),
                null(),
                null(),
                stdio.is_some().into(),
                flags,
                environment.unwrap_or(&empty_environment).as_ptr().cast(),
                directory.as_ptr(),
                &startup.StartupInfo,
                &mut process,
            )
        } == 0
        {
            return Err(start_failed());
        }
        // CreateProcessW 成功后，调用方同时拥有进程及首线程句柄。
        Ok(unsafe {
            (
                OwnedHandle::from_raw_handle(process.hProcess),
                OwnedHandle::from_raw_handle(process.hThread),
                stdio.map(|stdio| stdio.pipe),
            )
        })
    }

    fn command_line(executable: &OsStr, args: &[&OsStr]) -> HostResult<Vec<u16>> {
        let mut command = Vec::new();
        for arg in std::iter::once(executable).chain(args.iter().copied()) {
            let wide: Vec<_> = arg.encode_wide().collect();
            // 固定配方参数与本机文件路径都无引号，且文件名不以反斜线结束。
            if wide.contains(&0) || wide.contains(&34) || wide.last() == Some(&92) {
                return Err(start_failed());
            }
            if !command.is_empty() {
                command.push(32);
            }
            command.push(34);
            command.extend(wide);
            command.push(34);
        }
        command.push(0);
        Ok(command)
    }

    struct OutputPipe(OwnedHandle);

    impl OutputPipe {
        fn drain(&self, observe: &mut dyn FnMut(ToolOutput<'_>), ended: bool) -> HostResult<()> {
            let mut buffer = [0u8; 4096];
            let mut budget = 16;
            while ended || budget > 0 {
                budget -= usize::from(!ended);
                let mut available = 0;
                let handle = self.0.as_raw_handle();
                if unsafe {
                    PeekNamedPipe(
                        handle,
                        null_mut(),
                        0,
                        null_mut(),
                        &mut available,
                        null_mut(),
                    )
                } == 0
                {
                    return pipe_end();
                }
                if available == 0 {
                    return Ok(());
                }
                let mut read = 0;
                if unsafe {
                    ReadFile(
                        handle,
                        buffer.as_mut_ptr(),
                        available.min(buffer.len() as u32),
                        &mut read,
                        null_mut(),
                    )
                } == 0
                {
                    return pipe_end();
                }
                observe(ToolOutput::Bytes(&buffer[..read as usize]));
            }
            Ok(())
        }
    }

    fn pipe_end() -> HostResult<()> {
        if unsafe { GetLastError() } == ERROR_BROKEN_PIPE {
            return Ok(());
        }
        Err(HostError::new(
            "TOOL_OUTPUT_UNAVAILABLE",
            "Cannot read output from the external tool",
        ))
    }

    struct ChildStdio {
        input: OwnedHandle,
        output: OwnedHandle,
        pipe: OutputPipe,
        attributes: HandleList,
    }

    impl ChildStdio {
        fn create() -> HostResult<Self> {
            let (read, write) = pipe()?;
            let (input, input_writer) = pipe()?;
            drop(input_writer);
            let handles = Box::new([input.as_raw_handle(), write.as_raw_handle()]);
            for handle in *handles {
                if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) }
                    == 0
                {
                    return Err(start_failed());
                }
            }
            let mut attributes = HandleList::create(handles)?;
            attributes.allow_handles()?;
            Ok(Self {
                input,
                output: write,
                pipe: OutputPipe(read),
                attributes,
            })
        }
    }

    fn pipe() -> HostResult<(OwnedHandle, OwnedHandle)> {
        let mut read = null_mut();
        let mut write = null_mut();
        if unsafe { CreatePipe(&mut read, &mut write, null(), 4096) } == 0 {
            return Err(start_failed());
        }
        Ok(unsafe {
            (
                OwnedHandle::from_raw_handle(read),
                OwnedHandle::from_raw_handle(write),
            )
        })
    }

    struct HandleList {
        memory: Vec<usize>,
        handles: Box<[HANDLE; 2]>,
    }

    impl HandleList {
        fn create(handles: Box<[HANDLE; 2]>) -> HostResult<Self> {
            let mut size = 0;
            unsafe { InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut size) };
            let mut memory = vec![0usize; size.div_ceil(std::mem::size_of::<usize>())];
            if size == 0
                || unsafe {
                    InitializeProcThreadAttributeList(memory.as_mut_ptr().cast(), 1, 0, &mut size)
                } == 0
            {
                return Err(start_failed());
            }
            Ok(Self { memory, handles })
        }

        fn pointer(&self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
            self.memory.as_ptr().cast_mut().cast()
        }

        fn allow_handles(&mut self) -> HostResult<()> {
            if unsafe {
                UpdateProcThreadAttribute(
                    self.pointer(),
                    0,
                    PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                    self.handles.as_ptr().cast(),
                    std::mem::size_of_val(&*self.handles),
                    null_mut(),
                    null(),
                )
            } == 0
            {
                return Err(start_failed());
            }
            Ok(())
        }
    }

    impl Drop for HandleList {
        fn drop(&mut self) {
            unsafe { DeleteProcThreadAttributeList(self.pointer()) };
        }
    }

    fn exited(job: &OwnedHandle, process: &OwnedHandle) -> Option<bool> {
        let mut information = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        if unsafe {
            QueryInformationJobObject(
                job.as_raw_handle(),
                JobObjectBasicAccountingInformation,
                (&raw mut information).cast(),
                std::mem::size_of_val(&information) as u32,
                null_mut(),
            )
        } == 0
        {
            return None;
        }
        if information.ActiveProcesses != 0 {
            return Some(false);
        }
        match unsafe { WaitForSingleObject(process.as_raw_handle(), 0) } {
            WAIT_OBJECT_0 => Some(true),
            WAIT_TIMEOUT => Some(false),
            _ => None,
        }
    }

    fn exit_code(process: &OwnedHandle) -> HostResult<u32> {
        let mut code = 0;
        if unsafe { GetExitCodeProcess(process.as_raw_handle(), &mut code) } == 0 {
            return Err(result_unavailable());
        }
        Ok(code)
    }

    fn stop(job: &OwnedHandle, process: &OwnedHandle) -> HostResult<u32> {
        unsafe { TerminateJobObject(job.as_raw_handle(), STOP_EXIT_CODE) };
        let deadline = Instant::now() + CLEANUP_BUDGET;
        loop {
            if exited(job, process) == Some(true) {
                return exit_code(process);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(exit_unconfirmed());
            }
            std::thread::sleep(POLL.min(remaining));
        }
    }

    fn result_unavailable() -> HostError {
        HostError::new(
            "TOOL_RESULT_UNAVAILABLE",
            "The tool exited but its status could not be read",
        )
    }
}
