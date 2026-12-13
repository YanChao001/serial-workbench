import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { removeProjectPath } from "../scripts/fs-utils.mjs";
import { prepareFirmwareFixtures } from "./firmware-fixture.mjs";

const root = resolve(import.meta.dirname, "..");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function fixture(t) {
  const parent = join(root, ".cache/script-tests");
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "firmware-inputs-"));
  t.after(() => {
    if (t.passed) removeProjectPath(root, relative(root, directory));
  });
  const workspace = join(directory, "workspace");
  const artifacts = join(directory, "artifacts");
  mkdirSync(workspace);
  mkdirSync(artifacts);
  const env = {};
  // 仅验证夹具对公开收据和原件的绑定。包签名由 Host 在原生场景中校验。
  for (const name of ["avrdude", "bossac", "esptool"]) {
    const archive = join(directory, name + ".zip");
    const receipt = join(directory, name + ".json");
    const key = createHash("sha256").update(name).digest();
    const prefix = "SWB_SIGNED_" + name.toUpperCase();
    writeFileSync(archive, name);
    writeFileSync(
      receipt,
      JSON.stringify({
        archive,
        archiveSha256: digest(name),
        sourceApproval: {
          source: "acceptance-" + name,
          keyId: "test-key",
          publicKey: [...key],
          publicKeySha256: digest(key),
        },
      }),
    );
    env[prefix + "_ARCHIVE"] = archive;
    env[prefix + "_RECEIPT"] = receipt;
  }
  env.SWB_ESP32_QEMU_STUB = join(directory, "stub");
  writeFileSync(env.SWB_ESP32_QEMU_STUB, "", { mode: 0o700 });
  const prepare = (target, paths = env) =>
    prepareFirmwareFixtures(
      root,
      workspace,
      artifacts,
      {
        target,
        referenceTools: [{ name: "macos_firmware_peer" }],
      },
      paths,
    ).inputs;
  return { env, prepare, workspace, artifacts };
}

for (const target of ["aarch64-apple-darwin", "x86_64-apple-darwin"]) {
  test(`macOS firmware inputs bind the ESP32 image and the signed macOS package on ${target}`, (t) => {
    const { prepare, workspace, artifacts } = fixture(t);
    const inputs = prepare(target);
    assert.deepEqual(Object.keys(inputs), ["avrdude", "bossac", "esptool"]);
    const { esptool } = inputs;
    assert.equal(esptool.packageId, "swb.reference.esptool.macos");
    assert.equal(esptool.name, "Espressif Firmware Flash");
    assert.equal(esptool.version, "0.1.0");
    assert.equal(esptool.toolVersion, "5.7.0");
    assert.equal(esptool.approval.source, "acceptance-esptool");
    assert.equal(esptool.archive, join(workspace, "reference-esptool.zip"));
    assert.equal(esptool.archiveSha256, digest("esptool"));
    assert.equal(readFileSync(esptool.archive, "utf8"), "esptool");
    assert.equal(esptool.eraseStart, 0x10000);
    assert.equal(esptool.eraseEnd, 0x12000);
    assert.equal(esptool.pageSize, 4096);
    const image = Buffer.from(Array.from({ length: 4099 }, (_, i) => i % 251));
    assert.equal(esptool.input, join(workspace, "firmware-esptool.bin"));
    assert.deepEqual(readFileSync(esptool.input), image);
    assert.deepEqual(
      readFileSync(join(artifacts, "firmware-esptool.bin")),
      image,
    );
    assert.equal(esptool.inputSha256, digest(image));
  });
}

test("macOS firmware inputs reject partial ESP32 setup and preserve the original six cases without it", (t) => {
  const { prepare, env } = fixture(t);
  const target = "aarch64-apple-darwin";
  const setup = [
    "SWB_ESP32_QEMU_STUB",
    "SWB_SIGNED_ESPTOOL_ARCHIVE",
    "SWB_SIGNED_ESPTOOL_RECEIPT",
  ];
  for (const key of setup) {
    assert.throws(
      () => prepare(target, { ...env, [key]: undefined }),
      /SWB_ESP32_QEMU_STUB/,
    );
  }
  for (const key of setup) delete env[key];
  const inputs = prepare(target);
  assert.deepEqual(Object.keys(inputs), ["avrdude", "bossac"]);
  assert.equal(readFileSync(inputs.avrdude.input).length, 256);
  assert.equal(readFileSync(inputs.bossac.input).length, 377);
});

test("macOS firmware inputs cannot substitute another tool's archive for esptool", (t) => {
  const { prepare, env } = fixture(t);
  env.SWB_SIGNED_ESPTOOL_ARCHIVE = env.SWB_SIGNED_BOSSAC_ARCHIVE;
  assert.throws(
    () => prepare("x86_64-apple-darwin"),
    /esptool archive differs/,
  );
});

test("macOS firmware inputs reject a modified ESP32 package before launching the peer", (t) => {
  const { prepare, env } = fixture(t);
  writeFileSync(env.SWB_SIGNED_ESPTOOL_ARCHIVE, "changed");
  assert.throws(
    () => prepare("aarch64-apple-darwin"),
    /esptool archive does not match/,
  );
});
