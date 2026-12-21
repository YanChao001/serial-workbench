import assert from "node:assert/strict";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileSha256 } from "./artifact-lib.mjs";
import { COMPONENTS } from "./components-build.mjs";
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
  const components = installedPrograms(resources, target, record.layout);
  assert.deepEqual(
    programDigests(components),
    record.pairedPrograms,
    "installed program digests",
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
      installerSha256: record.installerSha256,
      noticesSha256: fileSha256(notices),
    },
  };
}
