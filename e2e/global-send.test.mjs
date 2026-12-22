import assert from "node:assert/strict";
import test from "node:test";
import { _setGlobal } from "@wdio/globals";
import {
  createSendTargetProbe,
  globalSendRawReader,
  deviceRawProbe,
  virtualEchoRawProbe,
} from "./global-send.mjs";

test("a native press needs two observations of the latest enabled main target", () => {
  const probe = createSendTargetProbe();
  const trace = ["target: window=main revision=33 enabled=true"];
  assert.equal(probe(trace).ready, false);
  trace.push("target: window=main revision=34 enabled=false");
  assert.equal(probe(trace).ready, false);
  trace.push("target: window=main revision=35 enabled=true");
  assert.equal(probe(trace).ready, false);
  trace.push("target: window=main revision=36 enabled=true");
  assert.equal(probe(trace).ready, false);
  trace.push("target: window=main-2 revision=1 enabled=false");
  assert.deepEqual(probe(trace), { line: trace[3], ready: true });
  assert.equal(probe([]).ready, false);
  assert.equal(probe(trace).ready, false);
});

test("a disabled main target must remain disabled across both observations", () => {
  const probe = createSendTargetProbe(false);
  const trace = ["target: window=main revision=33 enabled=true"];
  assert.equal(probe(trace).ready, false);
  assert.equal(probe(trace).ready, false);
  trace.push("target: window=main revision=34 enabled=false");
  assert.equal(probe(trace).ready, false);
  trace.push("target: window=main-2 revision=34 enabled=true");
  assert.deepEqual(probe(trace), { line: trace[1], ready: true });
  trace.push("target: window=main revision=35 enabled=true");
  assert.equal(probe(trace).ready, false);
});

test("the global send reader consumes the flat Raw RPC page after the exact source tail", async (t) => {
  const attachment = {
    protocolVersion: "1.0",
    hostId: "test-host",
    instanceEpoch: "3",
    actorId: "test-actor",
  };
  const target = {
    kind: "session",
    id: "echo-session",
    hostId: attachment.hostId,
    sessionId: "echo-session",
    sessionEpoch: "7",
  };
  const page = {
    events: [
      { ...target, instanceEpoch: attachment.instanceEpoch, kind: "rx" },
    ],
    nextEventSeq: "9007199254740995",
    hasMore: false,
  };
  const requests = [];
  const configuration = {
    baudRate: "9600",
    dataBits: "8",
    parity: "none",
    stopBits: "one",
  };
  let retiredError = "NOT_FOUND";
  const retired = { ...target, id: "retired", sessionId: "retired" };
  const native = {
    async invoke(command, args) {
      if (command === "host_attachment") return { attachment, generation: "9" };
      const { request, generation } = args;
      requests.push({ command, generation, request });
      switch (request.params.actionId) {
        case "state.scopes":
          return {
            ok: true,
            result: {
              kind: "scopes",
              value: {
                scopes: [retired, target].map((item) => ({
                  scopeId: "session:" + item.id,
                  target: item,
                })),
              },
            },
          };
        case "session.get":
          if (request.params.target.id === retired.id)
            return { ok: false, error: { code: retiredError } };
          return {
            ok: true,
            result: {
              kind: "session",
              value: {
                ...target,
                configuration,
                deviceId: "virtual:echo",
                state: "open",
              },
            },
          };
        case "stream.cursor":
          return {
            ok: true,
            result: {
              kind: "stream_cursor",
              value: {
                target,
                cursor: { ...attachment, position: "9007199254740993" },
              },
            },
          };
        case "stream.read":
          return { ok: true, result: page };
        default:
          throw new Error(`Unexpected request ${request.params.actionId}`);
      }
    },
  };
  const savedNative = Object.getOwnPropertyDescriptor(
    globalThis,
    "__TAURI_INTERNALS__",
  );
  const globals = globalThis._wdioGlobals;
  const hadBrowser = globals.has("browser");
  const savedBrowser = globals.get("browser");
  _setGlobal(
    "browser",
    { execute: (callback, ...args) => callback(...args) },
    false,
  );
  Object.defineProperty(globalThis, "__TAURI_INTERNALS__", {
    configurable: true,
    value: native,
  });
  t.after(() => {
    if (savedNative)
      Object.defineProperty(globalThis, "__TAURI_INTERNALS__", savedNative);
    else delete globalThis.__TAURI_INTERNALS__;
    if (hadBrowser) _setGlobal("browser", savedBrowser, false);
    else globals.delete("browser");
  });

  await assert.rejects(
    deviceRawProbe("another-device"),
    /Expected one open session/,
  );
  retiredError = "PERMISSION_DENIED";
  await assert.rejects(virtualEchoRawProbe(), /session.get: PERMISSION_DENIED/);
  retiredError = "NOT_FOUND";
  const { session, read } = await virtualEchoRawProbe();
  assert.deepEqual(session.configuration, configuration);
  assert.equal(session.sessionEpoch, target.sessionEpoch);
  assert.deepEqual(await read(), page);
  const rawReader = await globalSendRawReader();
  assert.deepEqual(await rawReader(), page);
  const last = requests.at(-1);
  assert.equal(last.command, "host_raw_request");
  assert.equal(last.generation, "9");
  assert.equal(last.request.method, "stream.read");
  assert.deepEqual(last.request.params.target, target);
  assert.equal(last.request.params.params.startEventSeq, "9007199254740994");
});
