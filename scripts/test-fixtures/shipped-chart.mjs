import assert from "node:assert/strict";
import { archiveReader } from "../bundled-archive.mjs";
import { readShippedPackage, sha256 } from "./product-package.mjs";

export function shippedChart() {
  const { manifest, archive, descriptor } = readShippedPackage(
    "chart",
    "packages/plugin-sdk/examples/reference-chart/builtin-manifest.json",
  );
  assert.equal(manifest.id, "swb.builtin.chart");
  const packaged = archiveReader(archive);
  function asset(name, digest) {
    const bytes = packaged(name);
    assert.ok(bytes, name);
    assert.equal(sha256(bytes), digest, name);
    return bytes.toString("utf8");
  }
  // 先确认归档内清单与校验过的产品清单一致，视图资源只从 ZIP 读取。
  asset("manifest.json", descriptor.manifestSha256);
  const view = manifest.contributes.views.find(
    (item) => item.feed === "derived",
  );
  assert.ok(manifest.webUi && view?.actionId);
  return {
    html: asset(manifest.webUi.entry, descriptor.viewHtmlSha256),
    css: asset("ui/view.css", descriptor.viewCssSha256),
    script: asset("ui/view.js", descriptor.viewScriptSha256),
    parserId: view.actionId,
    parserVersion: manifest.version,
  };
}
