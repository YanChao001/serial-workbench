#!/usr/bin/env node
// node scripts/license-inventory.mjs [dist | --desktop resources] [--registry] > inventory.json
// 锁文件包含构建工具及其他平台依赖。声明、随附材料与实际分发范围分别核对。
import webNotices from "./web-notices.json" with { type: "json" };
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  validateNodePackageManifest,
  validateNodePackageIntegrity,
  validateNodePackageSignature,
} from "../packages/contracts/src/generated/validators.mjs";
import { parse as toml } from "smol-toml";
import { fileSha256 } from "./artifact-lib.mjs";
import { runTar } from "./archive-tool.mjs";
import { archiveReader } from "./bundled-archive.mjs";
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

function npmLocks(lock) {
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
        os: item.os,
        cpu: item.cpu,
        libc: item.libc,
      });
    }
  }

  return locked;
}

export function npmInventory(lock, store) {
  const locked = npmLocks(lock);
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

const CRATES_IO = "registry+https://github.com/rust-lang/crates.io-index";

function registryFolders(folder) {
  return directories(folder)
    .filter((name) => /^(index\.crates\.io|github\.com)-[a-f0-9]+$/.test(name))
    .map((name) => join(folder, name));
}

function crateManifest(bytes, name, version) {
  // 只从已核对的字节读取清单，避免写入 Cargo 缓存或临时解包目录。
  const { stdout } = runTar(
    ["-xzOf", "-", "--", name + "-" + version + "/Cargo.toml"],
    {
      input: bytes,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  return toml(stdout.toString("utf8")).package;
}

function archivedManifest(folders, name, version, checksum) {
  if (!checksum) return;
  const base = name + "-" + version;
  for (const folder of folders) {
    const bytes = optional(() => readFileSync(join(folder, base + ".crate")));
    if (!bytes || sha256(bytes) !== checksum) continue;
    const pkg = crateManifest(bytes, name, version);
    if (pkg?.name === name && pkg.version === version) return pkg;
  }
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
  const sources = registryFolders(registry);
  const archives = registryFolders(join(registry, "..", "cache"));
  return toml(text(join(root, "Cargo.lock"))).package.map(
    ({ name, version, source, checksum }) => {
      let pkg;
      if (!source) {
        const found = local.get(name + "@" + version);
        source = found?.source ?? "local";
        pkg = found?.pkg;
      } else if (source === CRATES_IO) {
        for (const folder of sources) {
          const file = join(folder, name + "-" + version, "Cargo.toml");
          const candidate = optional(() => toml(text(file)).package);
          if (candidate?.name === name && candidate.version === version) {
            pkg = candidate;
            break;
          }
        }
        if (!pkg) {
          pkg = archivedManifest(archives, name, version, checksum);
          if (pkg)
            return describe(
              { name, version, source, checksum, manifestSource: "crate" },
              pkg,
            );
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
  return optional(() => fileSha256(projectFile(root, path)));
}

const frontendPath = "third-party/frontend-licenses.json";

export function frontendInventory(dist, pnpm) {
  const bytes = optional(() => readFileSync(projectFile(dist, frontendPath)));
  const result = {
    path: frontendPath,
    sha256: bytes && sha256(bytes),
    packages: [],
    issues: [],
  };
  if (!bytes) return { ...result, issues: ["missing"] };
  // 与关于页使用同一解码规则，避免替换坏字节后给不同的许可原文计算摘要。
  let content;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return { ...result, issues: ["invalid-utf8"] };
  }
  let entries;
  try {
    entries = JSON.parse(content);
  } catch {
    return { ...result, issues: ["invalid-json"] };
  }
  if (!Array.isArray(entries) || !entries.length)
    return { ...result, issues: ["expected-packages"] };
  const locked = new Set(
    pnpm
      .filter((item) => item.group === "workspace")
      .map(({ name, version }) => name + "@" + version),
  );
  const seen = new Set();
  for (const [index, entry] of entries.entries()) {
    const { name, version, identifier, text } = entry ?? {};
    if (
      ![name, version, identifier, text].every(
        (value) => typeof value === "string" && value.trim(),
      )
    ) {
      result.issues.push("incomplete entry " + index);
      continue;
    }
    const id = name + "@" + version;
    if (!locked.has(id)) result.issues.push("unlocked " + id);
    if (seen.has(id)) result.issues.push("duplicate " + id);
    seen.add(id);
    result.packages.push({
      name,
      version,
      identifier,
      textSha256: sha256(text),
    });
  }
  if (!result.issues.length) {
    // 仅核对 Vite 写出的固定标记。安装目录仍须另与原候选收据比对。
    const html = optional(() => text(projectFile(dist, "index.html")));
    const tags = html?.match(
      /<meta name="swb-frontend-licenses-sha256"[^>]*>/g,
    );
    const expected = tags?.[0]?.match(/ content="([a-f0-9]{64})">$/)?.[1];
    if (!tags) result.issues.push("entry-digest-missing");
    else if (tags.length !== 1 || !expected)
      result.issues.push("entry-digest-invalid");
    else if (expected !== result.sha256)
      result.issues.push("entry-digest-mismatch");
  }
  return result;
}

// 制作收据使用本次构建。跨机复核时指定安装副本，再与原收据比较。
export function buildNotices(root, dist = join(root, "dist")) {
  const frontend = frontendInventory(
    dist,
    npmLocks(text(join(root, "pnpm-lock.yaml"))),
  );
  if (frontend.issues.length)
    throw new Error(frontend.path + ": " + frontend.issues.join(", "));
  return [...noticeInventory(root), frontendNotice(frontend.sha256)];
}

function frontendNotice(sha256) {
  return { source: "dist/" + frontendPath, sha256, web: frontendPath };
}

// 本地验收即使缺少同次构建的清单，也要保留其余材料的检查结果。
export function desktopLicenseFiles(root, resources, notices) {
  return desktopNotices(resources, [
    ...notices,
    frontendNotice(digest(root, "dist/" + frontendPath)),
  ]);
}

export function noticeInventory(root, dist) {
  const notice = optional(() => text(join(root, "NOTICE"))) ?? "";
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
  const webFiles = new Map(Object.entries(webNotices));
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

// Desktop and embedded browser copies can diverge during packaging.
export function desktopNotices(resources, notices) {
  const rows = [];
  for (const { source, sha256, desktop, web } of notices) {
    const paths = [];
    if (desktop) paths.push(desktop);
    else if (source === "LICENSE" || source === "NOTICE") {
      rows.push({ source, path: source, issue: "mapping-missing" });
    }
    if (web) paths.push(posix.join("browser-workbench", web));
    for (const path of paths) {
      const actual = digest(resources, path);
      rows.push({
        source,
        path,
        expectedSha256: sha256,
        actualSha256: actual,
        issue: !sha256
          ? "source-missing"
          : !actual
            ? "desktop-missing"
            : actual !== sha256
              ? "desktop-changed"
              : null,
      });
    }
  }
  return rows;
}

// 以仓库锁定的来源为准。两个发行声明按 prepareNodeRuntime 写出的字节比对。
const releaseDigest = (value) => sha256(JSON.stringify(value, null, 2) + "\n");

export function runtimeNotices(root, resources, target) {
  const node = loadNodeRuntimeRelease(root);
  const matches = node.targets.filter((spec) =>
    target
      ? spec.target === target
      : existsSync(join(resources, posix.dirname(spec.license.resourcePath))),
  );
  if (matches.length !== 1) {
    return [
      {
        source: "resources/runtime/node-release.json",
        path: "runtime/node/" + node.version,
        issue: matches.length
          ? "runtime-target-ambiguous"
          : "runtime-target-missing",
      },
    ];
  }
  const spec = matches[0];
  const materials = "runtime/materials/" + node.id;
  const rows = [];
  function add(source, desktop, sha256) {
    rows.push({ source, desktop, sha256 });
  }
  function material(source, hash) {
    add(source, posix.join(materials, posix.basename(source)), hash);
  }
  const declaration = "resources/runtime/node-release.json";
  const hash = releaseDigest(node);
  add(declaration, "runtime/node-release.json", hash);
  material(declaration, hash);
  add(
    spec.archive.url + "#" + spec.license.archivePath,
    spec.license.resourcePath,
    spec.license.sha256,
  );
  material(node.upstream.publicKeyPath, node.upstream.publicKeySha256);
  material(
    "resources/runtime/SHASUMS256.txt.asc",
    node.upstream.checksumsSha256,
  );
  if (spec.platform === "darwin") {
    const policy = "resources/runtime/node-entitlements.plist";
    material(policy, digest(root, policy));
  }
  if (spec.requiredPrivateLibraries.length) {
    const library = loadNodeRuntimeLibrary(root);
    if (library.target !== spec.target)
      throw new Error("Private runtime library target mismatch");
    const base = posix.dirname(spec.license.resourcePath);
    material("resources/runtime/libatomic-jammy.json", releaseDigest(library));
    for (const file of [library.copyright, library.gplLicense])
      add(file.archivePath, posix.join(base, file.resourcePath), file.sha256);
    for (const file of library.artifacts) material(file.filename, file.sha256);
    const { keyring, inRelease, packageIndex, sourceIndex } = library.upstream;
    for (const file of [keyring, inRelease, packageIndex, sourceIndex])
      material(file.bundledPath, file.sha256);
  }
  return desktopNotices(resources, rows);
}

export function installedNotices(root, resources, target, dist) {
  return [
    ...desktopNotices(resources, buildNotices(root, dist)),
    ...runtimeNotices(root, resources, target),
  ];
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

async function lookupDeclaration(item, npm, request) {
  const { name, version } = item;
  const url = npm
    ? "https://registry.npmjs.org/" + name.replace("/", "%2f") + "/" + version
    : "https://static.crates.io/crates/" +
      name +
      "/" +
      name +
      "-" +
      version +
      ".crate";
  const record = {
    name,
    version,
    url,
    manifestSource: npm ? "npm-metadata" : "crate",
    ...(npm ? { integrity: item.integrity } : { checksum: item.checksum }),
  };
  try {
    const res = await request(url, {
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { ...record, issue: "HTTP " + res.status };
    let pkg;
    if (npm) {
      pkg = await res.json();
      if (pkg?.dist?.integrity !== item.integrity)
        return { ...record, issue: "integrity-mismatch" };
    } else {
      const bytes = Buffer.from(await res.arrayBuffer());
      if (sha256(bytes) !== item.checksum)
        return { ...record, issue: "checksum-mismatch" };
      pkg = crateManifest(bytes, name, version);
    }
    if (pkg?.name !== name || pkg.version !== version)
      return { ...record, issue: "identity-mismatch" };
    const declared = describe(record, pkg);
    return {
      ...declared,
      issue: declared.missing ? "declaration-missing" : null,
    };
  } catch (error) {
    return { ...record, issue: error.message };
  }
}

// 联网只补查公有注册表的缺项。独立保留结果，便于区分本机来源和注册表元数据。
export async function supplementMissing(pnpm, cargo, request = fetch) {
  const result = { pnpm: [], cargo: [] };
  for (const item of pnpm) {
    if (
      item.missing === "manifest" &&
      item.source === "npm-registry" &&
      item.integrity &&
      !item.patch
    )
      result.pnpm.push(await lookupDeclaration(item, true, request));
  }
  for (const item of cargo) {
    if (
      item.missing === "manifest" &&
      item.source === CRATES_IO &&
      item.checksum
    )
      result.cargo.push(await lookupDeclaration(item, false, request));
  }
  return result;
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

// 锁文件含其他平台和构建依赖，缺少本机缓存不等于缺少交付材料。
export function distributionCheck({
  notices,
  bundledNodePackages,
  desktopFiles,
  frontend,
}) {
  const countIssues = (rows) => rows.filter((row) => row.issue).length;
  const summary = {
    bundledNodePackages: {
      ...summarize(bundledNodePackages),
      issues: countIssues(bundledNodePackages),
    },
    desktopIssues: desktopFiles && countIssues(desktopFiles),
    frontendPackages: frontend?.packages.length,
    frontendIssues: frontend?.issues.length,
    noticeIssues: countIssues(notices),
  };
  const failed =
    summary.noticeIssues ||
    summary.bundledNodePackages.issues ||
    summary.desktopIssues ||
    summary.frontendIssues;
  return { summary, exitCode: failed ? 1 : 0 };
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
  const args = process.argv.slice(2);
  const supplement = args.at(-1) === "--registry";
  if (supplement) args.pop();
  const desktop = args[0] === "--desktop";
  if (
    desktop
      ? args.length !== 2 || !args[1] || args[1].startsWith("-")
      : args.length > 1 || args[0]?.startsWith("-")
  )
    throw new Error(
      "Usage: node scripts/license-inventory.mjs [dist | --desktop resources] [--registry]",
    );
  const dist = desktop ? undefined : args[0];
  const webRoot = desktop ? join(args[1], "browser-workbench") : dist;
  const frontend = webRoot ? frontendInventory(webRoot, pnpm) : undefined;
  const notices = noticeInventory(root, dist);
  const desktopFiles = desktop
    ? [
        ...desktopLicenseFiles(root, args[1], notices),
        ...runtimeNotices(root, args[1]),
      ]
    : undefined;
  const bundledNodePackages = bundledInventory(root);
  const distribution = distributionCheck({
    notices,
    bundledNodePackages,
    desktopFiles,
    frontend,
  });
  const supplemental = supplement
    ? await supplementMissing(pnpm, cargo)
    : undefined;
  const inventory = {
    scope:
      "Local declarations for all locked packages, including tools and other platforms, and current bundled Node archives. Archive digests and source metadata checked locally. Signature verification remains with the Host. Verify actual distribution scope and license obligations separately.",
    lockSha256: {
      pnpm: digest(root, "pnpm-lock.yaml"),
      cargo: digest(root, "Cargo.lock"),
    },
    webOutputChecked: Boolean(dist),
    desktopFiles,
    frontend,
    supplemental,
    summary: {
      pnpm: summarize(pnpm),
      cargo: {
        ...summarize(cargo),
        archivedManifests: cargo.filter(
          (item) => item.manifestSource === "crate",
        ).length,
      },
      ...distribution.summary,
      supplemental: supplemental && {
        pnpm: supplemental.pnpm.length,
        cargo: supplemental.cargo.length,
        issues: [...supplemental.pnpm, ...supplemental.cargo].filter(
          (row) => row.issue,
        ).length,
      },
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
  process.exitCode = distribution.exitCode;
}
