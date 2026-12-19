import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import JSZip from "jszip";
import chart from "../packages/plugin-sdk/examples/reference-chart/manifest.json" with { type: "json" };
import { packLocalPlugin } from "./pack-local-plugin.mjs";

async function stage(t) {
  const dir = await mkdtemp(join(tmpdir(), "swb-pack-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const folder of ["dist", "ui"]) await mkdir(join(dir, folder));
  await writeFile(join(dir, "manifest.json"), JSON.stringify(chart));
  for (const name of [
    chart.main,
    chart.webUi.entry,
    ...chart.notices,
    "ui/view.js",
    ".env",
  ]) {
    await writeFile(join(dir, name), "example " + name);
  }
  return dir;
}

test("CLI packs only declared inputs, with stable metadata and exclusive output", async (t) => {
  const dir = await stage(t);
  const out = join(dir, "chart.zip");
  const run = () =>
    spawnSync(
      process.execPath,
      ["scripts/pack-local-plugin.mjs", dir, out, "ui/view.js"],
      { encoding: "utf8", windowsHide: true },
    );
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const bytes = await readFile(out);
  assert.ok(
    first.stdout.includes(createHash("sha256").update(bytes).digest("hex")),
  );
  assert.deepEqual(await packLocalPlugin(dir, ["ui/view.js"]), bytes);
  const zip = await JSZip.loadAsync(bytes);
  const integrity = JSON.parse(
    await zip.file("integrity.json").async("string"),
  );
  const names = [
    "LICENSE",
    "NOTICE",
    "dist/main.mjs",
    "manifest.json",
    "ui/index.html",
    "ui/view.js",
  ];
  assert.deepEqual(
    Object.keys(zip.files).sort(),
    [...names, "integrity.json"].sort(),
  );
  assert.equal(integrity.id, chart.id);
  assert.equal(integrity.source, "local");
  assert.equal(integrity.keyId, "local-unverified");
  assert.deepEqual(
    integrity.files.map((item) => item.path),
    names,
  );
  for (const { path, size, sha256 } of integrity.files) {
    const content = await zip.file(path).async("nodebuffer");
    assert.deepEqual(content, await readFile(join(dir, path)));
    assert.equal(String(content.length), size);
    assert.equal(createHash("sha256").update(content).digest("hex"), sha256);
  }
  await writeFile(join(dir, chart.main), "changed");
  assert.match(run().stderr, /EEXIST/);
  assert.deepEqual(await readFile(out), bytes);
});

test("SDK rejects missing or ambiguous inputs before packaging", async (t) => {
  const dir = await stage(t);
  for (const asset of [
    "../outside",
    "C:/tmp",
    "ui\\x",
    "/x",
    "COM1.txt",
    "ui/x.",
    "ui//x",
  ]) {
    await assert.rejects(packLocalPlugin(dir, [asset]), /Invalid package path/);
  }
  for (const asset of [
    "SIGNATURE.json",
    "integrity.json",
    "Manifest.json",
    "UI/x",
    "dist",
    "notice",
    "ui/index.html/x",
  ]) {
    await assert.rejects(
      packLocalPlugin(dir, [asset]),
      /Conflicting package path/,
    );
  }
  await assert.rejects(packLocalPlugin(dir, ["missing"]), /ENOENT/);
  await symlink(join(dir, "ui"), join(dir, "link"), "junction");
  await assert.rejects(
    packLocalPlugin(dir, ["link/view.js"]),
    /Linked package path/,
  );
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({ ...chart, main: "../main.js" }),
  );
  await assert.rejects(packLocalPlugin(dir), /Invalid/);
  await writeFile(join(dir, "manifest.json"), "{}");
  await assert.rejects(packLocalPlugin(dir), /Invalid manifest.json/);
});
