/// <reference lib="dom" />
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { buildSync } from "esbuild";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import type {
  ActionSpec,
  Call,
  FileReadResult,
  ObjectRef,
  Operation,
  RpcRequest,
} from "../../packages/contracts/src/generated/types";
import { operation } from "../../src/features/workbench/test-fixtures";
import {
  baudSyncManifest,
  builtinAutomation,
  referenceWaveform,
} from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

export const uartWaveformActions = referenceWaveform.contributes.actions.map(
  (action) => {
    const spec = {
      ...action,
      actionId: action.actionId.replace("swb.reference.", "swb.builtin."),
    };
    if (!validateActionSpec(spec)) throw new Error("Invalid waveform action");
    return spec;
  },
);

type WaveformHandler = (
  request: Pick<Call, "params">,
  task: { signal: AbortSignal },
) => unknown;

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function loadBuiltinWaveform() {
  const root = new URL("../../", import.meta.url);
  const resources = new URL("crates/host/resources/node-packages/", root);
  const descriptor = JSON.parse(
    readFileSync(new URL("uart-waveform.json", resources), "utf-8"),
  ) as { archiveSha256: string; compiledModuleSha256: string };
  const { outputFiles } = buildSync({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [
      "packages/plugin-sdk/examples/reference-uart-waveform/builtin.ts",
    ],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node26",
    charset: "utf8",
    legalComments: "none",
  });
  const contents = outputFiles[0]?.contents;
  assert.ok(contents && outputFiles.length === 1);
  assert.equal(digest(contents), descriptor.compiledModuleSha256);
  assert.equal(
    digest(readFileSync(new URL("uart-waveform.zip", resources))),
    descriptor.archiveSha256,
  );
  const handlers = new Map<string, WaveformHandler>();
  await registerModule(contents, handlers);
  return handlers;
}

async function registerModule(
  contents: Uint8Array,
  handlers: Map<string, WaveformHandler>,
) {
  const module = (await import(
    `data:text/javascript;base64,${Buffer.from(contents).toString("base64")}`
  )) as {
    register(context: {
      actions: { register(id: string, handler: WaveformHandler): void };
    }): void;
  };
  module.register({
    actions: { register: (id, handler) => handlers.set(id, handler) },
  });
}

/** 用隔离桥接回执驱动生产工作台。分析走签名归档摘要对应的实际模块。 */
export async function seedMeasuredUartWorkbench(
  page: Page,
  capture: {
    name: string;
    captureBase64: string;
    baudSync?: boolean;
    notificationRule?: boolean;
  },
) {
  const handlers = await loadBuiltinWaveform();
  const extraActions: ActionSpec[] = [...uartWaveformActions];
  if (capture.baudSync) {
    const spec = baudSyncManifest.contributes.actions[0];
    if (!validateActionSpec(spec)) throw new Error("Invalid baud action");
    extraActions.push(spec);
    const built = buildSync({
      entryPoints: ["packages/plugin-sdk/examples/reference-baud-sync/main.ts"],
      bundle: true,
      write: false,
      platform: "node",
      format: "esm",
      target: "node26",
    });
    await registerModule(built.outputFiles[0]!.contents, handlers);
  }
  const hostId = "workbench-gui-host";
  const source = { hostId, id: "logic-source", kind: "file", revision: "1" };
  const calls: Call[] = [];
  const operations = new Map<string, Operation>();
  const files = new Map<
    string,
    { reference: ObjectRef; bytes: Buffer; fingerprint: string }
  >();
  function saveFile(reference: ObjectRef, bytes: Buffer) {
    const fingerprint = digest(bytes);
    files.set(reference.id, { reference, bytes, fingerprint });
    return String(bytes.length);
  }
  const captureLength = saveFile(
    source,
    Buffer.from(capture.captureBase64, "base64"),
  );
  const captures = new Set([source.id]);
  function pickFile(name: string, bytes: Buffer, mime: string) {
    const reference = { ...source, id: "uart-file-" + files.size };
    const length = saveFile(reference, bytes);
    if (mime === "text/plain") captures.add(reference.id);
    return page.evaluate(
      (selection) => {
        Reflect.set(window, "swbNextUartFile", selection);
      },
      { reference, length, name, mime },
    );
  }
  function pickAlignment(content: string) {
    return pickFile(
      "uart-alignment.json",
      Buffer.from(content),
      "application/json",
    );
  }
  function pickCapture(name: string, base64: string) {
    return pickFile(name, Buffer.from(base64, "base64"), "text/plain");
  }
  function cancelPicker() {
    return page.evaluate(() => {
      Reflect.set(window, "swbNextUartFile", null);
    });
  }
  let rule: ActionSpec | undefined;
  if (capture.notificationRule) {
    const spec = builtinAutomation.contributes.actions.find(
      (entry) => entry.actionId === "swb.builtin.automation.rule",
    );
    if (!validateActionSpec(spec))
      throw new Error("Missing signed rule action");
    rule = spec;
  }
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    extraActions,
    automation: rule ? { action: rule, state: "held" } : undefined,
    transferSource: {
      reference: source,
      name: capture.name,
      length: captureLength,
      mime: "text/plain",
    },
  });

  await page.exposeBinding(
    "swbMeasureUart",
    async (_source, request: RpcRequest) => {
      if (request.method === "action.invoke") {
        const call = request.params;
        const handler = handlers.get(call.actionId);
        if (!handler) return;
        const file = files.get(call.target.id);
        assert.ok(file && captures.has(call.target.id));
        assert.deepEqual(call.target, {
          hostId,
          kind: "file",
          id: file.reference.id,
        });
        assert.deepEqual(call.params.sourceRef, file.reference);
        assert.equal(call.params.captureBase64, file.bytes.toString("base64"));
        assert.equal(call.executionMode, "independent");
        calls.push(call);
        const id = `uart-measured-${calls.length}`;
        const value = await handler(
          { params: call.params },
          { signal: new AbortController().signal },
        );
        const ref = { hostId, id, kind: "plugin_result", revision: "1" };
        saveFile(ref, Buffer.from(JSON.stringify(value)));
        const completed: Operation = {
          ...operation(id),
          executionHostId: hostId,
          actorId: call.actorId,
          requestId: call.requestId,
          actionId: call.actionId,
          target: call.target,
          executionMode: "independent",
          revealTarget: { pageId: "workbench", panelId: "uartWaveform" },
          result: { kind: "reference", value: { resultRef: ref } },
        };
        operations.set(id, completed);
        return {
          ok: true,
          result: {
            operation: { ...completed, state: "queued", result: undefined },
          },
        };
      }
      if (request.method !== "action.query") return;
      const query = request.params;
      if (query.actionId === "operation.get") {
        const value = operations.get(String(query.params.operationId));
        if (value)
          return {
            ok: true,
            result: { kind: "operation", value: { operation: value } },
          };
      }
      if (query.actionId !== "file.read" && query.actionId !== "file.metadata")
        return;
      const file = files.get(query.target.id);
      if (!file) return;
      assert.deepEqual(query.params.fileRef, file.reference);
      if (query.actionId === "file.metadata")
        return {
          ok: true,
          result: {
            kind: "file_metadata",
            value: {
              fileRef: file.reference,
              length: String(file.bytes.length),
              fingerprint: file.fingerprint,
              purpose: "read_file",
            },
          },
        };
      const offset = Number(query.params.offset);
      const limit = Number(query.params.maxBytes);
      assert.ok(
        Number.isSafeInteger(offset) &&
          offset >= 0 &&
          offset < file.bytes.length,
      );
      assert.ok(Number.isSafeInteger(limit) && limit > 0);
      const end = Math.min(offset + limit, file.bytes.length);
      const value: FileReadResult = {
        fileRef: file.reference,
        offset: String(offset),
        nextOffset: String(end),
        totalBytes: String(file.bytes.length),
        fingerprint: file.fingerprint,
        atEnd: end === file.bytes.length,
        bytesBase64: file.bytes.subarray(offset, end).toString("base64"),
      };
      return { ok: true, result: { kind: "file_read", value } };
    },
  );

  await page.goto("./#/");
  await page.evaluate(() => {
    const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    const measure: unknown = Reflect.get(window, "swbMeasureUart");
    if (!native || typeof native !== "object" || typeof measure !== "function")
      throw new Error("Missing UART desktop bridge fixture");
    const invoke: unknown = Reflect.get(native, "invoke");
    if (typeof invoke !== "function") throw new Error("Missing desktop invoke");
    Reflect.set(
      native,
      "invoke",
      async (
        command: string,
        args?: { request?: RpcRequest; role?: string },
      ) => {
        if (command === "choose_file_resource" && args?.role === "source") {
          const next: unknown = Reflect.get(window, "swbNextUartFile");
          if (next !== undefined) {
            Reflect.deleteProperty(window, "swbNextUartFile");
            return next;
          }
        }
        if (
          (command === "host_request" || command === "host_raw_request") &&
          args?.request
        ) {
          const response: unknown = await measure(args.request);
          if (response !== undefined) return response;
        }
        return invoke.call(native, command, args);
      },
    );
  });
  return { calls, pickAlignment, pickCapture, cancelPicker };
}
