import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import { replayChart } from "./test-fixtures/chart-assets.mjs";

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NODE_PATH: "", ESBUILD_BINARY_PATH: "" },
    windowsHide: true,
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result;
}

async function checkRegistration(file, manifest) {
  const { register } = await import(pathToFileURL(file).href);
  const handlers = new Map();
  const record = (id, handler) => handlers.set(id, handler);
  const cleanup = await register({
    actions: { register: record },
    queries: { register: record },
    transports: { register: record },
    parsers: { register: record },
    configuration: { registerQuery: record },
    contributions: {
      register(selection) {
        for (const key of ["views", "themes"])
          assert.deepEqual(
            selection[key],
            manifest.contributes[key].map((item) => item.id),
          );
      },
    },
  });
  try {
    for (const key of [
      "actions",
      "queries",
      "transports",
      "parsers",
      "configuration",
    ])
      for (const { actionId } of manifest.contributes[key])
        assert.equal(typeof handlers.get(actionId), "function", actionId);
    if (manifest.id === "swb.reference.chart") {
      const { samples } = await replayChart(register, manifest, {
        sessionId: "offline",
        sessionEpoch: "1",
      });
      assert.equal(samples.length, 4);
    } else if (manifest.webUi) {
      const open = handlers.get(manifest.contributes.views[0].actionId);
      assert.throws(() => open({ target: {} }), /Edited outside the workspace/);
    }
  } finally {
    await cleanup();
  }
}

test("exported SDK builds five examples across four extension types outside the workspace", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "swb-sdk-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sdk = join(root, "author kit");
  const exportKit = (dir) =>
    run(process.cwd(), "scripts/export-plugin-sdk.mjs", dir);
  const staging = join(root, "staging");
  const result = exportKit(staging);
  assert.equal(result.status, 0, result.stderr);
  await rename(staging, sdk);
  const terminal = join(sdk, "examples/reference-terminal/main.ts");
  const edited = (await readFile(terminal, "utf8")).replace(
    "Session identity required",
    "Edited outside the workspace",
  );
  await writeFile(terminal, edited);
  assert.notEqual(exportKit(sdk).status, 0);
  assert.equal(await readFile(terminal, "utf8"), edited);

  const build = (name, output) =>
    run(
      sdk,
      "scripts/build-sdk-plugin.mjs",
      "examples/reference-" + name,
      output,
    );
  const assets = {
    terminal: ["ui/index.html", "ui/view.js", "ui/view.css"],
    chart: ["ui/index.html", "ui/view.js", "ui/view.css"],
    "ble-simulator": [],
    theme: ["themes/bench-teal.json"],
    framing: [],
  };
  for (const [name, files] of Object.entries(assets)) {
    const output = join(root, name + ".zip");
    const built = build(name, output);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const zip = await JSZip.loadAsync(await readFile(output), {
      checkCRC32: true,
    });
    const manifest = JSON.parse(
      await zip.file("manifest.json").async("string"),
    );
    assert.deepEqual(
      Object.keys(zip.files).sort(),
      [
        "manifest.json",
        "integrity.json",
        "LICENSE",
        "NOTICE",
        "dist/main.mjs",
        ...files,
      ].sort(),
    );
    const example = join(sdk, "examples/reference-" + name);
    for (const path of ["manifest.json", "LICENSE", "NOTICE", ...files]) {
      const content = await zip.file(path).async("nodebuffer");
      if (path === "ui/view.js") assert.ok(content.length > 0);
      else assert.deepEqual(content, await readFile(join(example, path)));
    }
    const entry = join(root, name + ".mjs");
    await writeFile(entry, await zip.file(manifest.main).async("nodebuffer"));
    await checkRegistration(entry, manifest);
  }

  const existing = join(root, "terminal.zip");
  const original = await readFile(existing);
  assert.notEqual(build("terminal", existing).status, 0);
  assert.deepEqual(await readFile(existing), original);

  const invalid = join(root, "invalid.zip");
  await writeFile(
    terminal,
    edited + "\nexport const invalid: NodeRegister = 42;\n",
  );
  const rejected = build("terminal", invalid);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stdout + rejected.stderr, /NodeRegister|TS2322/);
  await assert.rejects(readFile(invalid), { code: "ENOENT" });
});
