import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileSha256 } from "./artifact-lib.mjs";

const repositoryRoot = resolve(import.meta.dirname, "..");

/** CI 收据只认可固定候选及该候选的干净跟踪文件。 */
export function readHostCandidate({
  root = repositoryRoot,
  env = process.env,
  exec = execFileSync,
} = {}) {
  const git = (...args) =>
    exec("git", args, { cwd: root, encoding: "utf8" }).trim();
  const candidate = git("rev-parse", "HEAD");
  const cleanTrackedTree = git("status", "--porcelain", "-uno") === "";
  if (env.GITHUB_ACTIONS === "true") {
    assert.equal(candidate, env.GITHUB_SHA);
    assert.ok(cleanTrackedTree, "The candidate must have a clean tracked tree");
  }
  return { candidate, cleanTrackedTree };
}

/** 将各专项的收据绑定到同一候选验证规则和平台运行时清单。 */
export function prepareHostEvidence(
  task,
  targetVariable,
  {
    root = repositoryRoot,
    env = process.env,
    platform = process.platform,
    exec = execFileSync,
  } = {},
) {
  const runtime = env.SWB_NODE_RUNTIME_TEST_ROOT;
  const target = env[targetVariable];
  assert.ok(target, `Set ${targetVariable} to the Rust target triple`);
  assert.ok(
    isAbsolute(runtime ?? ""),
    "Set SWB_NODE_RUNTIME_TEST_ROOT to the directory containing runtime/",
  );
  const candidate = readHostCandidate({ root, env, exec });
  const runtimeDescriptor =
    platform === "darwin" ? "node-image.json" : "node-release.json";
  const runtimeDescriptorSha256 = fileSha256(
    join(runtime, "runtime", runtimeDescriptor),
  );
  const artifacts = join(root, "artifacts", task);
  mkdirSync(artifacts, { recursive: true });
  return {
    output: mkdtempSync(join(artifacts, "host-")),
    runtimeDescriptor,
    provenance: { ...candidate, target, runtimeDescriptorSha256 },
  };
}

/** 保存实际测试输出供排障，只有预期用例全部命中才能继续写验收收据。 */
export function hostEvidenceRunner(
  output,
  env = process.env,
  { spawn = spawnSync, print = (log) => process.stdout.write(log) } = {},
) {
  return (name, binary, selector, { passed = 1, exact = false } = {}) => {
    const result = spawn(
      "cargo",
      [
        "test",
        "--locked",
        "-p",
        "serial-workbench-host",
        "--test",
        binary,
        selector,
        "--",
        "--ignored",
        "--test-threads=1",
        "--nocapture",
        ...(exact ? ["--exact"] : []),
      ],
      {
        cwd: repositoryRoot,
        env,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    const stdout = result.stdout ?? "";
    const log = `${stdout}\n${result.stderr ?? ""}`;
    writeFileSync(join(output, `${name}.log`), log);
    print(log);
    assert.equal(result.status, 0, result.error?.message ?? `${name} failed`);
    assert.match(
      stdout,
      new RegExp(`^test result: ok\\. ${passed} passed;`, "m"),
      `${name} must pass ${passed} Host test(s)`,
    );
    return log;
  };
}

export function writeHostEvidenceReceipt(output, receipt) {
  writeFileSync(
    join(output, "receipt.json"),
    `${JSON.stringify(receipt, null, 2)}\n`,
  );
}
