// 可随测试机搬运。只依赖安装版 Node 和与候选同源的验收材料。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { builtWorkbench, verifyWorkbench } from "./installed-workbench.mjs";

const references = [
  "terminal",
  "chart",
  "automation",
  "mdf4",
  "theme",
  "ble-simulator",
];
const programs = {
  TERMINAL_HOST: "serial-workbench-host.exe",
  CLI: "serial-workbench-cli.exe",
  MCP: "serial-workbench-mcp.exe",
};
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
function components(root, nodePath) {
  return Object.fromEntries(
    [...Object.values(programs), "serial-workbench.exe", nodePath].map(
      (name) => [name, sha(join(root, name))],
    ),
  );
}
function paths(name) {
  const dir = "reference-" + name;
  return {
    dir,
    receipt: dir + "/signed-" + name + ".json",
    archive: dir + "/" + dir + ".zip",
  };
}
// 提取阶段由 PowerShell 校验发布者，暂存阶段独立核对输入安装包及构建来源。
export function verifyWebviewReceipt(
  receipt,
  { source, target, installerSha256 },
) {
  assert.match(source, /^[0-9a-f]{40}$/);
  assert.equal(receipt.source, source);
  assert.equal(receipt.target, target);
  assert.match(installerSha256, /^[0-9a-f]{64}$/);
  assert.equal(receipt.installerSha256.toLowerCase(), installerSha256);
  assert.deepEqual(receipt.webviewInstallMode, {
    type: "offlineInstaller",
    silent: true,
  });
  assert.equal(receipt.file, "MicrosoftEdgeWebView2RuntimeInstaller.exe");
  assert.match(receipt.version, /\S/);
  assert.ok(Number.isSafeInteger(receipt.sizeBytes) && receipt.sizeBytes > 0);
  assert.match(receipt.sha256, /^[0-9a-f]{64}$/i);
  return {
    webviewInstallerVersion: receipt.version,
    webviewInstallerSha256: receipt.sha256.toLowerCase(),
  };
}

export function prepareKit({
  output,
  stagedFiles,
  dist,
  testBin,
  root,
  installer,
  source,
  tests,
  nodePath = "runtime/node/26.13.0/x86_64-pc-windows-msvc/bin/node.exe",
}) {
  assert.match(source, /^[0-9a-f]{40}$/);
  assert.equal(tests.length, 8);
  assert.equal(new Set(tests).size, 8);
  for (const test of tests) assert.match(test, /^native_[a-z0-9_]+$/);
  const installerSha256 = sha(installer);
  const receipt = json(join(output, "desktop-notices.json"));
  assert.equal(receipt.source, source, "notice candidate");
  assert.equal(receipt.target, "x86_64-pc-windows-msvc");
  assert.equal(receipt.layout, "nsis-staged");
  assert.equal(receipt.installerSha256, installerSha256, "notice installer");
  assert.deepEqual(
    receipt.files,
    stagedFiles,
    "incomplete or changed notice inventory",
  );
  const notices = stagedFiles.map(
    ({ path, expectedSha256, actualSha256, issue }) => {
      assert.equal(issue, null, path);
      assert.match(expectedSha256, /^[0-9a-f]{64}$/);
      assert.equal(actualSha256, expectedSha256, path);
      return { path, expectedSha256 };
    },
  );
  assert.ok(notices.length, "missing notice inventory");
  assert.equal(
    new Set(notices.map((item) => item.path)).size,
    notices.length,
    "duplicate notice",
  );
  const workbench = builtWorkbench(dist);
  assert.deepEqual(
    receipt.workbench,
    workbench,
    "workbench inventory differs from build",
  );
  verifyWorkbench(root, workbench);
  const kit = join(output, "kit");
  mkdirSync(kit);
  const files = {};
  function add(from, name) {
    const target = join(kit, name);
    copyFileSync(from, target);
    files[name] = sha(target);
  }
  add(join(output, "webview2.json"), "webview2.json");
  const webview = verifyWebviewReceipt(json(join(kit, "webview2.json")), {
    source,
    target: receipt.target,
    installerSha256,
  });
  add(import.meta.filename, "run.mjs");
  add(
    join(import.meta.dirname, "installed-workbench.mjs"),
    "installed-workbench.mjs",
  );
  add(testBin, "references.exe");
  for (const name of references) {
    const { dir, receipt, archive } = paths(name);
    mkdirSync(join(kit, dir));
    add(join(output, receipt), receipt);
    add(join(output, archive), archive);
    assert.equal(
      json(join(kit, receipt)).archiveSha256,
      files[archive],
      archive,
    );
  }
  const manifest = join(kit, "manifest.json");
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        source,
        installerSha256,
        ...webview,
        notices,
        workbench,
        nodePath,
        components: components(root, nodePath),
        files,
        tests,
      },
      null,
      2,
    ),
  );
  return sha(manifest);
}

export function prepareRun({ kit, root, installer, digest, result }) {
  const manifest = join(kit, "manifest.json");
  assert.equal(sha(manifest), digest, "manifest.json");
  const record = json(manifest);
  assert.equal(sha(installer), record.installerSha256, "installer");
  assert.deepEqual(components(root, record.nodePath), record.components);
  for (const [name, hash] of Object.entries(record.files))
    assert.equal(sha(join(kit, name)), hash, name);
  // Read the destination again. The staging receipt alone cannot verify an installation.
  const files = record.notices.map(({ path, expectedSha256 }) => {
    const actualSha256 = sha(join(root, path));
    assert.equal(actualSha256, expectedSha256, path);
    return { path, expectedSha256, actualSha256 };
  });
  const workbench = verifyWorkbench(root, record.workbench);
  mkdirSync(result);
  const identity = {
    source: record.source,
    installerSha256: record.installerSha256,
    manifestSha256: digest,
  };
  for (const [name, rows] of [
    ["notices", files],
    ["workbench", workbench],
  ]) {
    writeFileSync(
      join(result, "verified-" + name + ".json"),
      JSON.stringify({ ...identity, files: rows }, null, 2),
    );
  }
  const env = {
    SWB_NODE_RUNTIME_TEST_ROOT: resolve(root),
    SWB_TEST_MDF4_RESULT: resolve(result, "native-roundtrip.mf4"),
  };
  for (const [key, name] of Object.entries(programs))
    env["SWB_TEST_" + key + "_BIN"] = resolve(root, name);
  for (const name of references) {
    const { receipt, archive } = paths(name);
    const key = name === "ble-simulator" ? "BLE" : name.toUpperCase();
    const copy = resolve(result, "signed-" + name + ".json");
    writeFileSync(
      copy,
      JSON.stringify({
        ...json(join(kit, receipt)),
        archive: resolve(kit, archive),
      }),
    );
    env["SWB_TEST_SIGNED_" + key + "_RECEIPT"] = copy;
  }
  return {
    env,
    record,
    tests: record.tests,
    executable: resolve(kit, "references.exe"),
  };
}

// 安装环境由外部验收记录。此收据只证明指定候选的参考测试与落盘结果。
export function verifyReferences({ record, log, result, digest }) {
  const names = Array.from(
    log.matchAll(/^test (\S+) \.\.\. /gm),
    (match) => match[1],
  );
  assert.deepEqual(
    names.map((name) => name.split("::").at(-1)).sort(),
    record.tests.toSorted(),
  );
  const summaries = log.match(/^test result: .*$/gm) ?? [];
  assert.equal(summaries.length, 1, "expected one reference suite");
  assert.match(
    summaries[0],
    /^test result: ok\. 8 passed; 0 failed; 0 ignored; 0 measured;/,
  );
  const archive = (name) => record.files[paths(name).archive];
  assert.ok(
    log.includes(
      `theme_installed archive=${archive("theme")} configuration=true disabled=true stale_denied=true restored=true`,
    ),
    "theme restore",
  );
  assert.ok(
    log.includes(
      `ble_installed archive=${archive("ble-simulator")} payload=20 echoed=41 closed=true disabled=true withdrawn=true`,
    ),
    "BLE loopback",
  );
  const framing = log.match(
    /framing_installed archive=([0-9a-f]{64}) generation=\d+ frames=2 rx_bytes=11 stale_rejected=true restored_frames=3 restored_rx_bytes=16\b/,
  );
  assert.ok(framing, "framing recovery");
  const file = readFileSync(join(result, "native-roundtrip.mf4"));
  assert.ok(file.length, "empty MDF4 file");
  const mdf4 = {
    bytes: file.length,
    sha256: createHash("sha256").update(file).digest("hex"),
  };
  assert.ok(
    log
      .split(/\r?\n/)
      .some(
        (line) =>
          line.includes(`reference_mdf4 package=${archive("mdf4")} `) &&
          line.endsWith(` bytes=${mdf4.bytes} sha256=${mdf4.sha256}`),
      ),
    "MDF4 receipt",
  );
  writeFileSync(
    join(result, "verified-references.json"),
    JSON.stringify(
      {
        source: record.source,
        installerSha256: record.installerSha256,
        manifestSha256: digest,
        webviewInstallerVersion: record.webviewInstallerVersion,
        webviewInstallerSha256: record.webviewInstallerSha256,
        tests: names,
        framingArchiveSha256: framing[1],
        mdf4,
      },
      null,
      2,
    ),
  );
}

if (import.meta.main) {
  const [mode, root, installer, folder, arg, ...tests] = process.argv.slice(2);
  if (mode === "prepare") {
    // Only the build machine has the source inventory. The relocated runner is standalone.
    const { buildNotices, desktopNotices } =
      await import("./license-inventory.mjs");
    const digest = prepareKit({
      dist: resolve(import.meta.dirname, "../dist"),
      stagedFiles: desktopNotices(
        root,
        buildNotices(resolve(import.meta.dirname, "..")),
      ),
      root,
      installer,
      output: folder,
      testBin: arg,
      source: process.env.GITHUB_SHA,
      tests,
      nodePath: process.env.SWB_TEST_NODE_PATH,
    });
    console.log(digest);
  } else {
    assert.equal(mode, "run");
    const {
      env,
      executable,
      tests: cases,
      record,
    } = prepareRun({
      kit: import.meta.dirname,
      root,
      installer,
      result: folder,
      digest: arg,
    });
    const options = {
      cwd: folder,
      env: { ...process.env, ...env },
      windowsHide: true,
    };
    const list = spawnSync(executable, ["--list", "--ignored", ...cases], {
      ...options,
      encoding: "utf8",
    });
    if (list.error) throw list.error;
    assert.equal(list.status, 0);
    const names = list.stdout
      .split(/\r?\n/)
      .filter((line) => line.endsWith(": test"))
      .map((line) => line.slice(0, -6));
    assert.deepEqual(
      names.map((name) => name.split("::").at(-1)).sort(),
      cases.toSorted(),
    );
    const child = spawnSync(
      executable,
      ["--ignored", "--exact", "--test-threads=1", "--nocapture", ...names],
      {
        ...options,
        encoding: "utf8",
      },
    );
    process.stdout.write(child.stdout ?? "");
    process.stderr.write(child.stderr ?? "");
    if (child.error) throw child.error;
    assert.equal(child.status, 0, "Windows reference tests failed");
    verifyReferences({
      record,
      result: folder,
      digest: arg,
      log: child.stdout + "\n" + child.stderr,
    });
  }
}
