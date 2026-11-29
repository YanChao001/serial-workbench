/// <reference lib="dom" />
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type {
  FileReadResult,
  Operation,
  RpcRequest,
} from "../../packages/contracts/src/generated/types";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { inferProtocol } from "../../packages/plugin-sdk/examples/reference-protocol-learning/infer-protocol";
import {
  builtinProtocolLearningAction,
  protocolLearningAction,
} from "../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { operation } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

function exampleManifest(name: string) {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        `../../packages/plugin-sdk/examples/${name}/manifest.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error(`Invalid manifest ${name}`);
  return manifest;
}

function fileResult(
  hostId: string,
  id: string,
  value: unknown,
): FileReadResult {
  const bytes = Buffer.from(JSON.stringify(value));
  return {
    fileRef: { hostId, id, kind: "plugin_result", revision: "1" },
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
    atEnd: true,
  };
}

const framing = exampleManifest("reference-framing").contributes.parsers[0]!;
const learning = exampleManifest("reference-protocol-learning").contributes
  .actions[0]!;
const builtinLearning = {
  ...learning,
  actionId: builtinProtocolLearningAction,
};
const samples = ["A5F1037E", "A5F1057E", "A5F1087E"].map((hex) =>
  Buffer.from(hex, "hex"),
);
const original = workbenchStreamItems().find(
  (item) => item.kind === "source" && item.event.kind === "rx",
);
if (original?.kind !== "source") throw new Error("Missing RX fixture");
const { hostId, sessionId, sessionEpoch } = original.event;
const base = original.event;
const frameResult = fileResult(hostId, "learning-framed-samples", {
  incompleteBytes: 0,
  frames: samples.map((sample, index) => ({
    bytesBase64: sample.toString("base64"),
    source: {
      hostId,
      sessionId,
      sessionEpoch,
      direction: "rx",
      eventStart: String(index + 3),
      eventEnd: String(index + 4),
      byteStart: String(index * 4),
      byteEnd: String(index * 4 + 4),
    },
  })),
});
const capture = samples.map((sample, index) => ({
  kind: "source",
  event: {
    ...base,
    kind: "rx",
    eventSeq: String(index + 3),
    time: { ...base.time, sourceMonoNs: String((index + 3) * 1_000_000) },
    payload: {
      bytesBase64: sample.toString("base64"),
      byteStart: String(index * 4),
      byteEnd: String(index * 4 + 4),
    },
  },
}));

for (const { width, height, language, theme, strings, hasBuiltin } of [
  {
    width: 420,
    height: 610,
    language: "zh",
    theme: "dark",
    strings: zhCN,
    hasBuiltin: true,
  },
  {
    width: 1240,
    height: 760,
    language: "en",
    theme: "light",
    strings: en,
    hasBuiltin: false,
  },
] as const) {
  test(`learns from selected capture frames and saves the edited draft at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {
      language,
      theme,
      sidebarCollapsed: true,
      framing: { action: framing, page: frameResult },
      extraActions: hasBuiltin ? [learning, builtinLearning] : [learning],
    });
    let completed: Operation | undefined;
    let result: FileReadResult | undefined;
    let analyses = 0;
    await page.exposeBinding(
      "runMeasuredProtocolLearning",
      (_source, request: RpcRequest) => {
        if (
          request.method === "action.invoke" &&
          request.params.actionId ===
            (hasBuiltin
              ? builtinProtocolLearningAction
              : protocolLearningAction)
        ) {
          const call = request.params;
          assert.deepEqual(call.target, { hostId, kind: "host", id: hostId });
          assert.deepEqual(
            call.params.samples,
            samples.map((sample) => sample.toString("base64")),
          );
          analyses++;
          result = fileResult(
            hostId,
            "protocol-learning-op",
            inferProtocol(samples, new AbortController().signal),
          );
          completed = {
            ...operation("protocol-learning-op"),
            executionHostId: hostId,
            actorId: call.actorId,
            requestId: call.requestId,
            target: call.target,
            actionId: call.actionId,
            executionMode: "independent",
            revealTarget: { pageId: "workbench", panelId: "framing" },
            result: { kind: "reference", value: { resultRef: result.fileRef } },
          };
          return {
            ok: true,
            result: {
              operation: { ...completed, state: "queued", result: undefined },
            },
          };
        }
        if (request.method !== "action.query" || !completed || !result) return;
        const query = request.params;
        if (
          query.actionId === "operation.get" &&
          query.params.operationId === completed.operationId
        )
          return {
            ok: true,
            result: { kind: "operation", value: { operation: completed } },
          };
        if (
          query.actionId === "file.read" &&
          query.target.id === result.fileRef.id
        )
          return { ok: true, result: { kind: "file_read", value: result } };
      },
    );
    await page.goto("./#/");
    await page.evaluate(() => {
      const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      const learn: unknown = Reflect.get(window, "runMeasuredProtocolLearning");
      if (!native || typeof native !== "object" || typeof learn !== "function")
        throw new Error("Missing learning bridge");
      const invoke: unknown = Reflect.get(native, "invoke");
      if (typeof invoke !== "function")
        throw new Error("Missing desktop invoke");
      Reflect.set(
        native,
        "invoke",
        async (command: string, args?: { request?: RpcRequest }) => {
          if (
            (command === "host_request" || command === "host_raw_request") &&
            args?.request
          ) {
            const response: unknown = await learn(args.request);
            if (response !== undefined) return response;
          }
          return invoke.call(native, command, args);
        },
      );
    });

    await page
      .getByRole("button", { name: /^(Open|打开).*Virtual serial/ })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    expect(
      await page.evaluate(
        (batch) => window.workbenchFixture.emitRaw(batch),
        capture,
      ),
    ).toBe(1);
    const menu = page.getByRole("button", {
      name: strings["workbench.tools.more"],
      exact: true,
    });
    await menu.press("ArrowDown");
    await page
      .getByRole("menuitem", {
        name: strings["workbench.tools.framing"],
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: strings["workbench.tools.framing"],
    });
    await dialog
      .getByLabel(strings["workbench.framing.fixedLength"], { exact: true })
      .fill("4");
    await dialog
      .getByRole("button", {
        name: strings["workbench.framing.scan"],
        exact: true,
      })
      .click();
    await dialog
      .getByText(strings["workbench.learning.title"], { exact: true })
      .click();
    const group = dialog.getByRole("group", {
      name: strings["workbench.learning.samples"],
      exact: true,
    });
    const checks = group.getByRole("checkbox");
    await expect(checks).toHaveCount(3);
    for (const item of await checks.all()) await item.check();
    await group
      .getByRole("button", {
        name: strings["workbench.learning.analyze"],
        exact: true,
      })
      .click();
    const evidence = dialog.getByRole("region", {
      name: strings["workbench.learning.evidence"],
    });
    await expect(evidence.getByText("A5F1", { exact: true })).toHaveCount(3);
    expect(analyses).toBe(1);
    await dialog
      .getByRole("button", { name: strings["workbench.learning.edit"] })
      .click();
    const editor = dialog.getByRole("textbox", {
      name: strings["workbench.learning.editor"],
    });
    await expect(editor).toBeFocused();
    const changed = (await editor.inputValue()).replace(
      "constant_0",
      "serial_header",
    );
    await editor.fill(changed);
    expect(
      await page.evaluate(
        () => window.workbenchFixture.savedTextExports.length,
      ),
    ).toBe(0);
    await dialog
      .getByRole("button", { name: strings["workbench.learning.save"] })
      .click();
    await expect(
      dialog.getByText(strings["workbench.learning.saved"]),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([{ name: "protocol-draft.json", content: changed }]);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await info.attach("learning-saved", {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await evidence
      .getByRole("button", { name: strings["workbench.learning.reveal"] })
      .first()
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("log")).toContainText("A5 F1");
  });
}
