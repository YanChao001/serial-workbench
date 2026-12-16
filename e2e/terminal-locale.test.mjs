import assert from "node:assert/strict";
import test from "node:test";
import { latestViewLocale } from "./terminal-locale.mjs";

test("locale confirmation requires a fresh complete event from the same view", () => {
  const en = "[INFO] e2e_node_view_locale view=terminal locale=en\r\n";
  const zh = en.replace("locale=en", "locale=zh-CN");
  const start = en.length;
  const unrelated = en + en.replace("terminal", "terminal-2");
  assert.equal(latestViewLocale(unrelated.slice(start), "terminal"), undefined);
  const log = unrelated + zh + en.slice(0, -1);
  assert.equal(latestViewLocale(log.slice(start), "terminal"), "zh-CN");
  assert.equal(latestViewLocale((log + "\n").slice(start), "terminal"), "en");
});
