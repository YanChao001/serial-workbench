import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  extractRuntimeArchive,
  prepareNodeRuntime,
} from "./node-runtime-prepare.mjs";

const root = resolve(import.meta.dirname, "..");
test(
  "Windows extracts ZIP entries using system tar with another tar earlier in PATH",
  {
    skip: process.platform !== "win32",
  },
  (t) => {
    const folder = mkdtempSync(join(tmpdir(), "Node runtime ZIP "));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const source = join(folder, "source");
    const output = join(folder, "output");
    const tools = join(folder, "tools");
    for (const directory of [source, output, tools]) mkdirSync(directory);
    writeFileSync(join(source, "node.exe"), "synthetic executable");
    writeFileSync(join(source, "LICENSE"), "synthetic license");
    writeFileSync(join(source, "unused.txt"), "not selected");
    const archive = join(folder, "runtime archive.zip");
    const systemTar = join(process.env.SystemRoot, "System32", "tar.exe");
    const created = spawnSync(
      systemTar,
      ["-caf", archive, "node.exe", "LICENSE", "unused.txt"],
      { cwd: source, encoding: "utf8", windowsHide: true },
    );
    assert.equal(created.status, 0, created.error?.message ?? created.stderr);

    const priorPath = process.env.Path;
    writeFileSync(join(tools, "tar.exe"), "unsupported archive tool");
    process.env.Path = tools;
    t.after(() => {
      if (priorPath === undefined) delete process.env.Path;
      else process.env.Path = priorPath;
    });
    assert.notEqual(spawnSync("tar", ["--version"], { cwd: tools }).status, 0);

    const logBase = join(folder, "extraction");
    extractRuntimeArchive(archive, output, ["node.exe", "LICENSE"], logBase);
    assert.equal(
      readFileSync(join(output, "node.exe"), "utf8"),
      "synthetic executable",
    );
    assert.equal(
      readFileSync(join(output, "LICENSE"), "utf8"),
      "synthetic license",
    );
    assert.equal(existsSync(join(output, "unused.txt")), false);
    assert.equal(readFileSync(logBase + ".stderr", "utf8"), "");
  },
);

test("refuses unknown targets and altered cached archives before extraction", (t) => {
  const cache = mkdtempSync(join(tmpdir(), "node-runtime-input-"));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  assert.throws(
    () =>
      prepareNodeRuntime({ root, target: "unknown", archiveDirectory: cache }),
    /target/i,
  );
  const release = JSON.parse(
    readFileSync(join(root, "resources/runtime/node-release.json"), "utf8"),
  );
  const spec = release.targets[0];
  writeFileSync(join(cache, spec.archive.name), "not the official archive");
  assert.throws(
    () =>
      prepareNodeRuntime({
        root,
        target: spec.target,
        archiveDirectory: cache,
      }),
    /archive.*size|archive.*hash/i,
  );
});

test("refuses publication outside the repository or onto its root", () => {
  const common = {
    root,
    target: "x86_64-pc-windows-msvc",
    archiveDirectory: root,
  };
  for (const outputDirectory of [root, resolve(root, "..", "outside-runtime")])
    assert.throws(
      () => prepareNodeRuntime({ ...common, outputDirectory }),
      /outside|root|publication/i,
    );
  if (process.platform === "win32")
    assert.throws(
      () =>
        prepareNodeRuntime({
          ...common,
          outputDirectory: realpathSync(root).toUpperCase(),
        }),
      /outside|root|publication/i,
    );
});
