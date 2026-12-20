import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { validateDerivedPublishParams } from "../../packages/contracts/src/generated/validators.mjs";
import { parseViewDerivedPage } from "../../packages/contracts/src/view.ts";
import { register } from "../../packages/plugin-sdk/examples/reference-chart/builtin.ts";
import { archiveReader } from "../bundled-archive.mjs";
import {
  buildPackageEntry,
  readShippedPackage,
  sha256,
} from "./product-package.mjs";

const source = "packages/plugin-sdk/examples/reference-chart/";
const root = new URL("../../", import.meta.url);
function chartManifest() {
  const chart = readShippedPackage("chart", source + "builtin-manifest.json");
  assert.equal(chart.manifest.id, "swb.builtin.chart");
  return chart;
}

function parserIdentity(manifest) {
  const view = manifest.contributes.views.find(
    (item) => item.feed === "derived",
  );
  assert.ok(manifest.webUi && view?.actionId);
  return { parserId: view.actionId, parserVersion: manifest.version };
}

// 只替换待验视图，样本仍来自随包解析器。内存构建不代表签名交付。
export function unsignedChart() {
  const { manifest } = chartManifest();
  const read = (name) => readFileSync(new URL(source + name, root), "utf8");
  const { bytes, inputs } = buildPackageEntry(source + "view.ts", {
    format: "iife",
    minify: true,
    outfile: ".cache/builtin-chart/view.js",
  });
  return {
    ...parserIdentity(manifest),
    html: read("index.html"),
    css: read("view.css"),
    script: Buffer.from(bytes).toString("utf8"),
    inputs,
  };
}

function packagedChart() {
  const { manifest, archive, descriptor } = chartManifest();
  const packaged = archiveReader(archive);
  function asset(name, digest) {
    const bytes = packaged(name);
    assert.ok(bytes, name);
    assert.equal(sha256(bytes), digest, name);
    return bytes.toString("utf8");
  }
  // 先确认归档内清单与校验过的产品清单一致，视图资源只从 ZIP 读取。
  asset("manifest.json", descriptor.manifestSha256);
  return { manifest, descriptor, asset };
}

export function shippedChart() {
  const { manifest, descriptor, asset } = packagedChart();
  return {
    html: asset(manifest.webUi.entry, descriptor.viewHtmlSha256),
    css: asset("ui/view.css", descriptor.viewCssSha256),
    script: asset("ui/view.js", descriptor.viewScriptSha256),
    ...parserIdentity(manifest),
  };
}

export const fileRead = (text, start, sequence) => ({
  kind: "rx",
  eventSeq: String(sequence),
  payload: {
    bytesBase64: Buffer.from(text).toString("base64"),
    byteStart: String(start),
    byteEnd: String(start + BigInt(Buffer.byteLength(text))),
  },
});

async function replay(registerChart, { parserId, parserVersion }, target) {
  const parsers = new Map();
  registerChart({
    parsers: { register: (id, handler) => parsers.set(id, handler) },
    actions: { register() {} },
    contributions: { register() {} },
  });
  const origin = 9007199254740993n;
  const events = [
    fileRead("12.", origin, 11),
    fileRead("50\r\n-0.25\n", origin + 3n, 12),
    fileRead("0.000001\n-0.000002\n", origin + 13n, 13),
  ];
  const samples = [];
  const receipt = await parsers.get(parserId)(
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
              parserId,
              parserVersion,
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
        operationId: "chart-operation",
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

  assert.deepEqual(
    page.samples.map(({ position, value, provenance }) => [
      position,
      value,
      provenance.unit,
    ]),
    [
      ["1", 12.5, "V"],
      ["2", -0.25, "V"],
      ["3", 0.000001, "V"],
      ["4", -0.000002, "V"],
    ],
  );
  return page;
}

export function replayChart(
  registerChart,
  manifest,
  { sessionId, sessionEpoch },
) {
  return replay(registerChart, parserIdentity(manifest), {
    hostId: "host",
    sessionId,
    sessionEpoch,
  });
}

// 测试只加载本进程从仓库示例生成的 ZIP。后台、清单与视图都取自同一归档。
export async function buildOfflineChart() {
  const dir = mkdtempSync(join(tmpdir(), "swb-chart-"));
  const kit = join(dir, "offline kit");
  const archive = join(dir, "chart.zip");
  const env = { ...process.env, NODE_PATH: "", ESBUILD_BINARY_PATH: "" };
  try {
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("../export-plugin-sdk.mjs", import.meta.url)),
        kit,
      ],
      { cwd: dir, env, windowsHide: true },
    );
    const id = "lab.demo.voltage";
    execFileSync(
      process.execPath,
      ["scripts/create-sdk-plugin.mjs", "chart", id, "Bench voltage"],
      { cwd: kit, env, windowsHide: true },
    );
    execFileSync(
      process.execPath,
      ["scripts/build-sdk-plugin.mjs", "examples/" + id, archive],
      { cwd: kit, env, windowsHide: true },
    );
    const zip = await JSZip.loadAsync(readFileSync(archive), {
      checkCRC32: true,
    });
    const asset = (name) => zip.file(name).async("string");
    const manifest = JSON.parse(await asset("manifest.json"));
    assert.equal(manifest.id, id);
    assert.equal(parserIdentity(manifest).parserId, id + ".sample");
    assert.equal(manifest.contributes.views[0].id, id + ".view");
    const code = await zip.file(manifest.main).async("base64");
    const { register } = await import("data:text/javascript;base64," + code);
    return {
      assets: {
        ...parserIdentity(manifest),
        html: await asset(manifest.webUi.entry),
        css: await asset("ui/view.css"),
        script: await asset("ui/view.js"),
      },
      pageFor: (session) => replayChart(register, manifest, session),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function chartPage({ sessionId, sessionEpoch }) {
  const { manifest, descriptor, asset } = packagedChart();
  const identity = parserIdentity(manifest);
  const target = { hostId: "host", sessionId, sessionEpoch };
  // 仅从已校验归档读取后端，按入口摘要核对后在内存中运行。
  const code = asset(manifest.main, descriptor.compiledModuleSha256);
  const shipped = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
  const page = await replay(shipped.register, identity, target);
  assert.deepEqual(page, await replay(register, identity, target));
  return page;
}
