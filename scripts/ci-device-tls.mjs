import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const { GITHUB_ACTIONS, GITHUB_SHA, RUNNER_ENVIRONMENT, RUNNER_TEMP } =
  process.env;
const testName =
  "device::websocket_tls::system_wss::tests::installed_system_identity_wss_exchanges_frames_and_releases_socket";
const credentialTest =
  "credential_store::control_tests::native_system_credential_control_saves_and_sends";
const password = "loopback-test-only";
const providers = {
  win32: "CNG",
  darwin: "Keychain",
  linux: "p11-kit/SoftHSM/Secret Service",
};
const provider = providers[process.platform];

const identities = JSON.parse(
  readFileSync(
    join(root, "scripts/test-fixtures/device-websocket-windows-client.json"),
    "utf8",
  ),
).identities;
const cases = ["p256", "p384", "rsa"];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
    stdio: ["pipe", "pipe", "inherit"],
    ...options,
  });
  if (result.error || result.status !== 0) {
    if (result.stdout) process.stderr.write(result.stdout);
    throw new Error(command + " " + (args[0] ?? "") + " failed", {
      cause: result.error ?? result.status,
    });
  }
  return result.stdout ?? "";
}

export function workspaceHostTest(logPath) {
  const binaries = new Set();
  const hostManifest = resolve(root, "crates", "host", "Cargo.toml");
  for (const line of readFileSync(logPath, "utf8").split(/\r?\n/)) {
    if (!line.startsWith('{"reason":"compiler-artifact",')) continue;
    const entry = JSON.parse(line);
    if (
      resolve(entry.manifest_path) === hostManifest &&
      entry.target.name === "serial_workbench_host" &&
      entry.target.kind.includes("lib") &&
      entry.profile.test &&
      entry.executable
    ) {
      binaries.add(entry.executable);
    }
  }
  if (binaries.size !== 1)
    throw new Error(
      "Expected one compiled Host library test in the workspace Cargo output",
    );
  const [executable] = binaries;
  if (!isAbsolute(executable) || !existsSync(executable))
    throw new Error("The compiled Host library test executable is unavailable");
  return executable;
}

function withWindowsStore(pfxFiles, verify) {
  // This user store and the imported CNG keys are owned by the disposable runner.
  for (const pfx of pfxFiles) {
    run("certutil.exe", [
      "-user",
      "-p",
      password,
      "-csp",
      "Microsoft Software Key Storage Provider",
      "-importPFX",
      "My",
      pfx,
      "NoExport,NoRoot",
    ]);
  }
  return verify();
}

function readPfx(pfx, args) {
  return run("openssl", [
    "pkcs12",
    "-in",
    pfx,
    "-passin",
    "pass:" + password,
    ...args,
  ]);
}

function unpackIdentity(directory, name, pfx) {
  const cert = join(directory, name + ".pem");
  const rawKey = join(directory, name + "-key.pem");
  readPfx(pfx, ["-clcerts", "-nokeys", "-out", cert]);
  readPfx(pfx, ["-nocerts", "-nodes", "-out", rawKey]);
  return { cert, rawKey };
}

function issuerFiles(directory, pfx) {
  const chain = readPfx(pfx, ["-cacerts", "-nokeys"]).match(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
  );
  if (chain?.length !== 2)
    throw new Error("Expected a root and intermediate in the TLS fixture");
  return chain.map((pem, index) => {
    const path = join(directory, "issuer-" + index + ".pem");
    writeFileSync(path, pem + "\n");
    return path;
  });
}

async function withMacKeychain(
  directory,
  pfxFiles,
  executable,
  verify,
  useDefaultKeychain,
) {
  const keychain = join(directory, "loopback.keychain-db");
  const previous = run("security", ["list-keychains", "-d", "user"])
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line.trim()));
  const readDefaultKeychain = () =>
    JSON.parse(run("security", ["default-keychain", "-d", "user"]).trim());
  const previousDefault = useDefaultKeychain
    ? readDefaultKeychain()
    : undefined;
  run("security", ["create-keychain", "-p", password, keychain]);
  try {
    run("security", ["list-keychains", "-d", "user", "-s", keychain]);
    run("security", ["unlock-keychain", "-p", password, keychain]);
    if (useDefaultKeychain) {
      run("security", ["default-keychain", "-d", "user", "-s", keychain]);
      if (realpathSync(readDefaultKeychain()) !== realpathSync(keychain)) {
        throw new Error("The isolated credential keychain is not the default");
      }
    }
    for (const cert of issuerFiles(directory, pfxFiles[0])) {
      run("security", ["add-certificates", "-k", keychain, cert]);
    }
    for (const [index, name] of cases.entries()) {
      const { cert, rawKey } = unpackIdentity(directory, name, pfxFiles[index]);
      const pfx = join(directory, name + "-keychain.pfx");
      // Encode only a test leaf and key for file-based Keychain import.
      run("openssl", [
        "pkcs12",
        "-export",
        "-in",
        cert,
        "-inkey",
        rawKey,
        "-out",
        pfx,
        "-passout",
        "pass:" + password,
        "-keypbe",
        "PBE-SHA1-3DES",
        "-certpbe",
        "PBE-SHA1-3DES",
        "-macalg",
        "sha1",
      ]);
      run("security", [
        "import",
        pfx,
        "-k",
        keychain,
        "-f",
        "pkcs12",
        "-P",
        password,
        "-T",
        executable,
      ]);
    }
    return await verify();
  } finally {
    try {
      run("security", ["list-keychains", "-d", "user", "-s", ...previous]);
      if (previousDefault !== undefined) {
        run("security", [
          "default-keychain",
          "-d",
          "user",
          "-s",
          previousDefault,
        ]);
      }
    } finally {
      run("security", ["delete-keychain", keychain]);
    }
  }
}

function withLinuxToken(directory, pfxFiles, verify) {
  if (!process.env.DBUS_SESSION_BUS_ADDRESS)
    throw new Error("Start this test inside dbus-run-session");
  const config = join(directory, "config");
  const data = join(directory, "data");
  const runtime = join(directory, "runtime");
  const tokens = join(directory, "tokens");
  const modules = join(config, "pkcs11", "modules");
  for (const path of [modules, data, runtime, tokens])
    mkdirSync(path, { recursive: true, mode: 0o700 });
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: config,
    XDG_DATA_HOME: data,
    XDG_RUNTIME_DIR: runtime,
    SOFTHSM2_CONF: join(directory, "softhsm2.conf"),
  };
  const exec = (program, args, options) =>
    run(program, args, { env, ...options });
  const token = "SWB WSS CI";
  const pin = "246801";
  writeFileSync(
    env.SOFTHSM2_CONF,
    "directories.tokendir = " + tokens + "\nobjectstore.backend = file\n",
  );
  const modulePaths = exec("dpkg-query", ["-L", "libsofthsm2"])
    .trim()
    .split("\n");
  const module = modulePaths.find((path) => path.endsWith("/libsofthsm2.so"));
  if (!module) throw new Error("SoftHSM's PKCS#11 library is missing");
  writeFileSync(join(modules, "swb-wss-ci.module"), "module: " + module + "\n");
  exec("softhsm2-util", [
    "--init-token",
    "--free",
    "--label",
    token,
    "--so-pin",
    "139807",
    "--pin",
    pin,
  ]);
  const slots = exec("softhsm2-util", ["--show-slots"]);
  const serial = slots.match(
    /^[ \t]*Serial number:[ \t]*([a-f0-9]{16})[ \t]*$/im,
  )?.[1];
  if (!serial)
    throw new Error("SoftHSM did not report the initialized token serial");
  if (!exec("p11-kit", ["list-modules"]).includes(token))
    throw new Error("p11-kit did not discover the isolated token");

  // Create and unlock a login collection on this step's private D-Bus session.
  exec(
    "gnome-keyring-daemon",
    ["--unlock", "--components=secrets", "--control-directory", runtime],
    {
      input: password,
      stdio: ["pipe", "inherit", "inherit"],
    },
  );
  exec("gdbus", [
    "wait",
    "--session",
    "--timeout",
    "10",
    "org.freedesktop.secrets",
  ]);

  const installCertificate = (pem, id, label) => {
    const der = join(directory, label + ".der");
    exec("openssl", ["x509", "-in", pem, "-outform", "DER", "-out", der]);
    exec("pkcs11-tool", [
      "--module",
      module,
      "--token-label",
      token,
      "--login",
      "--pin",
      pin,
      "--write-object",
      der,
      "--type",
      "cert",
      "--id",
      id,
      "--label",
      label,
    ]);
  };
  for (const [index, cert] of issuerFiles(directory, pfxFiles[0]).entries()) {
    installCertificate(cert, "8" + index, "issuer-" + index);
  }

  for (const [index, name] of cases.entries()) {
    const { cert, rawKey } = unpackIdentity(directory, name, pfxFiles[index]);
    const key = join(directory, name + "-pkcs8.pem");
    const id = "0" + (index + 1);
    exec("openssl", [
      "pkcs8",
      "-topk8",
      "-nocrypt",
      "-in",
      rawKey,
      "-out",
      key,
    ]);
    exec("softhsm2-util", [
      "--import",
      key,
      "--token",
      token,
      "--label",
      name,
      "--id",
      id,
      "--pin",
      pin,
    ]);
    installCertificate(cert, id, name);
    exec(
      "secret-tool",
      [
        "store",
        "--label=SWB WSS CI",
        "application",
        "serial-workbench",
        "purpose",
        "pkcs11-pin",
        "certificate-sha256",
        identities[name].sha256,
        "token-manufacturer",
        "SoftHSM project",
        "token-model",
        "SoftHSM v2",
        "token-serial",
        serial,
      ],
      { input: pin },
    );
  }
  return verify(env);
}

export async function withInstalledDeviceTlsIdentities(
  executable,
  verify,
  { useDefaultKeychain = false } = {},
) {
  if (
    GITHUB_ACTIONS !== "true" ||
    RUNNER_ENVIRONMENT !== "github-hosted" ||
    !RUNNER_TEMP ||
    !isAbsolute(RUNNER_TEMP) ||
    !provider ||
    !/^[a-f0-9]{40}$/.test(GITHUB_SHA ?? "")
  ) {
    throw new Error(
      "Use a disposable GitHub-hosted runner for the installed identity test",
    );
  }

  const directory = mkdtempSync(join(RUNNER_TEMP, "swb-device-tls-"));
  try {
    const pfxFiles = cases.map((name) => {
      const path = join(directory, name + ".pfx");
      writeFileSync(path, Buffer.from(identities[name].pfx, "base64"), {
        mode: 0o600,
      });
      return path;
    });
    switch (process.platform) {
      case "win32":
        return await withWindowsStore(pfxFiles, verify);
      case "darwin":
        return await withMacKeychain(
          directory,
          pfxFiles,
          executable,
          verify,
          useDefaultKeychain,
        );
      case "linux":
        return await withLinuxToken(directory, pfxFiles, verify);
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
}

async function verifyInstalledIdentities(logPath) {
  const executable = workspaceHostTest(logPath);
  const output = resolve(root, "artifacts", "device-tls");
  const verify = (env = process.env) => {
    mkdirSync(output, { recursive: true });
    const log = run(
      executable,
      [testName, "--ignored", "--exact", "--nocapture"],
      { env },
    );
    writeFileSync(join(output, "installed-identities.log"), log);
    process.stdout.write(log);
    const expected = cases.map(
      (identity) =>
        "identity=" +
        identity +
        " peer_certificate_verified=true tx=00ff rx_fragments=true empty_message=true closed=true",
    );
    expected.push(
      "wrong_peer_fingerprint_signed=false unchallenged_signed=false",
      "1 passed; 0 failed",
    );
    if (!expected.every((marker) => log.includes(marker)))
      throw new Error("Installed-identity receipt is incomplete");
    writeFileSync(
      join(output, "receipt.json"),
      JSON.stringify(
        {
          candidate: GITHUB_SHA,
          platform: process.platform,
          architecture: process.arch,
          provider,
          verified: expected.slice(0, -1),
        },
        null,
        2,
      ) + "\n",
    );
    const credentialArgs = [credentialTest, "--exact", "--nocapture"];
    if (process.platform !== "win32") credentialArgs.push("--ignored");
    const credentialLog = run(executable, credentialArgs, {
      env: {
        ...env,
        SWB_TEST_ISOLATED_KEYCHAIN: process.platform === "darwin" ? "1" : "",
        SWB_TEST_ISOLATED_SECRET_SERVICE:
          process.platform === "linux" ? "1" : "",
      },
    });
    writeFileSync(join(output, "credential-control.log"), credentialLog);
    process.stdout.write(credentialLog);
    if (
      !credentialLog.includes(
        "local_credential_control verified=true exact_native_write=true stale_and_foreign_refused=true redacted_receipt=true",
      ) ||
      !credentialLog.includes("1 passed; 0 failed")
    ) {
      throw new Error("Local credential control receipt is incomplete");
    }
    writeFileSync(
      join(output, "credential-control-receipt.json"),
      JSON.stringify(
        {
          candidate: GITHUB_SHA,
          platform: process.platform,
          architecture: process.arch,
          provider,
          scenario: credentialTest,
          verified: true,
        },
        null,
        2,
      ) + "\n",
    );
  };
  await withInstalledDeviceTlsIdentities(executable, verify, {
    useDefaultKeychain: true,
  });
}

if (import.meta.main) {
  const [logPath, extra] = process.argv.slice(2);
  if (!logPath || extra || !isAbsolute(logPath))
    throw new Error("Pass the absolute workspace Cargo output path");
  await verifyInstalledIdentities(logPath);
}
