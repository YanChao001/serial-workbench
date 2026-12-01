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
const exeSha256 =
  "ba5234f135cffdb316d1dd9b5f1ec4b60a332b5b3499b8518b03a16e1c5ddcbe";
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
  "WinSerialPort",
  "WinPortFactory",
  "bossac",
  "CmdOpts",
];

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
if (
  process.platform !== "win32" ||
  !archive ||
  !output ||
  process.argv.length !== 4
) {
  throw new Error(
    "Usage on Windows: node build-windows.mjs <pinned-source.zip> <new-directory>",
  );
}
if (!statSync(archive).isFile() || statSync(archive).size > 1024 * 1024) {
  throw new Error("Invalid BOSSA source archive");
}
const bytes = readFileSync(archive);
if (sha256(bytes) !== sourceSha256)
  throw new Error("BOSSA source checksum mismatch");
if (
  run("g++", ["-dumpmachine"]).trim() !== "x86_64-w64-mingw32" ||
  !run("g++", ["--version"])
    .split(/\r?\n/)[0]
    ?.endsWith(" (x86_64-win32-seh-rev1, Built by MinGW-Builds project) 15.2.0")
) {
  throw new Error(
    "The locked build uses MinGW-Builds x86_64-win32-seh-rev1 15.2.0",
  );
}
const root = resolve(output);
mkdirSync(root);
const sourceName = `BOSSA-${commit}`;
const stagedArchive = join(root, "source.zip");
writeFileSync(stagedArchive, bytes, { flag: "wx" });
try {
  run(
    "tar.exe",
    ["-xf", "source.zip", `${sourceName}/src`, `${sourceName}/LICENSE`],
    {
      cwd: root,
    },
  );
} finally {
  unlinkSync(stagedArchive);
}

const sourceRoot = join(root, sourceName);
const exe = join(root, "bossac.exe");
run(
  "g++",
  [
    "-std=c++17",
    "-O2",
    "-s",
    "-static",
    "-Wl,--no-insert-timestamp",
    `-DVERSION="${version}"`,
    ...sources.map((name) => `src/${name}.cpp`),
    "-lsetupapi",
    "-o",
    "bossac.exe",
  ],
  { cwd: sourceRoot },
);
renameSync(join(sourceRoot, "bossac.exe"), exe);
if (sha256(readFileSync(exe)) !== exeSha256) {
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
