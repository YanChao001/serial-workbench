#!/usr/bin/env node
// node scripts/license-inventory.mjs [dist] > inventory.json
// 锁文件包含构建工具及其他平台依赖。声明、随附材料与实际分发范围分别核对。
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";
import {
  validateNodePackageManifest,
  validateNodePackageIntegrity,
  validateNodePackageSignature,
} from "../packages/contracts/src/generated/validators.mjs";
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

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function digest(root, path) {
  return optional(() => sha256(readFileSync(projectFile(root, path))));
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

// 仅限已按交付描述符校验过摘要的仓库 ZIP。读取当前打包器的存储和
// Deflate 条目，不解压到磁盘。签名真实性仍由 Host 在安装时校验。
function archiveReader(bytes) {
  const files = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    const flags = bytes.readUInt16LE(offset + 6);
    const method = bytes.readUInt16LE(offset + 8);
    const size = bytes.readUInt32LE(offset + 18);
    const nameEnd = offset + 30 + bytes.readUInt16LE(offset + 26);
    const name = bytes.toString("utf8", offset + 30, nameEnd);
    const start = nameEnd + bytes.readUInt16LE(offset + 28);
    offset = start + size;
    if (
      flags & ~0x800 ||
      ![0, 8].includes(method) ||
      files.has(name) ||
      offset > bytes.length
    )
      throw new Error("Unsupported bundled archive entry: " + name);
    files.set(name, () => {
      const data = bytes.subarray(start, start + size);
      return method === 0
        ? data
        : inflateRawSync(data, { maxOutputLength: 4 * 1024 * 1024 });
    });
  }
  if (bytes.readUInt32LE(offset) !== 0x02014b50)
    throw new Error("Expected bundled ZIP directory");
  return (name) => files.get(name)?.();
}

function bundledPackage(root, base) {
  const descriptor = base + ".json";
  const archive = base + ".zip";
  const lock = optional(() => JSON.parse(text(projectFile(root, descriptor))));
  const { id, version, sourceApproval, archiveSha256 } = lock ?? {};
  const item = {
    id,
    version,
    descriptor,
    archive,
    archiveSha256,
    source: sourceApproval?.source,
    keyId: sourceApproval?.keyId,
  };
  const missing = (issue) => ({ ...describe(item, null), issue });
  if (!lock) return missing("descriptor-missing");
  const bytes = optional(() => readFileSync(projectFile(root, archive)));
  if (!bytes) return missing("archive-missing");
  if (sha256(bytes) !== archiveSha256) return missing("archive-changed");

  const read = archiveReader(bytes);
  const manifestBytes = read("manifest.json");
  if (!manifestBytes) return missing("manifest-missing");
  const manifest = JSON.parse(manifestBytes);
  const integrity = JSON.parse(read("integrity.json") ?? "null");
  const signature = JSON.parse(read("signature.json") ?? "null");
  if (
    !validateNodePackageIntegrity(integrity) ||
    !validateNodePackageSignature(signature) ||
    item.source !== "swb.product" ||
    integrity.source !== item.source ||
    integrity.keyId !== item.keyId ||
    signature.keyId !== item.keyId ||
    [manifest, integrity].some(
      (part) => part.id !== id || part.version !== version,
    )
  )
    return missing("identity-mismatch");

  const hashes = new Map(
    integrity.files.map((file) => [file.path, file.sha256]),
  );
  const manifestSha256 = sha256(manifestBytes);
  // UART Waveform 的描述符只锁定整包摘要，包内 integrity.json 另有清单摘要。
  if (
    hashes.get("manifest.json") !== manifestSha256 ||
    (lock.manifestSha256 && lock.manifestSha256 !== manifestSha256)
  )
    return missing("manifest-changed");
  if (!manifest.license)
    return { ...describe(item, {}), issue: "declaration-missing" };
  if (!validateNodePackageManifest(manifest))
    return missing("manifest-invalid");

  const notices = manifest.notices.map((path) => {
    const data = read(path);
    const hash = data ? sha256(data) : null;
    return {
      path,
      sha256: hash,
      matches: hash !== null && hash === hashes.get(path),
    };
  });
  return {
    ...describe(item, manifest),
    manifestSha256,
    notices,
    issue: notices.every((notice) => notice.matches) ? null : "notice-mismatch",
  };
}

export function bundledInventory(root) {
  // 仅当前随包目录，不递归扫描 previous/ 或把同版本的 SDK 示例算作交付包。
  const folder = "crates/host/resources/node-packages";
  const packages = new Set(
    readdirSync(join(root, folder))
      .filter((name) => /\.(json|zip)$/.test(name))
      .map((name) => name.slice(0, name.lastIndexOf("."))),
  );
  return [...packages]
    .sort()
    .map((name) => bundledPackage(root, posix.join(folder, name)));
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
  const bundledNodePackages = bundledInventory(root);
  const inventory = {
    scope:
      "Local declarations for all locked packages, including tools and other platforms, and current bundled Node archives. Archive digests and source metadata checked locally. Signature verification remains with the Host. Verify actual distribution scope and license obligations separately.",
    lockSha256: {
      pnpm: digest(root, "pnpm-lock.yaml"),
      cargo: digest(root, "Cargo.lock"),
    },
    webOutputChecked: Boolean(process.argv[2]),
    summary: {
      pnpm: summarize(pnpm),
      cargo: summarize(cargo),
      bundledNodePackages: {
        ...summarize(bundledNodePackages),
        issues: bundledNodePackages.filter((item) => item.issue).length,
      },
      noticeIssues: notices.filter((item) => item.issue).length,
    },
    notices,
    bundledNodePackages,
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
