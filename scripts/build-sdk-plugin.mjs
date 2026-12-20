import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { packLocalPlugin, writeLocalPlugin } from "./pack-local-plugin.mjs";

const [project, output] = process.argv.slice(2);
if (!project || !output || process.argv.length !== 4)
  throw new Error(
    "Usage: node scripts/build-sdk-plugin.mjs <project> <new.zip>",
  );
const kit = resolve(import.meta.dirname, "..");
const { node, platform, arch } = JSON.parse(
  readFileSync(join(kit, "kit.json"), "utf8"),
);
if (
  platform !== process.platform ||
  arch !== process.arch ||
  node !== process.version
)
  throw new Error("This SDK needs " + [node, platform, arch].join(" "));

async function compile(browser) {
  const cwd = resolve(project);
  const tsconfig = browser ? "tsconfig.view.json" : "tsconfig.json";
  execFileSync(
    process.execPath,
    [
      join(kit, "node_modules/typescript/bin/tsc"),
      "--project",
      tsconfig,
      "--noEmit",
    ],
    { cwd, stdio: "inherit", windowsHide: true },
  );
  const result = await build({
    absWorkingDir: cwd,
    entryPoints: [browser ? "view.ts" : "main.ts"],
    tsconfig,
    bundle: true,
    write: false,
    platform: browser ? "browser" : "node",
    target: browser ? "es2022" : "node26",
    format: browser ? "iife" : "esm",
  });
  return result.outputFiles[0].contents;
}

const bytes = await packLocalPlugin(project, [], async ({ main, webUi }) => {
  if (main !== "dist/main.mjs" || (webUi && webUi.entry !== "ui/index.html"))
    throw new Error("Expected dist/main.mjs and optional ui/index.html");
  const files = new Map([[main, await compile(false)]]);
  if (webUi) files.set("ui/view.js", await compile(true));
  return { files, assets: webUi ? ["ui/view.css"] : [] };
});
await writeLocalPlugin(output, bytes);
