import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { signMacosTool } from "../../../../../scripts/macos-tool-build.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const lock = JSON.parse(
  readFileSync(join(here, "payload-inputs.json"), "utf8"),
);
const minimumSystem = "14.0";

function capture(program, args, options = {}) {
  return execFileSync(program, args, { ...options, encoding: "utf8" });
}

function run(program, args, options = {}) {
  execFileSync(program, args, { ...options, stdio: "inherit" });
}

function inspect(program, args) {
  const result = spawnSync(program, args, { encoding: "utf8" });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${program} failed with status ${result.status}\n${result.stderr}`,
    );
  }
  return result.stdout + result.stderr;
}

function digest(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function fetchSource(source, directory) {
  if (
    basename(source.file) !== source.file ||
    new URL(source.url).protocol !== "https:" ||
    !/^[a-f0-9]{64}$/.test(source.sha256) ||
    !Number.isSafeInteger(source.bytes) ||
    source.bytes < 1
  ) {
    throw new Error("Invalid pinned source declaration");
  }
  const path = join(directory, source.file);
  if (!existsSync(path)) {
    run("/usr/bin/curl", [
      "--fail",
      "--location",
      "--silent",
      "--show-error",
      "--retry",
      "3",
      "--max-time",
      "120",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--output",
      path,
      source.url,
    ]);
  }
  if (statSync(path).size !== source.bytes || digest(path) !== source.sha256) {
    throw new Error(`Unexpected source bytes: ${source.file}`);
  }
  return path;
}

function unpack(archive, directory) {
  mkdirSync(directory);
  run("/usr/bin/tar", [
    "-xf",
    archive,
    "-C",
    directory,
    "--strip-components",
    "1",
  ]);
}

function build(output) {
  const arch = { arm64: "arm64", x64: "x86_64" }[process.arch];
  if (process.platform !== "darwin" || !arch) {
    throw new Error("Build natively on Apple Silicon or Intel macOS");
  }
  mkdirSync(output);
  const inputs = join(output, "sources");
  mkdirSync(inputs);
  const cpython = lock.runtimeSources.cpython;
  const openssl = lock.runtimeSources.openssl;
  const sources = [
    cpython,
    openssl,
    ...Object.values(lock.packages),
    ...Object.values(lock.stubSources),
  ];
  for (const source of sources) {
    fetchSource(source, inputs);
  }

  const sdk = capture("/usr/bin/xcrun", [
    "--sdk",
    "macosx",
    "--show-sdk-path",
  ]).trim();
  const compiler = capture("/usr/bin/xcrun", ["--find", "clang"]).trim();
  const make = ["-j", String(Math.min(availableParallelism(), 4))];
  const env = {
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LC_ALL: "C",
    SDKROOT: sdk,
    DEVELOPER_DIR:
      process.env.DEVELOPER_DIR ??
      capture("/usr/bin/xcode-select", ["-p"]).trim(),
    CC: compiler,
    CFLAGS: `-arch ${arch} -mmacosx-version-min=${minimumSystem}`,
    LDFLAGS: `-arch ${arch} -mmacosx-version-min=${minimumSystem}`,
    MACOSX_DEPLOYMENT_TARGET: minimumSystem,
    PKG_CONFIG: "/usr/bin/false",
  };

  const sslSource = join(output, "openssl-source");
  const sslPrefix = join(output, "openssl");
  unpack(join(inputs, openssl.file), sslSource);
  const sslOptions = { cwd: sslSource, env };
  const sslTarget =
    arch === "arm64" ? "darwin64-arm64-cc" : "darwin64-x86_64-cc";
  run(
    "/usr/bin/perl",
    [
      "Configure",
      sslTarget,
      `--prefix=${sslPrefix}`,
      "--libdir=lib",
      "no-shared",
      "no-apps",
      "no-dso",
      "no-tests",
    ],
    sslOptions,
  );
  run("/usr/bin/make", [...make, "build_libs"], sslOptions);
  run("/usr/bin/make", ["install_dev"], sslOptions);

  const python = join(output, "python-source");
  unpack(join(inputs, cpython.file), python);
  const pythonOptions = {
    cwd: python,
    env: { ...env, MODULE_BUILDTYPE: "static" },
  };
  run(
    "/bin/sh",
    [
      "configure",
      "--disable-shared",
      "--disable-test-modules",
      "--without-ensurepip",
      "--without-readline",
      `--with-openssl=${sslPrefix}`,
      "--with-openssl-rpath=no",
    ],
    pythonOptions,
  );
  run("/usr/bin/make", make, pythonOptions);
  const buildPython = ["python.exe", "python"]
    .map((name) => join(python, name))
    .find((path) => existsSync(path) && statSync(path).isFile());
  if (!buildPython) {
    throw new Error("The native CPython build did not produce an interpreter");
  }
  run(
    buildPython,
    ["-I", "-c", "import _ctypes, _ssl, fcntl, select, socket, termios, zlib"],
    pythonOptions,
  );
  const payload = join(python, "swb-python.zip");
  run(
    buildPython,
    [
      "-I",
      join(here, "pack_payload.py"),
      "--sources",
      inputs,
      "--stdlib",
      join(python, "Lib"),
      "--output",
      payload,
    ],
    pythonOptions,
  );

  copyFileSync(join(here, "launcher.c"), join(python, "swb-launcher.c"));
  writeFileSync(
    join(python, "swb-esptool.mk"),
    [
      "swb-esptool: swb-launcher.c swb-python.zip $(LINK_PYTHON_DEPS)",
      "\t$(CC) $(PY_STDMODULE_CFLAGS) -Wall -Wextra -Werror -c swb-launcher.c -o swb-launcher.o",
      "\t$(LINKCC) $(PY_CORE_LDFLAGS) $(LINKFORSHARED) -Wl,-sectcreate,__TEXT,__swb_python,swb-python.zip -o $@ swb-launcher.o $(LINK_PYTHON_OBJS) $(LIBS) $(MODLIBS) $(SYSLIBS)",
      "",
    ].join("\n"),
  );
  run(
    "/usr/bin/make",
    ["-f", "Makefile", "-f", "swb-esptool.mk", "swb-esptool"],
    pythonOptions,
  );

  const executable = join(output, "esptool");
  copyFileSync(join(python, "swb-esptool"), executable);
  const { dependencies, commands, signature } = signMacosTool(
    executable,
    arch,
    "org.serialworkbench.extension.esptool",
    inspect,
  );
  if (
    statSync(executable).size > 64 * 1024 * 1024 ||
    !/\bminos 14\.0\s/.test(commands)
  ) {
    throw new Error(
      "The signed tool does not meet the package size or macOS deployment limit",
    );
  }
  const version = capture(executable, ["version"], {
    cwd: output,
    env: {},
    timeout: 15_000,
  });
  if (!version.split(/\r?\n/).includes("5.7.0")) {
    throw new Error("The tool failed the esptool 5.7.0 version probe");
  }
  const license = execFileSync("/usr/bin/tar", [
    "-xOf",
    join(inputs, lock.packages.esptool.file),
    "esptool-5.7.0/LICENSE",
  ]);
  writeFileSync(join(output, "LICENSE.esptool"), license);
  writeFileSync(join(output, "dependencies.txt"), dependencies);
  writeFileSync(join(output, "load-commands.txt"), commands);
  writeFileSync(join(output, "signature.txt"), signature);
  writeFileSync(join(output, "version.txt"), version);
  writeFileSync(
    join(output, "build-evidence.json"),
    JSON.stringify(
      {
        architecture: arch,
        minimumSystem,
        executable: {
          bytes: statSync(executable).size,
          sha256: digest(executable),
        },
        payload: { bytes: statSync(payload).size, sha256: digest(payload) },
        sources: Object.fromEntries(
          sources.map(({ file, sha256 }) => [file, sha256]),
        ),
      },
      null,
      2,
    ) + "\n",
  );
}

if (process.argv.length !== 3) {
  throw new Error("Usage: node build.mjs <new-output-directory>");
}
build(resolve(process.argv[2]));
