import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { fileSha256 } from "../../../../scripts/artifact-lib.mjs";
import inputs from "./build-inputs.json" with { type: "json" };

const compiler = "gcc-11";
const systemEnv = { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC" };
const disabledAdapters = [
  "aice",
  "buspirate",
  "cmsis-dap",
  "cmsis-dap-v2",
  "esp-usb-jtag",
  "ft232r",
  "ftdi",
  "jlink",
  "kitprog",
  "nulink",
  "opendous",
  "openjtag",
  "osbdm",
  "presto",
  "rlink",
  "ti-icdi",
  "ulink",
  "usb-blaster",
  "usb-blaster-2",
  "usbprog",
  "vsllink",
  "xds110",
  "xlnx-pcie-xvc",
  "armjtagew",
];
const configureOptions = [
  "--prefix=/usr",
  "--enable-option-checking=fatal",
  "--enable-internal-jimtcl",
  "--enable-stlink",
  "--disable-internal-libjaylink",
  "--disable-dependency-tracking",
  "--disable-werror",
  "--without-capstone",
  ...disabledAdapters.map((adapter) => `--disable-${adapter}`),
];

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {
    env: systemEnv,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 10 * 60_000,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${executable} exited with ${result.signal ?? result.status}\n${result.stdout ?? ""}${result.stderr ?? ""}`,
    );
  }
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

const [archive, output] = process.argv.slice(2);
if (
  process.platform !== "linux" ||
  process.arch !== "x64" ||
  process.argv.length !== 4 ||
  !archive ||
  !output
) {
  throw new Error(
    "Usage on Linux x64: node build.mjs <pinned-openocd-0.12.0.tar.bz2> <new-output-directory>",
  );
}

const source = statSync(archive);
if (!source.isFile() || source.size !== inputs.sourceSize) {
  throw new Error("Invalid OpenOCD source archive size");
}
const bytes = readFileSync(archive);
if (
  bytes.length !== inputs.sourceSize ||
  createHash("sha256").update(bytes).digest("hex") !== inputs.sourceSha256
) {
  throw new Error("OpenOCD source checksum mismatch");
}

const triple = run(compiler, ["-dumpmachine"]).trim();
const compilerPackageVersion = run("dpkg-query", [
  "-W",
  "-f=${Version}",
  compiler,
]).trim();
if (
  triple !== "x86_64-linux-gnu" ||
  compilerPackageVersion !== inputs.gccPackageVersion
) {
  throw new Error(
    `OpenOCD requires ${compiler} ${inputs.gccPackageVersion} for x86_64-linux-gnu (found ${compilerPackageVersion} for ${triple})`,
  );
}
const compilerVersion = run(compiler, ["--version"]).split("\n")[0];

const root = resolve(output);
mkdirSync(root, { mode: 0o700 });
run("tar", ["-xjf", "-", "--no-same-owner", "--no-same-permissions"], {
  cwd: root,
  input: bytes,
});
const sourceRoot = join(root, `openocd-${inputs.version}`);

// Upstream probes GPIO without exposing a configure switch for it. Restrict pkg-config to libusb.
const pkgConfigDir = join(root, "pkgconfig");
const libusbMetadata = run("pkg-config", [
  "--variable=pcfiledir",
  "libusb-1.0",
]).trim();
mkdirSync(pkgConfigDir);
copyFileSync(
  join(libusbMetadata, "libusb-1.0.pc"),
  join(pkgConfigDir, "libusb-1.0.pc"),
);
const env = {
  ...systemEnv,
  CONFIG_SITE: "/dev/null",
  SOURCE_DATE_EPOCH: inputs.sourceDateEpoch,
  CC: compiler,
  CFLAGS: "-O2 -g0",
  LDFLAGS: "-Wl,--build-id=none -Wl,--as-needed",
  PKG_CONFIG_LIBDIR: pkgConfigDir,
};
const configure = run("./configure", configureOptions, {
  cwd: sourceRoot,
  env,
});
process.stdout.write(configure);

// The top-level all target also builds manuals. Build the two generated prerequisites first.
const jobs = `-j${Math.min(4, availableParallelism())}`;
const make = { cwd: sourceRoot, env, stdio: ["ignore", "inherit", "inherit"] };
run("make", [jobs, "-C", "jimtcl", "libjim.a"], make);
run("make", ["src/startup_tcl.inc"], make);
run("make", [jobs, "src/openocd"], make);
const compiled = join(sourceRoot, "src", "openocd");
run("strip", ["--strip-all", compiled]);

const elf = run("readelf", ["-h", "-d", "--wide", compiled]);
const needed = [...elf.matchAll(/\(NEEDED\).*\[([^\] ]+)\]/g)]
  .map((entry) => entry[1])
  .sort();
const required = ["libc.so.6", "libusb-1.0.so.0"];
const allowed = new Set([
  ...required,
  "libdl.so.2",
  "libm.so.6",
  "libpthread.so.0",
  "librt.so.1",
]);
if (
  !/^\s*Class:\s*ELF64$/m.test(elf) ||
  !/^\s*Machine:\s*Advanced Micro Devices X86-64$/m.test(elf) ||
  /\((RPATH|RUNPATH)\)/.test(elf) ||
  required.some((library) => !needed.includes(library)) ||
  needed.some((library) => !allowed.has(library))
) {
  throw new Error(`Unexpected OpenOCD ELF type or dependencies\n${elf}`);
}

const banner = run(compiled, ["--version"], { cwd: root }).trim();
if (!banner.split("\n").includes(`Open On-Chip Debugger ${inputs.version}`)) {
  throw new Error(`OpenOCD version probe mismatch\n${banner}`);
}
const probe = run(
  compiled,
  ["-c", "adapter driver hla; hla_layout stlink; shutdown"],
  { cwd: root },
);
if (!probe.includes("shutdown command invoked")) {
  throw new Error(`OpenOCD ST-Link command probe did not complete\n${probe}`);
}

const binary = join(root, "openocd");
renameSync(compiled, binary);
const evidence = {
  sourceSha256: inputs.sourceSha256,
  binarySha256: fileSha256(binary),
  binarySize: statSync(binary).size,
  version: inputs.version,
  compiler: compilerVersion,
  compilerPackageVersion,
  compilerTarget: triple,
  strip: run("strip", ["--version"]).split("\n")[0],
  libusbVersion: run("pkg-config", ["--modversion", "libusb-1.0"], {
    env,
  }).trim(),
  needed,
  banner,
};
writeFileSync(
  join(root, "build-evidence.json"),
  `${JSON.stringify(evidence, null, 2)}\n`,
  { flag: "wx" },
);
process.stdout.write(`${banner}\n${evidence.binarySha256}  openocd\n`);
