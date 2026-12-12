import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { removeProjectPath } from "./fs-utils.mjs";
import {
  cargoInventory,
  noticeInventory,
  npmInventory,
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
        typeof data === "string" ? data : JSON.stringify(data),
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
    "  pkg@2.0.0: {resolution: {integrity: h1}}",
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
  assert.throws(() => npmInventory(lock.replace("9.0", "10.0"), root), /v9/);
});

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
  const registry = "registry+https://github.com/rust-lang/crates.io-index";
  write(
    "Cargo.lock",
    [
      '[[package]]\nname="app"\nversion="1"',
      '[[package]]\nname="vendor"\nversion="2"',
      '[[package]]\nname="lib"\nversion="3"\nsource="' +
        registry +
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
