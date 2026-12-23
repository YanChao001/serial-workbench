// 可随测试机搬运。只依赖安装版 Node 和与候选同源的验收材料。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  references,
  verifySuite,
  verifyOutputs,
} from "./installed-references.mjs";
import { verifyWorkbench } from "./installed-workbench.mjs";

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
export function paths(name) {
  const dir = "reference-" + name;
  return {
    dir,
    receipt: dir + "/signed-" + name + ".json",
    archive: dir + "/" + dir + ".zip",
  };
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
    componentsSha256: record.files["components.json"],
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
  const names = verifySuite(log, record.tests);
  const outputs = verifyOutputs({
    core: log,
    transport: log,
    archive: (name) => record.files[paths(name).archive],
    file: join(result, "native-roundtrip.mf4"),
  });
  writeFileSync(
    join(result, "verified-references.json"),
    JSON.stringify(
      {
        source: record.source,
        installerSha256: record.installerSha256,
        componentsSha256: record.files["components.json"],
        manifestSha256: digest,
        webviewInstallerVersion: record.webviewInstallerVersion,
        webviewInstallerSha256: record.webviewInstallerSha256,
        tests: names,
        ...outputs,
      },
      null,
      2,
    ),
  );
}

if (import.meta.main) {
  const [mode, root, installer, folder, digest] = process.argv.slice(2);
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
    digest,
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
    digest,
    log: child.stdout + "\n" + child.stderr,
  });
}
