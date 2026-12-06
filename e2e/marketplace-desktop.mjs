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
import {
  prepareDeviceFilesFixture,
  prepareProtocolLearningFixture,
  prepareSendPreprocessFixture,
} from "../scripts/signed-market-fixture.mjs";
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
  if (process.platform === "linux") {
    return verify({ ...process.env, SSL_CERT_FILE: file });
  }
  if (process.platform === "win32") {
    const thumbprint = certificate.fingerprint.replaceAll(":", "");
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
  // macOS Host 在进程内向平台验证器提供回环根证书。
  return verify(process.env);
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
  const args = process.argv.slice(2);
  const specialized = {
    "--send-preprocess": {
      scenario: "send-preprocess",
      fixtureTest: "marketplace_send_preprocess_desktop_fixture",
      archiveEnv: "SWB_TEST_SEND_PREPROCESS_ARCHIVE",
      sign: (output) =>
        prepareSendPreprocessFixture(output, { withStager: false }),
    },
    "--protocol-learning": {
      scenario: "protocol-learning",
      fixtureTest: "marketplace_protocol_learning_desktop_fixture",
      archiveEnv: "SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING",
      sign: prepareProtocolLearningFixture,
    },
    "--device-files": {
      scenario: "device-files",
      fixtureTest: "marketplace_device_files_desktop_fixture",
      archiveEnv: "SWB_TEST_SIGNED_MARKET_DEVICE_FILES",
      sign: prepareDeviceFilesFixture,
    },
  };
  assert.ok(
    args.length === 0 ||
      (args.length === 1 && Object.hasOwn(specialized, args[0])),
  );
  const packageTest = args.length === 1 ? specialized[args[0]] : undefined;
  const scenario = packageTest?.scenario ?? "marketplace";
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
  const output = mkdtempSync(join(artifacts, `${scenario}-desktop-`));
  const signed = await packageTest?.sign(output);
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
        `install::${packageTest?.fixtureTest ?? "marketplace_desktop_fixture"}`,
        "--ignored",
        "--exact",
        "--nocapture",
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          SWB_MARKETPLACE_FIXTURE_DIR: fixtureDir,
          ...(signed && { [packageTest.archiveEnv]: signed.archive }),
        },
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
        ["e2e/run.mjs", "--interactive", "--skip-build", `--${scenario}`],
        {
          cwd: root,
          logPath: join(output, "marketplace-suite.log"),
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
    assert.deepEqual(observations, {
      archiveRequests: packageTest ? 1 : 2,
      upgraded: !packageTest,
    });
    const receipt = JSON.parse(
      readFileSync(join(output, `${scenario}-desktop-receipt.json`), "utf8"),
    );
    assert.equal(receipt.candidate, GITHUB_SHA);
    assert.equal(receipt.unapprovedPublisherBlocked, true);
    if (signed)
      assert.equal(receipt.installed.archiveSha256, signed.archiveSha256);
    if (scenario === "protocol-learning") {
      assert.equal(receipt.cancelledWithoutWrite, true);
      assert.equal(receipt.save.action, "Save");
      assert.equal(receipt.save.returnedFocus, true);
      assert.match(receipt.draftSha256, /^[a-f0-9]{64}$/);
    } else if (scenario === "device-files") {
      const actions = [
        "list",
        "read",
        "create",
        "list",
        "read",
        "list",
        "delete",
        "list",
      ];
      assert.deepEqual(
        receipt.receipts.map(({ action }) => action),
        actions,
      );
      assert.deepEqual(
        receipt.commands.map(({ action }) => action),
        actions,
      );
      assert.equal(receipt.picker.cancel.action, "Cancel");
      assert.equal(receipt.picker.opened.action, "Open");
      assert.equal(receipt.picker.cancel.returnedFocus, true);
      assert.equal(receipt.picker.opened.returnedFocus, true);
      assert.equal(receipt.selectionExtraTx, 0);
      assert.equal(receipt.confirmationExtraTx, 0);
      assert.equal(receipt.commands[2].contentHex, "ab00fe07");
      assert.equal(receipt.commands[4].contentHex, "ab00fe07");
      assert.equal(receipt.receipts[6].body.status, "deleted");
      assert.deepEqual(
        receipt.receipts.at(-1).body.entries,
        receipt.receipts[0].body.entries,
      );
    } else if (scenario === "send-preprocess") {
      assert.equal(receipt.invalidKeyTx, 0);
      assert.equal(receipt.tx, 450);
      assert.equal(receipt.rx, receipt.tx);
      assert.equal(receipt.restoredHex, "0041FF");
    } else {
      assert.deepEqual(
        receipt.installed.map(({ version }) => version),
        ["1.0.0", "1.1.0"],
      );
    }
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
