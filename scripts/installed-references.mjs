// 由构建目录和跨机验收工具共用，只依赖 Node 内置模块。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const references = [
  "terminal",
  "chart",
  "automation",
  "mdf4",
  "theme",
  "ble-simulator",
];

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function verifySuite(log, tests) {
  const names = Array.from(
    log.matchAll(/^test (\S+) \.\.\. /gm),
    (match) => match[1],
  );
  assert.deepEqual(
    names.map((name) => name.split("::").at(-1)).sort(),
    tests.toSorted(),
    "reference test names",
  );
  const summaries = log.match(/^test result: .*$/gm) ?? [];
  assert.equal(summaries.length, 1, "expected one reference suite");
  assert.ok(
    summaries[0].startsWith(
      `test result: ok. ${tests.length} passed; 0 failed; 0 ignored; 0 measured;`,
    ),
    "incomplete reference suite",
  );
  return names;
}

export function verifyOutputs({ core, transport, archive, file }) {
  assert.ok(
    core.includes(
      `theme_installed archive=${archive("theme")} configuration=true disabled=true stale_denied=true restored=true`,
    ),
    "theme restore",
  );
  assert.ok(
    transport.includes(
      `ble_installed archive=${archive("ble-simulator")} payload=20 echoed=41 closed=true disabled=true withdrawn=true`,
    ),
    "BLE loopback",
  );
  const framing = core.match(
    /framing_installed archive=([0-9a-f]{64}) generation=[1-9]\d* frames=2 rx_bytes=11 stale_rejected=true restored_frames=3 restored_rx_bytes=16\b/,
  );
  assert.ok(framing, "framing recovery");
  const bytes = readFileSync(file);
  assert.ok(bytes.length, "empty MDF4 file");
  const mdf4 = { bytes: bytes.length, sha256: sha(bytes) };
  const digest = archive("mdf4");
  assert.ok(
    core
      .split(/\r?\n/)
      .some(
        (line) =>
          line.includes(`reference_mdf4 package=${digest} `) &&
          line.endsWith(` bytes=${mdf4.bytes} sha256=${mdf4.sha256}`),
      ),
    "MDF4 receipt",
  );
  return { framingArchiveSha256: framing[1], mdf4 };
}

// Linux 与 macOS 在断网、仅回环两种环境分别运行，不允许两组日志互补。
export function verifyInstallation({ output, source, target, tests, ble }) {
  const read = (name) => readFileSync(join(output, name), "utf8");
  const receipt = JSON.parse(read("desktop-notices.json"));
  assert.match(source, /^[0-9a-f]{40}$/);
  assert.equal(receipt.source, source, "candidate");
  assert.equal(receipt.target, target, "platform");
  const linux = target === "x86_64-unknown-linux-gnu";
  if (!linux) assert.match(target, /^(aarch64|x86_64)-apple-darwin$/);
  assert.equal(receipt.layout, linux ? "deb-installed" : "dmg-copied");
  assert.match(receipt.installerSha256, /^[0-9a-f]{64}$/);
  assert.equal(tests.length, 7);
  assert.equal(new Set([...tests, ble]).size, 8);
  const core = read(linux ? "installed-core.log" : "installed-reference.log");
  const transport = read("installed-transport.log");
  const offlineTests = verifySuite(core, tests);
  const loopbackTests = verifySuite(transport, [ble]);
  const archives = {};
  for (const name of references) {
    const dir = "reference-" + name;
    const zip = dir + "/" + dir + ".zip";
    const digest = sha(readFileSync(join(output, zip)));
    assert.equal(
      JSON.parse(read(dir + "/signed-" + name + ".json")).archiveSha256,
      digest,
      zip,
    );
    archives[name] = digest;
  }
  const outputs = verifyOutputs({
    core,
    transport,
    archive: (name) => archives[name],
    file: join(output, "reference-mdf4/native-roundtrip.mf4"),
  });
  return {
    source,
    target,
    layout: receipt.layout,
    installerSha256: receipt.installerSha256,
    offlineTests,
    loopbackTests,
    archives,
    ...outputs,
  };
}

if (import.meta.main) {
  const [output, ble, ...tests] = process.argv.slice(2);
  const { GITHUB_SHA: source, RUNTIME_TARGET: target } = process.env;
  const result = verifyInstallation({ output, source, target, tests, ble });
  writeFileSync(
    join(output, "verified-references.json"),
    JSON.stringify(result, null, 2),
    { flag: "wx" },
  );
}
