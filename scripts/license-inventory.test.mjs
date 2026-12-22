import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import test from "node:test";
import chart from "../crates/host/resources/node-packages/chart.json" with { type: "json" };
import { loadNodeRuntimeRelease } from "./node-runtime-source.mjs";
import { loadNodeRuntimeLibrary } from "./node-runtime-library-source.mjs";
import { runTar } from "./archive-tool.mjs";
import { COMPONENTS, inspectComponents } from "./components-build.mjs";
import { removeProjectPath } from "./fs-utils.mjs";
import {
  buildNotices,
  bundledInventory,
  cargoInventory,
  desktopLicenseFiles,
  desktopNotices,
  runtimeNotices,
  distributionCheck,
  frontendInventory,
  noticeInventory,
  npmInventory,
  supplementMissing,
} from "./license-inventory.mjs";

function fixture(t) {
  const project = resolve(import.meta.dirname, "..");
  const parent = join(project, ".cache");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "license-inventory-"));
  t.after(() => removeProjectPath(project, root));
  return {
    root,
    write(name, data) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        typeof data === "string" || Buffer.isBuffer(data)
          ? data
          : JSON.stringify(data),
      );
    },
  };
}

test("pnpm inventory keeps tool records, scoped names and unresolved platform packages", (t) => {
  const { root, write } = fixture(t);
  write("hashed_peer/node_modules/@scope/tool/package.json", {
    name: "@scope/tool",
    version: "1.0.0",
    license: "MIT",
  });
  write("stale/node_modules/pkg/package.json", {
    name: "pkg",
    version: "1.0.0",
    license: "MIT",
  });
  write("present/node_modules/blank/package.json", {
    name: "blank",
    version: "1.0.0",
  });
  write("present/node_modules/blank/Readme.md", "License notes");
  write("present/node_modules/blank/index.js", "not a notice");
  const lock = [
    "---",
    "lockfileVersion: '9.0'",
    "importers: { .: { packageManagerDependencies: {} } }",
    "packages:",
    "  '@scope/tool@1.0.0': {resolution: {integrity: hash}}",
    "---",
    "lockfileVersion: '9.0'",
    "importers: { .: {} }",
    "patchedDependencies: { 'pkg@2.0.0': patchHash }",
    "packages:",
    "  pkg@2.0.0: {resolution: {integrity: h1}, os: [linux], cpu: [arm64], libc: [musl]}",
    "  blank@1.0.0: {resolution: {integrity: h2}}",
    "snapshots:",
    "  'pkg@2.0.0(peer@1.0.0)': {}",
  ].join("\n");
  const result = npmInventory(lock, root);
  assert.deepEqual(
    result.map((item) => [
      item.name,
      item.version,
      item.group,
      item.license,
      item.missing,
    ]),
    [
      ["@scope/tool", "1.0.0", "package-manager", "MIT", null],
      ["pkg", "2.0.0", "workspace", null, "manifest"],
      ["blank", "1.0.0", "workspace", null, "declaration"],
    ],
  );
  assert.deepEqual(
    result[2].reviewFiles.map(({ name }) => name),
    ["Readme.md"],
  );
  assert.match(result[2].reviewFiles[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(result[1].patch, "patchHash");
  assert.equal(result[1].integrity, "h1");
  assert.deepEqual(result[1].os, ["linux"]);
  assert.deepEqual(result[1].cpu, ["arm64"]);
  assert.deepEqual(result[1].libc, ["musl"]);
  assert.throws(() => npmInventory(lock.replace("9.0", "10.0"), root), /v9/);
});

const cratesIo = "registry+https://github.com/rust-lang/crates.io-index";

test("Cargo inventory separates inherited, patched, registry and unknown package sources", (t) => {
  const { root, write } = fixture(t);
  write(
    "Cargo.toml",
    '[workspace]\nmembers = ["app"]\n[workspace.package]\nversion="1"\nlicense="MIT"\n[patch.crates-io]\nvendor={path="vendor"}',
  );
  write(
    "app/Cargo.toml",
    '[package]\nname="app"\nversion.workspace=true\nlicense.workspace=true',
  );
  write(
    "vendor/Cargo.toml",
    '[package]\nname="vendor"\nversion="2"\nlicense="MIT OR Apache-2.0"',
  );
  write(
    "cache/index.crates.io-abcdef/lib-3/Cargo.toml",
    '[package]\nname="lib"\nversion="3"\nlicense-file="LICENSE"',
  );
  write(
    "Cargo.lock",
    [
      '[[package]]\nname="app"\nversion="1"',
      '[[package]]\nname="vendor"\nversion="2"',
      '[[package]]\nname="lib"\nversion="3"\nsource="' +
        cratesIo +
        '"\nchecksum="hash"',
      '[[package]]\nname="lib"\nversion="3"\nsource="registry+other"',
    ].join("\n"),
  );
  const rows = cargoInventory(root, join(root, "cache"));
  assert.equal(rows[0].license, "MIT");
  assert.equal(rows[1].source, "vendor/Cargo.toml");
  assert.equal(rows[1].license, "MIT OR Apache-2.0");
  assert.equal(rows[2].checksum, "hash");
  assert.equal(rows[2].licenseFile, "LICENSE");
  assert.equal(rows[2].missing, null);
  assert.equal(rows[3].missing, "manifest");
});

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function pack(
  staging,
  { name = "demo", version = "1.0.0", license = "MIT" } = {},
) {
  const entry = "demo-1.0.0/Cargo.toml";
  staging.write(
    entry,
    `[package]\nname="${name}"\nversion="${version}"\nlicense="${license}"`,
  );
  return runTar(["-czf", "-", "-C", staging.root, "--", entry]).stdout;
}

test("Cargo inventory reads only locked crates.io archives with matching package identities", (t) => {
  const { root, write } = fixture(t);
  const staging = fixture(t);
  write("Cargo.toml", "[workspace]\nmembers = []");
  const files = () => readdirSync(root, { recursive: true }).sort();
  function inspect(bytes, checksum = sha256(bytes), source = cratesIo) {
    write("registry/cache/index.crates.io-abcdef/demo-1.0.0.crate", bytes);
    write(
      "Cargo.lock",
      `[[package]]\nname="demo"\nversion="1.0.0"\nsource="${source}"\n` +
        (checksum ? `checksum="${checksum}"` : ""),
    );
    const before = files();
    const [row] = cargoInventory(root, join(root, "registry/src"));
    assert.deepEqual(files(), before);
    return row;
  }

  const original = pack(staging);
  const verified = inspect(original);
  assert.equal(verified.missing, null);
  assert.equal(verified.license, "MIT");
  assert.equal(verified.manifestSource, "crate");

  const forged = pack(staging, { license: "Apache-2.0" });
  for (const [reason, row] of [
    ["checksum mismatch", inspect(forged, sha256(original))],
    ["wrong package name", inspect(pack(staging, { name: "other" }))],
    ["wrong package version", inspect(pack(staging, { version: "2.0.0" }))],
    ["missing checksum", inspect(original, null)],
    ["other registry", inspect(original, sha256(original), "registry+other")],
  ]) {
    assert.equal(row.missing, "manifest", reason);
    assert.equal(row.license, null, reason);
  }
});

test("registry supplements isolate failures and leave local inventory unchanged", async (t) => {
  const archive = pack(fixture(t));
  const version = "1.0.0";
  const integrity =
    "sha512-" + createHash("sha512").update("pkg").digest("base64");
  const npm = {
    version,
    source: "npm-registry",
    integrity,
    missing: "manifest",
  };
  const pnpm = [
    { ...npm, name: "altered" },
    { ...npm, name: "offline" },
    { ...npm, name: "matched" },
    { ...npm, name: "installed", missing: null, license: "MIT" },
    { ...npm, name: "custom", source: "file:custom.tgz" },
    { ...npm, name: "patched", patch: "patchHash" },
    { ...npm, name: "unlocked", integrity: null },
  ];
  const crate = {
    version,
    source: cratesIo,
    checksum: sha256(archive),
    missing: "manifest",
  };
  const cargo = [
    { ...crate, name: "demo" },
    { ...crate, name: "private", source: "registry+other" },
    { ...crate, name: "unchecked", checksum: null },
  ];
  const original = structuredClone({ pnpm, cargo });
  const requests = [];
  async function request(url, options) {
    const name = new URL(url).pathname.split("/").at(-2);
    requests.push([name, options?.redirect]);
    if (name === "offline") throw new Error("offline");
    if (name === "demo") return new Response(archive);
    return Response.json({
      name,
      version,
      dist: { integrity: name === "altered" ? "sha512-other" : integrity },
      license: "ISC",
    });
  }

  const result = await supplementMissing(pnpm, cargo, request);
  assert.deepEqual({ pnpm, cargo }, original);
  assert.deepEqual(requests.sort(), [
    ["altered", "error"],
    ["demo", "error"],
    ["matched", "error"],
    ["offline", "error"],
  ]);
  const byName = new Map(result.pnpm.map((row) => [row.name, row]));
  assert.equal(result.pnpm.length, 3);
  assert.ok(byName.get("altered").issue);
  assert.ok(byName.get("offline").issue);
  assert.equal(byName.get("matched").issue, null);
  assert.equal(byName.get("matched").license, "ISC");
  assert.equal(byName.get("matched").manifestSource, "npm-metadata");
  assert.equal(result.cargo.length, 1);
  assert.equal(result.cargo[0].name, "demo");
  assert.equal(result.cargo[0].issue, null);
  assert.equal(result.cargo[0].license, "MIT");
  assert.equal(result.cargo[0].manifestSource, "crate");
});

test("delivery checks distinguish an unchecked preview from missing or changed copies", (t) => {
  const { root, write } = fixture(t);
  write("src-tauri/tauri.conf.json", { bundle: { resources: {} } });
  const check = (dist, extra = {}) =>
    distributionCheck({
      notices: noticeInventory(root, dist),
      bundledNodePackages: [],
      ...extra,
    });
  assert.equal(check().exitCode, 1);
  for (const { source, web } of noticeInventory(root)) {
    write(source, source);
    if (web && web !== "LICENSE") write("preview/" + web, source);
  }
  assert.equal(check().exitCode, 0);
  const preview = join(root, "preview");
  const missing = check(preview);
  assert.equal(missing.summary.noticeIssues, 1);
  assert.equal(missing.exitCode, 1);
  write("preview/LICENSE", "LICENSE");
  assert.equal(check(preview).exitCode, 0);
  write("preview/NOTICE", "changed");
  assert.equal(check(preview).exitCode, 1);
  const desktopFiles = desktopNotices(
    join(root, "installed"),
    noticeInventory(root),
  );
  assert.equal(check(undefined, { desktopFiles }).exitCode, 1);
  assert.equal(
    check(undefined, { frontend: frontendInventory(preview, []) }).exitCode,
    1,
  );
});

test("notice checks distinguish source, missing and changed web files from untested output", (t) => {
  const { root, write } = fixture(t);
  write("LICENSE", "license");
  write("NOTICE", "Source: resources/one.LICENSE and two.LICENSE\r\n");
  write("resources/one.LICENSE", "one");
  write("src-tauri/tauri.conf.json", {
    bundle: {
      resources: { "../resources/one.LICENSE": "third-party/one.LICENSE" },
    },
  });
  write("dist/LICENSE", "other");
  const lookup = (dist) =>
    new Map(noticeInventory(root, dist).map((row) => [row.source, row]));
  assert.equal(lookup().get("NOTICE").issue, null);
  const result = lookup(join(root, "dist"));
  assert.equal(result.get("LICENSE").issue, "web-changed");
  assert.equal(result.get("NOTICE").issue, "web-missing");
  assert.equal(
    result.get("resources/one.LICENSE").desktop,
    "third-party/one.LICENSE",
  );
  assert.equal(result.get("resources/two.LICENSE").issue, "source-missing");
});

const bundled = {
  name: "@scope/ui",
  version: "1.0.0",
  identifier: "MIT",
  text: "original license text",
};
const licensePath = "third-party/frontend-licenses.json";
function inventoryPage(entries) {
  return `<html><head><meta name="swb-frontend-licenses-sha256" content="${sha256(JSON.stringify(entries))}"></head></html>`;
}
const bundledLock =
  "lockfileVersion: '9.0'\nimporters: {}\npackages:\n  '@scope/ui@1.0.0': {resolution: {integrity: hash}}\n";

test("frontend licenses require nonempty text and distinct locked workspace packages", (t) => {
  const { root, write } = fixture(t);
  const inspect = () =>
    frontendInventory(root, [
      { ...bundled, group: "workspace" },
      { ...bundled, version: "2.0.0", group: "package-manager" },
    ]);
  assert.deepEqual(inspect().issues, ["missing"]);
  for (const input of [
    "{",
    {},
    [],
    [null],
    [{ ...bundled, identifier: " " }],
    [{ ...bundled, text: "" }],
  ]) {
    write(licensePath, input);
    assert.equal(inspect().issues.length, 1);
  }
  write(licensePath, [bundled, bundled, { ...bundled, version: "2.0.0" }]);
  assert.deepEqual(inspect().issues, [
    "duplicate @scope/ui@1.0.0",
    "unlocked @scope/ui@2.0.0",
  ]);
  write(licensePath, [bundled]);
  write("index.html", inventoryPage([bundled]));
  const { packages, issues } = inspect();
  assert.deepEqual(issues, []);
  assert.equal(
    packages[0].textSha256,
    createHash("sha256").update(bundled.text).digest("hex"),
  );
});

test("damaged UTF-8 cannot pass as a replacement character in license text", (t) => {
  const { root, write } = fixture(t);
  const file = "dist/" + licensePath;
  const inspect = () =>
    frontendInventory(join(root, "dist"), [{ ...bundled, group: "workspace" }]);
  const entry = { ...bundled, text: "许可 \uFFFD" };
  write(file, [entry]);
  write("dist/index.html", inventoryPage([entry]));
  const valid = inspect();
  assert.deepEqual(valid.issues, []);
  assert.equal(
    valid.packages[0].textSha256,
    createHash("sha256").update(entry.text).digest("hex"),
  );

  const bytes = Buffer.from(JSON.stringify([entry]));
  const index = bytes.indexOf("\uFFFD");
  const damaged = Buffer.concat([
    bytes.subarray(0, index),
    Buffer.from([0xff]),
    bytes.subarray(index + 3),
  ]);
  write(file, damaged);
  const invalid = inspect();
  assert.deepEqual(invalid.issues, ["invalid-utf8"]);
  assert.equal(
    invalid.sha256,
    createHash("sha256").update(damaged).digest("hex"),
  );
  assert.deepEqual(invalid.packages, []);
  assert.equal(
    distributionCheck({
      notices: [],
      bundledNodePackages: [],
      frontend: invalid,
    }).exitCode,
    1,
  );
  write("pnpm-lock.yaml", bundledLock);
  assert.throws(
    () => buildNotices(root),
    /frontend-licenses.json: invalid-utf8/,
  );
});

test("installed runtime pins the packaged declarations, license and source materials", (t) => {
  const { root, write } = fixture(t);
  const release = loadNodeRuntimeRelease(resolve(import.meta.dirname, ".."));
  const spec = release.targets.find((item) => item.platform === "win32");
  const materials = "runtime/materials/" + release.id;
  const installed = join(root, "installed");
  const check = (target) => runtimeNotices(root, installed, target);
  spec.license.sha256 = sha256("fixture license");
  release.upstream.publicKeySha256 = sha256("source metadata");
  release.upstream.checksumsSha256 = sha256("source checksums");
  write("resources/runtime/node-release.json", release);
  write("installed/NOTICE", "fixture");
  assert.equal(check()[0].issue, "runtime-target-missing");
  const declaration = JSON.stringify(release, null, 2) + "\n";
  write("installed/runtime/node-release.json", declaration);
  write("installed/" + materials + "/node-release.json", declaration);
  write("installed/" + materials + "/node-release-key.gpg", "source metadata");
  write("installed/" + materials + "/SHASUMS256.txt.asc", "source checksums");
  write("installed/" + spec.license.resourcePath, "fixture license");
  const files = check();
  assert.equal(files.length, 5);
  assert.deepEqual(files, check(spec.target));
  assert.ok(files.every((file) => file.issue === null));
  write("installed/runtime/node-release.json", "other version");
  write("installed/" + materials + "/node-release.json", "other version");
  write("installed/" + spec.license.resourcePath, "modified");
  const changed = check();
  assert.equal(
    changed.filter((file) => file.issue === "desktop-changed").length,
    3,
  );
  assert.equal(
    distributionCheck({
      notices: [],
      bundledNodePackages: [],
      desktopFiles: changed,
    }).exitCode,
    1,
  );
  const other = release.targets.find((item) => item.platform === "darwin");
  assert.ok(
    check(other.target).some(
      (row) =>
        row.path === other.license.resourcePath &&
        row.issue === "desktop-missing",
    ),
  );
  write("installed/" + other.license.resourcePath, "other target");
  assert.equal(check()[0].issue, "runtime-target-ambiguous");
});

test("Mac policy and Linux private library materials follow the selected target", (t) => {
  const { root: resources } = fixture(t);
  const root = resolve(import.meta.dirname, "..");
  const node = loadNodeRuntimeRelease(root);
  const library = loadNodeRuntimeLibrary(root);
  for (const spec of node.targets.filter((item) => item.platform !== "win32")) {
    const rows = runtimeNotices(root, resources, spec.target);
    assert.ok(rows.every((row) => row.issue === "desktop-missing"));
    const paths = new Map(rows.map((row) => [row.path, row.expectedSha256]));
    const material = "runtime/materials/" + node.id + "/";
    assert.equal(paths.get(spec.license.resourcePath), spec.license.sha256);
    if (spec.platform === "darwin") {
      assert.equal(
        paths.get(material + "node-entitlements.plist"),
        sha256(
          readFileSync(join(root, "resources/runtime/node-entitlements.plist")),
        ),
      );
      assert.equal(paths.size, 6);
    } else {
      assert.equal(spec.target, library.target);
      const base = posix.dirname(spec.license.resourcePath);
      for (const file of [library.copyright, library.gplLicense])
        assert.equal(paths.get(base + "/" + file.resourcePath), file.sha256);
      for (const file of library.artifacts)
        assert.equal(
          paths.get(material + posix.basename(file.filename)),
          file.sha256,
        );
      assert.equal(
        paths.get(material + "libatomic-jammy.json"),
        sha256(JSON.stringify(library, null, 2) + "\n"),
      );
      assert.equal(paths.size, 5 + 3 + library.artifacts.length + 4);
    }
  }
});

test("offline desktop checks keep a receipt for missing or changed frontend licenses", (t) => {
  const { root, write } = fixture(t);
  const resources = join(root, "installed");
  const embedded = "browser-workbench/" + licensePath;
  const inspect = () => {
    const files = desktopLicenseFiles(root, resources, []);
    assert.equal(files.length, 1);
    assert.equal(files[0].path, embedded);
    return files[0];
  };
  write("installed/" + embedded, [{ ...bundled, text: "shortened" }]);
  assert.equal(inspect().issue, "source-missing");
  write("dist/" + licensePath, [bundled]);
  assert.equal(inspect().issue, "desktop-changed");
  write("installed/" + embedded, [bundled]);
  assert.equal(inspect().issue, null);
  assert.equal(inspect().expectedSha256, inspect().actualSha256);
});

test("installer inventory compares the embedded license list with its own build", (t) => {
  const { root, write } = fixture(t);
  write("pnpm-lock.yaml", bundledLock);
  write("NOTICE", "fixture");
  write("src-tauri/tauri.conf.json", { bundle: { resources: {} } });
  assert.throws(() => buildNotices(root), /frontend-licenses.json: missing/);
  write("dist/" + licensePath, [bundled]);
  const page = inventoryPage([bundled]);
  assert.throws(() => buildNotices(root), /entry-digest-missing/);
  write("dist/index.html", page + page);
  assert.throws(() => buildNotices(root), /entry-digest-invalid/);
  write("dist/index.html", page);
  const embedded = "browser-workbench/" + licensePath;
  const check = () =>
    desktopNotices(join(root, "installed"), buildNotices(root)).find(
      (row) => row.path === embedded,
    ).issue;
  assert.equal(check(), "desktop-missing");
  const original = buildNotices(root);
  const installed = join(root, "installed/browser-workbench");
  const changed = [{ ...bundled, text: "changed" }];
  write("installed/" + embedded, changed);
  write("installed/browser-workbench/index.html", page);
  assert.equal(check(), "desktop-changed");
  assert.throws(() => buildNotices(root, installed), /entry-digest-mismatch/);
  // 即使换成另一次完整构建，原安装收据仍应拒绝。
  write("installed/browser-workbench/index.html", inventoryPage(changed));
  assert.notDeepEqual(buildNotices(root, installed), original);
  assert.equal(check(), "desktop-changed");
  write("installed/browser-workbench/index.html", page);
  write("installed/" + embedded, [bundled]);
  assert.equal(check(), null);
  assert.deepEqual(buildNotices(root, installed), original);
});

test("desktop inventory checks both delivered copies and reports missing mappings", (t) => {
  const { root, write } = fixture(t);
  write("LICENSE", "license");
  write("NOTICE", "notice");
  write("resources/third-party/yaml.LICENSE", "yaml");
  write("src-tauri/tauri.conf.json", {
    bundle: {
      resources: {
        "../LICENSE": "LICENSE",
        "../resources/third-party/yaml.LICENSE": "third-party/yaml.LICENSE",
      },
    },
  });
  write("installed/LICENSE", "license");
  write("installed/NOTICE", "stale");
  write("installed/third-party/yaml.LICENSE", "changed");
  write("installed/browser-workbench/third-party/yaml.LICENSE", "yaml");
  const rows = desktopNotices(join(root, "installed"), noticeInventory(root));
  const files = new Map(rows.map((row) => [row.path, row]));
  assert.equal(files.get("LICENSE").issue, null);
  assert.equal(files.get("NOTICE").issue, "mapping-missing");
  assert.equal(files.get("browser-workbench/LICENSE").issue, "desktop-missing");
  assert.equal(files.get("third-party/yaml.LICENSE").issue, "desktop-changed");
  const web = files.get("browser-workbench/third-party/yaml.LICENSE");
  assert.equal(web.issue, null);
  assert.equal(
    web.actualSha256,
    createHash("sha256").update("yaml").digest("hex"),
  );
  assert.equal(
    files.get("browser-workbench/licenses/code-highlighting.txt").issue,
    "source-missing",
  );
});

test("bundled declarations follow the current release list and original archive bytes", (t) => {
  const { root, write } = fixture(t);
  const header = Buffer.alloc(64);
  header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
  header.writeUInt16LE(62, 18);
  for (const component of COMPONENTS) write(component, header);
  const { manifest } = inspectComponents(
    { version: "1", target: "x86_64-unknown-linux-gnu", platform: "linux" },
    root,
  );
  const rows = bundledInventory(resolve(import.meta.dirname, ".."));
  const identities = (items) =>
    items
      .map(({ id, version, archiveSha256 }) => [id, version, archiveSha256])
      .sort();
  assert.deepEqual(identities(rows), identities(manifest.bundledNodePackages));
  assert.equal(
    distributionCheck({ notices: [], bundledNodePackages: rows }).exitCode,
    0,
  );
  for (const row of rows) {
    assert.equal(row.issue, null, row.id);
    assert.equal(row.source, "swb.product");
    assert.equal(row.license, "Apache-2.0");
    assert.match(row.manifestSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(
      row.notices.slice(0, 2).map((file) => file.path),
      ["LICENSE", "NOTICE"],
    );
  }
  assert.deepEqual(
    rows.flatMap((row) =>
      row.notices.slice(2).map((file) => [row.id, file.path]),
    ),
    [
      ["swb.reference.fields", "third-party/yaml.LICENSE"],
      ["swb.builtin.websocket", "third-party/ws.LICENSE"],
    ],
  );
});

test("unmatched bundled metadata or archives cannot inherit a license from reference sources", (t) => {
  const { root, write } = fixture(t);
  const base = "crates/host/resources/node-packages/";
  const archive = readFileSync(
    resolve(import.meta.dirname, "..", base, "chart.zip"),
  );
  write(base + "previous/history.json", {});
  write(base + "absent.json", chart);
  write(base + "changed.json", chart);
  write(base + "changed.zip", "changed");
  write(base + "missing.zip", archive);
  write(base + "version.json", { ...chart, version: "0.0.0" });
  write(base + "version.zip", archive);
  write(base + "manifest.json", { ...chart, manifestSha256: "0".repeat(64) });
  write(base + "manifest.zip", archive);
  const rows = bundledInventory(root);
  const delivery = distributionCheck({
    notices: [],
    bundledNodePackages: rows,
  });
  assert.equal(delivery.summary.bundledNodePackages.issues, 5);
  assert.equal(delivery.exitCode, 1);
  assert.deepEqual(
    rows.map(({ issue }) => issue),
    [
      "archive-missing",
      "archive-changed",
      "manifest-changed",
      "descriptor-missing",
      "identity-mismatch",
    ],
  );
  for (const row of rows) {
    assert.equal(row.license, null);
    assert.equal(row.missing, "manifest");
  }
});
