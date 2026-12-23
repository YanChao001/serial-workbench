import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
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
import { pathToFileURL } from "node:url";
import { verifyInstallation } from "./installed-references.mjs";
import pkg from "../package.json" with { type: "json" };
import { componentMetadata } from "./components-build.mjs";
import { prepareKit } from "./windows-offline-kit.mjs";
import { prepareRun, verifyReferences } from "./windows-offline-run.mjs";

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
const workbench = [
  "NOTICE",
  "assets/app.css",
  "assets/app.js",
  "assets/lazy.js",
  "index.html",
].map((path) => ({ path, sha256: sha("browser-workbench/" + path) }));

function stage(t, overrides = {}, webview = {}) {
  const base = mkdtempSync(join(tmpdir(), "swb-kit-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const output = join(base, "build");
  const dist = join(output, "dist");
  const root = join(base, "安装 目录");
  const installer = join(base, "setup.exe");
  const testBin = join(base, "tests.exe");
  const tests = Array.from({ length: 8 }, (_, i) => `native_test_${i}`);
  const nodePath = "runtime/node/26.13.0/x86_64-pc-windows-msvc/bin/node.exe";
  const node = join(root, nodePath);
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
  for (const dir of [dist, join(root, "browser-workbench")]) {
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const { path } of workbench)
      writeFileSync(join(dir, path), "browser-workbench/" + path);
  }
  writeFileSync(join(root, "LICENSE"), "LICENSE");
  const files = ["LICENSE", "browser-workbench/NOTICE"].map((path) => ({
    path,
    expectedSha256: sha(path),
    actualSha256: sha(path),
    issue: null,
  }));
  const target = "x86_64-pc-windows-msvc";
  const pairedPrograms = ["host", "cli", "mcp"].map((name) => ({
    name: "serial-workbench-" + name,
    sha256: sha("desktop-" + name),
  }));
  const manifest = JSON.stringify({
    ...componentMetadata(target),
    version: pkg.version,
    components: pairedPrograms.map(({ name, sha256 }) => ({
      path: name + ".exe",
      sha256,
    })),
  });
  writeFileSync(join(output, "components.json"), manifest);
  writeFileSync(
    join(output, "desktop-notices.json"),
    JSON.stringify({
      source: "a".repeat(40),
      target: "x86_64-pc-windows-msvc",
      layout: "nsis-staged",
      componentsSha256: sha(manifest),
      pairedPrograms,
      installerSha256: sha(readFileSync(installer)),
      files,
      workbench,
      ...overrides,
    }),
  );
  if (webview !== null) {
    writeFileSync(
      join(output, "webview2.json"),
      JSON.stringify({
        source: "a".repeat(40),
        target: "x86_64-pc-windows-msvc",
        installerSha256: sha(readFileSync(installer)).toUpperCase(),
        webviewInstallMode: { type: "offlineInstaller", silent: true },
        file: "MicrosoftEdgeWebView2RuntimeInstaller.exe",
        version: "1.3.327.23",
        sizeBytes: 295406344,
        sha256: "C".repeat(64),
        ...webview,
      }),
    );
  }
  return {
    base,
    node,
    inputs: {
      stagedFiles: files,
      nodePath,
      nodeSha256: sha(node),
      desktopSha256: sha("desktop"),
      dist,
      output,
      testBin,
      root,
      installer,
      source: "a".repeat(40),
      tests,
    },
  };
}

function fixture(t, overrides, webview) {
  const { base, node, inputs } = stage(t, overrides, webview);
  const { root, installer, output, tests } = inputs;
  const digest = prepareKit(inputs);
  const kit = join(base, "离线 复验");
  renameSync(join(output, "kit"), kit);
  renameSync(output, join(base, "original"));
  const result = join(base, "results");
  return { options: { kit, root, installer, digest, result }, tests, node };
}

test("relocate WebView2 and six signed receipts without the build tree", async (t) => {
  const { options, tests } = fixture(t);
  const { kit, root, digest } = options;
  assert.equal(digest, sha(readFileSync(join(kit, "manifest.json"))));
  const relocated = await import(pathToFileURL(join(kit, "run.mjs")).href);
  const run = relocated.prepareRun(options);
  assert.equal(
    run.record.files["webview2.json"],
    sha(readFileSync(join(kit, "webview2.json"))),
  );
  assert.equal(run.record.webviewInstallerVersion, "1.3.327.23");
  assert.equal(run.record.webviewInstallerSha256, "c".repeat(64));
  assert.deepEqual(run.tests, tests);
  assert.equal(
    run.record.files["components.json"],
    sha(readFileSync(join(kit, "components.json"))),
  );
  assert.deepEqual(run.record.workbench, workbench);
  const componentsSha256 = run.record.files["components.json"];
  assert.deepEqual(read(join(options.result, "verified-workbench.json")), {
    componentsSha256,
    source: "a".repeat(40),
    installerSha256: sha(readFileSync(options.installer)),
    manifestSha256: digest,
    files: workbench,
  });
  assert.deepEqual(read(join(options.result, "verified-notices.json")), {
    componentsSha256,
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

test("require the exact component inventory issued during staging", (t) => {
  for (const changes of [
    { componentsSha256: undefined },
    { pairedPrograms: undefined },
    { pairedPrograms: [] },
  ]) {
    const { inputs } = stage(t, changes);
    assert.throws(
      () => prepareKit(inputs),
      /component manifest digest|program digests/,
    );
  }
  const { inputs } = stage(t);
  const path = join(inputs.output, "components.json");
  writeFileSync(path, JSON.stringify(read(path), null, 2));
  assert.throws(() => prepareKit(inputs), /component manifest digest/);
  assert.equal(existsSync(join(inputs.output, "kit")), false);
});

test("reject component or runtime replacement before creating the offline kit", (t) => {
  for (const file of [
    "serial-workbench-host.exe",
    "serial-workbench-cli.exe",
    "serial-workbench-mcp.exe",
    "serial-workbench.exe",
    "node",
  ]) {
    const { inputs, node } = stage(t);
    writeFileSync(
      file === "node" ? node : join(inputs.root, file),
      "other build",
    );
    assert.throws(
      () => prepareKit(inputs),
      /program digests|desktop digest|runtime digest/,
      file,
    );
    assert.equal(existsSync(join(inputs.output, "kit")), false);
  }
});

test("require the offline WebView2 receipt from this candidate and installer", (t) => {
  assert.throws(() => fixture(t, {}, null), /ENOENT.*webview2\.json/);
  for (const mismatch of [
    { source: "b".repeat(40) },
    { installerSha256: "d".repeat(64) },
    { target: "aarch64-pc-windows-msvc" },
    { webviewInstallMode: { type: "downloadBootstrapper", silent: true } },
  ]) {
    assert.throws(() => fixture(t, {}, mismatch), assert.AssertionError);
  }
});

test("missing workbench notice prevents starting the offline suite", (t) => {
  const { options } = fixture(t);
  renameSync(
    join(options.root, "browser-workbench/NOTICE"),
    join(options.root, "moved"),
  );
  assert.throws(() => prepareRun(options), /ENOENT.*NOTICE/);
  assert.equal(existsSync(options.result), false);
});

test("bind the staged workbench and receipt to the original dist", (t) => {
  const { inputs } = stage(t);
  writeFileSync(join(inputs.dist, "assets/lazy.js"), "different build");
  assert.throws(() => prepareKit(inputs), /workbench inventory/);
  const incomplete = workbench.filter(({ path }) => path !== "assets/lazy.js");
  const stale = stage(t, { workbench: incomplete });
  assert.throws(() => prepareKit(stale.inputs), /workbench inventory/);
});

test("require the entry, JavaScript and CSS in dist before staging", (t) => {
  for (const suffix of ["index.html", ".js", ".css"]) {
    const { inputs } = stage(t);
    for (const { path } of workbench)
      if (path.endsWith(suffix)) rmSync(join(inputs.dist, path));
    assert.throws(
      () => prepareKit(inputs),
      (error) => error.message.endsWith(suffix),
    );
  }
});

for (const [path, data, error] of [
  ["index.html", null, /index\.html/],
  ["assets/lazy.js", "old chunk", /lazy\.js/],
  ["assets/unused.js", "extra chunk", /unused\.js/],
]) {
  test(`reject a mismatched ${path} at staging and after installation`, (t) => {
    function change(root) {
      const file = join(root, "browser-workbench", path);
      if (data === null) rmSync(file);
      else writeFileSync(file, data);
    }
    const { inputs } = stage(t);
    change(inputs.root);
    assert.throws(() => prepareKit(inputs), error);
    const { options } = fixture(t);
    change(options.root);
    assert.throws(() => prepareRun(options), error);
    assert.equal(existsSync(options.result), false);
  });
}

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
    join(kit, "components.json"),
    join(kit, "installed-workbench.mjs"),
    join(kit, "installed-references.mjs"),
    join(kit, "webview2.json"),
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

for (const [target, layout, log] of [
  ["x86_64-unknown-linux-gnu", "deb-installed", "installed-core.log"],
  ["x86_64-apple-darwin", "dmg-copied", "installed-reference.log"],
  ["aarch64-apple-darwin", "dmg-copied", "installed-reference.log"],
]) {
  test("keep offline and loopback receipts separate on " + target, (t) => {
    const { inputs } = stage(t, { target, layout });
    const { output, source, installer } = inputs;
    const tests = inputs.tests.slice(0, 7);
    const ble = inputs.tests[7];
    const options = { output, source, target, tests, ble };
    const run = () => verifyInstallation(options);
    const names = tests.map((name) => "suite::" + name);
    const core = join(output, log);
    const loopback = join(output, "installed-transport.log");
    const file = join(output, "reference-mdf4/native-roundtrip.mf4");
    const offline = [
      ...names.map((name) => "test " + name + " ... ok"),
      "test result: ok. 7 passed; 0 failed; 0 ignored; 0 measured; 200 filtered out;",
      `theme_installed archive=${sha("theme")} configuration=true disabled=true stale_denied=true restored=true`,
      `framing_installed archive=${sha("framing")} generation=1 frames=2 rx_bytes=11 stale_rejected=true restored_frames=3 restored_rx_bytes=16`,
      `reference_mdf4 package=${sha("mdf4")} byte_equal=true bytes=4 sha256=${sha("data")}`,
    ].join("\n");
    const transport = [
      "test suite::" + ble + " ... ok",
      `ble_installed archive=${sha("ble-simulator")} payload=20 echoed=41 closed=true disabled=true withdrawn=true`,
      "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 200 filtered out;",
    ].join("\n");
    writeFileSync(core, offline);
    writeFileSync(loopback, transport);
    assert.throws(run, /native-roundtrip/);
    writeFileSync(file, "data");
    const report = run();
    assert.deepEqual(report, {
      source,
      target,
      layout,
      installerSha256: sha(readFileSync(installer)),
      offlineTests: names,
      loopbackTests: ["suite::" + ble],
      archives: Object.fromEntries(packages.map((name) => [name, sha(name)])),
      framingArchiveSha256: sha("framing"),
      mdf4: { bytes: 4, sha256: sha("data") },
    });
    assert.throws(
      () => verifyInstallation({ ...options, source: "b".repeat(40) }),
      /candidate/,
    );
    assert.throws(
      () => verifyInstallation({ ...options, target: "other" }),
      /platform/,
    );
    const receipt = join(output, "verified-references.json");
    function check() {
      return spawnSync(
        process.execPath,
        [
          join(import.meta.dirname, "installed-references.mjs"),
          output,
          ble,
          ...tests,
        ],
        {
          cwd: output,
          env: { ...process.env, GITHUB_SHA: source, RUNTIME_TARGET: target },
          encoding: "utf8",
        },
      );
    }
    writeFileSync(core, offline.replace(names[0], "suite::" + ble));
    writeFileSync(loopback, transport.replace(ble, tests[0]));
    assert.throws(run, /reference test names/);
    const wrongGroup = check();
    assert.equal(wrongGroup.status, 1);
    assert.match(wrongGroup.stderr, /reference test names/);
    assert.equal(existsSync(receipt), false);
    writeFileSync(core, offline + "\n" + transport.split("\n")[1]);
    writeFileSync(loopback, transport.replace("echoed=41", "echoed=40"));
    assert.throws(run, /BLE loopback/);
    writeFileSync(core, offline);
    writeFileSync(loopback, transport);
    writeFileSync(file, "oops");
    assert.throws(run, /MDF4 receipt/);
    writeFileSync(file, "data");
    writeFileSync(
      join(output, "reference-chart/reference-chart.zip"),
      "different",
    );
    assert.throws(run, /reference-chart.zip/);
    writeFileSync(join(output, "reference-chart/reference-chart.zip"), "chart");
    const success = check();
    assert.equal(success.status, 0, success.stderr);
    assert.deepEqual(read(receipt), report);
  });
}

test("only issue reference evidence for the full suite and matching outputs", (t) => {
  const { options, tests } = fixture(t);
  const { record } = prepareRun(options);
  const { result, digest } = options;
  const file = join(result, "native-roundtrip.mf4");
  const receipt = join(result, "verified-references.json");
  const names = tests.map((name) => "suite::" + name);
  const log = [
    ...names.map((name) => "test " + name + " ... ok"),
    "test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 200 filtered out;",
    "theme_installed archive=" +
      sha("theme") +
      " configuration=true disabled=true stale_denied=true restored=true",
    "ble_installed archive=" +
      sha("ble-simulator") +
      " payload=20 echoed=41 closed=true disabled=true withdrawn=true",
    "framing_installed archive=" +
      sha("framing") +
      " generation=1 frames=2 rx_bytes=11 stale_rejected=true restored_frames=3 restored_rx_bytes=16",
    "reference_mdf4 package=" +
      sha("mdf4") +
      " byte_equal=true bytes=4 sha256=" +
      sha("data"),
  ].join("\r\n");
  const verify = (text) =>
    verifyReferences({ record, log: text, result, digest });
  writeFileSync(file, "oops");
  assert.throws(() => verify(log), /MDF4 receipt/);
  writeFileSync(file, "data");
  for (const [from, to] of [
    [names[0], names[1]],
    ["8 passed", "0 passed"],
    ["0 ignored", "1 ignored"],
    ["echoed=41", "echoed=40"],
    [sha("theme"), sha("other")],
    ["restored_frames=3", "restored_frames=2"],
    [sha("mdf4"), sha("other")],
  ]) {
    assert.throws(() => verify(log.replace(from, to)), undefined, from);
  }
  assert.throws(() => read(receipt), /ENOENT/);
  verify(log);
  assert.deepEqual(read(receipt), {
    componentsSha256: record.files["components.json"],
    source: record.source,
    installerSha256: record.installerSha256,
    webviewInstallerVersion: "1.3.327.23",
    webviewInstallerSha256: "c".repeat(64),
    manifestSha256: digest,
    tests: names,
    framingArchiveSha256: sha("framing"),
    mdf4: { bytes: 4, sha256: sha("data") },
  });
});
