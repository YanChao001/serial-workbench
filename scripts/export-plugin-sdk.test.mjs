import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFile,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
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

async function checkBleExamples(handlers, manifest, project) {
  const signal = new AbortController().signal;
  const catalog = await handlers.get(manifest.id + ".discover")({
    params: {},
    signal,
  });
  const open = handlers.get(manifest.id + ".transport");
  for (const [name, mode, size] of [
    ["a", "request", 20],
    ["b", "command", 64],
  ]) {
    const params = JSON.parse(
      await readFile(join(project, "uart-" + name + ".json"), "utf8"),
    );
    assert.equal(params.mode, mode);
    assert.equal(params.revision, catalog.revision);
    const service = catalog.services.find(
      (item) => item.uuid === params.service,
    );
    assert.equal(service?.payloadBytes, size);
    const stream = await open({ params, signal });
    const io = { maxBytes: 128, waitMs: 0, signal };
    const bytes = Uint8Array.from({ length: size + 1 }, (_, index) => index);
    try {
      assert.equal(await stream.write({ ...io, bytes }), bytes.length);
      assert.deepEqual(await stream.read(io), bytes.slice(0, size));
      assert.deepEqual(await stream.read(io), bytes.slice(size));
    } finally {
      await stream.close();
    }
    assert.equal(await stream.read(io), null);
    assert.equal(await stream.write({ ...io, bytes }), 0);
  }
}

async function checkRegistration(file, manifest, template, project) {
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
    if (template === "ble-simulator") {
      await checkBleExamples(handlers, manifest, project);
    } else if (template === "chart") {
      const { samples } = await replayChart(register, manifest, {
        sessionId: "offline",
        sessionEpoch: "1",
      });
      assert.equal(samples.length, 4);
    } else if (template === "terminal") {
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
  const create = (...args) =>
    run(sdk, "scripts/create-sdk-plugin.mjs", ...args);
  const build = (project, output) =>
    run(sdk, "scripts/build-sdk-plugin.mjs", "examples/" + project, output);
  const assets = {
    terminal: ["ui/index.html", "ui/view.js", "ui/view.css"],
    chart: ["ui/index.html", "ui/view.js", "ui/view.css"],
    "ble-simulator": [],
    theme: ["themes/bench-teal.json"],
    framing: [],
  };
  const examples = join(sdk, "examples");
  async function snapshot(project) {
    const files = new Map();
    for (const entry of await readdir(join(examples, project), {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      files.set(path, await readFile(path));
    }
    return files;
  }
  async function editTerminal(project, overwrite) {
    const entry = join(examples, project, "main.ts");
    const edited = (await readFile(entry, "utf8")).replace(
      "Session identity required",
      "Edited outside the workspace",
    );
    await writeFile(entry, edited);
    assert.notEqual(overwrite().status, 0);
    assert.equal(await readFile(entry, "utf8"), edited);
  }
  async function checkBuild(project, name) {
    const files = assets[name];
    const output = join(root, project + ".zip");
    const built = build(project, output);
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const zip = await JSZip.loadAsync(await readFile(output), {
      checkCRC32: true,
    });
    const manifest = JSON.parse(
      await zip.file("manifest.json").async("string"),
    );
    const integrity = JSON.parse(
      await zip.file("integrity.json").async("string"),
    );
    assert.equal(integrity.id, manifest.id);
    assert.equal(integrity.version, manifest.version);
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
    const example = join(examples, project);
    for (const path of ["manifest.json", "LICENSE", "NOTICE", ...files]) {
      const content = await zip.file(path).async("nodebuffer");
      if (path === "ui/view.js") assert.ok(content.length > 0);
      else assert.deepEqual(content, await readFile(join(example, path)));
    }
    const entry = join(root, project + ".mjs");
    await writeFile(entry, await zip.file(manifest.main).async("nodebuffer"));
    await checkRegistration(entry, manifest, name, example);
    return manifest;
  }

  await writeFile(
    join(examples, "reference-terminal/local.txt"),
    "not a template file",
  );
  const initial = (await readdir(examples)).sort();
  for (const args of [
    ["terminal", "../escape"],
    ["terminal", "CON.test"],
    ["terminal", "lab." + "x".repeat(124)],
    ["chart", "lab.chart", "   "],
    ["unknown", "lab.test"],
    ["terminal", "swb.reference.terminal"],
  ])
    assert.notEqual(create(...args).status, 0, args.join(" "));
  assert.deepEqual((await readdir(examples)).sort(), initial);
  await assert.rejects(readdir(join(sdk, "escape")), { code: "ENOENT" });

  for (const name of Object.keys(assets)) {
    const template = "reference-" + name;
    const before = await snapshot(template);
    const id = "lab.demo." + name;
    const display = name === "theme" ? [] : ["Lab " + name];
    const created = create(name, id, ...display);
    assert.equal(created.status, 0, created.stdout + created.stderr);
    if (name === "terminal") {
      await assert.rejects(readFile(join(examples, id, "local.txt")), {
        code: "ENOENT",
      });
      await editTerminal(id, () => create(name, id));
    }
    const custom = await checkBuild(id, name);
    if (name === "chart")
      assert.doesNotMatch(custom.description, /export|CSV|SVG|PNG/i);
    assert.equal(custom.id, id);
    assert.equal(custom.version, "0.1.0");
    assert.equal(custom.displayName, display[0] ?? id);
    assert.deepEqual(await snapshot(template), before);

    if (name === "terminal") await editTerminal(template, () => exportKit(sdk));
    const reference = await checkBuild(template, name);
    assert.deepEqual(
      custom.contributes,
      JSON.parse(
        JSON.stringify(reference.contributes).replaceAll(reference.id, id),
      ),
    );
  }

  const existing = join(root, "reference-terminal.zip");
  const original = await readFile(existing);
  assert.notEqual(build("reference-terminal", existing).status, 0);
  assert.deepEqual(await readFile(existing), original);

  const invalid = join(root, "invalid.zip");
  const terminal = join(examples, "reference-terminal/main.ts");
  await appendFile(terminal, "\nexport const invalid: NodeRegister = 42;\n");
  const rejected = build("reference-terminal", invalid);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stdout + rejected.stderr, /NodeRegister|TS2322/);
  await assert.rejects(readFile(invalid), { code: "ENOENT" });
});
