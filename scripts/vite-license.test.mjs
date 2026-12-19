import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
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
      join(tmpdir(), "serial-workbench-vite-license-"),
    );
    t.after(() => rmSync(temporary, { recursive: true, force: true }));
    const entry = join(temporary, "entry.js");
    const require = createRequire(import.meta.url);
    writeFileSync(
      entry,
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
      publicDir: false,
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
    for (const [fileName, source] of [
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
      assert.ok(existsSync(join(output, fileName)), `Vite omitted ${fileName}`);
      assert.deepEqual(
        readFileSync(join(output, fileName)),
        readFileSync(join(root, source)),
      );
    }
    assert.equal(existsSync(join(output, "LICENSES")), false);
    const packages = JSON.parse(
      readFileSync(join(output, "third-party/frontend-licenses.json"), "utf8"),
    );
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
