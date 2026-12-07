import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const stager = "stage_market_release";

export function prepareSendPreprocessFixture(output, { withStager }) {
  return signMarketFixture(output, {
    withStager,
    signer: "sign_reference_send_preprocess",
    entry: "reference-send-preprocess/main.ts",
    archiveName: "reference-send-preprocess.zip",
  });
}

export function prepareProtocolLearningFixture(output) {
  return signMarketFixture(output, {
    signer: "sign_market_protocol_learning",
    entry: "reference-protocol-learning/market.ts",
    archiveName: "protocol-learning-market.zip",
  });
}

export function prepareDeviceFilesFixture(output) {
  return signMarketFixture(output, {
    signer: "sign_reference_device_files",
    entry: "reference-device-files/main.ts",
    archiveName: "reference-device-files.zip",
  });
}

export function prepareCalibrationFixture(output) {
  return signMarketFixture(output, {
    signer: "sign_market_calibration",
    entry: "reference-calibration/main.ts",
    archiveName: "calibration-market.zip",
  });
}

export function prepareSqliteLogFixture(output) {
  return signMarketFixture(output, {
    signer: "sign_market_sqlite_log",
    entry: "reference-sqlite-log/main.ts",
    archiveName: "sqlite-log-market.zip",
  });
}

async function signMarketFixture(
  output,
  { signer, entry, archiveName, withStager },
) {
  const bundle = join(output, "main.mjs");
  const archive = join(output, archiveName);
  const seed = join(output, "test-signing.seed");
  const examples = join(root, "src-tauri", "target", "debug", "examples");
  const suffix = process.platform === "win32" ? ".exe" : "";
  const cargo = [
    "build",
    "--locked",
    "-p",
    "serial-workbench-host",
    "--example",
    signer,
  ];
  if (withStager) cargo.push("--example", stager);

  await build({
    absWorkingDir: root,
    entryPoints: [`packages/plugin-sdk/examples/${entry}`],
    outfile: bundle,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
  });
  execFileSync("cargo", cargo, { cwd: root, stdio: "inherit" });

  // The HTTPS test catalog trusts this deterministic fixture identity.
  writeFileSync(seed, Buffer.alloc(32, 7), { flag: "wx", mode: 0o600 });
  let signed;
  try {
    signed = execFileSync(
      join(examples, `${signer}${suffix}`),
      [bundle, seed, archive, "test-source", "test-key"],
      { cwd: root, encoding: "utf8" },
    );
  } finally {
    unlinkSync(seed);
  }
  const archiveSha256 = createHash("sha256")
    .update(readFileSync(archive))
    .digest("hex");
  assert.equal(JSON.parse(signed).archiveSha256, archiveSha256);
  writeFileSync(join(output, "signed-reference.json"), signed);
  return {
    archive,
    archiveSha256,
    stageTool: withStager ? join(examples, `${stager}${suffix}`) : undefined,
  };
}
