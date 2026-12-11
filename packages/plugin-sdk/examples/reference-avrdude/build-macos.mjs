import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { fileSha256 } from "../../../../scripts/artifact-lib.mjs";
import inputs from "./build-inputs.json" with { type: "json" };

const [archive, output] = process.argv.slice(2);
if (
  process.platform !== "darwin" ||
  !["arm64", "x64"].includes(process.arch) ||
  process.argv.length !== 4
) {
  throw new Error(
    "Usage on macOS: node build-macos.mjs <pinned-source.tar.gz> <new-output-directory>",
  );
}
if (
  !statSync(archive).isFile() ||
  statSync(archive).size !== inputs.sourceSize ||
  fileSha256(archive) !== inputs.sourceSha256
) {
  throw new Error(
    "AVRDUDE source archive does not match the fixed upstream commit",
  );
}

const root = resolve(output);
const arch = process.arch === "arm64" ? "arm64" : "x86_64";
const environment = {
  DEVELOPER_DIR: `/Applications/Xcode_${inputs.xcodeVersion}.app/Contents/Developer`,
  PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
  LC_ALL: "C",
  TZ: "UTC",
  SOURCE_DATE_EPOCH: String(Date.parse(inputs.sourceDate) / 1000),
};
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    env: environment,
    encoding: "utf8",
    timeout: 10 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} exited with ${result.signal ?? result.status}\n${result.stdout ?? ""}${result.stderr ?? ""}`,
    );
  }
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

mkdirSync(root, { mode: 0o700 });
const xcode = run("/usr/bin/xcodebuild", ["-version"]);
if (xcode.split("\n")[0] !== `Xcode ${inputs.xcodeVersion}`) {
  throw new Error("AVRDUDE requires the fixed Xcode toolchain");
}
run("/usr/bin/tar", ["-xzf", resolve(archive), "-C", root]);
const source = join(root, `avrdude-${inputs.commit}`);
const build = join(root, "build");
const disabledLibraries = [
  "LIBELF",
  "LIBUSB",
  "LIBUSB_1_0",
  "LIBUSB_WIN32",
  "LIBHIDAPI",
  "LIBFTDI",
  "LIBFTDI1",
  "LIBREADLINE",
  "LIBSERIALPORT",
];
const configure = [
  "-S",
  source,
  "-B",
  build,
  "-G",
  "Unix Makefiles",
  "-DCMAKE_BUILD_TYPE=Release",
  "-DCMAKE_C_COMPILER=/usr/bin/clang",
  "-DCMAKE_MAKE_PROGRAM=/usr/bin/make",
  "-DCMAKE_INSTALL_PREFIX=/usr/local",
  "-DCMAKE_DISABLE_FIND_PACKAGE_Git=TRUE",
  `-DCMAKE_C_FLAGS=-ffile-prefix-map=${root}=/usr/src/avrdude`,
  `-DCMAKE_OSX_ARCHITECTURES=${arch}`,
  "-DCMAKE_OSX_DEPLOYMENT_TARGET=14.0",
  "-DCMAKE_SKIP_RPATH=ON",
  "-DBUILD_DOC=OFF",
  "-DBUILD_SHARED_LIBS=OFF",
  "-DUSE_EXTERNAL_LIBS=OFF",
  "-DFORCE_DISABLE_PYTHON_SUPPORT=ON",
  "-DBISON_EXECUTABLE=/usr/bin/bison",
  "-DFLEX_EXECUTABLE=/usr/bin/flex",
  ...disabledLibraries.map((name) => `-DHAVE_${name}=OFF`),
];
process.stdout.write(run("cmake", configure));
process.stdout.write(
  run("cmake", [
    "--build",
    build,
    "--target",
    "avrdude",
    "conf",
    "--parallel",
    String(Math.min(4, availableParallelism())),
  ]),
);

const executable = join(root, "avrdude");
const config = join(root, "avrdude.conf");
copyFileSync(join(build, "src/avrdude"), executable);
copyFileSync(join(build, "src/avrdude.conf"), config);
copyFileSync(join(source, "COPYING"), join(root, "COPYING"));
if (fileSha256(join(root, "COPYING")) !== inputs.licenseSha256) {
  throw new Error("AVRDUDE license does not match the fixed source");
}
run("/usr/bin/codesign", [
  "--force",
  "--sign",
  "-",
  "--digest-algorithm=sha256",
  "--timestamp=none",
  "--identifier",
  "org.serial-workbench.tools.avrdude",
  "--options",
  "runtime,hard,kill",
  executable,
]);
run("/usr/bin/codesign", ["--verify", "--strict", executable]);
const image = readFileSync(executable);
const cpu = arch === "arm64" ? 0x0100000c : 0x01000007;
if (image.readUInt32LE(0) !== 0xfeedfacf || image.readUInt32LE(4) !== cpu) {
  throw new Error(
    "AVRDUDE must be a thin executable for the selected architecture",
  );
}
const dependencies = run("/usr/bin/otool", ["-L", executable]);
for (const library of dependencies.trimEnd().split("\n").slice(1)) {
  if (!/^\s+\/(usr\/lib|System\/Library\/Frameworks)\//.test(library)) {
    throw new Error(`AVRDUDE has a non-system dynamic dependency: ${library}`);
  }
}
const commands = run("/usr/bin/otool", ["-l", executable]);
if (/\bcmd LC_RPATH\b/.test(commands))
  throw new Error("AVRDUDE must not use rpath");
const version = run(executable, ["--version"]);
if (!version.split(/\r?\n/).includes(`Avrdude version ${inputs.version}`)) {
  throw new Error(`Unexpected AVRDUDE version output: ${version}`);
}
const target =
  process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
const expected = inputs.macos[target];
if (
  fileSha256(executable) !== expected.executableSha256 ||
  fileSha256(config) !== expected.configurationSha256
) {
  throw new Error("AVRDUDE output does not match the verified native build");
}
writeFileSync(join(root, "dependencies.txt"), dependencies);
writeFileSync(join(root, "load-commands.txt"), commands);
writeFileSync(
  join(root, "signature.txt"),
  run("/usr/bin/codesign", ["--display", "--verbose=6", executable]),
);
writeFileSync(join(root, "version.txt"), version);
writeFileSync(
  join(root, "build-evidence.json"),
  JSON.stringify(
    {
      commit: inputs.commit,
      sourceSha256: inputs.sourceSha256,
      architecture: arch,
      minimumMacos: "14.0",
      executableSha256: fileSha256(executable),
      configurationSha256: fileSha256(config),
      licenseSha256: inputs.licenseSha256,
    },
    null,
    2,
  ) + "\n",
);
