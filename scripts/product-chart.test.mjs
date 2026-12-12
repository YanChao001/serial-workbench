import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { archiveReader } from "./bundled-archive.mjs";
import { register } from "../packages/plugin-sdk/examples/reference-chart/builtin.ts";
import { register as referenceRegister } from "../packages/plugin-sdk/examples/reference-chart/main.ts";
import {
  assertEsbuildDigest,
  buildPackageEntry,
  readShippedPackage,
  sha256,
} from "./test-fixtures/product-package.mjs";

const root = new URL("../", import.meta.url);
const source = "packages/plugin-sdk/examples/reference-chart/";
const backendOptions = { platform: "node", target: "node26", format: "esm" };
const viewOptions = { format: "iife", minify: true };
const frozenView = "builtin-view-0.1.3.ts";
const readChart = () =>
  readShippedPackage("chart", source + "builtin-manifest.json");
const read = (path) => readFileSync(new URL(path, root));

test("the bundled chart locks the shared implementation and a separate package identity", () => {
  const { manifest, descriptor, archive } = readChart();
  const reference = JSON.parse(read(source + "manifest.json"));
  assert.equal(manifest.id, "swb.builtin.chart");
  assert.equal(descriptor.viewHtmlSha256, sha256(read(source + "index.html")));
  assert.equal(descriptor.viewCssSha256, sha256(read(source + "view.css")));
  assert.deepEqual(manifest.permissions, reference.permissions);
  const registered = { actions: [], parsers: [], views: [] };
  register({
    actions: { register: (id) => registered.actions.push(id) },
    parsers: { register: (id) => registered.parsers.push(id) },
    contributions: { register: ({ views }) => registered.views.push(...views) },
  });
  assert.deepEqual(registered, {
    actions: manifest.contributes.actions.map(({ actionId }) => actionId),
    parsers: manifest.contributes.parsers.map(({ actionId }) => actionId),
    views: manifest.contributes.views.map(({ id }) => id),
  });
  const backend = assertEsbuildDigest(
    source + "builtin.ts",
    backendOptions,
    descriptor.compiledModuleSha256,
  );
  const view = assertEsbuildDigest(
    source + (manifest.version === "0.1.3" ? frozenView : "view.ts"),
    viewOptions,
    descriptor.viewScriptSha256,
  );

  const packaged = archiveReader(archive);
  for (const [path, expected] of [
    ["manifest.json", read(source + "builtin-manifest.json")],
    [manifest.main, backend],
    [manifest.webUi.entry, read(source + "index.html")],
    ["ui/view.css", read(source + "view.css")],
    ["ui/view.js", view],
  ]) {
    assert.ok(packaged(path)?.equals(expected), "chart.zip / " + path);
  }
});

test("unsigned chart builds reproduce the documented output and include the current sample window", (t) => {
  const { descriptor, manifest } = readChart();
  const compare = (entry, options, file) => {
    // 复现升级说明中的输出路径，再与无路径的内存构建逐项对照。两次均不落盘。
    const { bytes, inputs } = buildPackageEntry(source + entry, {
      ...options,
      outfile: ".cache/builtin-chart/" + file,
    });
    const digest = sha256(bytes);
    assertEsbuildDigest(source + entry, options, digest);
    t.diagnostic(
      `unsigned chart ${file} (${bytes.length} bytes) SHA-256 ${digest}`,
    );
    return { digest, inputs };
  };
  const backend = compare("builtin.ts", backendOptions, "main.js");
  const view = compare("view.ts", viewOptions, "view.js");
  assert.equal(backend.digest, descriptor.compiledModuleSha256);
  assert.ok(view.inputs[source + "sample-window.ts"]?.bytesInOutput > 0);
  assert.ok(!Object.hasOwn(view.inputs, source + frozenView));
  if (manifest.version === "0.1.3")
    assert.notEqual(view.digest, descriptor.viewScriptSha256);
});

test("reference and bundled CSV actions preserve decimal samples and exclusive source ranges", async () => {
  const origin = 9007199254740993n;
  const fileRead = (text, start, sequence) => ({
    kind: "rx",
    eventSeq: String(sequence),
    payload: {
      bytesBase64: Buffer.from(text).toString("base64"),
      byteStart: String(start),
      byteEnd: String(start + BigInt(text.length)),
    },
  });
  const first = "+900.00000000";
  const last = "00000001\r\n-0.5\n";
  const split = origin + BigInt(first.length);
  const eventSeq = 11n;
  const end = split + BigInt(last.length);
  const progress = [];
  const task = {
    signal: AbortSignal.timeout(2000),
    streams: {
      read: async ({ startEventSeq }) => {
        assert.equal(startEventSeq, String(eventSeq));
        return {
          events: [
            fileRead(first, origin, eventSeq),
            fileRead(last, split, eventSeq + 1n),
          ],
        };
      },
    },
    progress: { report: ({ completed }) => progress.push(completed) },
  };
  for (const [registerChart, id] of [
    [register, "swb.builtin.chart"],
    [referenceRegister, "swb.reference.chart"],
  ]) {
    const actions = new Map();
    registerChart({
      actions: { register: (name, handler) => actions.set(name, handler) },
      parsers: { register: () => {} },
      contributions: { register: () => {} },
    });
    const result = await actions.get(id + ".exportCsv")(
      {
        target: { hostId: "-data", sessionId: "port", sessionEpoch: "3" },
        params: { startEventSeq: String(eventSeq), sampleCount: 2 },
      },
      task,
    );
    assert.equal(
      Buffer.from(result, "base64").toString("utf8"),
      [
        "sample_index,value_v,host_id,session_id,session_epoch,event_start,event_end,byte_start,byte_end",
        `1,900.0000000000000001,'-data,port,3,11,13,${origin},${end - 5n}`,
        `2,-0.5,'-data,port,3,12,13,${end - 5n},${end}`,
        "",
      ].join("\r\n"),
    );
  }
  assert.deepEqual(progress, ["1", "2", "1", "2"]);
});
