import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { prepareKit, prepareRun } from "./windows-offline-kit.mjs";

const packages = [
  "terminal",
  "chart",
  "automation",
  "mdf4",
  "theme",
  "ble-simulator",
];
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const sha = (data) => createHash("sha256").update(data).digest("hex");

function fixture(t, overrides = {}) {
  const base = mkdtempSync(join(tmpdir(), "swb-kit-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const output = join(base, "build");
  const root = join(base, "安装 目录");
  const installer = join(base, "setup.exe");
  const testBin = join(base, "tests.exe");
  const tests = Array.from({ length: 8 }, (_, i) => `native_test_${i}`);
  const node = join(
    root,
    "runtime/node/26.13.0/x86_64-pc-windows-msvc/bin/node.exe",
  );
  mkdirSync(dirname(node), { recursive: true });
  for (const file of [installer, testBin, node]) writeFileSync(file, file);
  for (const suffix of ["", "-host", "-cli", "-mcp"]) {
    writeFileSync(
      join(root, `serial-workbench${suffix}.exe`),
      "desktop" + suffix,
    );
  }
  for (const name of packages) {
    const directory = join(output, `reference-${name}`);
    mkdirSync(directory, { recursive: true });
    const archive = join(directory, `reference-${name}.zip`);
    writeFileSync(archive, name);
    writeFileSync(
      join(directory, `signed-${name}.json`),
      JSON.stringify({
        archive,
        archiveSha256: sha(name),
        sourceApproval: { name },
      }),
    );
  }
  const files = ["LICENSE", "browser-workbench/NOTICE"].map((path) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, path);
    return {
      path,
      expectedSha256: sha(path),
      actualSha256: sha(path),
      issue: null,
    };
  });
  writeFileSync(
    join(output, "desktop-notices.json"),
    JSON.stringify({
      source: "a".repeat(40),
      target: "x86_64-pc-windows-msvc",
      layout: "nsis-staged",
      installerSha256: sha(readFileSync(installer)),
      files,
      ...overrides,
    }),
  );
  const digest = prepareKit({
    stagedFiles: files,
    output,
    testBin,
    root,
    installer,
    source: "a".repeat(40),
    tests,
  });
  const kit = join(base, "离线 复验");
  renameSync(join(output, "kit"), kit);
  renameSync(output, join(base, "original"));
  const result = join(base, "results");
  return { options: { kit, root, installer, digest, result }, tests, node };
}

test("relocate all six receipts without changing signed inputs or requiring the build tree", (t) => {
  const { options, tests } = fixture(t);
  const { kit, root, digest } = options;
  assert.equal(digest, sha(readFileSync(join(kit, "manifest.json"))));
  const run = prepareRun(options);
  assert.deepEqual(run.tests, tests);
  assert.deepEqual(read(join(options.result, "verified-notices.json")), {
    source: "a".repeat(40),
    installerSha256: sha(readFileSync(options.installer)),
    manifestSha256: digest,
    files: ["LICENSE", "browser-workbench/NOTICE"].map((path) => ({
      path,
      expectedSha256: sha(path),
      actualSha256: sha(path),
    })),
  });
  assert.equal(run.executable, join(kit, "references.exe"));
  assert.equal(
    run.env.SWB_TEST_TERMINAL_HOST_BIN,
    join(root, "serial-workbench-host.exe"),
  );
  for (const name of packages) {
    const id = name === "ble-simulator" ? "BLE" : name.toUpperCase();
    const receipt = read(run.env[`SWB_TEST_SIGNED_${id}_RECEIPT`]);
    const dir = join(kit, `reference-${name}`);
    const original = read(join(dir, `signed-${name}.json`));
    assert.notEqual(original.archive, receipt.archive);
    assert.deepEqual(receipt, {
      ...original,
      archive: join(dir, `reference-${name}.zip`),
    });
    assert.equal(sha(readFileSync(receipt.archive)), receipt.archiveSha256);
    assert.deepEqual(receipt.sourceApproval, { name });
  }
});

test("reject staging evidence from another build or without files", (t) => {
  assert.throws(
    () => fixture(t, { source: "b".repeat(40) }),
    /notice candidate/,
  );
  assert.throws(
    () => fixture(t, { installerSha256: "c".repeat(64) }),
    /notice installer/,
  );
  assert.throws(
    () => fixture(t, { files: [] }),
    /incomplete or changed notice inventory/,
  );
});

test("missing workbench notice prevents starting the offline suite", (t) => {
  const { options } = fixture(t);
  renameSync(
    join(options.root, "browser-workbench/NOTICE"),
    join(options.root, "moved"),
  );
  assert.throws(() => prepareRun(options), /ENOENT.*NOTICE/);
});

test("reject a different candidate or changed kit before running any tests", (t) => {
  const { options, node } = fixture(t);
  const { root, installer, kit } = options;
  assert.throws(() => prepareRun({ ...options, digest: "0".repeat(64) }));
  for (const path of [
    installer,
    node,
    join(root, "serial-workbench-mcp.exe"),
    join(root, "LICENSE"),
    join(root, "browser-workbench/NOTICE"),
    join(kit, "references.exe"),
    join(kit, "run.mjs"),
    join(kit, "reference-theme/signed-theme.json"),
    join(kit, "reference-chart/reference-chart.zip"),
  ]) {
    const original = readFileSync(path);
    writeFileSync(path, "changed");
    assert.throws(() => prepareRun(options), undefined, path);
    writeFileSync(path, original);
  }
  assert.doesNotThrow(() => prepareRun(options));
});
