import assert from "node:assert/strict";
import { lstatSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import pkg from "../package.json" with { type: "json" };
import { fileSha256 } from "./artifact-lib.mjs";
import { COMPONENTS, componentMetadata } from "./components-build.mjs";
import { builtWorkbench } from "./installed-workbench.mjs";

// 只按各安装布局定位程序，不执行收据提供的路径。
const layouts = new Map([
  ["x86_64-pc-windows-msvc", ["nsis-staged", "."]],
  ["x86_64-unknown-linux-gnu", ["deb-installed", "../../bin"]],
  ["aarch64-apple-darwin", ["dmg-copied", "../MacOS"]],
  ["x86_64-apple-darwin", ["dmg-copied", "../MacOS"]],
]);

export function installedPrograms(resources, target, layout) {
  const expected = layouts.get(target);
  assert.ok(expected, "unsupported pairing target");
  assert.equal(layout, expected[0], "installation layout");
  const suffix = layout === "nsis-staged" ? ".exe" : "";
  return COMPONENTS.map((name) => {
    const path = resolve(resources, expected[1], name + suffix);
    assert.ok(lstatSync(path).isFile(), "expected a regular file: " + name);
    return { name, path, sha256: fileSha256(path) };
  });
}

export const programDigests = (components) =>
  components.map(({ name, sha256 }) => ({ name, sha256 }));

// 路径只来自固定安装布局。按文件名核对最终打包的三项程序，允许构建清单乱序。
export function verifyProgramManifest(path, target, programs) {
  const bytes = readFileSync(path);
  const manifest = JSON.parse(bytes.toString("utf8"));
  assert.equal(manifest.target, target, "component target");
  assert.equal(manifest.version, pkg.version, "component version");
  const expected = componentMetadata(target);
  assert.equal(
    manifest.architecture,
    expected.architecture,
    "component architecture",
  );
  assert.equal(manifest.protocol, expected.protocol, "component protocol");
  assert.ok(
    Array.isArray(manifest.bundledNodePackages),
    "missing bundled packages",
  );
  const packages = new Map(
    manifest.bundledNodePackages.map((row) => [row.id, row]),
  );
  assert.equal(
    manifest.bundledNodePackages.length,
    expected.bundledNodePackages.length,
    "bundled package count",
  );
  for (const item of expected.bundledNodePackages)
    assert.deepEqual(
      packages.get(item.id),
      item,
      "bundled package: " + item.id,
    );
  assert.equal(manifest.components.length, programs.length, "component count");
  for (const { path, sha256 } of programs) {
    const name = basename(path);
    const built = manifest.components.find((row) => row.path === name);
    assert.equal(built?.sha256, sha256, "component digest: " + name);
  }
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyInstalledPrograms(resources, output, record) {
  const { target } = record;
  const components = installedPrograms(resources, target, record.layout);
  assert.deepEqual(
    programDigests(components),
    record.pairedPrograms,
    "installed program digests",
  );
  const componentsSha256 = verifyProgramManifest(
    join(output, "components.json"),
    target,
    components,
  );
  assert.equal(
    record.componentsSha256,
    componentsSha256,
    "component manifest digest",
  );
  return { components, componentsSha256 };
}

export function readInstalledPairing({
  resources,
  installer,
  notices,
  checkedFiles,
  target,
  source,
}) {
  assert.ok(
    source.cleanTrackedTree,
    "installed pairing requires a clean candidate",
  );
  const record = JSON.parse(readFileSync(notices, "utf8"));
  assert.equal(record.source, source.candidate, "installation candidate");
  assert.equal(record.target, target, "installation target");
  assert.equal(
    record.installerSha256,
    fileSha256(installer),
    "installer digest",
  );
  assert.ok(
    record.files?.length &&
      record.files.every(
        (file) =>
          file.issue === null &&
          /^[0-9a-f]{64}$/.test(file.expectedSha256) &&
          file.actualSha256 === file.expectedSha256,
      ),
    "incomplete notice check",
  );
  assert.deepEqual(
    record.files,
    checkedFiles,
    "incomplete or changed notice inventory",
  );
  const { components, componentsSha256 } = verifyInstalledPrograms(
    resources,
    dirname(notices),
    record,
  );
  const assets = join(resolve(resources), "browser-workbench");
  assert.deepEqual(
    builtWorkbench(assets),
    record.workbench,
    "installed workbench",
  );
  return {
    target,
    components,
    assets,
    installation: {
      layout: record.layout,
      componentsSha256,
      installerSha256: record.installerSha256,
      noticesSha256: fileSha256(notices),
    },
  };
}
