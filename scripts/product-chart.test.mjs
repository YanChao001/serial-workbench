import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { writeViewValidators } from "./generate-host-contracts.mjs";
import { voltageFormats } from "../packages/plugin-sdk/examples/reference-chart/voltage-scale.ts";
import { VoltageWindow } from "../packages/plugin-sdk/examples/reference-chart/sample-window.ts";
import {
  chartPage,
  fileRead,
  unsignedChart,
} from "./test-fixtures/chart-assets.mjs";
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
const packagedCss = (version) =>
  read(source + (version === "0.1.3" ? "builtin-view-0.1.3.css" : "view.css"));
const readChart = () =>
  readShippedPackage("chart", source + "builtin-manifest.json");
const read = (path) => readFileSync(new URL(path, root));

// 仅在复现旧包时还原当时的会话字段和租约，当前候选始终编译工作区的完整契约。
async function rebuildChart013() {
  const schemas = JSON.parse(
    read("packages/contracts/src/generated/schemas.json"),
  );
  const definitions = schemas.schemas.SessionSnapshot.definitions;
  delete definitions.TransportCapabilities.properties.driverRs485;
  delete definitions.DriverRs485;
  definitions.LeaseKind.enum = [
    "ordinary",
    "transaction",
    "exclusive",
    "file_protocol",
  ];
  const artifacts = new Map();
  await writeViewValidators(artifacts, schemas);
  const result = await build({
    entryPoints: [source + frozenView],
    bundle: true,
    write: false,
    charset: "utf8",
    legalComments: "none",
    ...viewOptions,
    plugins: [
      {
        name: "chart-0.1.3",
        setup(builder) {
          builder.onLoad({ filter: /[\\/]view-validators\.mjs$/ }, () => ({
            contents: artifacts.get("view-validators.mjs"),
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].contents;
}

test("the bundled chart locks the shared implementation and a separate package identity", async () => {
  const { manifest, descriptor, archive } = readChart();
  const reference = JSON.parse(read(source + "manifest.json"));
  assert.equal(manifest.id, "swb.builtin.chart");
  assert.equal(descriptor.viewHtmlSha256, sha256(read(source + "index.html")));
  assert.equal(descriptor.viewCssSha256, sha256(packagedCss(manifest.version)));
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
  const view =
    manifest.version === "0.1.3"
      ? await rebuildChart013()
      : buildPackageEntry(source + "view.ts", viewOptions).bytes;
  assert.equal(sha256(view), descriptor.viewScriptSha256);

  const packaged = archiveReader(archive);
  for (const [path, expected] of [
    ["manifest.json", read(source + "builtin-manifest.json")],
    [manifest.main, backend],
    [manifest.webUi.entry, read(source + "index.html")],
    ["ui/view.css", packagedCss(manifest.version)],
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
  assert.equal(view.css, read(source + "view.css").toString("utf8"));
  if (manifest.version === "0.1.3")
    assert.notEqual(sha256(view.css), descriptor.viewCssSha256);
  else assert.equal(sha256(view.css), descriptor.viewCssSha256);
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

test("the current table consumes the shipped parser's derived feed across RX pages", async (t) => {
  const { manifest, archive } = readChart();
  const shipped = archiveReader(archive);
  const page = await chartPage({ sessionId: "port", sessionEpoch: "3" });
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
