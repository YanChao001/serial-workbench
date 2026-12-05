import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { readE2EBuildReceipt, root } from "./build.mjs";
import { spawnOwned, stopOwned, waitOwned } from "./process.mjs";

function run(command, args) {
  return execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function withRootCertificate(file, verify) {
  const certificate = new X509Certificate(readFileSync(file));
  assert.equal(certificate.ca, true);
  const thumbprint = certificate.fingerprint.replaceAll(":", "");
  if (process.platform === "linux") {
    return verify({ ...process.env, SSL_CERT_FILE: file });
  }
  if (process.platform === "win32") {
    const der = join(dirname(file), "ca.cer");
    writeFileSync(der, certificate.raw, { flag: "wx" });
    try {
      run("certutil.exe", ["-addstore", "Root", der]);
      return await verify(process.env);
    } finally {
      run("certutil.exe", ["-delstore", "Root", thumbprint]);
    }
  }
  assert.equal(process.platform, "darwin");
  const keychain = "/Library/Keychains/System.keychain";
  try {
    run("sudo", [
      "-n",
      "security",
      "add-trusted-cert",
      "-d",
      "-r",
      "trustRoot",
      "-p",
      "ssl",
      "-k",
      keychain,
      file,
    ]);
    return await verify(process.env);
  } finally {
    try {
      run("sudo", ["-n", "security", "remove-trusted-cert", "-d", file]);
    } finally {
      run("sudo", [
        "-n",
        "security",
        "delete-certificate",
        "-Z",
        thumbprint,
        keychain,
      ]);
    }
  }
}

export function buildMarketplaceFixture() {
  const buildOptions = { withNodeRuntime: true };
  readE2EBuildReceipt(root, buildOptions);
  // 与会话恢复夹具共用普通 Cargo 目录，保留桌面构建收据中的组件。
  const compilation = run("cargo", [
    "test",
    "--locked",
    "--target-dir",
    join(root, "src-tauri", "target"),
    "-p",
    "serial-workbench-host",
    "--test",
    "marketplace_https",
    "--no-run",
    "--message-format=json-render-diagnostics",
  ]);
  readE2EBuildReceipt(root, buildOptions);
  const binaries = compilation
    .split(/\r?\n/)
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter(
      (row) =>
        row.reason === "compiler-artifact" &&
        row.target.name === "marketplace_https" &&
        row.target.kind.includes("test") &&
        row.profile.test &&
        row.executable,
    );
  assert.equal(
    binaries.length,
    1,
    "Expected the exact marketplace fixture executable",
  );
  return binaries[0].executable;
}

async function main() {
  const { GITHUB_ACTIONS, GITHUB_SHA, RUNNER_ENVIRONMENT, RUNNER_TEMP } =
    process.env;
  assert.ok(
    GITHUB_ACTIONS === "true" &&
      RUNNER_ENVIRONMENT === "github-hosted" &&
      isAbsolute(RUNNER_TEMP ?? "") &&
      /^[a-f0-9]{40}$/.test(GITHUB_SHA ?? ""),
    "Use an isolated GitHub-hosted runner for the marketplace desktop test",
  );

  const fixtureExecutable = buildMarketplaceFixture();
  const artifacts = join(root, "artifacts", "e2e");
  mkdirSync(artifacts, { recursive: true });
  const output = mkdtempSync(join(artifacts, "marketplace-desktop-"));
  const temporaryBase = realpathSync(RUNNER_TEMP);
  const fixtureDir = mkdtempSync(join(temporaryBase, "swb-market-fixture-"));
  const controller = new AbortController();
  const interrupt = () =>
    controller.abort(new Error("Marketplace desktop acceptance interrupted"));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  let fixture;
  try {
    fixture = spawnOwned(
      fixtureExecutable,
      [
        "install::marketplace_desktop_fixture",
        "--ignored",
        "--exact",
        "--nocapture",
      ],
      {
        cwd: root,
        env: { ...process.env, SWB_MARKETPLACE_FIXTURE_DIR: fixtureDir },
        logPath: join(output, "marketplace-fixture.log"),
      },
    );
    const ready = join(fixtureDir, "ready.json");
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(25_000),
    ]);
    while (!existsSync(ready)) {
      assert.ok(
        !fixture.state.done,
        "The signed market loopback exited before publishing its catalog",
      );
      await delay(40, undefined, { signal });
    }
    await withRootCertificate(join(fixtureDir, "ca.pem"), async (env) => {
      const suite = spawnOwned(
        process.execPath,
        ["e2e/run.mjs", "--interactive", "--skip-build", "--marketplace"],
        {
          cwd: root,
          env: {
            ...env,
            SWB_MARKETPLACE_FIXTURE_DIR: fixtureDir,
            SWB_MARKETPLACE_DESKTOP_OUTPUT: output,
          },
        },
      );
      try {
        await waitOwned(
          suite,
          AbortSignal.any([controller.signal, AbortSignal.timeout(360_000)]),
        );
      } finally {
        await stopOwned(suite);
      }
    });
    writeFileSync(join(fixtureDir, "stop"), "", { flag: "wx" });
    await waitOwned(fixture, AbortSignal.timeout(5000));
    const observations = JSON.parse(
      readFileSync(join(fixtureDir, "observed.json"), "utf8"),
    );
    assert.deepEqual(observations, { archiveRequests: 2, upgraded: true });
    const receipt = JSON.parse(
      readFileSync(join(output, "marketplace-desktop-receipt.json"), "utf8"),
    );
    assert.equal(receipt.candidate, GITHUB_SHA);
    assert.equal(receipt.unapprovedPublisherBlocked, true);
    assert.deepEqual(
      receipt.installed.map(({ version }) => version),
      ["1.0.0", "1.1.0"],
    );
    writeFileSync(
      join(output, "signed-peer-receipt.json"),
      JSON.stringify(observations, null, 2) + "\n",
    );
  } finally {
    try {
      await stopOwned(fixture);
    } finally {
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
      const directory = realpathSync(fixtureDir);
      assert.equal(directory, fixtureDir);
      assert.equal(dirname(directory), temporaryBase);
      assert.ok(
        directory.startsWith(join(temporaryBase, "swb-market-fixture-")),
      );
      rmSync(directory, { recursive: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
