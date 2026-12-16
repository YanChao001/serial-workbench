import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { register } from "../packages/plugin-sdk/examples/reference-baud-sync/main.ts";

async function loadTrial() {
  const { outputFiles } = await build({
    absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
    entryPoints: ["src/features/workbench/baud-trial.ts"],
    tsconfig: "tsconfig.json",
    bundle: true,
    treeShaking: true,
    platform: "node",
    target: "node26",
    format: "esm",
    write: false,
  });
  const source = Buffer.from(outputFiles[0].contents).toString("base64");
  return import(`data:text/javascript;base64,${source}`);
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
const replies = lines[Symbol.asyncIterator]();
async function receive() {
  const line = await replies.next();
  assert(!line.done, "Host closed the trial protocol");
  return JSON.parse(line.value);
}
function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}
function request(message) {
  send(message);
  return receive();
}

async function main() {
  const { runBaudTrial, baudTrialAction } = await loadTrial();
  const { target, instanceEpoch, session } = await receive();
  const handlers = new Map();
  register({
    actions: { register: (id, handler) => handlers.set(id, handler) },
  });
  const observe = handlers.get(baudTrialAction);
  assert(observe);
  const signal = new AbortController().signal;
  const hostActions = new Set([
    "lease.acquire",
    "session.configure",
    "lease.release",
  ]);
  const files = new Map();
  const access = {
    readSession: () => request({ kind: "session" }),
    async checkAction({ actionId }) {
      return {
        allowed: hostActions.has(actionId) || actionId === baudTrialAction,
      };
    },
    async requireAllowed(input) {
      assert.deepEqual(input.target, target);
      assert((await access.checkAction(input)).allowed);
    },
    async invoke(input) {
      if (hostActions.has(input.actionId))
        return request({ kind: "invoke", input });
      assert.equal(input.actionId, baudTrialAction);
      // Only plugin dispatch and result storage are local. Rust supplies every stream page.
      const operationId = `observe-${files.size + 1}`;
      const hostId = target.hostId;
      const value = await observe(
        { ...input, hostId, instanceEpoch, operationId },
        {
          signal,
          streams: { read: (params) => request({ kind: "read", params }) },
        },
      );
      const resultRef = {
        hostId,
        kind: "plugin_result",
        id: operationId,
        revision: "1",
      };
      files.set(operationId, {
        resultRef,
        bytes: Buffer.from(JSON.stringify(value)),
      });
      return {
        operationId,
        target,
        executionHostId: hostId,
        actionId: input.actionId,
        state: "succeeded",
        result: { kind: "reference", value: { resultRef } },
      };
    },
    async waitForOperation(operation, waiting, until = "succeeded") {
      waiting?.throwIfAborted();
      if (operation.actionId === baudTrialAction) return operation;
      const { operationId } = operation;
      const running = until === "running";
      const reply = await request({ kind: "wait", operationId, running });
      assert.equal(reply.operationId, operationId);
      if (until !== "terminal") assert.equal(reply.state, until);
      return reply;
    },
    async readFile({ fileRef, offset, maxBytes }) {
      const { resultRef, bytes } = files.get(fileRef.id);
      assert.deepEqual(fileRef, resultRef);
      assert.equal(offset, "0");
      assert(bytes.length <= Number(maxBytes));
      return {
        fileRef,
        offset,
        nextOffset: String(bytes.length),
        totalBytes: String(bytes.length),
        atEnd: true,
        bytesBase64: bytes.toString("base64"),
        fingerprint: createHash("sha256").update(bytes).digest("hex"),
      };
    },
  };
  const rates = ["19200", "115200"];
  const tried = [];
  const result = await runBaudTrial(
    access,
    session,
    target,
    rates,
    signal,
    (rate) => tried.push(rate),
  );
  assert.deepEqual(tried, rates);
  assert.equal(result.status, "detected");
  assert.equal(result.baud, "115200");
  send({ kind: "done", result });
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  lines.close();
  process.stdin.pause();
}
