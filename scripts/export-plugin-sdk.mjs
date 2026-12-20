import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { simulatedCatalog } from "../packages/plugin-sdk/examples/reference-ble-simulator/catalog.ts";

const root = resolve(import.meta.dirname, "..");
const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw new Error("Usage: pnpm plugin-sdk:export <new-directory>");

function copy(path, to = path) {
  const target = join(output, to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(root, path), target);
}

function json(path, value) {
  writeFileSync(join(output, path), JSON.stringify(value, null, 2) + "\n");
}

// Resolve from each package's own pnpm context. Never copy store links or other targets.
const versions = new Map();
function tool(name, requireFrom) {
  const file = realpathSync(requireFrom.resolve(name + "/package.json"));
  const { version, dependencies } = JSON.parse(readFileSync(file, "utf8"));
  if (versions.has(name)) {
    if (versions.get(name) !== version)
      throw new Error("Conflicting tool versions: " + name);
    return;
  }
  versions.set(name, version);
  cpSync(dirname(file), join(output, "node_modules", name), {
    recursive: true,
    filter(path) {
      return basename(path) !== "node_modules";
    },
  });
  const local = createRequire(file);
  for (const dep of Object.keys(dependencies ?? {})) tool(dep, local);
  if (name === "esbuild")
    tool("@esbuild/" + process.platform + "-" + process.arch, local);
}

const templates = {};
// 自建包使用通用 JSON 表单。只从随 SDK 交付的模拟目录派生示例，不执行用户项目。
function bleExamples() {
  const { revision, services } = simulatedCatalog();
  for (const [name, mode, file] of [
    ["UART A", "request", "uart-a.json"],
    ["UART B", "command", "uart-b.json"],
  ]) {
    const service = services.find((item) => item.name === name);
    const notify = service?.characteristics.find((item) => item.notify);
    const write = service?.characteristics.find((item) => item[mode]);
    if (!notify || !write)
      throw new Error("Missing simulated UART characteristics for " + name);
    json("examples/reference-ble-simulator/" + file, {
      revision,
      service: service.uuid,
      notify: notify.uuid,
      write: write.uuid,
      mode,
    });
    templates["ble-simulator"].files.push(file);
  }
}

function example(name, extra = {}) {
  const dest = "examples/reference-" + name;
  for (const file of ["LICENSE", "NOTICE"]) copy(file, dest + "/" + file);
  for (const [from, to] of Object.entries({
    "main.ts": "main.ts",
    "manifest.json": "manifest.json",
    ...extra,
  }))
    copy("packages/plugin-sdk/" + dest + "/" + from, dest + "/" + to);

  const { id } = JSON.parse(
    readFileSync(join(output, dest, "manifest.json"), "utf8"),
  );
  templates[name] = {
    id,
    files: [
      "LICENSE",
      "NOTICE",
      "main.ts",
      ...Object.values(extra),
      "tsconfig.json",
    ],
  };
  const base = { extends: "../../tsconfig.json", files: ["main.ts"] };
  json(dest + "/tsconfig.json", base);
  if (extra["view.ts"]) {
    templates[name].files.push("tsconfig.view.json");
    json(dest + "/tsconfig.view.json", {
      ...base,
      files: ["view.ts"],
      compilerOptions: { types: [], lib: ["ES2022", "DOM", "DOM.Iterable"] },
    });
  }
}

mkdirSync(output);
try {
  for (const file of [
    "LICENSE",
    "NOTICE",
    "scripts/build-sdk-plugin.mjs",
    "scripts/create-sdk-plugin.mjs",
    "scripts/pack-local-plugin.mjs",
  ])
    copy(file);
  copy("packages/plugin-sdk/offline.md", "README.md");
  for (const file of ["node.ts", "web.ts", "web-channel.ts"])
    copy("packages/plugin-sdk/src/" + file);
  for (const file of [
    "view.ts",
    "contract-validation-error.ts",
    "generated/types.ts",
    "generated/validators.mjs",
    "generated/view-validators.mjs",
    "generated/view-validators.d.mts",
  ])
    copy("packages/contracts/src/" + file);
  const { compilerOptions } = JSON.parse(
    readFileSync(join(root, "tsconfig.node.json"), "utf8"),
  );
  json("tsconfig.json", {
    compilerOptions: {
      ...compilerOptions,
      paths: {
        "@serial-workbench/plugin-sdk/node": [
          "./packages/plugin-sdk/src/node.ts",
        ],
        "@serial-workbench/plugin-sdk/web": [
          "./packages/plugin-sdk/src/web.ts",
        ],
        "@serial-workbench/contracts": [
          "./packages/contracts/src/generated/types.ts",
        ],
        "@serial-workbench/contracts/view": [
          "./packages/contracts/src/view.ts",
        ],
      },
    },
  });
  example("framing");
  example("theme", { "theme.json": "themes/bench-teal.json" });
  example("ble-simulator", {
    "catalog.ts": "catalog.ts",
    "stream.ts": "stream.ts",
  });
  bleExamples();
  const view = {
    "view.ts": "view.ts",
    "index.html": "ui/index.html",
    "view.css": "ui/view.css",
  };
  example("terminal", view);
  const chart = [
    "chart-geometry.ts",
    "csv.ts",
    "render-png.ts",
    "sample-statistics.ts",
    "sample-window.ts",
    "voltage-cycles.ts",
    "voltage-scale.ts",
    "window-statistics.ts",
  ];
  example("chart", {
    ...view,
    ...Object.fromEntries(chart.map((name) => [name, name])),
  });
  for (const name of ["typescript", "@types/node", "esbuild", "jszip"])
    tool(name, createRequire(import.meta.url));
  json("kit.json", {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    tools: Object.fromEntries(versions),
    templates,
  });
  console.log(output, process.version, process.platform, process.arch);
} catch (error) {
  rmSync(output, { recursive: true });
  throw error;
}
