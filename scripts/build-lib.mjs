import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import {
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parse as parseToml } from "smol-toml";
import { guardRustDisk } from "./rust-disk.mjs";
import { checkVersions } from "./version.mjs";
import { fileSha256 } from "./artifact-lib.mjs";
import {
  buildNodeRuntime,
  preserveDebianRuntimeLink,
  runtimeBundleConfig,
} from "./node-runtime-build.mjs";
import { stageNodeRuntime } from "./node-runtime-layout.mjs";
import {
  RELEASE_SPEED_SETTINGS,
  buildComponents,
  inspectComponents,
  stageComponents,
  targetPlatform,
} from "./components-build.mjs";

const require = createRequire(import.meta.url);
const ADVANCED =
  "For advanced builds, use pnpm tauri build; it does not archive distribution files automatically.";
const BUNDLE_DIRECTORIES = new Set([
  "nsis",
  "msi",
  "dmg",
  "macos",
  "deb",
  "rpm",
  "appimage",
  "updater",
]);

/** GUI 和 CI 中也能找到 rustup，同时保留各平台 PATH 的大小写规则。 */
export function buildEnvironment(source = process.env) {
  const env = { ...source };
  const pathKeys =
    process.platform === "win32"
      ? Object.keys(env).filter((key) => /^path$/i.test(key))
      : ["PATH"];
  const searchPath = pathKeys.map((key) => env[key]).filter(Boolean);
  for (const key of pathKeys) delete env[key];
  const cargoBin = join(source.CARGO_HOME ?? join(homedir(), ".cargo"), "bin");
  if (
    existsSync(
      join(cargoBin, process.platform === "win32" ? "cargo.exe" : "cargo"),
    )
  ) {
    searchPath.unshift(cargoBin);
  }
  env.PATH = searchPath.join(delimiter);
  return env;
}

function optionError(message) {
  throw new Error(`${message}\n${ADVANCED}`);
}

/** 包装器只支持能在 build 与 bundle 两阶段保持一致的 release 参数。 */
export function parseBuildArgs(args) {
  const options = {
    target: undefined,
    configs: [],
    bundles: [],
    common: [],
    noBundle: false,
    optimize: "size",
  };
  const singles = new Set(["--target", "-t", "--config", "-c", "--optimize"]);
  const lists = new Set(["--bundles", "-b", "--features", "-f"]);
  const flags = new Set([
    "--ci",
    "--no-sign",
    "--skip-stapling",
    "--no-binary-patching",
    "--verbose",
  ]);
  let hasOptimize = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const equal = arg.indexOf("=");
    const key = equal === -1 ? arg : arg.slice(0, equal);
    if (arg === "--no-bundle") {
      options.noBundle = true;
      continue;
    }
    if (flags.has(arg) || /^-v+$/.test(arg)) {
      options.common.push(arg);
      continue;
    }
    if (!singles.has(key) && !lists.has(key))
      optionError(`app:build does not support this argument: ${arg}`);
    const values = [];
    if (equal !== -1) {
      values.push(arg.slice(equal + 1));
    } else {
      while (index + 1 < args.length && !args[index + 1].startsWith("-")) {
        values.push(args[++index]);
        if (singles.has(key)) break;
      }
    }
    if (!values.length || values.some((value) => !value.trim()))
      optionError(`${key} requires a value`);
    if (key === "--optimize") {
      if (hasOptimize) optionError("--optimize can only be specified once");
      if (!["speed", "size"].includes(values[0]))
        optionError(
          "--optimize only supports speed (build speed) or size (binary size)",
        );
      options.optimize = values[0];
      hasOptimize = true;
      continue;
    }
    if (key === "--target" || key === "-t") {
      if (options.target) optionError("--target can only be specified once");
      options.target = values[0];
      if (
        !/^[a-zA-Z0-9_-]+$/.test(options.target) ||
        options.target === "universal-apple-darwin"
      ) {
        optionError(
          "app:build does not support custom JSON targets or universal-apple-darwin",
        );
      }
    }
    if (key === "--config" || key === "-c") options.configs.push(values[0]);
    if (key === "--bundles" || key === "-b")
      options.bundles.push(...values.flatMap((value) => value.split(",")));
    options.common.push(key, ...values);
  }
  return options;
}

/** 保持 Tauri 的 release 输出布局，通过 Cargo 覆盖选择编译速度策略。 */
export function cargoBuildArgs(options, packageName = "serial-workbench") {
  const args = ["--package", packageName, "--message-format=json"];
  if (options.optimize === "speed") {
    for (const setting of RELEASE_SPEED_SETTINGS) {
      args.push("--config", `profile.release.${setting}`);
    }
  }
  return args;
}

/** 根 workspace 的默认成员是无头程序；原生辅助程序始终指向桌面包。 */
export function desktopCargoArgs(root) {
  const manifest = join(root, "src-tauri/Cargo.toml");
  const name = parseToml(readFileSync(manifest, "utf8")).package?.name;
  if (typeof name !== "string" || !name)
    throw new Error("Desktop Cargo package name was not found");
  return ["--manifest-path", manifest, "--package", name];
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** RFC 7396：对象递归合并，数组替换，null 删除字段。 */
export function mergeConfig(base, patch) {
  if (!object(patch)) return structuredClone(patch);
  const result = object(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[key];
    } else {
      const previous = Object.hasOwn(result, key) ? result[key] : undefined;
      Object.defineProperty(result, key, {
        value: mergeConfig(previous, value),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return result;
}

function readJsonConfig(path) {
  const config = JSON.parse(readFileSync(path, "utf8"));
  if (!object(config))
    optionError(`Configuration must be a JSON object: ${path}`);
  return config;
}

export function safeBinaryName(name) {
  if (
    typeof name !== "string" ||
    !name ||
    name === "." ||
    name === ".." ||
    /[/\\\0]/.test(name)
  ) {
    throw new Error("The main binary name must be a single file name");
  }
  return name;
}

/** Cargo 可包含辅助程序；正式构建与 E2E 必须使用相同的主程序选择规则。 */
export function mainCargoBinary(pkg) {
  const binaries = pkg.targets.filter((entry) => entry.kind.includes("bin"));
  const binary = pkg.default_run
    ? binaries.find((entry) => entry.name === pkg.default_run)
    : (binaries.find((entry) => entry.name === pkg.name) ??
      (binaries.length === 1 ? binaries[0] : undefined));
  if (!binary)
    throw new Error(
      "Cannot determine the main binary; set default-run in Cargo.toml",
    );
  return binary;
}

export function cargoMetadata(cwd, env, configs = [], run = execFileSync) {
  return JSON.parse(
    run(
      "cargo",
      [
        "metadata",
        "--no-deps",
        "--locked",
        "--format-version",
        "1",
        ...configs,
      ],
      { cwd, env, encoding: "utf8", windowsHide: true },
    ),
  );
}

/** 统一版本、JSON 配置与 Cargo 元数据；不解析或覆盖 Cargo 的 target 设置。 */
export function prepareBuild(
  root,
  args = [],
  { env = buildEnvironment(), run = execFileSync } = {},
) {
  root = resolve(root);
  const options = parseBuildArgs(args);
  // CARGO_INCREMENTAL 的优先级高于 profile，避免继承的全局设置反转所选策略。
  env = { ...env, CARGO_INCREMENTAL: options.optimize === "size" ? "0" : "1" };
  const host = run("rustc", ["-vV"], {
    cwd: root,
    env,
    encoding: "utf8",
  })
    .match(/^host: (.+)$/m)?.[1]
    ?.trim();
  if (!host) throw new Error("Cannot read the rustc host target");
  const target = options.target ?? env.CARGO_BUILD_TARGET ?? host;
  const platform = targetPlatform(target);
  const version = checkVersions(root);
  const tauriDir = join(root, "src-tauri");
  const config = effectiveConfig(root, options, version, platform);
  const metadata = cargoMetadata(tauriDir, env, [], run);
  const manifest = realpathSync(join(tauriDir, "Cargo.toml"));
  const pkg = metadata.packages.find(
    (entry) => realpathSync(entry.manifest_path) === manifest,
  );
  if (!pkg) throw new Error("Application package not found in cargo metadata");
  const binary = mainCargoBinary(pkg);
  safeBinaryName(config.mainBinaryName ?? binary.name);
  const targets = options.bundles.length
    ? options.bundles
    : (config.bundle?.targets ?? "all");
  const noBundle =
    options.noBundle ||
    (!(config.bundle?.active ?? false) && !options.bundles.length) ||
    (Array.isArray(targets) && targets.length === 0);
  return {
    root,
    env,
    version,
    config,
    metadata,
    package: pkg,
    binary,
    host,
    target,
    platform,
    noBundle,
    optimize: options.optimize,
    explicitTarget: options.target,
    options,
    buildArgs: [
      ...options.common,
      "--no-bundle",
      "--",
      ...cargoBuildArgs(options, pkg.name),
    ],
    bundleArgs: options.common,
  };
}

export function effectiveConfig(root, options, version, platform) {
  const tauriDir = join(root, "src-tauri");
  let config = readJsonConfig(join(tauriDir, "tauri.conf.json"));
  const platformConfig = platform
    ? join(tauriDir, `tauri.${platform}.conf.json`)
    : undefined;
  if (platformConfig && existsSync(platformConfig)) {
    config = mergeConfig(config, readJsonConfig(platformConfig));
  } else if (
    platformConfig &&
    (existsSync(`${platformConfig}5`) ||
      existsSync(join(tauriDir, `Tauri.${platform}.toml`)))
  ) {
    optionError(
      "app:build only supports JSON platform configuration; JSON5/TOML configuration cannot be ignored",
    );
  }
  for (const value of options.configs) {
    let patch;
    if (value.trimStart().startsWith("{")) {
      patch = JSON.parse(value);
      if (!object(patch)) optionError("--config must be a JSON object");
    } else {
      if (extname(value).toLowerCase() !== ".json")
        optionError("--config only supports JSON files or JSON object strings");
      patch = readJsonConfig(resolve(root, value));
    }
    config = mergeConfig(config, patch);
  }
  if (config.version !== version) {
    optionError(
      `Effective configuration version ${config.version} does not match project version ${version}; use pnpm version:set to synchronize versions`,
    );
  }
  return config;
}

function contained(root, path) {
  const offset = relative(root, path);
  return (
    offset === "" ||
    (offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset))
  );
}

/** 只接收主 package / 主 binary 的 Cargo 消息，缓存命中时同样有效。 */
export function cargoExecutable(message, plan) {
  return message.reason === "compiler-artifact" &&
    message.package_id === plan.package.id &&
    message.target?.name === plan.binary.name &&
    message.target?.kind?.includes("bin") &&
    typeof message.executable === "string"
    ? message.executable
    : undefined;
}

function runTauri(plan, command, args, collect = false) {
  return new Promise((resolveResult, reject) => {
    const artifacts = new Set();
    const child = spawn(
      process.execPath,
      [require.resolve("@tauri-apps/cli/tauri.js"), command, ...args],
      {
        cwd: plan.root,
        env: plan.env,
        stdio: ["inherit", "pipe", "inherit"],
      },
    );
    let interrupted;
    const interrupt = (signal) => {
      interrupted = signal;
      child.kill(process.platform === "win32" ? "SIGTERM" : signal);
    };
    const onInterrupt = () => interrupt("SIGINT");
    const onTerminate = () => interrupt("SIGTERM");
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
    const removeSignalHandlers = () => {
      process.removeListener("SIGINT", onInterrupt);
      process.removeListener("SIGTERM", onTerminate);
    };
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (collect) {
        try {
          const message = JSON.parse(line);
          const executable = cargoExecutable(message, plan);
          if (executable) artifacts.add(executable);
          if (message.reason === "compiler-message") {
            if (message.message?.rendered)
              process.stderr.write(message.message.rendered);
            return;
          }
          if (
            [
              "compiler-artifact",
              "build-script-executed",
              "build-finished",
            ].includes(message.reason)
          )
            return;
        } catch {
          // 构建钩子的普通 stdout 保持可见，不要求它们输出 JSON
        }
      }
      process.stdout.write(`${line}\n`);
    });
    child.once("error", (error) => {
      removeSignalHandlers();
      reject(error);
    });
    child.once("close", (code, signal) => {
      removeSignalHandlers();
      if (code === 0 && !interrupted) resolveResult([...artifacts]);
      else {
        signal = interrupted ?? signal;
        const error = new Error(
          `tauri ${command} failed (${signal ?? `exit code ${code}`})`,
        );
        error.exitCode = interrupted
          ? interrupted === "SIGINT"
            ? 130
            : 143
          : (code ?? 1);
        reject(error);
      }
    });
  });
}

export function locateBuildOutput(plan, executables) {
  const paths = [...new Set(executables)];
  if (paths.length !== 1)
    throw new Error(
      `Cargo must return exactly one main binary path; received ${paths.length}`,
    );
  const outputDir = realpathSync(dirname(paths[0]));
  const targetDirectory = realpathSync(plan.metadata.target_directory);
  if (!contained(targetDirectory, outputDir) || outputDir === targetDirectory) {
    throw new Error(
      "Cargo main binary output path is outside target_directory",
    );
  }
  const parts = relative(targetDirectory, outputDir).split(sep);
  if (parts.at(-1) !== "release" || parts.length > 2)
    optionError("Cannot determine the release build output directory");
  const target = parts.length === 2 ? parts[0] : plan.host;
  const platform = targetPlatform(target);
  if (plan.explicitTarget && target !== plan.explicitTarget)
    throw new Error("Cargo output target does not match the requested target");
  if (platform !== plan.platform) {
    optionError(
      "Cargo's implicit target changes the target operating system; specify --target explicitly to keep platform configuration consistent",
    );
  }
  const executable = join(
    outputDir,
    `${safeBinaryName(plan.config.mainBinaryName ?? plan.binary.name)}${platform === "windows" ? ".exe" : ""}`,
  );
  if (!statSync(executable).isFile())
    throw new Error(`Main binary does not exist: ${executable}`);
  return { executable, outputDir, target };
}

export function configureBuildTarget(plan, target) {
  plan.target = target;
  plan.platform = targetPlatform(target);
  if (!plan.options) return;
  plan.config = effectiveConfig(
    plan.root,
    plan.options,
    plan.version,
    plan.platform,
  );
  safeBinaryName(plan.config.mainBinaryName ?? plan.binary.name);
  const targets = plan.options.bundles.length
    ? plan.options.bundles
    : (plan.config.bundle?.targets ?? "all");
  plan.noBundle =
    plan.options.noBundle ||
    (!(plan.config.bundle?.active ?? false) && !plan.options.bundles.length) ||
    (Array.isArray(targets) && targets.length === 0);
}

export async function buildApplication(
  plan,
  {
    checkDisk = guardRustDisk,
    buildComponents: build = buildComponents,
    stageComponents: stage = stageComponents,
    buildNodeRuntime: runtimeBuild = buildNodeRuntime,
    runTauri: run = runTauri,
  } = {},
) {
  checkDisk(() => plan.metadata.target_directory);
  console.log(`Build optimization: ${plan.optimize} (release)`);
  const runtime = await runtimeBuild(plan);
  delete plan.env.SWB_NODE_RUNTIME_BUILD_IMAGE;
  if (runtime.imageBinding)
    plan.env.SWB_NODE_RUNTIME_BUILD_IMAGE = runtime.imageBinding;
  const components = await build(plan);
  if (components.target && components.target !== plan.target)
    optionError(
      `Cargo built ${components.target}, but the runtime was prepared for ${plan.target}; specify --target explicitly`,
    );
  if (components.target) configureBuildTarget(plan, components.target);
  const externalBin = [
    ...(plan.config.bundle?.externalBin ?? []),
    ...stage(plan, components),
  ];
  const config = JSON.stringify({
    bundle: { externalBin, ...runtimeBundleConfig(plan, runtime) },
  });
  const separator = plan.buildArgs.indexOf("--");
  const args = [
    ...plan.buildArgs.slice(0, separator),
    "--config",
    config,
    ...plan.buildArgs.slice(separator),
  ];
  plan.bundleArgs = [...plan.bundleArgs, "--config", config];
  const executables = await run(plan, "build", args, true);
  const built = locateBuildOutput(plan, executables);
  if (
    components.outputDir &&
    (built.outputDir !== components.outputDir ||
      built.target !== components.target)
  )
    throw new Error("Desktop and component Cargo outputs do not match");
  if (plan.platform === "linux" || plan.platform === "macos")
    stageNodeRuntime(plan, runtime, built.outputDir);
  return { ...built, components, runtime };
}

function bundleExists(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function verifyBundleParent(plan, built) {
  const outputDir = realpathSync(built.outputDir);
  const targetDirectory = realpathSync(plan.metadata.target_directory);
  if (outputDir === targetDirectory || !contained(targetDirectory, outputDir))
    throw new Error("Refusing to modify a bundle outside target_directory");
  return outputDir;
}

/** 只遍历 Tauri 已知分发目录，保留安装器类型层次，不收集构建脚本或裸 exe。 */
function installerEntries(bundleDir) {
  const entries = [];
  for (const directory of readdirSync(bundleDir, { withFileTypes: true })) {
    if (!BUNDLE_DIRECTORIES.has(directory.name)) continue;
    if (directory.isSymbolicLink() || !directory.isDirectory())
      throw new Error(`Invalid bundle type directory: ${directory.name}`);
    for (const entry of readdirSync(join(bundleDir, directory.name), {
      withFileTypes: true,
    })) {
      const path = join(directory.name, entry.name);
      if (entry.isSymbolicLink())
        throw new Error(
          `Distribution files must not be symbolic links: ${path}`,
        );
      if (
        (entry.isDirectory() &&
          directory.name === "macos" &&
          entry.name.endsWith(".app")) ||
        (entry.isFile() &&
          /(?:\.exe|\.msi|\.dmg|\.deb|\.rpm|\.AppImage|\.sig|\.zip|\.tar\.gz)$/i.test(
            entry.name,
          ))
      ) {
        entries.push({ source: join(bundleDir, path), path });
      }
    }
  }
  if (!entries.length)
    throw new Error(
      "This Tauri bundle did not produce any supported distribution files",
    );
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

/** 暂存旧 bundle；只有本次打包、归档均成功后才清理备份，失败则恢复。 */
export async function bundleApplication(plan, built, consume) {
  if (plan.noBundle) return undefined;
  const current = inspectComponents(plan, built.outputDir);
  if (
    JSON.stringify(current.manifest) !==
    JSON.stringify(built.components.manifest)
  )
    throw new Error(
      "Components changed after the build; rebuild before packaging",
    );
  stageComponents(plan, current);
  return withFreshBundle(
    plan,
    built,
    () => runTauri(plan, "bundle", plan.bundleArgs),
    (entries) => {
      for (const entry of entries) {
        if (plan.platform === "linux" && extname(entry.path) === ".deb")
          preserveDebianRuntimeLink(plan, built.runtime, entry.source);
      }
      return consume(entries);
    },
  );
}

export async function withFreshBundle(plan, built, create, consume) {
  const outputDir = verifyBundleParent(plan, built);
  const bundleDir = join(outputDir, "bundle");
  const original = bundleExists(bundleDir);
  if (original && (original.isSymbolicLink() || !original.isDirectory()))
    throw new Error(
      "bundle must be a regular directory; links must not redirect writes to another location",
    );
  const staging = join(outputDir, `.starter-bundle-${randomUUID()}`);
  mkdirSync(staging);
  const previous = join(staging, "previous");
  const binaryBackup = join(staging, "main-binary");
  let isolated = false;
  let result;
  try {
    if (built.executable) {
      const executable = realpathSync(built.executable);
      if (dirname(executable) !== outputDir)
        throw new Error(
          "The main binary is not in the current Cargo output directory",
        );
      copyFileSync(executable, binaryBackup);
    }
    if (original) renameSync(bundleDir, previous);
    isolated = true;
    await create();
    const current = bundleExists(bundleDir);
    if (!current?.isDirectory() || current.isSymbolicLink())
      throw new Error("Bundling did not produce a valid bundle directory");
    result = await consume(installerEntries(bundleDir));
  } catch (error) {
    try {
      verifyBundleParent(plan, built);
      if (isolated) {
        if (bundleExists(bundleDir))
          renameSync(bundleDir, join(staging, "failed"));
        if (existsSync(previous)) renameSync(previous, bundleDir);
      }
      // Tauri 成功时会还原 binary patch；中途失败也必须还原，避免污染便携版缓存
      if (existsSync(binaryBackup)) {
        if (bundleExists(built.executable)?.isSymbolicLink())
          throw new Error(
            "The main binary was replaced with a link; refusing to overwrite the link target",
            {
              cause: error,
            },
          );
        copyFileSync(binaryBackup, built.executable);
      }
      // staging 是本次创建的固定直接子目录，且其父目录已重新校验
      rmSync(staging, { recursive: true, force: true });
    } catch (restoreError) {
      throw new Error(
        `${error.message}\nFailed to restore previous installers: ${restoreError.message}; backups remain at ${staging}`,
        { cause: restoreError },
      );
    }
    throw error;
  }
  try {
    verifyBundleParent(plan, built);
    rmSync(staging, { recursive: true, force: true });
  } catch (error) {
    console.warn(
      `Distribution files were archived, but the previous bundle backup could not be removed: ${staging} (${error.message})`,
    );
  }
  return result;
}

// CI 可查询 JSON 平台配置，无需启动 Cargo。
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const platform = process.argv[2];
    if (
      process.argv.length !== 3 ||
      !["windows", "macos", "linux"].includes(platform)
    )
      throw new Error(
        "Usage: node scripts/build-lib.mjs <windows|macos|linux>",
      );
    const root = resolve(import.meta.dirname, "..");
    console.log(
      JSON.stringify(
        effectiveConfig(
          root,
          parseBuildArgs([]),
          checkVersions(root),
          platform,
        ),
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

export function distributionComponentsManifest(plan, input, entries) {
  let directory;
  if (plan.platform === "macos") {
    const apps = entries.filter(
      (entry) =>
        entry.path.replaceAll("\\", "/").startsWith("macos/") &&
        entry.path.endsWith(".app"),
    );
    if (apps.length !== 1)
      throw new Error(
        "Cannot verify final signed components without exactly one macOS app bundle",
      );
    directory = join(apps[0].source, "Contents", "MacOS");
  } else {
    directory = join(
      plan.metadata.target_directory,
      ".workbench-sidecars",
      plan.target,
    );
  }
  return {
    ...input,
    components: input.components.map(({ path }) => {
      const suffix = plan.platform === "windows" ? ".exe" : "";
      const name =
        plan.platform === "macos"
          ? path
          : `${suffix ? path.slice(0, -suffix.length) : path}-${plan.target}${suffix}`;
      return { path, sha256: fileSha256(join(directory, name)) };
    }),
  };
}
