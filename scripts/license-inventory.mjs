#!/usr/bin/env node
// node scripts/license-inventory.mjs [dist] > inventory.json
// 锁文件包含构建工具及其他平台依赖。声明、随附材料与实际分发范围分别核对。
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse as toml } from "smol-toml";
import { projectFile } from "./fs-utils.mjs";
import { loadNodeRuntimeLibrary } from "./node-runtime-library-source.mjs";
import { loadNodeRuntimeRelease } from "./node-runtime-source.mjs";

// yaml 已由协议 SDK 固定版本，按该工作区的依赖解析。
const { parseAllDocuments } = createRequire(
  new URL("../packages/plugin-sdk/package.json", import.meta.url),
)("yaml");
const text = (path) => readFileSync(path, "utf8");

function optional(read) {
  try {
    return read();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function directories(path) {
  return (optional(() => readdirSync(path, { withFileTypes: true })) ?? [])
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

function describe(locked, manifest) {
  const license = manifest?.license ?? manifest?.licenses ?? null;
  const licenseFile = manifest?.["license-file"] ?? null;
  const missing = !manifest
    ? "manifest"
    : !license && !licenseFile
      ? "declaration"
      : null;
  return { ...locked, license, licenseFile, missing };
}

export function npmInventory(lock, store) {
  // pnpm 12 将包管理器与工作区放在独立的 YAML 文档中。
  const locked = [];
  for (const doc of parseAllDocuments(lock)) {
    if (doc.errors.length) throw doc.errors[0];
    const data = doc.toJS();
    if (data.lockfileVersion !== "9.0" || !data.packages) {
      throw new Error("Expected pnpm lockfile v9 with package records");
    }
    const tool = Object.values(data.importers).some(
      (item) => item.packageManagerDependencies,
    );
    for (const [id, item] of Object.entries(data.packages)) {
      const split = id.lastIndexOf("@");
      if (split <= 0 || !item.resolution)
        throw new Error("Unexpected pnpm package " + id);
      locked.push({
        name: id.slice(0, split),
        version: id.slice(split + 1),
        group: tool ? "package-manager" : "workspace",
        source: item.resolution.tarball ?? "npm-registry",
        integrity: item.resolution.integrity ?? null,
        patch: data.patchedDependencies?.[id] ?? null,
      });
    }
  }

  // 虚拟目录名可能含截断的 peer 摘要。只读包自身目录，按清单的完整名称和版本匹配。
  const names = new Set(locked.map((item) => item.name));
  const manifests = new Map();
  for (const entry of directories(store)) {
    if (entry === "node_modules") continue;
    const folder = join(store, entry, "node_modules");
    for (const scope of directories(folder)) {
      const candidates = scope.startsWith("@")
        ? directories(join(folder, scope)).map((name) => scope + "/" + name)
        : [scope];
      for (const name of candidates) {
        if (!names.has(name)) continue;
        const pkg = optional(() =>
          JSON.parse(text(join(folder, name, "package.json"))),
        );
        if (pkg?.name === name)
          manifests.set(name + "@" + pkg.version, {
            pkg,
            folder: join(folder, name),
          });
      }
    }
  }
  return locked.map((item) => {
    const found = manifests.get(item.name + "@" + item.version);
    const record = describe(item, found?.pkg);
    // 缺少元数据声明时只提供材料位置和摘要，许可内容留给人工核对。
    if (record.missing === "declaration") {
      record.reviewFiles = readdirSync(found.folder)
        .filter((name) =>
          /^(readme|copying|notice|licen[cs]e)([.-]|$)/i.test(name),
        )
        .sort()
        .map((name) => ({ name, sha256: digest(found.folder, name) }));
    }
    return record;
  });
}

export function cargoInventory(root, registry) {
  const rootManifest = toml(text(join(root, "Cargo.toml")));
  const workspace = rootManifest.workspace;
  const local = new Map();
  const patches = Object.values(rootManifest.patch?.["crates-io"] ?? {});
  for (const folder of [
    ...workspace.members,
    ...patches.map((patch) => patch.path).filter(Boolean),
  ]) {
    const source = posix.join(folder, "Cargo.toml");
    const pkg = toml(text(projectFile(root, source))).package;
    for (const key of ["version", "license"]) {
      if (pkg[key]?.workspace) pkg[key] = workspace.package[key];
    }
    local.set(pkg.name + "@" + pkg.version, { source, pkg });
  }
  const caches = directories(registry).filter((name) =>
    /^(index\.crates\.io|github\.com)-[a-f0-9]+$/.test(name),
  );
  return toml(text(join(root, "Cargo.lock"))).package.map(
    ({ name, version, source, checksum }) => {
      let pkg;
      if (!source) {
        const found = local.get(name + "@" + version);
        source = found?.source ?? "local";
        pkg = found?.pkg;
      } else if (
        source === "registry+https://github.com/rust-lang/crates.io-index"
      ) {
        for (const cache of caches) {
          const file = join(
            registry,
            cache,
            name + "-" + version,
            "Cargo.toml",
          );
          const candidate = optional(() => toml(text(file)).package);
          if (candidate?.name === name && candidate.version === version) {
            pkg = candidate;
            break;
          }
        }
      }
      return describe(
        { name, version, source, checksum: checksum ?? null },
        pkg,
      );
    },
  );
}

function digest(root, path) {
  return optional(() =>
    createHash("sha256")
      .update(readFileSync(projectFile(root, path)))
      .digest("hex"),
  );
}

export function noticeInventory(root, dist) {
  const notice = text(join(root, "NOTICE"));
  const sources = new Set([
    "LICENSE",
    "NOTICE",
    "public/licenses/code-highlighting.txt",
  ]);
  for (const [, list] of notice.matchAll(/^Source: (.+)$/gm)) {
    const [first, ...rest] = list.split(" and ");
    sources.add(first);
    for (const item of rest) {
      sources.add(
        item.includes("/") ? item : posix.join(posix.dirname(first), item),
      );
    }
  }
  const desktop = JSON.parse(text(join(root, "src-tauri/tauri.conf.json")))
    .bundle.resources;
  const destinations = new Map();
  for (const [input, output] of Object.entries(desktop)) {
    if (
      output === "LICENSE" ||
      output === "NOTICE" ||
      output.startsWith("third-party/")
    ) {
      const source = posix.normalize("src-tauri/" + input);
      sources.add(source);
      destinations.set(source, output);
    }
  }

  // Web 产物只应与 Vite 的归属材料比较，原生库与独立插件按各自的分发方式核对。
  const webFiles = new Map([
    ["LICENSE", "LICENSE"],
    ["NOTICE", "NOTICE"],
    ["public/licenses/code-highlighting.txt", "licenses/code-highlighting.txt"],
    ...[
      "tauri-desktop-starter",
      "xterm",
      "xterm-addon-fit",
      "yaml",
      "codemirror",
    ].map((name) => [
      "resources/third-party/" + name + ".LICENSE",
      "third-party/" + name + ".LICENSE",
    ]),
  ]);
  return Array.from(new Set([...sources, ...webFiles.keys()]), (source) => {
    const sha256 = digest(root, source);
    const web = webFiles.get(source);
    const actual = dist && web ? digest(dist, web) : undefined;
    return {
      source,
      sha256,
      desktop: destinations.get(source),
      web,
      webSha256: actual,
      issue: !sha256
        ? "source-missing"
        : actual === null
          ? "web-missing"
          : actual && actual !== sha256
            ? "web-changed"
            : null,
    };
  });
}

function summarize(packages) {
  return {
    total: packages.length,
    missingManifest: packages.filter((item) => item.missing === "manifest")
      .length,
    missingDeclaration: packages.filter(
      (item) => item.missing === "declaration",
    ).length,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const root = resolve(import.meta.dirname, "..");
  const home = process.env.CARGO_HOME || join(homedir(), ".cargo");
  const pnpm = npmInventory(
    text(join(root, "pnpm-lock.yaml")),
    join(root, "node_modules/.pnpm"),
  );
  const cargo = cargoInventory(root, join(home, "registry/src"));
  const node = loadNodeRuntimeRelease(root);
  const library = loadNodeRuntimeLibrary(root);
  const notices = noticeInventory(root, process.argv[2]);
  const inventory = {
    scope:
      "Local declarations for all locked packages, including tools and other platforms. Verify actual distribution scope and license obligations separately.",
    lockSha256: {
      pnpm: digest(root, "pnpm-lock.yaml"),
      cargo: digest(root, "Cargo.lock"),
    },
    webOutputChecked: Boolean(process.argv[2]),
    summary: {
      pnpm: summarize(pnpm),
      cargo: summarize(cargo),
      noticeIssues: notices.filter((item) => item.issue).length,
    },
    notices,
    runtime: {
      node: node.targets.map(({ target, archive, license }) => ({
        version: node.version,
        target,
        source: archive.url,
        sha256: archive.sha256,
        license,
      })),
      library: {
        version: library.version,
        target: library.target,
        source: library.upstream.baseUrl,
        artifacts: library.artifacts.map(({ filename, sha256 }) => ({
          filename,
          sha256,
        })),
        license: library.licenseExpression,
        copyright: library.copyright,
        gplLicense: library.gplLicense,
      },
    },
    pnpm,
    cargo,
  };
  console.log(JSON.stringify(inventory, null, 2));
}
