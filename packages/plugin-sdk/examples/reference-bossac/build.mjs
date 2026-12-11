import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import inputs from "./build-inputs.json" with { type: "json" };
import { signMacosTool } from "../../../../scripts/macos-tool-build.mjs";

const { commit, sourceSha256, version } = inputs;
const macos = process.platform === "darwin";
const macosArch = process.arch === "arm64" ? "arm64" : "x86_64";
const macosTarget = `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`;
const environment = macos
  ? {
      DEVELOPER_DIR: `/Applications/Xcode_${inputs.xcodeVersion}.app/Contents/Developer`,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
      LC_ALL: "C",
      TZ: "UTC",
    }
  : process.env;
const sources = [
  "Samba",
  "Flash",
  "D5xNvmFlash",
  "D2xNvmFlash",
  "EfcFlash",
  "EefcFlash",
  "Applet",
  "WordCopyArm",
  "WordCopyApplet",
  "Flasher",
  "Device",
];
const targets = {
  win32: {
    compiler: "g++",
    triple: "x86_64-w64-mingw32",
    binary: "bossac.exe",
    sources: ["WinSerialPort", "WinPortFactory"],
    flags: ["-s", "-static", "-Wl,--no-insert-timestamp"],
    libraries: ["-lsetupapi"],
    sha256: inputs.windowsSha256,
  },
  linux: {
    compiler: "g++-11",
    triple: "x86_64-linux-gnu",
    binary: "bossac",
    sources: ["PosixSerialPort", "LinuxPortFactory"],
    flags: ["-s", "-static", "-Wl,--build-id=none"],
    libraries: [],
    sha256: inputs.linuxSha256,
  },
  darwin: {
    compiler: "/usr/bin/clang++",
    triple: `${macosArch}-apple-darwin`,
    binary: "bossac",
    sources: ["PosixSerialPort", "OSXPortFactory"],
    flags: ["-arch", macosArch, "-mmacosx-version-min=14.0"],
    libraries: [],
    sha256: inputs.macos[macosTarget]?.executableSha256,
  },
};

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 10 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
    env: environment,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${executable} exited with ${result.signal ?? result.status}\n${result.stderr}`,
    );
  }
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

const [archive, output] = process.argv.slice(2);
const target = targets[process.platform];
if (
  !target ||
  !(macos ? ["arm64", "x64"] : ["x64"]).includes(process.arch) ||
  !archive ||
  !output ||
  process.argv.length !== 4
) {
  throw new Error(
    "Usage on a supported native target: node build.mjs <pinned-source.zip> <new-directory>",
  );
}
if (!statSync(archive).isFile() || statSync(archive).size > 1024 * 1024) {
  throw new Error("Invalid BOSSA source archive");
}
const bytes = readFileSync(archive);
if (sha256(bytes) !== sourceSha256)
  throw new Error("BOSSA source checksum mismatch");
if (
  macos &&
  run("/usr/bin/xcodebuild", ["-version"]).split("\n")[0] !==
    `Xcode ${inputs.xcodeVersion}`
) {
  throw new Error("BOSSA requires the fixed Xcode toolchain");
}
const triple = run(target.compiler, ["-dumpmachine"]).trim();
const compilerVersion = run(target.compiler, ["--version"]).split(/\r?\n/)[0];
if (macos ? !triple.startsWith(target.triple) : triple !== target.triple)
  throw new Error(`Unexpected BOSSA compiler target ${triple}`);
if (
  process.platform === "win32" &&
  !compilerVersion?.endsWith(
    " (x86_64-win32-seh-rev1, Built by MinGW-Builds project) 15.2.0",
  )
) {
  throw new Error(
    "The locked Windows build uses MinGW-Builds x86_64-win32-seh-rev1 15.2.0",
  );
}
const root = resolve(output);
mkdirSync(root);
const sourceName = `BOSSA-${commit}`;
const stagedArchive = join(root, "source.zip");
writeFileSync(stagedArchive, bytes, { flag: "wx" });
try {
  run(
    process.platform === "win32" ? "tar.exe" : "unzip",
    process.platform === "win32"
      ? ["-xf", "source.zip", `${sourceName}/src`, `${sourceName}/LICENSE`]
      : ["-q", "source.zip", `${sourceName}/src/*`, `${sourceName}/LICENSE`],
    {
      cwd: root,
    },
  );
} finally {
  unlinkSync(stagedArchive);
}

const sourceRoot = join(root, sourceName);
const exe = join(root, target.binary);
const units = [...sources, ...target.sources, "bossac", "CmdOpts"];
run(
  target.compiler,
  [
    "-std=c++17",
    "-O2",
    ...target.flags,
    `-DVERSION="${version}"`,
    ...units.map((name) => `src/${name}.cpp`),
    ...target.libraries,
    "-o",
    target.binary,
  ],
  { cwd: sourceRoot },
);
renameSync(join(sourceRoot, target.binary), exe);
if (macos) {
  const proof = signMacosTool(
    exe,
    macosArch,
    "org.serial-workbench.tools.bossac",
    run,
  );
  for (const [name, text] of Object.entries({
    "dependencies.txt": proof.dependencies,
    "load-commands.txt": proof.commands,
    "signature.txt": proof.signature,
  })) {
    writeFileSync(join(root, name), text);
  }
  const license = readFileSync(join(sourceRoot, "LICENSE"));
  if (sha256(license) !== inputs.licenseSha256) {
    throw new Error("BOSSA license does not match the fixed source");
  }
  copyFileSync(join(sourceRoot, "LICENSE"), join(root, "LICENSE"));
}
const digest = sha256(readFileSync(exe));
if (digest !== target.sha256) {
  throw new Error(
    "The compiled BOSSA program does not match the locked checksum",
  );
}
const probe = run(exe, ["--version"]);
if (
  !probe
    .split(/\r?\n/)
    .includes(`Basic Open Source SAM-BA Application (BOSSA) Version ${version}`)
) {
  throw new Error("BOSSA version probe mismatch");
}
process.stdout.write(probe);
if (macos) {
  writeFileSync(join(root, "version.txt"), probe);
  writeFileSync(
    join(root, "build-evidence.json"),
    JSON.stringify(
      {
        commit,
        sourceSha256,
        version,
        architecture: macosArch,
        minimumMacos: "14.0",
        executableSha256: digest,
        licenseSha256: inputs.licenseSha256,
      },
      null,
      2,
    ) + "\n",
  );
}
process.stdout.write(`${compilerVersion}\n${digest}  ${target.binary}\n`);
