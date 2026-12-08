import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  hostEvidenceRunner,
  prepareHostEvidence,
  writeHostEvidenceReceipt,
} from "./ci-host-evidence.mjs";

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), "swb-ci-host-evidence-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("Host evidence binds CI candidate and the platform's actual runtime descriptor", (t) => {
  const root = temporaryDirectory(t);
  const runtimeRoot = join(root, "resources");
  const runtime = join(runtimeRoot, "runtime");
  mkdirSync(runtime, { recursive: true });
  writeFileSync(join(runtime, "node-image.json"), "signed image");
  writeFileSync(join(runtime, "node-release.json"), "runtime release");
  const env = {
    SWB_FIXTURE_TARGET: "fixture-target",
    SWB_NODE_RUNTIME_TEST_ROOT: runtimeRoot,
    GITHUB_ACTIONS: "true",
    GITHUB_SHA: "candidate",
  };
  let status = "";
  let head = env.GITHUB_SHA;
  const exec = (command, args, options) => {
    assert.equal(command, "git");
    assert.deepEqual(options, { cwd: root, encoding: "utf8" });
    if (args[0] === "rev-parse") {
      assert.deepEqual(args, ["rev-parse", "HEAD"]);
      return head + "\n";
    }
    assert.deepEqual(args, ["status", "--porcelain", "-uno"]);
    return status;
  };
  const prepare = (task, platform) =>
    prepareHostEvidence(task, "SWB_FIXTURE_TARGET", {
      root,
      env,
      platform,
      exec,
    });

  for (const [platform, descriptor, text] of [
    ["darwin", "node-image.json", "signed image"],
    ["win32", "node-release.json", "runtime release"],
  ]) {
    const { output, runtimeDescriptor, provenance } = prepare(
      "trial",
      platform,
    );
    assert.equal(dirname(output), join(root, "artifacts", "trial"));
    assert.equal(runtimeDescriptor, descriptor);
    assert.deepEqual(provenance, {
      candidate: env.GITHUB_SHA,
      target: env.SWB_FIXTURE_TARGET,
      cleanTrackedTree: true,
      runtimeDescriptorSha256: createHash("sha256").update(text).digest("hex"),
    });
    const receipt = { ...provenance, runtimeDescriptor, featureEvidence: true };
    writeHostEvidenceReceipt(output, receipt);
    const receiptText = readFileSync(join(output, "receipt.json"), "utf8");
    assert.deepEqual(JSON.parse(receiptText), receipt);
    assert.ok(receiptText.endsWith("\n"));
  }

  status = " M tracked.txt\n";
  assert.throws(() => prepare("dirty", "linux"), /clean tracked tree/);
  assert.equal(existsSync(join(root, "artifacts", "dirty")), false);
  status = "";
  head = "different";
  assert.throws(() => prepare("different", "linux"), /different/);
  assert.equal(existsSync(join(root, "artifacts", "different")), false);
});

test("Host evidence preserves diagnostics but rejects a cargo run with the wrong executed test count", (t) => {
  const output = temporaryDirectory(t);
  const env = { SWB_TEST_FIXTURE: "example" };
  const lines = [];
  const summary = "test result: ok. 2 passed; 0 failed; 0 ignored";
  let result = { status: 0, stdout: summary, stderr: "diagnostic" };
  const run = hostEvidenceRunner(output, env, {
    spawn(command, args, options) {
      assert.equal(command, "cargo");
      assert.equal(options.env, env);
      assert.equal(options.maxBuffer, 16 * 1024 * 1024);
      assert.deepEqual(args, [
        "test",
        "--locked",
        "-p",
        "serial-workbench-host",
        "--test",
        "client_parity",
        "exact_selector",
        "--",
        "--ignored",
        "--test-threads=1",
        "--nocapture",
        "--exact",
      ]);
      return result;
    },
    print: (line) => lines.push(line),
  });
  const options = { passed: 2, exact: true };
  const runReceipt = () =>
    run("suite", "client_parity", "exact_selector", options);
  assert.equal(runReceipt(), summary + "\ndiagnostic");
  assert.deepEqual(lines, [summary + "\ndiagnostic"]);
  assert.equal(readFileSync(join(output, "suite.log"), "utf8"), lines[0]);

  const zeroTests = "test result: ok. 0 passed; 0 failed; 0 ignored";
  result = { status: 0, stdout: zeroTests, stderr: summary };
  assert.throws(runReceipt, /suite must pass 2 Host test/);
  assert.equal(
    readFileSync(join(output, "suite.log"), "utf8"),
    zeroTests + "\n" + summary,
  );

  result = { status: null, error: new Error("cargo did not start") };
  assert.throws(runReceipt, /cargo did not start/);
});
