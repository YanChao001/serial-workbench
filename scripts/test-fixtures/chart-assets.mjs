import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

export function shippedChart() {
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
  return {
    html: asset(manifest.webUi.entry, descriptor.viewHtmlSha256),
    css: asset("ui/view.css", descriptor.viewCssSha256),
    script: asset("ui/view.js", descriptor.viewScriptSha256),
    ...parserIdentity(manifest),
  };
}
