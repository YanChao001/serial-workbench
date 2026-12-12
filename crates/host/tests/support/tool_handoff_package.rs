use crate::test_support::{id, node_package};
use ed25519_dalek::SigningKey;
use serde_json::json;
use serial_workbench_core::{
    Digest, DurationMs, Id, NodePackageHostProtocolVersion, NodePackageId, NodePackageResourceKind,
    ObjectRef, SerialToolRecipeParams, ToolHandoffParams, U64,
};
use serial_workbench_host::{
    node_packages::{NodePackageInstaller, NodePackageLimits, NodePackageSources},
    storage::Store,
};
#[cfg(windows)]
use std::process::Command;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

pub(super) struct SignedHandoffFixture {
    #[cfg(windows)]
    directory: PathBuf,
    #[cfg(windows)]
    profile: PathBuf,
    package_id: NodePackageId,
    tool_id: Id,
    revision: U64,
    archive_sha256: Digest,
    recipe_id: Option<Id>,
}

#[derive(Default)]
pub(super) struct ArchivePolicy {
    pub(super) recipe: bool,
    pub(super) reject_first_byte: Option<u8>,
    pub(super) firmware_padding_alignment: Option<u32>,
    pub(super) named_linux_image: bool,
    pub(super) host_protocol: Option<NodePackageHostProtocolVersion>,
    pub(super) tool_id: Option<&'static str>,
}

impl SignedHandoffFixture {
    #[cfg(windows)]
    pub(super) fn install_windows_probe(
        store: &Store,
        control_dir: &Path,
        locator: &str,
        policy: ArchivePolicy,
    ) -> Self {
        fs::create_dir(control_dir).unwrap();
        let directory = control_dir.canonicalize().unwrap();
        // 模拟提供器和独立工具进程争用同一个 Windows 独占文件句柄。
        fs::File::create(directory.join("device.lock")).unwrap();
        let executable = compile_probe(
            &directory,
            locator,
            policy.firmware_padding_alignment.is_some(),
        );
        Self::install_archive_with_policy(
            store,
            control_dir
                .parent()
                .expect("fixture directory under Host profile"),
            directory,
            "bin/serial-probe.exe",
            executable,
            policy,
        )
    }

    pub(super) fn install_archive(
        store: &Store,
        profile: &Path,
        directory: PathBuf,
        resource: &str,
        executable: Vec<u8>,
        recipe: bool,
    ) -> Self {
        Self::install_archive_with_policy(
            store,
            profile,
            directory,
            resource,
            executable,
            ArchivePolicy {
                recipe,
                ..ArchivePolicy::default()
            },
        )
    }

    pub(super) fn install_archive_with_policy(
        store: &Store,
        profile: &Path,
        directory: PathBuf,
        resource: &str,
        executable: Vec<u8>,
        policy: ArchivePolicy,
    ) -> Self {
        let package_id = NodePackageId::try_from("example.tool-handoff").unwrap();
        let tool_id = id(policy.tool_id.unwrap_or("serial-probe"));
        let target = serial_workbench_host::node_runtime::current_node_target().unwrap();
        let mut manifest = node_package::manifest();
        manifest["id"] = json!(package_id);
        manifest["platformResources"] = json!([{
            "id":tool_id,
            "target":target,
            "path":resource,
            "kind":"tool",
            "version":"1.0.0"
        }]);
        if let Some(version) = policy.host_protocol {
            manifest["hostProtocolVersion"] = json!(version);
        }
        if policy.named_linux_image {
            manifest["platformResources"][0]["linuxLaunch"] = json!("namedImage");
        }
        manifest["permissions"]["externalTools"] = json!([tool_id]);
        let recipe_id = policy
            .recipe
            .then(|| id("example.tool-handoff.single-image"));
        if let Some(recipe_id) = &recipe_id {
            manifest["permissions"]["executionPurposes"] = json!(["firmware-flash"]);
            manifest["contributes"]["toolRecipes"] = json!([{
                "id": recipe_id,
                "toolId": tool_id,
                "sectorSize": 256,
                "addressLimit": 65536,
                "probeArguments": ["identify"],
                "probeOutputLine": "fixture version 1.0.0",
                "writeArguments": [
                    {"kind": "literal", "value": "program"},
                    {"kind": "serialPort"},
                    {"kind": "offsetHex"},
                    {"kind": "firmwareFile","prefix":"image=","suffix":""}
                ],
                "progress": {"kind": "percent", "prefix": "Programmed "},
                "verifiedOutputLine": "Fixture readback verified"
            }]);
            if let Some(byte) = policy.reject_first_byte {
                manifest["contributes"]["toolRecipes"][0]["rejectFirmwareFirstByte"] = json!(byte);
            }
            if let Some(alignment) = policy.firmware_padding_alignment {
                let recipe = manifest["contributes"]["toolRecipes"][0]
                    .as_object_mut()
                    .unwrap();
                recipe.insert("firmwarePaddingAlignment".into(), json!(alignment));
                recipe.remove("verifiedOutputLine");
                recipe.insert(
                    "verifiedOutputBytes".into(),
                    json!({
                        "prefix": "Fixture verified ",
                        "singularSuffix": " byte",
                        "pluralSuffix": " bytes"
                    }),
                );
            }
        }

        let mut files = node_package::payloads();
        files.insert(
            "manifest.json".into(),
            serde_json::to_vec(&manifest).unwrap(),
        );
        files.insert(
            "dist/main.mjs".into(),
            b"export function register() { return () => {}; }".to_vec(),
        );
        files.insert(resource.into(), executable);
        let archive = node_package::archive(&node_package::with_metadata(files, true));
        fs::write(directory.join("signed-serial-probe.zip"), &archive).unwrap();

        let source = id("test-source");
        let key_id = id("test-key");
        let public_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
        Self::install_signed(
            store, profile, directory, archive, source, key_id, public_key,
        )
    }

    pub(super) fn install_signed(
        store: &Store,
        profile: &Path,
        _directory: PathBuf,
        archive: Vec<u8>,
        source: Id,
        key_id: Id,
        public_key: [u8; 32],
    ) -> Self {
        let sources = NodePackageSources::new(store.clone());
        sources
            .approve_key(
                source.clone(),
                key_id.clone(),
                public_key,
                sources.snapshot().unwrap().revision,
            )
            .unwrap();
        let limits = NodePackageLimits::default();
        let cancel = AtomicBool::new(false);
        let verified = sources
            .verify(archive, &source, &key_id, &limits, &cancel)
            .unwrap();
        let installer = NodePackageInstaller::new(store.clone(), profile).unwrap();
        let installed = installer
            .install(
                verified,
                installer.snapshot().unwrap().revision,
                &limits,
                &cancel,
            )
            .unwrap();
        let manifest = installed.package.manifest;
        let package_id = manifest.id;
        let tool_id = manifest
            .platform_resources
            .into_iter()
            .find(|resource| resource.kind == NodePackageResourceKind::Tool)
            .unwrap()
            .id;
        let recipe_id = manifest
            .contributes
            .tool_recipes
            .into_iter()
            .next()
            .map(|recipe| {
                assert_eq!(recipe.tool_id, tool_id);
                recipe.id
            });
        let archive_sha256 = installed.package.archive_sha256;
        let trusted = installer
            .confirm_execution_trust(&package_id, installed.revision, &archive_sha256)
            .unwrap();
        // 通过正式安装器写入启用偏好。该验收只启动受监督的外部工具。
        let enabled = installer
            .set_enabled(&package_id, true, trusted.revision, &archive_sha256)
            .unwrap();
        Self {
            #[cfg(windows)]
            directory: _directory,
            #[cfg(windows)]
            profile: profile.to_path_buf(),
            package_id,
            tool_id,
            revision: enabled.revision,
            archive_sha256,
            recipe_id,
        }
    }

    #[cfg(windows)]
    pub(super) fn set_enabled(&mut self, store: &Store, enabled: bool) {
        let installer = NodePackageInstaller::new(store.clone(), &self.profile).unwrap();
        self.revision = installer
            .set_enabled(
                &self.package_id,
                enabled,
                self.revision,
                &self.archive_sha256,
            )
            .unwrap()
            .revision;
    }

    pub(super) fn params(
        &self,
        timeout_ms: u64,
        source_ref: Option<ObjectRef>,
    ) -> ToolHandoffParams {
        ToolHandoffParams {
            package_id: self.package_id.clone(),
            expected_install_revision: self.revision,
            archive_sha256: self.archive_sha256.clone(),
            tool_id: self.tool_id.clone(),
            timeout_ms: DurationMs::try_from(U64::from(timeout_ms)).unwrap(),
            esptool: None,
            recipe: self
                .recipe_id
                .clone()
                .zip(source_ref)
                .map(|(recipe_id, source_ref)| SerialToolRecipeParams {
                    recipe_id,
                    source_ref,
                    offset: 256,
                    confirmed_erase_start: 256,
                    confirmed_erase_end: 512,
                }),
        }
    }

    #[cfg(windows)]
    pub(super) fn device_lock(&self) -> PathBuf {
        self.directory.join("device.lock")
    }

    #[cfg(windows)]
    pub(super) fn tool_entered(&self) -> bool {
        self.directory.join("tool-entered").is_file()
    }

    #[cfg(windows)]
    pub(super) fn allow_tool_exit(&self) {
        fs::File::create(self.directory.join("tool-release")).unwrap();
    }

    /// 进程主动释放模拟设备的见证。Job 与真实进程退出以操作终态为准。
    #[cfg(windows)]
    pub(super) fn tool_exited(&self) -> bool {
        self.directory.join("tool-exited").is_file()
    }
}

#[cfg(windows)]
fn compile_probe(directory: &Path, locator: &str, report_staged_bytes: bool) -> Vec<u8> {
    let source = directory.join("tool_handoff_sim_probe.rs");
    let executable = directory.join("serial-probe.exe");
    fs::write(
        &source,
        include_bytes!("../../src/transmission/tool_handoff_sim_probe.rs"),
    )
    .unwrap();
    // 固定源码纳入该次 Host 测试编译。只有 rustc 子进程拿到夹具参数。
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let output = Command::new(compiler)
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args([
            "--edition",
            "2024",
            "--crate-name",
            "serial_probe",
            "-C",
            "debuginfo=0",
        ])
        .arg(&source)
        .arg("-o")
        .arg(&executable)
        .env("SWB_TOOL_HANDOFF_PROBE_DIRECTORY", directory)
        .env("SWB_TOOL_HANDOFF_PROBE_LOCATOR", locator)
        .env(
            "SWB_TOOL_HANDOFF_PROBE_REPORT_STAGED_BYTES",
            if report_staged_bytes { "1" } else { "0" },
        )
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "simulated tool probe compilation failed: {}",
        String::from_utf8_lossy(&output.stderr),
    );
    fs::read(executable).unwrap()
}
