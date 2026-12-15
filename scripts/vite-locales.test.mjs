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
    const common = {
      root,
      configFile: false,
      mode,
      publicDir: false,
      logLevel: "silent",
      plugins: [plugin],
    };
    const registry = resolve(root, "src/i18n/registry.ts");
    const result = await build({
      ...common,
      build: {
        write: false,
        lib: { entry: registry, formats: ["es"] },
      },
    });
    const { output } = Array.isArray(result) ? result[0] : result;
    const entry = output.find((item) => item.type === "chunk" && item.isEntry);
    assert.equal(entry.code.split("nav.plugins").length - 1, 1);
    const { getLocale } = await import(
      "data:text/javascript;base64," +
        Buffer.from(entry.code).toString("base64")
    );
    for (const lang of ["zh", "en"])
      assert.deepEqual(
        Object.keys(getLocale(lang).messages),
        Object.keys(zhCN),
      );
    assert.deepEqual(getLocale("en").messages, en);
    assert.deepEqual(getLocale("zh").messages, zhCN);
    assert.equal(getLocale("unknown").messages, getLocale("zh").messages);

    // 注册表和翻译兜底独立打包时，仍应从同一分块取得中文词典。
    const split = await build({
      ...common,
      build: {
        write: false,
        rolldownOptions: {
          ...loaded.config.build.rolldownOptions,
          // 多入口库默认 strict 与应用的非递归拆包冲突，保留入口导出并允许共享依赖。
          preserveEntrySignatures: "allow-extension",
        },
        lib: {
          entry: {
            registry,
            translate: resolve(root, "src/i18n/translate.ts"),
          },
          formats: ["es"],
        },
      },
    });
    const chunks = (Array.isArray(split) ? split[0] : split).output.filter(
      (item) => item.type === "chunk",
    );
    const locales = chunks.filter((chunk) =>
      chunk.moduleIds.some((id) =>
        id.replaceAll("\\", "/").endsWith("/src/i18n/zh-CN.ts"),
      ),
    );
    assert.equal(locales.length, 1);
    const entries = chunks.filter((chunk) => chunk.isEntry);
    assert.equal(entries.length, 2);
    for (const chunk of entries) {
      assert.ok(chunk.imports.includes(locales[0].fileName));
      assert.ok(
        chunk.exports.includes(
          chunk.name === "registry" ? "getLocale" : "createTranslator",
        ),
      );
    }
  });
}
