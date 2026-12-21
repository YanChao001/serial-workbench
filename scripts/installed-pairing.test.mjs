import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileSha256 } from "./artifact-lib.mjs";
import {
  installedPrograms,
  programDigests,
  readInstalledPairing,
} from "./installed-pairing.mjs";
import { desktopNotices } from "./license-inventory.mjs";
import { builtWorkbench } from "./installed-workbench.mjs";

function stage(t, target, layout, resourcePath, binPath, ext = "") {
  const root = mkdtempSync(join(tmpdir(), "swb 安装-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const resources = join(root, resourcePath);
  const assets = join(resources, "browser-workbench");
  const installer = join(root, "installer");
  const notices = join(root, "desktop-notices.json");
  const source = { candidate: "a".repeat(40), cleanTrackedTree: true };
  mkdirSync(join(assets, "assets"), { recursive: true });
  mkdirSync(join(root, binPath), { recursive: true });
  for (const path of [
    "index.html",
    "assets/app.js",
    "assets/lazy.js",
    "assets/app.css",
  ])
    writeFileSync(join(assets, path), path);
  const paths = ["host", "cli", "mcp"].map((name) => {
    const path = join(root, binPath, "serial-workbench-" + name + ext);
    writeFileSync(path, name);
    return path;
  });
  writeFileSync(installer, "installer");
  const components = installedPrograms(resources, target, layout);
  const materials = ["LICENSE", "NOTICE"].map((path) => {
    const file = join(resources, path);
    writeFileSync(file, path);
    return { source: path, desktop: path, sha256: fileSha256(file) };
  });
  const record = {
    source: source.candidate,
    target,
    layout,
    installerSha256: fileSha256(installer),
    files: desktopNotices(resources, materials),
    pairedPrograms: programDigests(components),
    workbench: builtWorkbench(assets),
  };
  const save = (changes = {}) =>
    writeFileSync(notices, JSON.stringify({ ...record, ...changes }));
  save();
  const read = (changes = {}) =>
    readInstalledPairing({
      resources,
      installer,
      notices,
      source,
      target,
      checkedFiles: desktopNotices(resources, materials),
      ...changes,
    });
  return {
    read,
    save,
    record,
    resources,
    assets,
    paths,
    installer,
    notices,
    source,
  };
}

const windows = [
  "x86_64-pc-windows-msvc",
  "nsis-staged",
  "stage",
  "stage",
  ".exe",
];
for (const spec of [
  windows,
  ["x86_64-unknown-linux-gnu", "deb-installed", "usr/lib/Workbench", "usr/bin"],
  ...["aarch64", "x86_64"].map((arch) => [
    arch + "-apple-darwin",
    "dmg-copied",
    "Contents/Resources",
    "Contents/MacOS",
  ]),
]) {
  test("use installed programs and workbench on " + spec[0], (t) => {
    const { read, assets, paths, notices, installer } = stage(t, ...spec);
    const build = read();
    assert.deepEqual(
      build.components.map((item) => item.path),
      paths,
    );
    assert.equal(build.assets, assets);
    assert.deepEqual(build.installation, {
      layout: spec[1],
      installerSha256: fileSha256(installer),
      noticesSha256: fileSha256(notices),
    });
    writeFileSync(join(assets, "assets/lazy.js"), "changed");
    assert.throws(() => read(), /installed workbench/);
  });
}

test("reject unrelated, incomplete or failed staging receipts before launching a program", (t) => {
  const { read, save, record, installer, source } = stage(t, ...windows);
  assert.throws(
    () => read({ source: { ...source, cleanTrackedTree: false } }),
    /clean candidate/,
  );
  for (const [changes, reason] of [
    [{ source: "f".repeat(40) }, /installation candidate/],
    [{ target: "x86_64-unknown-linux-gnu" }, /installation target/],
    [{ layout: "deb-installed" }, /installation layout/],
    [{ files: [{ issue: "desktop-missing" }] }, /incomplete notice/],
    [{ files: [{ issue: null }] }, /incomplete notice/],
    [{ pairedPrograms: undefined }, /installed program digests/],
    [
      { pairedPrograms: record.pairedPrograms.slice(1) },
      /installed program digests/,
    ],
  ]) {
    save(changes);
    assert.throws(() => read(), reason);
  }
  save();
  writeFileSync(installer, "other installer");
  assert.throws(() => read(), /installer digest/);
});

test("detect a changed installed Host, CLI or MCP even if the workbench is intact", (t) => {
  const { read, paths } = stage(t, ...windows);
  for (const [i, name] of ["host", "cli", "mcp"].entries()) {
    writeFileSync(paths[i], "replacement");
    assert.throws(() => read(), /installed program digests/);
    writeFileSync(paths[i], name);
  }
  read();
});

test("reject omitted, repeated and changed installation notices before pairing", (t) => {
  const { read, save, record, resources } = stage(t, ...windows);
  read();
  for (const files of [
    record.files.slice(1),
    [record.files[0], record.files[0]],
  ]) {
    save({ files });
    assert.throws(() => read(), /notice inventory/);
  }
  save();
  writeFileSync(join(resources, "NOTICE"), "replaced");
  assert.throws(() => read(), /notice inventory/);
});
