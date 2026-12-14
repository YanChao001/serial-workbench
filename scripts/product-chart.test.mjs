import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateDerivedPublishParams } from "../packages/contracts/src/generated/validators.mjs";
import { parseViewDerivedPage } from "../packages/contracts/src/view.ts";
import { voltageFormats } from "../packages/plugin-sdk/examples/reference-chart/voltage-scale.ts";
import { VoltageWindow } from "../packages/plugin-sdk/examples/reference-chart/sample-window.ts";
import { unsignedChart } from "./test-fixtures/chart-assets.mjs";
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
  // 对照升级说明的输出路径与无输出路径的内存构建，浏览器也运行同一候选。
  const compare = (entry, options, file, output) => {
    const digest = sha256(output);
    const bytes = assertEsbuildDigest(source + entry, options, digest);
    t.diagnostic(
      `unsigned chart ${file} (${bytes.length} bytes) SHA-256 ${digest}`,
    );
    return digest;
  };
  const backend = buildPackageEntry(source + "builtin.ts", {
    ...backendOptions,
    outfile: ".cache/builtin-chart/main.js",
  });
  const view = unsignedChart();
  const backendDigest = compare(
    "builtin.ts",
    backendOptions,
    "main.js",
    backend.bytes,
  );
  const viewDigest = compare("view.ts", viewOptions, "view.js", view.script);
  assert.equal(view.parserVersion, manifest.version);
  assert.equal(view.parserId, manifest.contributes.parsers[0].actionId);
  assert.equal(sha256(view.html), descriptor.viewHtmlSha256);
  assert.equal(sha256(view.css), descriptor.viewCssSha256);
  assert.equal(backendDigest, descriptor.compiledModuleSha256);
  for (const file of [
    "sample-window.ts",
    "voltage-scale.ts",
    "window-statistics.ts",
  ])
    assert.ok(view.inputs[source + file]?.bytesInOutput > 0, file);
  assert.ok(!Object.hasOwn(view.inputs, source + frozenView));
  if (manifest.version === "0.1.3")
    assert.notEqual(viewDigest, descriptor.viewScriptSha256);
});

const fileRead = (text, start, sequence) => ({
  kind: "rx",
  eventSeq: String(sequence),
  payload: {
    bytesBase64: Buffer.from(text).toString("base64"),
    byteStart: String(start),
    byteEnd: String(start + BigInt(Buffer.byteLength(text))),
  },
});

test("the current table consumes the bundled parser's derived feed across RX pages", async (t) => {
  const { archive } = readChart();
  const shipped = archiveReader(archive);
  const manifest = JSON.parse(shipped("manifest.json"));
  const [view] = manifest.contributes.views;
  assert.equal(view.feed, "derived");
  const parsers = new Map();
  register({
    parsers: { register: (id, handler) => parsers.set(id, handler) },
    actions: { register() {} },
    contributions: { register() {} },
  });
  const target = { hostId: "host", sessionId: "port", sessionEpoch: "3" };
  const origin = 9007199254740993n;
  const events = [
    fileRead("12.", origin, 11),
    fileRead("50\r\n-0.25\n", origin + 3n, 12),
    fileRead("0.000001\n-0.000002\n", origin + 13n, 13),
  ];
  const samples = [];
  const receipt = await parsers.get(view.actionId)(
    { target, params: { startEventSeq: "11", sampleCount: 4 } },
    {
      signal: AbortSignal.timeout(2000),
      progress: { report() {} },
      streams: {
        read({ startEventSeq }) {
          const event = events.shift();
          assert.equal(event?.eventSeq, startEventSeq);
          return {
            events: [event],
            nextEventSeq: String(BigInt(startEventSeq) + 1n),
            hasMore: events.length > 0,
          };
        },
        publishDerived(params) {
          assert.ok(validateDerivedPublishParams(params));
          const { value, ...metadata } = params;
          assert.deepEqual(metadata.quality, ["complete", "transformed"]);
          const position = String(samples.length + 1);
          // 按 Host 的 commit_task_sample 补全调用所绑定的来源信息。
          samples.push({
            position,
            value,
            provenance: {
              ...metadata,
              parserId: view.actionId,
              parserVersion: manifest.version,
              configurationDigest: "0".repeat(64),
            },
          });
          return { position };
        },
      },
    },
  );
  assert.deepEqual(receipt, { samples: 4, lastPosition: "4" });
  const page = parseViewDerivedPage({
    ok: true,
    result: {
      kind: "stream_derived_read",
      value: {
        operationId: "chart-sample",
        instanceEpoch: "1",
        samples,
        nextPosition: receipt.lastPosition,
        hasMore: false,
      },
    },
  });
  const span = (eventStart, eventEnd, from, to) => [
    {
      ...target,
      direction: "rx",
      eventStart,
      eventEnd,
      byteStart: String(origin + from),
      byteEnd: String(origin + to),
    },
  ];
  assert.deepEqual(
    page.samples.map(({ provenance }) => provenance.sources),
    [
      span("11", "13", 0n, 7n),
      span("12", "13", 7n, 13n),
      span("13", "14", 13n, 22n),
      span("13", "14", 22n, 32n),
    ],
  );

  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM(shipped(manifest.webUi.entry).toString("utf8"));
  t.after(() => window.close());
  const table = window.document.querySelector("#values");
  const trace = new VoltageWindow();
  trace.append(page, table, voltageFormats("en").reading);
  assert.deepEqual(
    Array.from(table.rows, (row) =>
      Array.from(row.cells, (cell) => cell.textContent),
    ),
    [
      ["1", "12.5"],
      ["2", "-0.25"],
      ["3", "0.000001"],
      ["4", "-0.000002"],
    ],
  );
});

test("reference and bundled CSV actions preserve decimal samples and exclusive source ranges", async () => {
  const origin = 9007199254740993n;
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
