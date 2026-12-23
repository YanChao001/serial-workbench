import { execFileSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import automation from "../crates/host/resources/node-packages/automation.json" with { type: "json" };
import chart from "../crates/host/resources/node-packages/chart.json" with { type: "json" };
import framing from "../crates/host/resources/node-packages/framing.json" with { type: "json" };
import modbusSlave from "../crates/host/resources/node-packages/modbus-slave.json" with { type: "json" };
import modbus from "../crates/host/resources/node-packages/modbus.json" with { type: "json" };
import rfc2217 from "../crates/host/resources/node-packages/rfc2217.json" with { type: "json" };
import tcp from "../crates/host/resources/node-packages/tcp.json" with { type: "json" };
import udp from "../crates/host/resources/node-packages/udp.json" with { type: "json" };
import websocket from "../crates/host/resources/node-packages/websocket.json" with { type: "json" };
import protocolFields from "../crates/host/resources/node-packages/protocol-fields.json" with { type: "json" };
import uartWaveform from "../crates/host/resources/node-packages/uart-waveform.json" with { type: "json" };
import fileProtocol from "../crates/host/resources/node-packages/file-protocol.json" with { type: "json" };
import hostCatalog from "../packages/contracts/src/generated/catalog.json" with { type: "json" };
import { fileSha256 } from "./artifact-lib.mjs";

export const COMPONENTS = [
  "serial-workbench-host",
  "serial-workbench-cli",
  "serial-workbench-mcp",
];

// 桌面和辅助程序使用同一 release 策略，避免两阶段的产物配置漂移。
export const RELEASE_SPEED_SETTINGS = Object.freeze([
  "codegen-units=256",
  'lto="off"',
  "opt-level=0",
  "incremental=true",
  "strip=false",
]);

export function targetPlatform(target) {
  if (target.includes("-windows-")) return "windows";
  if (target.endsWith("-apple-darwin")) return "macos";
  if (target.includes("-linux-") && !target.includes("android")) return "linux";
  throw new Error(`Unsupported desktop target: ${target}`);
}

export function validateBinary(
  path,
  target,
  platform = targetPlatform(target),
) {
  if (!existsSync(path)) throw new Error(`Missing component: ${path}`);
  const arch = target.split("-")[0];
  let actual;
  const descriptor = openSync(path, "r");
  try {
    // 体系结构位于文件头，只有 PE 需要在 DOS 头指明的位置多读取一次。
    const header = Buffer.alloc(64);
    const length = readSync(descriptor, header, 0, header.length, 0);
    if (
      platform === "windows" &&
      length >= 64 &&
      header.toString("ascii", 0, 2) === "MZ"
    ) {
      const pe = Buffer.alloc(6);
      const offset = header.readUInt32LE(60);
      if (
        readSync(descriptor, pe, 0, pe.length, offset) === pe.length &&
        pe.toString("binary", 0, 4) === "PE\0\0"
      )
        actual = { 0x8664: "x86_64", 0xaa64: "aarch64", 0x14c: "i686" }[
          pe.readUInt16LE(4)
        ];
    } else if (
      platform === "linux" &&
      length >= 20 &&
      header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) &&
      header[5] === 1
    ) {
      actual = {
        62: "x86_64",
        183: "aarch64",
        3: "i686",
        40: "arm",
        243: "riscv64",
      }[header.readUInt16LE(18)];
      if (header[4] !== (["i686", "arm"].includes(actual) ? 1 : 2))
        actual = undefined;
    } else if (
      platform === "macos" &&
      length >= 8 &&
      header.readUInt32LE(0) === 0xfeedfacf
    ) {
      actual = { 0x01000007: "x86_64", 0x0100000c: "aarch64" }[
        header.readUInt32LE(4)
      ];
    }
  } finally {
    closeSync(descriptor);
  }
  if (
    !actual ||
    (actual !== arch && !(actual === "arm" && arch.startsWith("arm")))
  )
    throw new Error(
      `Invalid component format or architecture for ${target}: ${path}`,
    );
}

export function componentMetadata(target) {
  const suffix = targetPlatform(target) === "windows" ? ".exe" : "";
  return {
    protocol: hostCatalog.protocolVersion,
    target,
    architecture: target.split("-")[0],
    bundledNodePackages: [
      framing,
      protocolFields,
      modbus,
      modbusSlave,
      chart,
      automation,
      tcp,
      rfc2217,
      udp,
      websocket,
      uartWaveform,
      fileProtocol,
    ].map(({ id, version, archiveSha256 }) => ({
      id,
      version,
      archiveSha256,
      hostComponent: `serial-workbench-host${suffix}`,
    })),
  };
}

export function inspectComponents(plan, outputDir) {
  const suffix = plan.platform === "windows" ? ".exe" : "";
  const files = COMPONENTS.map((name) => {
    const path = `${name}${suffix}`;
    const source = join(outputDir, path);
    validateBinary(source, plan.target, plan.platform);
    return { source, path };
  });
  return {
    files,
    manifest: {
      version: plan.version,
      ...componentMetadata(plan.target),
      components: files.map(({ source, path }) => ({
        path,
        sha256: fileSha256(source),
      })),
    },
  };
}

export async function buildComponents(
  plan,
  {
    run = async (command, args, options) =>
      execFileSync(command, args, options),
  } = {},
) {
  const args = [
    "build",
    "--locked",
    "--release",
    "--message-format=json",
    "--manifest-path",
    join(plan.root, "Cargo.toml"),
  ];
  if (plan.explicitTarget) args.push("--target", plan.explicitTarget);
  for (const name of COMPONENTS) args.push("--package", name);
  if (plan.optimize === "speed")
    for (const setting of RELEASE_SPEED_SETTINGS)
      args.push("--config", `profile.release.${setting}`);
  const componentEnvironment = { ...plan.env };
  delete componentEnvironment.SWB_RESOURCE_PRODUCT_NAME;
  const productName = plan.config?.productName ?? plan.package?.name;
  if (typeof productName === "string")
    componentEnvironment.SWB_RESOURCE_PRODUCT_NAME = productName;
  const stdout = await run("cargo", args, {
    cwd: join(plan.root, "src-tauri"),
    env: componentEnvironment,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const paths = new Map();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.reason === "compiler-message" && msg.message?.rendered)
      process.stderr.write(msg.message.rendered);
    if (
      msg.reason === "compiler-artifact" &&
      COMPONENTS.includes(msg.target?.name) &&
      msg.target.kind?.includes("bin") &&
      typeof msg.executable === "string"
    )
      paths.set(msg.target.name, msg.executable);
  }
  if (paths.size !== COMPONENTS.length)
    throw new Error("Cargo did not report all component executables");
  const dirs = new Set(
    [...paths.values()].map((path) => realpathSync(dirname(path))),
  );
  if (dirs.size !== 1)
    throw new Error("Cargo components do not share an output directory");
  const outputDir = [...dirs][0];
  const offset = relative(
    realpathSync(plan.metadata.target_directory),
    outputDir,
  );
  const parts = offset.split(sep);
  if (
    isAbsolute(offset) ||
    parts.includes("..") ||
    parts.at(-1) !== "release" ||
    parts.length > 2
  )
    throw new Error("Invalid Cargo component output directory");
  const target = parts.length === 2 ? parts[0] : plan.host;
  if (plan.explicitTarget && target !== plan.explicitTarget)
    throw new Error("Cargo component target differs from requested target");
  return {
    ...inspectComponents(
      { ...plan, target, platform: targetPlatform(target) },
      outputDir,
    ),
    target,
    outputDir,
  };
}

export function stageComponents(plan, components) {
  const dir = join(
    plan.metadata.target_directory,
    ".workbench-sidecars",
    plan.target,
  );
  mkdirSync(dir, { recursive: true });
  const suffix = plan.platform === "windows" ? ".exe" : "";
  for (const { source, path } of components.files) {
    const name = suffix ? path.slice(0, -suffix.length) : path;
    copyFileSync(source, join(dir, `${name}-${plan.target}${suffix}`));
  }
  return COMPONENTS.map((name) => join(dir, name));
}
