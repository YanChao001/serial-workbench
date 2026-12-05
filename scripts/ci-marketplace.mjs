import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const market = join(root, "marketplace");
const artifacts = join(root, "artifacts", "marketplace");

function probe(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout.trim();
}

function findOpenSsl() {
  const configured = process.env.SWB_TEST_OPENSSL;
  let candidates = configured ? [configured] : ["openssl"];
  if (!configured && process.platform === "darwin") {
    const brew = spawnSync("brew", ["--prefix", "openssl@3"], {
      encoding: "utf8",
    });
    if (brew.status === 0) {
      candidates = [...candidates, join(brew.stdout.trim(), "bin", "openssl")];
    }
  }
  for (const path of candidates) {
    const result = spawnSync(path, ["version"], { encoding: "utf8" });
    if (result.status === 0 && /^OpenSSL 3\./.test(result.stdout)) {
      return { path, version: result.stdout.trim() };
    }
  }
  throw new Error("OpenSSL 3 is required. Set SWB_TEST_OPENSSL to its path.");
}

const candidate = probe("git", ["rev-parse", "HEAD"]);
const marketCommit = probe("git", ["rev-parse", "HEAD:marketplace"]);
assert.equal(
  probe("git", ["rev-parse", "HEAD"], market),
  marketCommit,
  "The marketplace checkout must match the candidate gitlink",
);
const status = probe("git", ["status", "--porcelain", "-uno"]);
if (process.env.GITHUB_ACTIONS === "true") {
  assert.equal(candidate, process.env.GITHUB_SHA);
  assert.equal(status, "", "The candidate must have a clean tracked tree");
}

const openssl = findOpenSsl();
const env = { ...process.env, SWB_TEST_OPENSSL: openssl.path };
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "host-"));
const cargo = ["test", "--locked", "-p", "serial-workbench-host"];
const checks = [
  {
    name: "publisher-tool",
    command: process.execPath,
    args: ["--test", "--test-reporter=tap"],
    cwd: market,
    matches: [/^# pass [1-9]\d*$/m],
  },
  {
    name: "host-catalog",
    command: "cargo",
    args: [...cargo, "--test", "marketplace", "--", "--include-ignored"],
    matches: [
      /^test marketplace_accepts_catalog_signed_by_independent_node_tool \.\.\. ok$/m,
      /^test marketplace_selected_archive_requires_current_source_and_exact_signed_manifest \.\.\. ok$/m,
    ],
  },
  {
    name: "host-https",
    command: "cargo",
    args: [
      ...cargo,
      "--test",
      "marketplace_https",
      "--",
      "--ignored",
      "--skip",
      "market_https_installs_preprocessing_and_delivers_authenticated_serial_bytes",
      "--skip",
      "marketplace_desktop_fixture",
      "--skip",
      "marketplace_send_preprocess_desktop_fixture",
    ],
    matches: [
      /^test market_https_checks_tls_redirect_encoding_and_streamed_limits \.\.\. ok$/m,
      /^test install::market_https_installs_upgrades_and_stops_the_actual_download \.\.\. ok$/m,
    ],
  },
  {
    name: "stage-release",
    command: "cargo",
    args: [...cargo, "--example", "stage_market_release"],
    matches: [
      /^test .*stages_exact_signed_index_and_every_archive_including_an_older_runtime \.\.\. ok$/m,
      /^test .*validates_the_predecessor_checkpoint_even_after_it_expires \.\.\. ok$/m,
    ],
  },
];
const results = [];
for (const { name, command, args, cwd = root, matches } of checks) {
  console.log(`Running market check ${name}`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const log = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const file = `${name}.log`;
  writeFileSync(join(output, file), log);
  process.stdout.write(log);
  assert.equal(result.status, 0, result.error?.message ?? `${name} failed`);
  assert.ok(
    matches.every((pattern) => pattern.test(log)),
    `${name} omitted required checks`,
  );
  results.push({
    name,
    file,
    sha256: createHash("sha256").update(log).digest("hex"),
  });
}
writeFileSync(
  join(output, "receipt.json"),
  `${JSON.stringify(
    {
      candidate,
      marketCommit,
      cleanTree: !status,
      target:
        process.env.SWB_MARKETPLACE_TARGET ??
        `${process.platform}-${process.arch}`,
      node: process.version,
      openssl: openssl.version,
      results,
    },
    null,
    2,
  )}\n`,
);
console.log(`Verified market evidence: ${join(output, "receipt.json")}`);
