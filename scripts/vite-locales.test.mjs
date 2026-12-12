import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { build, loadConfigFromFile } from "vite";
import { en } from "../src/i18n/en.ts";
import { zhCN } from "../src/i18n/zh-CN.ts";

const root = resolve(import.meta.dirname, "..");
for (const mode of ["production", "web-preview"]) {
  test(`Vite ${mode} shares locale keys while preserving every translation`, async () => {
    const loaded = await loadConfigFromFile(
      { command: "build", mode },
      resolve(root, "vite.config.ts"),
    );
    const plugin = loaded.config.plugins.find(
      (item) => item?.name === "packed-locales",
    );
    assert.ok(plugin);
    assert.equal(plugin.apply({}, { command: "serve", mode }), false);
    assert.equal(
      plugin.apply({ build: { watch: {} } }, { command: "build", mode }),
      false,
    );
    const result = await build({
      root,
      configFile: false,
      mode,
      publicDir: false,
      logLevel: "silent",
      plugins: [plugin],
      build: {
        write: false,
        lib: { entry: resolve(root, "src/i18n/registry.ts"), formats: ["es"] },
      },
    });
    const { output } = Array.isArray(result) ? result[0] : result;
    const entry = output.find((item) => item.type === "chunk" && item.isEntry);
    assert.equal(entry.code.split("nav.plugins").length - 1, 1);
    const { getLocale } = await import(
      "data:text/javascript;base64," +
        Buffer.from(entry.code).toString("base64")
    );
    assert.deepEqual(getLocale("en").messages, en);
    assert.deepEqual(getLocale("zh").messages, zhCN);
    assert.equal(getLocale("unknown").messages, getLocale("zh").messages);
  });
}
