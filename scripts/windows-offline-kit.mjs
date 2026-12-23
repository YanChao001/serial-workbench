// 构建机复核同一候选的暂存目录。搬运后的入口只依赖随包 Node 和 kit 内的文件。
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileSha256 as sha } from "./artifact-lib.mjs";
import { verifyInstalledPrograms } from "./installed-pairing.mjs";
import { references } from "./installed-references.mjs";
import { builtWorkbench, verifyWorkbench } from "./installed-workbench.mjs";
import { paths } from "./windows-offline-run.mjs";

const json = (file) => JSON.parse(readFileSync(file, "utf8"));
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
  nodePath,
  nodeSha256,
  desktopSha256,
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
  const { components, componentsSha256 } = verifyInstalledPrograms(
    root,
    output,
    receipt,
  );
  assert.equal(sha(join(root, nodePath)), nodeSha256, "runtime digest");
  assert.equal(
    sha(join(root, "serial-workbench.exe")),
    desktopSha256,
    "desktop digest",
  );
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
  add(join(output, "components.json"), "components.json");
  assert.equal(
    files["components.json"],
    componentsSha256,
    "copied component manifest digest",
  );
  add(join(import.meta.dirname, "windows-offline-run.mjs"), "run.mjs");
  for (const name of ["installed-workbench.mjs", "installed-references.mjs"])
    add(join(import.meta.dirname, name), name);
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
        components: {
          ...Object.fromEntries(
            components.map(({ path, sha256 }) => [basename(path), sha256]),
          ),
          "serial-workbench.exe": desktopSha256,
          [nodePath]: nodeSha256,
        },
        files,
        tests,
      },
      null,
      2,
    ),
  );
  return sha(manifest);
}

if (import.meta.main) {
  const [mode, root, installer, folder, arg, ...tests] = process.argv.slice(2);
  assert.equal(mode, "prepare");
  // Only the build machine has the source inventory. The relocated runner is standalone.
  const { installedNotices } = await import("./license-inventory.mjs");
  const digest = prepareKit({
    dist: resolve(import.meta.dirname, "../dist"),
    stagedFiles: installedNotices(
      resolve(import.meta.dirname, ".."),
      root,
      "x86_64-pc-windows-msvc",
    ),
    root,
    installer,
    output: folder,
    testBin: arg,
    source: process.env.GITHUB_SHA,
    tests,
    nodePath: process.env.SWB_TEST_NODE_PATH,
    nodeSha256: process.env.SWB_TEST_NODE_SHA256,
    desktopSha256: process.env.SWB_TEST_DESKTOP_SHA256,
  });
  console.log(digest);
}
