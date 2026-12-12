use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

#[path = "../../tests/support/node_package.rs"]
mod node_package;

const BASE: &str = "https://plugins.example.invalid/market/";
const CATALOG: &str = "swb.market.test";
const PUBLISHED: &str = "2026-11-27T00:00:00.000Z";
const EXPIRES: &str = "2026-12-01T00:00:00.000Z";
const NOW: &str = "2026-11-29T00:00:00.000Z";

struct Fixture {
    _root: tempfile::TempDir,
    source: PathBuf,
    input: PathBuf,
    output: PathBuf,
    key: SigningKey,
    catalog: Value,
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("signed");
        let input = root.path().join("input");
        let output = root.path().join("output");
        for directory in [&source, &input, &output] {
            fs::create_dir(directory).unwrap();
        }
        let key = SigningKey::from_bytes(&[31; 32]);
        let public_key: String = key
            .verifying_key()
            .to_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        fs::write(
            source.join(CONFIG),
            serde_json::to_vec(&json!({
                "formatVersion":"1", "catalogId":CATALOG, "catalogPublicKey":public_key,
                "catalogUrl":format!("{BASE}{INDEX}"), "signatureUrl":format!("{BASE}{SIGNATURE}")
            }))
            .unwrap(),
        )
        .unwrap();

        let plugin_key = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
        let releases = [("1.1.0", "0.4", "node-26.13.0"), ("1.0.0", "0.1", "node-24.0.0")]
            .into_iter().map(|(version, protocol, runtime)| {
                let mut manifest = node_package::manifest();
                manifest["version"] = json!(version);
                manifest["hostProtocolVersion"] = json!(protocol);
                manifest["runtimeRef"] = json!(runtime);
                let mut files = node_package::payloads();
                if protocol == "0.4" {
                    let tool = "bin/fixture-tool";
                    manifest["platformResources"] = json!([{
                        "id": "fixture-tool",
                        "target": "x86_64-unknown-linux-gnu",
                        "path": tool,
                        "kind": "tool",
                        "version": "1.0.0",
                        "linuxLaunch": "namedImage"
                    }]);
                    manifest["permissions"]["executionPurposes"] = json!(["firmware-flash"]);
                    manifest["permissions"]["externalTools"] = json!(["fixture-tool"]);
                    manifest["contributes"]["toolRecipes"] = json!([{
                        "id": "example.terminal.flash",
                        "toolId": "fixture-tool",
                        "sectorSize": 256,
                        "addressLimit": 65536,
                        "firmwarePaddingAlignment": 128,
                        "probeArguments": ["version"],
                        "probeOutputLine": "Fixture tool 1.0.0",
                        "writeArguments": [{"kind": "serialPort"}, {"kind": "firmwareFileName"}],
                        "progress": {"kind": "percent", "prefix": "Progress "},
                        "verifiedOutputLine": "Fixture verified"
                    }]);
                    files.insert(tool.into(), b"marketplace tool archive fixture".to_vec());
                }
                files.insert("manifest.json".into(), serde_json::to_vec(&manifest).unwrap());
                let archive = node_package::archive(&node_package::with_metadata(files, true));
                let sha256 = digest(&archive);
                fs::write(input.join(format!("{sha256}.zip")), &archive).unwrap();
                json!({
                    "version":version,"hostProtocolVersion":protocol,"runtimeRef":runtime,
                    "publishedAt":PUBLISHED,
                    "archive":{"url":format!("{BASE}packages/{sha256}.zip"),"bytes":archive.len(),"sha256":sha256},
                    "sourceApproval":{"source":"test-source","keyId":"test-key","publicKey":plugin_key,"publicKeySha256":digest(&plugin_key)}
                })
            }).collect::<Vec<_>>();
        let catalog = json!({
            "schemaVersion":1,"catalogId":CATALOG,"sequence":"2","publishedAt":PUBLISHED,"expiresAt":EXPIRES,
            "packages":[{"id":"example.terminal","name":"Market Terminal","description":"Terminal test",
                        "license":"MIT","tags":["terminal"],"releases":releases}]
        });
        Self {
            _root: root,
            source,
            input,
            output,
            key,
            catalog,
        }
    }

    fn publish(&self) {
        self.write_catalog(&self.source, &self.catalog);
    }

    fn write_catalog(&self, directory: &Path, catalog: &Value) {
        let data = [
            b"\xef\xbb\xbf".as_slice(),
            &serde_json::to_vec(catalog).unwrap(),
        ]
        .concat();
        let signed = self
            .key
            .sign(&[b"serial-workbench-market-catalog-v1\n".as_slice(), &data].concat());
        fs::write(directory.join(INDEX), data).unwrap();
        fs::write(
            directory.join(SIGNATURE),
            STANDARD.encode(signed.to_bytes()) + "\n",
        )
        .unwrap();
    }

    fn run(&self, previous: Option<&Path>) -> Result<PreparedRelease> {
        prepare(
            &self.source,
            &self.input,
            &self.output,
            previous,
            NOW.parse().unwrap(),
        )
    }

    fn refuses(&self, previous: Option<&Path>) -> String {
        let result = self
            .run(previous)
            .err()
            .expect("candidate should be refused");
        assert_eq!(fs::read_dir(&self.output).unwrap().count(), 0);
        result.to_string()
    }
}

#[test]
fn stages_exact_signed_index_and_every_archive_including_an_older_runtime() {
    let fixture = Fixture::new();
    fixture.publish();
    let release = fixture.run(None).unwrap();
    assert_eq!(release.receipt.sequence, 2.into());
    assert_eq!(
        release
            .receipt
            .archives
            .iter()
            .map(|archive| archive.version.as_str())
            .collect::<Vec<_>>(),
        ["1.1.0", "1.0.0"]
    );
    assert_eq!(
        release.receipt.catalog_sha256.as_str(),
        digest(&fs::read(fixture.source.join(INDEX)).unwrap())
    );
    for file in [INDEX, SIGNATURE] {
        assert_eq!(
            fs::read(release.directory.join("public").join(file)).unwrap(),
            fs::read(fixture.source.join(file)).unwrap()
        );
    }
    for archive in release.receipt.archives {
        let file = fs::read(release.directory.join("public").join(&archive.path)).unwrap();
        assert_eq!(
            file,
            fs::read(fixture.input.join(format!("{}.zip", archive.sha256))).unwrap()
        );
        assert_eq!(digest(&file), archive.sha256.as_str());
    }
    assert_eq!(
        fs::read(release.directory.join(CONFIG)).unwrap(),
        fs::read(fixture.source.join(CONFIG)).unwrap()
    );
    assert!(release.directory.join("receipt.json").is_file());
    assert!(!fixture.source.join("host-v0").exists());
    assert!(!release.directory.join("host-v0").exists());
}

#[test]
fn checks_original_catalog_signature() {
    let fixture = Fixture::new();
    fixture.publish();
    let mut data = fs::read(fixture.source.join(INDEX)).unwrap();
    data.push(b'\n');
    fs::write(fixture.source.join(INDEX), data).unwrap();
    assert!(fixture.refuses(None).contains("INTEGRITY_FAILED"));
}

#[test]
fn rejects_a_catalog_url_that_does_not_match_the_staged_archive() {
    let mut fixture = Fixture::new();
    fixture.catalog["packages"][0]["releases"][0]["archive"]["url"] =
        json!(format!("{BASE}moving.zip"));
    fixture.publish();
    assert!(fixture.refuses(None).contains("Archive URL"));
}

#[test]
fn checks_zip_identity_and_manifest_against_every_signed_entry() {
    let mut fixture = Fixture::new();
    fixture.catalog["packages"][0]["releases"][1]["version"] = json!("1.0.1");
    fixture.publish();
    assert!(
        fixture
            .refuses(None)
            .contains("Signed archive differs from catalog")
    );
}

#[test]
fn refuses_a_signed_dual_target_dfu_release_with_a_wrong_tool_version() {
    let mut fixture = Fixture::new();
    let package = &mut fixture.catalog["packages"][0];
    let mut manifest = node_package::manifest();
    manifest["id"] = package["id"].clone();
    let row = &mut package["releases"][1];
    for field in ["version", "runtimeRef", "hostProtocolVersion"] {
        manifest[field] = row[field].clone();
    }
    let windows_tool = "bin/dfu-util.exe";
    let linux_tool = "bin/dfu-util";
    manifest["platformResources"] = json!([
        {"id":"dfu-util","target":"x86_64-pc-windows-msvc","path":windows_tool,"kind":"tool","version":"0.11"},
        {"id":"dfu-util","target":"x86_64-unknown-linux-gnu","path":linux_tool,"kind":"tool","version":"0.10"}
    ]);
    manifest["permissions"]["externalTools"] = json!(["dfu-util"]);
    manifest["permissions"]["executionPurposes"] = json!(["firmware-flash"]);
    manifest["contributes"]["usbDfuProbes"] = json!([{
        "id":"example.terminal.dfu", "toolId":"dfu-util", "vendorId":1155, "productId":57105
    }]);
    let mut files = node_package::payloads();
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec(&manifest).unwrap(),
    );
    files.insert(windows_tool.into(), b"Windows DFU fixture".to_vec());
    files.insert(linux_tool.into(), b"Linux DFU fixture".to_vec());
    let archive = node_package::archive(&node_package::with_metadata(files, true));
    let sha256 = digest(&archive);
    row["archive"] = json!({
        "url": format!("{BASE}packages/{sha256}.zip"), "bytes": archive.len(), "sha256": sha256
    });
    let release: MarketRelease = serde_json::from_value(row.clone()).unwrap();
    let approval = &release.source_approval;
    // The signed bytes remain readable by the same verifier used for previously installed packages.
    let checked = verify_node_package(
        archive.clone(),
        NodePackageSource::Trusted {
            source: &approval.source,
            key_id: &approval.key_id,
            public_key: &approval.public_key,
        },
        &NodePackageLimits::default(),
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(checked.archive_sha256(), &release.archive.sha256);
    let archive_path = fixture.input.join(format!("{sha256}.zip"));
    fs::write(&archive_path, &archive).unwrap();
    fixture.publish();
    let index = fs::read(fixture.source.join(INDEX)).unwrap();
    let signature = fs::read(fixture.source.join(SIGNATURE)).unwrap();

    // The preceding valid release has already been copied into the temporary candidate.
    let error = fixture.refuses(None);
    assert!(
        error.contains("INVALID_ARGUMENT") && error.contains("USB DFU"),
        "{error}"
    );
    assert_eq!(fs::read(archive_path).unwrap(), archive);
    assert_eq!(fs::read(fixture.source.join(INDEX)).unwrap(), index);
    assert_eq!(fs::read(fixture.source.join(SIGNATURE)).unwrap(), signature);
}

#[test]
fn rejects_valid_market_metadata_with_a_different_package_signing_key() {
    let mut fixture = Fixture::new();
    let other = SigningKey::from_bytes(&[8; 32]).verifying_key().to_bytes();
    let approval = &mut fixture.catalog["packages"][0]["releases"][1]["sourceApproval"];
    approval["publicKey"] = json!(other);
    approval["publicKeySha256"] = json!(digest(&other));
    fixture.publish();
    assert!(fixture.refuses(None).contains("PERMISSION_DENIED"));
}

#[test]
fn checks_the_archive_digest_even_for_an_otherwise_valid_signed_zip() {
    let mut fixture = Fixture::new();
    let row = &mut fixture.catalog["packages"][0]["releases"][1]["archive"];
    let actual = row["sha256"].as_str().unwrap();
    let claimed = "a".repeat(64);
    fs::copy(
        fixture.input.join(format!("{actual}.zip")),
        fixture.input.join(format!("{claimed}.zip")),
    )
    .unwrap();
    row["sha256"] = json!(claimed);
    row["url"] = json!(format!("{BASE}packages/{claimed}.zip"));
    fixture.publish();
    assert!(
        fixture
            .refuses(None)
            .contains("Signed archive differs from catalog")
    );
}

#[test]
fn failure_to_read_the_last_zip_preserves_input_and_removes_incomplete_output() {
    let fixture = Fixture::new();
    fixture.publish();
    let relative = fixture.catalog["packages"][0]["releases"][1]["archive"]["sha256"]
        .as_str()
        .unwrap();
    let moved = fixture.input.join(format!("{relative}.zip"));
    let retained = moved.with_extension("saved");
    fs::rename(&moved, &retained).unwrap();
    let bytes = fs::read(&retained).unwrap();
    fixture.refuses(None);
    assert_eq!(fs::read(retained).unwrap(), bytes);
    assert!(fixture.source.join(SIGNATURE).exists());
}

#[test]
fn validates_the_predecessor_checkpoint_even_after_it_expires() {
    let mut fixture = Fixture::new();
    let previous = fixture._root.path().join("previous-public");
    fs::create_dir(&previous).unwrap();
    let mut old = fixture.catalog.clone();
    old["sequence"] = json!("4");
    old["expiresAt"] = json!("2026-11-28T00:00:00.000Z");
    fixture.write_catalog(&previous, &old);
    fixture.publish();
    assert!(
        fixture
            .refuses(Some(&previous))
            .contains("INTEGRITY_FAILED")
    );

    fixture.catalog["sequence"] = json!("4");
    fixture.publish();
    assert!(
        fixture
            .refuses(Some(&previous))
            .contains("INTEGRITY_FAILED")
    );

    fixture.catalog["sequence"] = json!("5");
    fixture.publish();
    assert_eq!(
        fixture.run(Some(&previous)).unwrap().receipt.sequence,
        5.into()
    );
}
