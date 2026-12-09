import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const commit = "3532de82efd28fadbabc2b258d84dddf14298107";
const sourceSha256 =
  "e9e48d393f0da41ac365651b500d2ad4c5f7bea2ecd8705b28f12f0352724104";
const version = "1.9.1+g3532de82";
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
    flags: ["-Wl,--no-insert-timestamp"],
    libraries: ["-lsetupapi"],
    sha256: "ba5234f135cffdb316d1dd9b5f1ec4b60a332b5b3499b8518b03a16e1c5ddcbe",
  },
  linux: {
    compiler: "g++-11",
    triple: "x86_64-linux-gnu",
    binary: "bossac",
    sources: ["PosixSerialPort", "LinuxPortFactory"],
    flags: ["-Wl,--build-id=none"],
    libraries: [],
  },
};

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {
    encoding: "utf8",
    windowsHide: true,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${executable} exited with ${result.signal ?? result.status}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

const [archive, output] = process.argv.slice(2);
const target = targets[process.platform];
if (
  !target ||
  process.arch !== "x64" ||
  !archive ||
  !output ||
  process.argv.length !== 4
) {
  throw new Error(
    "Usage on Windows or Linux x64: node build.mjs <pinned-source.zip> <new-directory>",
  );
}
if (!statSync(archive).isFile() || statSync(archive).size > 1024 * 1024) {
  throw new Error("Invalid BOSSA source archive");
}
const bytes = readFileSync(archive);
if (sha256(bytes) !== sourceSha256)
  throw new Error("BOSSA source checksum mismatch");
const triple = run(target.compiler, ["-dumpmachine"]).trim();
const compilerVersion = run(target.compiler, ["--version"]).split(/\r?\n/)[0];
if (triple !== target.triple)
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
    "-s",
    "-static",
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
const digest = sha256(readFileSync(exe));
if (target.sha256 && digest !== target.sha256) {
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
process.stdout.write(`${compilerVersion}\n${digest}  ${target.binary}\n`);
