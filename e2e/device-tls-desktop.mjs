import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withInstalledDeviceTlsIdentities } from "../scripts/ci-device-tls.mjs";
import { readE2EBuildReceipt, root } from "./build.mjs";
import { spawnOwned, stopOwned, waitOwned } from "./process.mjs";

const receipt = readE2EBuildReceipt(root, { withNodeRuntime: true });
const host = receipt.components.find(
  ({ name }) => name === "serial-workbench-host",
);
assert.ok(
  host,
  "Missing the owned native Host in the test application's build receipt",
);
const artifacts = join(root, "artifacts", "e2e");
mkdirSync(artifacts, { recursive: true });
const output = mkdtempSync(join(artifacts, "device-tls-desktop-"));
const controller = new AbortController();
const interrupt = () =>
  controller.abort(new Error("Native WSS acceptance interrupted"));
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
try {
  await withInstalledDeviceTlsIdentities(
    host.path,
    async (env = process.env) => {
      const suite = spawnOwned(
        process.execPath,
        ["e2e/run.mjs", "--interactive", "--skip-build", "--device-tls"],
        {
          cwd: root,
          env: { ...env, SWB_E2E_DEVICE_TLS_OUTPUT: output },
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
    },
  );
  const evidencePath = join(output, "device-tls-desktop-receipt.json");
  const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
  assert.equal(evidence.candidate, process.env.GITHUB_SHA);
  assert.equal(evidence.untrustedServerRejectedBeforeCaImport, true);
  assert.equal(evidence.rotatedServerAcceptedWithBothPins, true);
  assert.equal(evidence.retiredServerCertificateRejected, true);
  assert.deepEqual(
    evidence.exchanges.map((entry) => entry.displayedHex),
    ["00ff", "fe23", "a501"],
  );
  assert.equal(evidence.caImports.length, 3);
  assert.equal(evidence.diagnostics.picker.action, "Save");
  console.log("Native system WSS evidence saved to " + evidencePath);
} finally {
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
}
