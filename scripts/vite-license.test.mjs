import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { build, loadConfigFromFile } from "vite";

const root = resolve(import.meta.dirname, "..");

for (const mode of ["production", "web-preview"]) {
  test(`Vite ${mode} output carries the project license and third-party notices`, async (t) => {
    const temporary = mkdtempSync(
      join(realpathSync.native(tmpdir()), "serial-workbench-vite-license-"),
    );
    t.after(() => rmSync(temporary, { recursive: true, force: true }));
    const entry = join(temporary, "index.html");
    writeFileSync(
      entry,
      '<!doctype html><html><head></head><body><script type="module" src="./entry.js"></script></body></html>',
    );
    const require = createRequire(import.meta.url);
    writeFileSync(
      join(temporary, "entry.js"),
      `import React from ${JSON.stringify(require.resolve("react"))};console.log(React.version);`,
    );
    const loaded = await loadConfigFromFile(
      { command: "build", mode },
      join(root, "vite.config.ts"),
    );
    assert.ok(loaded);
    const output = join(
      temporary,
      mode === "web-preview" ? "dist-web" : "dist",
    );
    await build({
      root: temporary,
      configFile: false,
      publicDir: join(root, "public"),
      logLevel: "silent",
      plugins: loaded.config.plugins.filter(
        (plugin) => plugin?.name === "project-license-files",
      ),
      build: {
        outDir: output,
        license: loaded.config.build.license,
        emptyOutDir: true,
        minify: false,
        rolldownOptions: { input: entry },
      },
    });
    const manifest = JSON.parse(loaded.config.define.__WEB_NOTICES__);
    assert.equal(manifest.length, 8);
    for (const [fileName, source] of [
      [
        "licenses/code-highlighting.txt",
        "public/licenses/code-highlighting.txt",
      ],
      ["LICENSE", "LICENSE"],
      ["NOTICE", "NOTICE"],
      [
        "third-party/tauri-desktop-starter.LICENSE",
        "resources/third-party/tauri-desktop-starter.LICENSE",
      ],
      ["third-party/xterm.LICENSE", "resources/third-party/xterm.LICENSE"],
      [
        "third-party/xterm-addon-fit.LICENSE",
        "resources/third-party/xterm-addon-fit.LICENSE",
      ],
      ["third-party/yaml.LICENSE", "resources/third-party/yaml.LICENSE"],
      [
        "third-party/codemirror.LICENSE",
        "resources/third-party/codemirror.LICENSE",
      ],
    ]) {
      assert.equal(
        manifest.find((entry) => entry.path === fileName)?.sha256,
        createHash("sha256")
          .update(readFileSync(join(root, source)))
          .digest("hex"),
      );
      assert.ok(existsSync(join(output, fileName)), `Vite omitted ${fileName}`);
      assert.deepEqual(
        readFileSync(join(output, fileName)),
        readFileSync(join(root, source)),
      );
    }
    // Windows 上 LICENSES 也会命中随包的 licenses 目录，核对实际文件名。
    assert.equal(readdirSync(output).includes("LICENSES"), false);
    const inventory = readFileSync(
      join(output, "third-party/frontend-licenses.json"),
    );
    const html = readFileSync(join(output, "index.html"), "utf8");
    assert.deepEqual(
      Array.from(
        html.matchAll(
          /<meta name="swb-frontend-licenses-sha256" content="([a-f0-9]+)"/g,
        ),
        (match) => match[1],
      ),
      [createHash("sha256").update(inventory).digest("hex")],
    );
    const packages = JSON.parse(inventory.toString("utf8"));
    assert.equal(packages.length, 1);
    const [react] = packages;
    assert.equal(react.name, "react");
    assert.equal(react.version, require("react/package.json").version);
    assert.equal(react.identifier, "MIT");
    assert.equal(
      react.text.trim(),
      readFileSync(
        resolve(require.resolve("react"), "../LICENSE"),
        "utf8",
      ).trim(),
    );
  });
}
