import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import { sessionHooksSource } from "../src/features/workbench/script-session-hooks.ts";
import { removeProjectPath } from "./fs-utils.mjs";

const project = resolve(import.meta.dirname, "..");
const backend = join(project, "crates/host/src/node_backend");
const rawFlag = 0x8000_0000;
const derivedFlag = 0x4000_0000;

async function* frames(stream) {
  let buffered = Buffer.alloc(0);
  for await (const chunk of stream) {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4) {
      const header = buffered.readUInt32LE();
      const raw = header >= rawFlag;
      const derived = !raw && header >= derivedFlag;
      const length = header - (raw ? rawFlag : derived ? derivedFlag : 0);
      assert.ok(length > 0 && length <= 1024 * 1024);
      if (buffered.length < 4 + length) break;
      const frame = JSON.parse(buffered.subarray(4, 4 + length).toString());
      buffered = buffered.subarray(4 + length);
      yield { raw, derived, frame };
    }
  }
}

test("a cancelled Raw reply aborts the task before the control frame arrives", (t) =>
  cancelRawTask(t, "actions"));

test("a registered parser uses the same Raw task and cancellation lane", (t) =>
  cancelRawTask(t, "parsers"));

test("invalid parser and query results fail locally without breaking the next request", async (t) => {
  const id = "example.bounds";
  await withBackend(
    t,
    `export function register(context) {
    function result({ params }) {
      switch (params) {
        case "path": return { status: "invalid", path: ("x".repeat(119) + "🚀").slice(0, 120) };
        case "key": return { ["🚀"[1]]: 1 };
        case "large": return "x".repeat(1024 * 1024);
        case "deep": case "edge": return Array.from({length: params === "edge" ? 126 : 127}).reduce((v) => [v], 1);
        default: return { label: "测量🚀", text: "\\\\ud800" };
      }
    }
    context.parsers.register("example.bounds.parse", result);
    context.queries.register("example.bounds.read", result);
    return () => {};
  }`,
    async ({ root, entry, send, output }) => {
      const next = async () => {
        for (;;) {
          const { done, value } = await output.next();
          assert.equal(done, false);
          if (value.frame.kind !== "heartbeat") return value.frame;
        }
      };
      assert.equal((await next()).kind, "ready");
      send({ kind: "activate", requestId: "1", id, root, entry });
      assert.equal((await next()).kind, "registered");
      let sequence = 1;
      for (const query of [false, true]) {
        for (const params of [
          "path",
          "key",
          "deep",
          "edge",
          "large",
          "valid",
        ]) {
          const requestId = String(++sequence);
          send(
            query
              ? {
                  kind: "query",
                  requestId,
                  id,
                  query: { actionId: id + ".read", params },
                }
              : {
                  kind: "invoke",
                  requestId,
                  id,
                  call: { actionId: id + ".parse", params },
                },
          );
          const reply = await next();
          assert.equal(reply.requestId, requestId);
          if (params === "edge") {
            assert.equal(reply.kind, query ? "queried" : "action_completed");
            assert.equal(
              JSON.stringify(reply.value),
              "[".repeat(126) + "1" + "]".repeat(126),
            );
          } else if (params === "valid") {
            assert.equal(reply.kind, query ? "queried" : "action_completed");
            assert.deepEqual(reply.value, { label: "测量🚀", text: "\\ud800" });
          } else
            assert.equal(
              reply.kind,
              query ? "query_failed" : "action_failed",
              params,
            );
        }
      }
    },
  );
});

test("configuration handlers must match the signed kind", async (t) => {
  const id = "example.config";
  const actionId = id + ".test";
  const registerQuery = `context.configuration.registerQuery("${actionId}", () => 7);`;
  const registerAction = `context.configuration.registerAction("${actionId}", () => 7);`;
  const manuallySelected = `
    context.actions.register("${actionId}", () => 7);
    context.contributions.register({
      actions: [], queries: [], transports: [], parsers: [],
      views: [], themes: [], configuration: ["${actionId}"],
    });
  `;
  for (const [description, registration, kind, accepted] of [
    ["declared query", registerQuery, "query", true],
    ["declared action", registerAction, "action", true],
    ["an action registered for a query", registerAction, "query", false],
    ["a query registered for an action", registerQuery, "action", false],
    [
      "an explicitly selected query with an action handler",
      manuallySelected,
      "query",
      false,
    ],
  ]) {
    await t.test(description, (subtest) =>
      withBackend(
        subtest,
        `export function register(context) { ${registration} return () => {}; }`,
        async ({ root, entry, send, output }) => {
          for await (const { frame } of output) {
            if (frame.kind === "ready") {
              send({
                kind: "activate",
                requestId: "1",
                id,
                root,
                entry,
                configurationKinds: { [actionId]: kind },
              });
            } else if (frame.requestId === "1") {
              assert.equal(frame.kind, accepted ? "registered" : "failed");
              if (!accepted) return;
              assert.deepEqual(frame.contributes.configuration, [actionId]);
              send(
                kind === "query"
                  ? { kind: "query", requestId: "2", id, query: { actionId } }
                  : { kind: "invoke", requestId: "2", id, call: { actionId } },
              );
            } else if (frame.requestId === "2") {
              assert.equal(
                frame.kind,
                kind === "query" ? "queried" : "action_completed",
              );
              assert.equal(frame.value, 7);
              return;
            }
          }
          assert.fail("Node closed before settling configuration registration");
        },
      ),
    );
  }
});

test("a managed plugin worker receives its task's port and exits before settlement", (t) => {
  const id = "example.port";
  const actionId = id + ".run";
  return withBackend(
    t,
    `
      import { MessageChannel, workerData } from "node:worker_threads";
      import { once } from "node:events";
      import assert from "node:assert/strict";
      if (workerData?.port) {
        const port = workerData.port;
        const [bytes] = await once(port, "message");
        port.postMessage(Array.from(bytes));
        port.close();
      }
      export function register(context) {
        context.actions.register("${actionId}", async () => {
          const { port1, port2 } = new MessageChannel();
          assert.throws(
            () => context.workers.start("fixture.mjs", new ArrayBuffer(1)),
            TypeError,
          );
          const worker = context.workers.start("fixture.mjs", port2);
          port1.postMessage(Uint8Array.of(0, 128, 255));
          const [result] = await once(port1, "message");
          port1.close();
          assert.equal((await worker.finished).exitCode, 0);
          return result;
        });
        return () => {};
      }`,
    async ({ root, entry, send, output }) => {
      for await (const { frame } of output) {
        if (frame.kind === "ready")
          send({ kind: "activate", requestId: "1", id, root, entry });
        else if (frame.requestId === "1") {
          assert.equal(frame.kind, "registered");
          send({
            kind: "invoke",
            requestId: "2",
            id,
            call: { actionId },
            taskContext: "owned",
            parentOperationId: "parent",
          });
        } else if (frame.requestId === "2") {
          assert.equal(frame.kind, "action_completed");
          assert.deepEqual(frame.value, [0, 128, 255]);
          assert.equal(frame.observation.workerObservation.liveWorkers, "0");
          assert.equal(frame.observation.workerObservation.peakWorkers, "1");
          return;
        }
      }
      assert.fail("No worker result");
    },
  );
});

test("a script runs in a managed worker and reads via the parent task lane", (t) =>
  runManagedScript(t, false));

test("cancelling a script with a pending Raw read waits for worker exit", (t) =>
  runManagedScript(t, true));

test("script session hooks deliver ordered events and errors through session end", (t) =>
  runManagedScript(t, false, "end"));

test("script session hooks stop after the callback's serial read and skip the page tail", (t) =>
  runManagedScript(t, false, "stop"));

test("script session hooks close the reader before surfacing a callback failure", (t) =>
  runManagedScript(t, false, "fail"));

test("cancelling an active script event callback reaps the worker without another page", (t) =>
  runManagedScript(t, true, "cancel"));

for (const language of ["js", "ts"]) {
  test(`editor ${language} event template reports the session and gaps without sending`, (t) =>
    runManagedScript(t, false, "template", language));
}
async function runManagedScript(t, cancel, follow, language = "js") {
  const id = "swb.builtin.automation";
  const actionId = id + ".script";
  const { source: session, events, end } = sessionHookFixture();
  const template = follow === "template";
  const source = template
    ? sessionHooksSource(language, "1")
    : follow
      ? `export default async ({ serial, log }) => {
        await serial.followSession("1", {
          onConnect(event) { log("open:" + event.eventSeq); },
          async onReceive(event, { stop }) {
            log("rx:" + event.payload.bytesBase64);
            const page = await serial.read("17");
            log("next:" + page.nextEventSeq);
            if (${follow === "fail"}) throw new Error("receive failed");
            if (${follow === "stop"}) stop();
          },
          onSend(event) { log("tx:" + event.payload.outcome); },
          onError(issue) { log("error:" + issue.kind); },
          onDisconnect(end) { log("end:" + end.after.position); },
        });
        return "finished";
      }`
      : 'export default async ({ serial, log }) => { const page = await serial.read("17"); log(page.nextEventSeq); return page.events.length; };';
  const sourceSha256 = createHash("sha256")
    .update("serial-workbench-script-v1\0" + language + "\0")
    .update(source)
    .digest("hex");
  await withBackend(
    t,
    `export function register(context) {
      context.actions.register("${actionId}", (call, task) =>
        context.workers.runConfirmedScript(call.params, {
          read: (startEventSeq) => task.streams.read({
            sessionId: call.target.sessionId, sessionEpoch: call.target.sessionEpoch,
            startEventSeq, maxEvents: "32", maxBytes: "65536",
          }),
        }));
      return () => {};
    }`,
    async ({ root, entry, send, output }) => {
      let opened = false;
      let read = false;
      let closed = false;
      for await (const { raw, frame } of output) {
        if (raw) {
          assert.equal(frame.parentRequestId, "2");
          assert.equal(frame.parentOperationId, "parent");
          assert.equal(frame.taskContext, "owned");
          const limits = {
            sessionId: session.sessionId,
            sessionEpoch: session.sessionEpoch,
            maxEvents: "32",
            maxBytes: "65536",
          };
          if (follow && !opened) {
            assert.deepEqual(frame.params, {
              kind: "session_events",
              params: { ...limits, startEventSeq: "1" },
            });
            opened = true;
            const result = {
              kind: "session_events",
              events,
              nextEventSeq: "6",
              hasMore: false,
              end,
            };
            send(
              { requestId: frame.requestId, reply: { ok: true, result } },
              rawFlag,
            );
            continue;
          }
          if (follow && (read || template) && !cancel) {
            assert.equal(closed, false);
            assert.deepEqual(frame.params, { kind: "close_session_events" });
            closed = true;
            const result = { kind: "session_events_closed" };
            send(
              { requestId: frame.requestId, reply: { ok: true, result } },
              rawFlag,
            );
            continue;
          }
          assert.equal(read, false);
          read = true;
          assert.deepEqual(frame.params, { ...limits, startEventSeq: "17" });
          if (cancel) send({ kind: "cancel_action", requestId: "2" });
          const reply = cancel
            ? {
                ok: false,
                error: { code: "CANCELLED", message: "parent cancelled" },
              }
            : {
                ok: true,
                result: {
                  kind: "stream_read",
                  nextEventSeq: "18",
                  events: [],
                  hasMore: false,
                },
              };
          send({ requestId: frame.requestId, reply }, rawFlag);
        } else if (frame.kind === "ready") {
          send({ kind: "activate", requestId: "1", id, root, entry });
        } else if (frame.requestId === "1") {
          assert.equal(frame.kind, "registered");
          send({
            kind: "invoke",
            requestId: "2",
            id,
            call: {
              actionId,
              hostId: session.hostId,
              instanceEpoch: session.instanceEpoch,
              target: {
                hostId: session.hostId,
                kind: "session",
                id: session.sessionId,
                sessionId: session.sessionId,
                sessionEpoch: session.sessionEpoch,
              },
              params: { language, source, sourceSha256 },
            },
            taskContext: "owned",
            parentOperationId: "parent",
          });
        } else if (
          frame.requestId === "2" &&
          frame.kind !== "action_stopping"
        ) {
          assert.equal(
            frame.kind,
            cancel ? "action_cancelled" : "action_completed",
          );
          assert.equal(read, !template);
          assert.equal(opened, Boolean(follow));
          assert.equal(closed, Boolean(follow) && !cancel);
          if (template) {
            assert.deepEqual(frame.value, {
              kind: "completed",
              logs: [
                "OPEN #1 epoch 7",
                "RX #2 bytes [0, 1)",
                "TX #4 accepted",
                "ERROR source_gap #5",
                "ERROR backend_fault #5",
                "END #5 backend_fault",
              ],
              value: { events: 3, errors: 2, omitted: 0 },
            });
          } else if (follow && !cancel) {
            const logs = ["open:1", "rx:AQ==", "next:18"];
            if (follow === "end")
              logs.push(
                "tx:accepted",
                "error:source_gap",
                "error:backend_fault",
                "end:5",
              );
            assert.deepEqual(
              frame.value,
              follow === "fail"
                ? {
                    kind: "failed",
                    code: "SCRIPT_EXECUTION_FAILED",
                    message: "receive failed",
                    logs,
                  }
                : { kind: "completed", logs, value: "finished" },
            );
          } else if (!cancel) {
            assert.deepEqual(frame.value, {
              kind: "completed",
              logs: ["18"],
              value: 0,
            });
          }
          assert.equal(frame.observation.workerObservation.liveWorkers, "0");
          assert.equal(frame.observation.workerObservation.peakWorkers, "1");
          return;
        }
      }
      assert.fail("Node closed before settling the script task");
    },
  );
}

test("script breakpoints expose exact TS frames while an adjacent Raw task and plugin activation continue", (t) =>
  runDebuggerTask(t, false));

test("cancelling a paused script reaps its worker with no later Raw read", (t) =>
  runDebuggerTask(t, true));

async function runDebuggerTask(t, cancel) {
  const id = "swb.builtin.automation";
  const actionId = id + ".script";
  const adjacentAction = id + ".adjacent";
  const warmup = 'export default () => "ready";';
  const warmupDigest = createHash("sha256")
    .update("serial-workbench-script-v1\0js\0")
    .update(warmup)
    .digest("hex");
  const exact = "sensor_".padEnd(96, "x");
  // 两个非 BMP 字符分别跨过预览的首尾切分点。
  const unicode = "a".repeat(63) + "𐐀" + "ab" + "𐐀" + "z".repeat(30);
  const source = [
    "export default async ({ serial }: { serial: { read(sequence: string): Promise<unknown> } }) => {",
    `  const data = 14, ${exact} = 17, ${exact}Z = 27, ${unicode} = 37;`,
    "  function compute(value: number) {",
    "    const count = increment(value);",
    "    return count;",
    "  }",
    "  const count = compute(data);",
    '  return { count, received: await serial.read("17") };',
    "};",
    "function increment(value: number) { return value + 2; }",
  ].join("\n");
  const sourceSha256 = createHash("sha256")
    .update("serial-workbench-script-v1\0ts\0")
    .update(source)
    .digest("hex");
  await withBackend(
    t,
    `export function register(context) {
      const read = (task, startEventSeq) => task.streams.read({ sessionId: "device-1", sessionEpoch: "7", startEventSeq, maxEvents: "32", maxBytes: "65536" });
      context.actions.register("${adjacentAction}", (_call, task) => read(task, "33"));
      context.actions.register("${actionId}", (call, task) =>
        context.workers.runConfirmedScript(call.params, { read: (startEventSeq) => read(task, startEventSeq) }));
      return () => {};
    }`,
    async ({ root, entry, send, output }) => {
      const neighborId = "example.debugprobe";
      const neighbor = join(root, "neighbor.mjs");
      writeFileSync(
        neighbor,
        `import { url } from "node:inspector";
        export function register(context) {
          context.queries.register("${neighborId}.listen", () => ({ inspector: url() ?? null }));
          return () => {};
        }`,
      );
      const debug = (requestId, action, revision, frame) =>
        send({
          kind: "script_debug_command",
          requestId,
          actionRequestId: "2",
          command: {
            action,
            revision,
            ...(frame === undefined ? {} : { frame }),
          },
        });
      let firstPause;
      let secondPause;
      let selectedPause;
      let steppedOver;
      let adjacent = false;
      let backendAvailable = false;
      let rawReads = 0;
      let staleRejected = false;
      let continued = false;
      for await (const { raw, frame } of output) {
        if (raw) {
          const script = frame.parentRequestId === "2";
          if (script) {
            assert.equal(cancel, false);
            assert.ok(continued);
            assert.equal(frame.params.startEventSeq, "17");
            rawReads++;
          } else {
            assert.ok(firstPause);
            assert.equal(frame.parentRequestId, "3");
            assert.equal(frame.params.startEventSeq, "33");
          }
          send(
            {
              requestId: frame.requestId,
              reply: {
                ok: true,
                result: {
                  kind: "stream_read",
                  nextEventSeq: "34",
                  events: [],
                  hasMore: false,
                },
              },
            },
            rawFlag,
          );
        } else if (frame.kind === "ready") {
          send({ kind: "activate", requestId: "1", id, root, entry });
        } else if (frame.kind === "registered" && frame.requestId === "1") {
          send({
            kind: "invoke",
            requestId: "4",
            id,
            call: {
              actionId,
              params: {
                language: "js",
                source: warmup,
                sourceSha256: warmupDigest,
              },
            },
            taskContext: "warmup",
            parentOperationId: "warmup-parent",
          });
        } else if (
          frame.kind === "action_completed" &&
          frame.requestId === "4"
        ) {
          assert.equal(frame.value.value, "ready");
          send({
            kind: "invoke",
            requestId: "2",
            id,
            call: {
              actionId,
              params: { language: "ts", source, sourceSha256 },
            },
            taskContext: "owned",
            parentOperationId: "debug-parent",
            scriptBreakpoints: [7],
          });
        } else if (
          frame.kind === "script_debug_snapshot" &&
          frame.value.phase === "paused"
        ) {
          assert.equal(frame.requestId, "2");
          const snapshot = frame.value;
          if (!firstPause) {
            firstPause = snapshot.revision;
            assert.equal(snapshot.frames[0].line, 7);
            assert.deepEqual(
              snapshot.variables
                .filter(({ name }) => name === exact)
                .map(({ preview }) => preview),
              ["17"],
            );
            assert.equal(
              snapshot.variables.find(({ preview }) => preview === "27")?.name,
              exact.slice(0, 64) + "…" + exact.slice(-30) + "Z",
            );
            assert.equal(
              snapshot.variables.find(({ preview }) => preview === "37")?.name,
              "a".repeat(63) + "…" + "z".repeat(30),
            );
            assert.equal(
              snapshot.variables.find(({ name }) => name === "data").preview,
              "14",
            );
            send({
              kind: "invoke",
              requestId: "3",
              id,
              call: { actionId: adjacentAction },
              taskContext: "adjacent",
              parentOperationId: "neighbor-task",
            });
            send({
              kind: "activate",
              requestId: "10",
              id: neighborId,
              root,
              entry: neighbor,
            });
          } else if (!secondPause) {
            secondPause = snapshot.revision;
            assert.ok(adjacent && backendAvailable);
            assert.equal(snapshot.frames[0].name, "compute");
            assert.equal(snapshot.frames[0].line, 4);
            assert.equal(snapshot.frames[1].line, 7);
            assert.equal(
              snapshot.variables.find(({ name }) => name === "value").preview,
              "14",
            );
            debug("14", "inspectFrame", secondPause, 1);
          } else if (!selectedPause) {
            selectedPause = snapshot.revision;
            assert.equal(snapshot.selectedFrame, 1);
            assert.equal(
              snapshot.variables.find(({ name }) => name === "data").preview,
              "14",
            );
            debug("15", "continue", secondPause);
          } else if (!steppedOver) {
            assert.ok(staleRejected && !cancel);
            steppedOver = snapshot.revision;
            assert.notEqual(steppedOver, selectedPause);
            assert.equal(snapshot.selectedFrame, 0);
            assert.equal(snapshot.frames[0].name, "compute");
            assert.equal(snapshot.frames[0].line, 5);
            assert.equal(
              snapshot.variables.find(({ name }) => name === "count")?.preview,
              "16",
            );
            debug("17", "stepOut", steppedOver);
          } else {
            assert.ok(!continued);
            assert.notEqual(snapshot.revision, steppedOver);
            assert.equal(snapshot.selectedFrame, 0);
            assert.equal(snapshot.frames[0].line, 8);
            assert.equal(
              snapshot.variables.find(({ name }) => name === "count")?.preview,
              "16",
            );
            assert.equal(rawReads, 0);
            continued = true;
            debug("18", "continue", snapshot.revision);
          }
        } else if (frame.kind === "registered" && frame.requestId === "10") {
          send({
            kind: "query",
            requestId: "11",
            id: neighborId,
            query: { actionId: neighborId + ".listen" },
          });
        } else if (frame.kind === "queried" && frame.requestId === "11") {
          assert.deepEqual(frame.value, { inspector: null });
          backendAvailable = true;
          if (adjacent) debug("12", "stepInto", firstPause);
        } else if (
          frame.kind === "action_completed" &&
          frame.requestId === "3"
        ) {
          adjacent = true;
          if (backendAvailable) debug("12", "stepInto", firstPause);
        } else if (
          frame.kind === "script_debug_reply" &&
          frame.requestId === "15"
        ) {
          assert.equal(frame.outcome, "REVISION_CONFLICT");
          staleRejected = true;
          if (cancel) send({ kind: "cancel_action", requestId: "2" });
          else debug("16", "stepOver", selectedPause);
        } else if (
          frame.requestId === "2" &&
          (frame.kind === "action_completed" ||
            frame.kind === "action_cancelled")
        ) {
          assert.ok(
            firstPause && secondPause && selectedPause && staleRejected,
          );
          assert.equal(
            frame.kind,
            cancel ? "action_cancelled" : "action_completed",
          );
          assert.equal(frame.observation.workerObservation.liveWorkers, "0");
          assert.equal(frame.observation.workerObservation.peakWorkers, "1");
          assert.equal(rawReads, cancel ? 0 : 1);
          if (!cancel) assert.equal(frame.value.value.count, 16);
          return;
        }
      }
      assert.fail("Node closed before settling the debug task");
    },
  );
}

async function withBackend(t, source, run) {
  const parent = join(project, ".cache/script-tests");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "node-backend-"));
  t.after(() => {
    if (t.passed) removeProjectPath(project, relative(project, root));
  });
  const entry = join(root, "fixture.mjs");
  writeFileSync(entry, source);
  const loader = readFileSync(join(backend, "loader.mjs"), "utf8");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `process.argv[2] = String(process.pid);\n${loader}`,
      String(process.pid),
    ],
    {
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    },
  );
  let pipeError;
  child.stdin.on("error", (error) => {
    pipeError = error;
  });
  const exited = once(child, "close").catch((error) => {
    pipeError = error;
  });
  const timeout = setTimeout(() => child.kill(), 10_000);
  const send = (payload, flag = 0) => {
    const body = Buffer.isBuffer(payload)
      ? payload
      : Buffer.from(JSON.stringify(payload));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length + flag);
    child.stdin.write(Buffer.concat([header, body]));
  };
  try {
    const workerSource = readFileSync(
      join(backend, "script-worker.mjs"),
      "utf8",
    );
    const transport = readFileSync(join(backend, "transport.mjs"), "utf8");
    const bootstrap = readFileSync(join(backend, "bootstrap.mjs"), "utf8");
    const debuggerSource = readFileSync(
      join(backend, "script-debugger.mjs"),
      "utf8",
    );
    send(
      Buffer.from(
        "const scriptWorkerSource = " +
          JSON.stringify(workerSource) +
          ";\n" +
          transport +
          "\n" +
          debuggerSource +
          "\n" +
          bootstrap,
      ),
    );
    await run({ root, entry, send, output: frames(child.stdout) });
  } finally {
    clearTimeout(timeout);
    child.kill();
    await exited;
  }
  if (pipeError) throw pipeError;
}

async function cancelRawTask(t, group) {
  const actionId = "example.cancel.test";
  await withBackend(
    t,
    `export function register(context) {
      context[${JSON.stringify(group)}].register(${JSON.stringify(actionId)}, (_, task) => task.streams.read({}));
      return () => {};
    }`,
    async ({ root, entry, send, output }) => {
      let rawReplySent = false;
      for await (const { raw, frame } of output) {
        if (raw) {
          assert.equal(rawReplySent, false);
          rawReplySent = true;
          send(
            {
              requestId: frame.requestId,
              reply: {
                ok: false,
                error: { code: "CANCELLED", message: "parent cancelled" },
              },
            },
            rawFlag,
          );
        } else if (frame.kind === "ready") {
          send({
            kind: "activate",
            requestId: "1",
            id: "example.cancel",
            root,
            entry,
          });
        } else if (frame.requestId === "1") {
          assert.equal(frame.kind, "registered");
          assert.deepEqual(frame.contributes[group], [actionId]);
          send({
            kind: "invoke",
            requestId: "2",
            id: "example.cancel",
            call: { actionId },
            taskContext: "owned",
            parentOperationId: "parent",
          });
        } else if (frame.requestId === "2") {
          assert.equal(rawReplySent, true);
          assert.equal(frame.kind, "action_cancelled");
          return;
        }
      }
      assert.fail("Node closed before reporting cancellation");
    },
  );
}

test("session hooks follow one page at a time through source termination", (t) =>
  runSessionHooks(t));

test("session hooks stop after a matched receive without delivering the rest of the page", (t) =>
  runSessionHooks(t, { stopOnMatch: true }));

test("session hooks reject an entire mixed-epoch page before a receive can match", (t) =>
  runSessionHooks(t, { mixedEpoch: true, stopOnMatch: true }));

test("session hooks close the reader before reporting a callback failure", (t) =>
  runSessionHooks(t, { callbackFails: true }));

test("session hooks resume after a retention gap without creating an open event", (t) =>
  runSessionHooks(t, { expiredScope: "raw:session:7" }));

test("session hooks close without delivering a retention cursor from another session", (t) =>
  runSessionHooks(t, { expiredScope: "raw:other:7" }));

test("session hooks drop late replies after an active receive callback is cancelled", (t) =>
  runSessionHooks(t, { cancelPending: true }));

function sessionHookFixture() {
  const source = {
    hostId: "host",
    instanceEpoch: "3",
    sessionId: "session",
    sessionEpoch: "7",
  };
  const tx = {
    operationId: "write",
    bytesBase64: "Ag==",
    byteStart: "0",
    byteEnd: "1",
  };
  const events = [
    { kind: "lifecycle", payload: { state: "open" } },
    {
      kind: "rx",
      payload: { bytesBase64: "AQ==", byteStart: "0", byteEnd: "1" },
    },
    { kind: "tx_intent", payload: tx },
    {
      kind: "tx",
      payload: {
        ...tx,
        sessionId: source.sessionId,
        sessionEpoch: source.sessionEpoch,
        outcome: "accepted",
        acceptedRanges: [{ start: "0", end: "1" }],
        unknownRanges: [],
        peerAcknowledged: false,
      },
    },
    { kind: "gap", payload: { reason: "network_loss", knownExtent: false } },
  ].map((event, index) => {
    const eventSeq = String(index + 1);
    return {
      ...source,
      eventSeq,
      configurationRevision: "1",
      time: {
        clockId: "clock",
        sourceMonoNs: eventSeq,
        receivedWallTime: "2026-11-22T00:00:00Z",
        precision: {
          source: "host_read",
          resolutionNs: "1",
          syncMethod: "fixture",
        },
      },
      ...event,
    };
  });
  const end = {
    after: {
      hostId: source.hostId,
      instanceEpoch: source.instanceEpoch,
      scopeId: "raw:session:7",
      position: "5",
    },
    reason: { kind: "backend_fault", code: "DEVICE_DISCONNECTED" },
    txEvidenceGap: false,
  };
  return { source, events, end };
}

test("the automation bundle publishes successive alarm events through the real task lanes", async (t) => {
  const id = "swb.reference.automation";
  const actionId = id + ".monitor";
  const { source, events, end } = sessionHookFixture();
  const entryPoint = join(
    project,
    "packages/plugin-sdk/examples/reference-automation/main.ts",
  );
  const bundle = await build({
    entryPoints: [entryPoint],
    write: false,
    bundle: true,
    platform: "node",
    target: "node26",
    format: "esm",
  });
  const definition = JSON.stringify({
    protocol: {
      version: "1",
      byteLength: 1,
      fields: [
        {
          id: "voltage",
          kind: "integer",
          width: 1,
          byteOffset: 0,
          order: "big",
        },
      ],
    },
    field: "voltage",
    high: 10,
    hysteresis: 3,
    consecutive: 2,
  });
  await withBackend(
    t,
    bundle.outputFiles[0].text,
    async ({ root, entry, send, output }) => {
      const observed = [];
      const requests = [];
      for await (const { raw, derived, frame } of output) {
        if (raw || derived) {
          assert.equal(frame.taskContext, "owned");
          assert.equal(frame.parentOperationId, "parent");
          const { params, requestId } = frame;
          const reply = (result) =>
            send(
              { requestId, reply: { ok: true, result } },
              derived ? derivedFlag : rawFlag,
            );
          if (derived) {
            observed.push([
              params.value.active,
              params.value.value,
              params.sources[0].byteStart,
            ]);
            reply({ operationId: "parent", position: String(observed.length) });
          } else {
            requests.push(params.kind ?? "stream_read");
            if (params.kind === "session_events") {
              reply({
                kind: "session_events",
                events: [
                  {
                    ...events[1],
                    eventSeq: "1",
                    payload: {
                      byteStart: "0",
                      byteEnd: "6",
                      bytesBase64: Buffer.from([11, 12, 9, 8, 7, 6]).toString(
                        "base64",
                      ),
                    },
                  },
                ],
                nextEventSeq: "2",
                hasMore: false,
                end: {
                  ...end,
                  after: { ...end.after, position: "1" },
                  reason: { kind: "closed" },
                },
              });
            } else if (params.kind === "close_session_events")
              reply({ kind: "session_events_closed" });
            else
              reply({
                kind: "stream_read",
                events: [],
                nextEventSeq: "1",
                hasMore: false,
              });
          }
        } else if (frame.kind === "ready")
          send({ kind: "activate", requestId: "1", id, root, entry });
        else if (frame.requestId === "1") {
          assert.equal(frame.kind, "registered");
          assert.ok(frame.contributes.actions.includes(actionId));
          send({
            kind: "invoke",
            requestId: "2",
            id,
            call: {
              actionId,
              hostId: source.hostId,
              instanceEpoch: source.instanceEpoch,
              target: {
                kind: "session",
                id: source.sessionId,
                hostId: source.hostId,
                sessionId: source.sessionId,
                sessionEpoch: source.sessionEpoch,
              },
              params: {
                definition,
                startAtBoundary: true,
                startEventSeq: "1",
                configurationRevision: "1",
              },
            },
            taskContext: "owned",
            parentOperationId: "parent",
          });
        } else if (frame.requestId === "2") {
          assert.equal(frame.kind, "action_completed", JSON.stringify(frame));
          assert.deepEqual(requests, [
            "stream_read",
            "session_events",
            "close_session_events",
          ]);
          assert.deepEqual(observed, [
            [true, 12, "1"],
            [false, 6, "5"],
          ]);
          assert.deepEqual(frame.value, {
            outcome: "disconnected",
            lastPosition: "2",
          });
          return;
        }
      }
      assert.fail("Node exited before the monitor closed");
    },
  );
});

async function runSessionHooks(
  t,
  {
    callbackFails = false,
    cancelPending = false,
    stopOnMatch = false,
    mixedEpoch = false,
    expiredScope,
  } = {},
) {
  const id = "example.hooks";
  const actionId = id + ".follow";
  const inspectId = id + ".inspect";
  const { source, events, end } = sessionHookFixture();
  if (mixedEpoch) events[4].sessionEpoch = "8";
  const params = {
    sessionId: source.sessionId,
    sessionEpoch: source.sessionEpoch,
    startEventSeq: "1",
    maxEvents: "32",
    maxBytes: "262144",
  };
  const next = { ...params, startEventSeq: "6" };
  // 第二页只含帧尾，不能与缺口前收到的帧头拼成完整消息。
  const tail = {
    ...events[1],
    eventSeq: "6",
    payload: { bytesBase64: "Ag==", byteStart: "1", byteEnd: "2" },
  };
  const exchanges = [];
  const reading = (params) => ({ kind: "session_events", params });
  const success = (result) => ({ ok: true, result });
  const foreignExpiry = expiredScope && expiredScope !== end.after.scopeId;
  if (expiredScope) {
    exchanges.push([
      reading(params),
      {
        ok: false,
        error: {
          code: "CURSOR_EXPIRED",
          message: "Raw history has been evicted",
          details: {
            oldestCursor: {
              ...end.after,
              scopeId: expiredScope,
              position: "2",
            },
          },
        },
      },
    ]);
  }
  if (!foreignExpiry) {
    const retainedStart = expiredScope
      ? { ...params, startEventSeq: "3" }
      : params;
    exchanges.push([
      reading(retainedStart),
      success({
        kind: "session_events",
        events: expiredScope ? events.slice(2) : events,
        nextEventSeq: "6",
        hasMore: true,
      }),
    ]);
    if (!expiredScope && !mixedEpoch)
      exchanges.push([
        next,
        success({
          kind: "stream_read",
          events: [],
          nextEventSeq: "6",
          hasMore: false,
        }),
      ]);
    if (!callbackFails && !cancelPending && !stopOnMatch)
      exchanges.push([
        reading(next),
        success({
          kind: "session_events",
          events: [tail],
          nextEventSeq: "7",
          hasMore: false,
          end: { ...end, after: { ...end.after, position: "6" } },
        }),
      ]);
  }
  if (!cancelPending)
    exchanges.push([
      { kind: "close_session_events" },
      success({ kind: "session_events_closed" }),
    ]);
  await withBackend(
    t,
    `export function register(context) {
      const seen = [];
      context.queries.register(${JSON.stringify(inspectId)}, () => seen);
      context.actions.register(${JSON.stringify(actionId)}, async (_, task) => {
        try {
          let oldStop;
          let fragment = "";
          await task.streams.followSession(${JSON.stringify(params)}, {
            onConnect(event, {stop}) { oldStop = stop; seen.push("connect:" + event.eventSeq); },
            async onReceive(event, {stop}) {
              fragment += event.payload.bytesBase64;
              if (event.eventSeq === "6") {
                seen.push("tail:" + fragment);
                return;
              }
              oldStop();
              if (${stopOnMatch}) {
                try {
                  await task.streams.followSession(${JSON.stringify(params)}, {onError() {}});
                } catch (error) {
                  seen.push("nested:" + error.code);
                }
              }
              if (${cancelPending}) stop();
              seen.push("receive:start:" + event.eventSeq);
              await task.streams.read(${JSON.stringify(next)});
              seen.push("receive:done:" + event.eventSeq);
              if (${stopOnMatch || callbackFails}) { stop(); stop(); }
              if (${callbackFails}) throw new Error("callback stopped");
            },
            onSend(event) { seen.push("send:" + event.eventSeq + ":" + event.payload.outcome); },
            onError(issue) {
              if (issue.kind === "source_gap" || issue.kind === "cursor_expired") fragment = "";
              seen.push("error:" + issue.kind + (issue.oldestCursor ? ":" + issue.oldestCursor.position : ""));
            },
            onDisconnect(end) { seen.push("disconnect:" + end.after.position); },
          });
          if (${stopOnMatch}) seen.push("continued");
        } catch (error) {
          if (${cancelPending}) throw error;
          seen.push("caught:" + (error.code ?? error.message));
        }
        return seen;
      });
      return () => {};
    }`,
    async ({ root, entry, send, output }) => {
      for await (const { raw, frame } of output) {
        if (raw) {
          const exchange = exchanges.shift();
          assert.ok(exchange, "unexpected extra Raw exchange");
          const [expected, reply] = exchange;
          assert.deepEqual(frame.params, expected);
          assert.equal(frame.parentRequestId, "2");
          assert.equal(frame.parentOperationId, "parent");
          assert.equal(frame.taskContext, "owned");
          if (cancelPending && expected === next)
            send({ kind: "cancel_action", requestId: "2" });
          send({ requestId: frame.requestId, reply }, rawFlag);
        } else if (frame.kind === "ready") {
          send({ kind: "activate", requestId: "1", id, root, entry });
        } else if (frame.requestId === "1") {
          assert.equal(frame.kind, "registered");
          send({
            kind: "invoke",
            requestId: "2",
            id,
            call: {
              actionId,
              hostId: source.hostId,
              instanceEpoch: source.instanceEpoch,
              target: {
                hostId: source.hostId,
                kind: "session",
                id: source.sessionId,
                sessionId: source.sessionId,
                sessionEpoch: source.sessionEpoch,
              },
            },
            taskContext: "owned",
            parentOperationId: "parent",
          });
        } else if (frame.requestId === "2") {
          assert.equal(
            exchanges.length,
            0,
            "all expected Raw exchanges settled",
          );
          if (cancelPending) {
            assert.equal(frame.kind, "action_cancelled");
            send({
              kind: "query",
              requestId: "3",
              id,
              query: { actionId: inspectId },
            });
            continue;
          }
          assert.equal(frame.kind, "action_completed");
          if (foreignExpiry || mixedEpoch) {
            assert.deepEqual(frame.value, ["caught:PROTOCOL_ERROR"]);
          } else {
            const first = expiredScope
              ? ["error:cursor_expired:2"]
              : ["connect:1", "receive:start:2", "receive:done:2"];
            if (stopOnMatch) first.splice(1, 0, "nested:HOST_BUSY");
            const last = stopOnMatch
              ? ["continued"]
              : callbackFails
                ? ["caught:callback stopped"]
                : [
                    "send:4:accepted",
                    "error:source_gap",
                    "tail:Ag==",
                    "error:backend_fault",
                    "disconnect:6",
                  ];
            assert.deepEqual(frame.value, [...first, ...last]);
          }
          return;
        } else if (frame.requestId === "3") {
          assert.equal(cancelPending, true);
          assert.equal(frame.kind, "queried");
          assert.deepEqual(frame.value, ["connect:1", "receive:start:2"]);
          return;
        }
      }
      assert.fail("Node closed before settling session hooks");
    },
  );
}
