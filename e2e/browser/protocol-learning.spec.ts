/// <reference lib="dom" />
import { confirmWhilePressed, holdEnter, withComposition } from "./keyboard";
import { auditAccessibility } from "./accessibility";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type {
  CaptureRecord,
  FileReadResult,
  Operation,
  RpcRequest,
  Target,
} from "../../packages/contracts/src/generated/types";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { inferProtocol } from "../../packages/plugin-sdk/examples/reference-protocol-learning/infer-protocol";
import {
  builtinProtocolLearningAction,
  marketProtocolLearningAction,
  maxLearningSamples,
  protocolLearningAction,
} from "../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { operation, session } from "../../src/features/workbench/test-fixtures";
import {
  editProtocolLearningDraft,
  protocolLearningDraftFileName,
  protocolLearningNativeLocators,
} from "../protocol-learning-desktop-scenario";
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
const marketLearning = {
  ...learning,
  actionId: marketProtocolLearningAction,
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
const captured = [samples[0]!, ...samples];
const frameResult = fileResult(hostId, "learning-framed-samples", {
  incompleteBytes: 0,
  frames: captured.map((sample, index) => ({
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
const capture = captured.map((sample, index) => ({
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

async function expectNoWrites(page: Page, expectedConnections: string[] = []) {
  const activity = await page.evaluate(() => {
    const { sentBytes, invocations, connectCalls } = window.workbenchFixture;
    return {
      sentBytes,
      connectCalls,
      writes: invocations.filter((call) => call.actionId === "session.tx"),
    };
  });
  expect(activity).toEqual({
    sentBytes: [],
    connectCalls: expectedConnections,
    writes: [],
  });
}

async function runLearningInFixture(
  page: Page,
  actionId: string,
  samplesToAnalyze: readonly Buffer[],
  sourceSessionId = sessionId,
  sourceSessionEpoch = sessionEpoch,
) {
  let completed: Operation | undefined;
  let result: FileReadResult | undefined;
  let analyses = 0;
  await page.exposeBinding(
    "runMeasuredProtocolLearning",
    (_source, request: RpcRequest) => {
      if (
        request.method === "action.invoke" &&
        request.params.actionId === actionId
      ) {
        const call = request.params;
        const expected: Target = {
          hostId,
          kind: "session",
          id: sourceSessionId,
          sessionId: sourceSessionId,
          sessionEpoch: sourceSessionEpoch,
        };
        assert.deepEqual(call.target, expected);
        assert.deepEqual(
          call.params.samples,
          samplesToAnalyze.map((sample) => sample.toString("base64")),
        );
        analyses++;
        result = fileResult(
          hostId,
          "protocol-learning-op",
          inferProtocol(samplesToAnalyze, new AbortController().signal),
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
    if (typeof invoke !== "function") throw new Error("Missing desktop invoke");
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
  return () => analyses;
}

for (const { width, height, language, theme, strings, actions, actionId } of [
  {
    width: 420,
    height: 610,
    language: "zh",
    theme: "dark",
    strings: zhCN,
    actions: [learning, builtinLearning, marketLearning],
    actionId: marketProtocolLearningAction,
  },
  {
    width: 1240,
    height: 760,
    language: "en",
    theme: "light",
    strings: en,
    actions: [learning, builtinLearning],
    actionId: builtinProtocolLearningAction,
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
      extraActions: [...actions],
    });
    const analyses = await runLearningInFixture(page, actionId, samples);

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
    await expectNoWrites(page, ["device"]);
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
    await dialog.evaluate((element) =>
      Promise.all(
        element.getAnimations().map((animation) => animation.finished),
      ),
    );
    const dialogFrame = await dialog.boundingBox();
    expect(dialogFrame).not.toBeNull();
    await dialog
      .getByRole("button", {
        name: strings["workbench.framing.scan"],
        exact: true,
      })
      .click();
    // 扫描结果插在学习入口上方，等样本显示后再定位入口。
    const results = dialog.getByRole("region", {
      name: strings["workbench.framing.results"],
      exact: true,
    });
    await expect(results.getByRole("listitem")).toHaveCount(captured.length);
    await dialog
      .getByText(strings["workbench.learning.title"], { exact: true })
      .click();
    const group = dialog.getByRole("group", {
      name: strings["workbench.learning.samples"],
      exact: true,
    });
    const checks = group.getByRole("checkbox");
    await expect(checks).toHaveCount(captured.length);
    expect(await dialog.boundingBox()).toEqual(dialogFrame);
    await expect(group).toContainText(
      strings[
        language === "en"
          ? "workbench.learning.origin.builtin"
          : "workbench.learning.origin.market"
      ],
    );
    const analyze = group.getByRole("button", {
      name: strings["workbench.learning.analyze"],
      exact: true,
    });
    await checks.nth(1).check();
    await group
      .getByRole("button", {
        name: strings["workbench.learning.clear"],
        exact: true,
      })
      .click();
    await expect(analyze).toBeDisabled();
    const pick = group.getByRole("button", {
      name: strings["workbench.learning.pick"].replace("{count}", "3"),
      exact: true,
    });
    await pick.click();
    await expect(checks.nth(0)).toBeChecked();
    await expect(checks.nth(1)).not.toBeChecked();
    await expect(checks.nth(2)).toBeChecked();
    await expect(checks.nth(3)).toBeChecked();
    await analyze.dispatchEvent("compositionstart", { data: "" });
    await analyze.press("Enter");
    await analyze.dispatchEvent("compositionend", { data: "" });
    expect(analyses()).toBe(0);
    await analyze.press("Enter");
    const evidence = dialog.getByRole("region", {
      name: strings["workbench.learning.evidence"],
    });
    await expect(evidence.getByText("A5F1", { exact: true })).toHaveCount(3);
    expect(analyses()).toBe(1);
    await expect(analyze).toBeFocused();
    const frameLabel = strings["workbench.learning.frameNumber"].replace(
      "{number}",
      "3",
    );
    await expect(evidence.getByRole("rowheader").nth(1)).toHaveAccessibleName(
      frameLabel,
    );
    await expect(
      evidence.getByRole("button").nth(1),
    ).toHaveAccessibleDescription(new RegExp(frameLabel));
    await evidence.scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("learning-evidence.png") });
    const english = language === "en";
    if (english) {
      await expect(
        page.locator(`xpath=${protocolLearningNativeLocators.evidence}`),
      ).toHaveCount(3);
    }
    const edit = english
      ? page.locator(`xpath=${protocolLearningNativeLocators.edit}`)
      : dialog.getByRole("button", {
          name: strings["workbench.learning.edit"],
        });
    await edit.click();
    const editor = english
      ? page.locator(`xpath=${protocolLearningNativeLocators.editor}`)
      : dialog.getByRole("textbox", {
          name: strings["workbench.learning.editor"],
        });
    await expect(editor).toBeFocused();
    const changed = editProtocolLearningDraft(await editor.inputValue());
    await editor.fill(changed);
    const candidate = dialog.getByRole("combobox", {
      name: strings["workbench.learning.candidate"],
    });
    const initial = await candidate.innerText();
    await candidate.press("ArrowDown");
    await page.getByRole("option").nth(1).click();
    await expect(candidate).not.toHaveText(initial);
    await expect(evidence.getByText("7E", { exact: true })).toHaveCount(3);
    // 前两帧内容相同。替换样本后即便推断结果完全一致，来源也已不同。
    await checks.nth(0).uncheck();
    await expect(evidence).toHaveCount(0);
    await checks.nth(1).check();
    await analyze.click();
    await expect(evidence.getByText("A5F1", { exact: true })).toHaveCount(3);
    await expect(candidate).toHaveText(initial);
    await expect(evidence.getByRole("rowheader").first()).toHaveAccessibleName(
      strings["workbench.learning.frameNumber"].replace("{number}", "2"),
    );
    expect(analyses()).toBe(2);
    await expect(edit).toBeDisabled();
    await expect(editor).toHaveValue(changed);
    await edit.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("learning-reselect-" + language + ".png"),
    });
    await expect(
      dialog.getByText(
        strings["workbench.learning.draftFrames"].replace(
          "{numbers}",
          "2, 3, 4",
        ),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(editor).toHaveAccessibleDescription(/1, 3, 4/);
    expect(
      await page.evaluate(
        () => window.workbenchFixture.savedTextExports.length,
      ),
    ).toBe(0);
    const save = english
      ? page.locator(`xpath=${protocolLearningNativeLocators.save}`)
      : dialog.getByRole("button", {
          name: strings["workbench.learning.save"],
        });
    const ink = dialog.locator(".workbench-learning .workbench-json-ink");
    const discard = dialog.getByRole("button", {
      name: strings["workbench.learning.discard"],
      exact: true,
    });
    await expect(ink.locator("[data-token=property]").first()).toBeVisible();
    await editor.fill(changed.replace("serial_header", "old_header"));
    await editor.evaluate((field: HTMLTextAreaElement) => {
      const at = field.value.indexOf("old_header");
      field.setSelectionRange(at, at + 3);
    });
    await withComposition(page, async (compose, commit) => {
      await compose("ceshi");
      await expect(editor).toHaveValue(
        changed.replace("serial_header", "ceshi_header"),
      );
      await expect(ink).toHaveCount(0);
      await expect(discard).toBeDisabled();
      await save.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, save, async () => {
        await expect(editor).toBeFocused();
        await commit("serial");
      });
      await expect(editor).toHaveValue(changed);
      await expect(ink).toHaveText(changed);
      await compose("quxiao");
      await discard.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, discard, async () => {
        await expect(editor).toBeFocused();
        await compose("");
      });
    });
    await expect(editor).toHaveValue(changed);
    await expect(editor).toBeFocused();
    await expect(ink).toHaveText(changed);
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([]);
    await dialog.screenshot({
      path: info.outputPath("learning-confirmed.png"),
    });
    const oversized = changed.padEnd(16384) + "!";
    await editor.selectText();
    await page.keyboard.insertText(oversized);
    expect((await editor.inputValue()).length).toBe(oversized.length);
    await expect(save).toBeDisabled();
    await expect(editor).toHaveAttribute("aria-invalid", "true");
    await expect(editor).toHaveAccessibleDescription(/16384|16,384/);
    await editor.clear();
    await expect(edit).toBeDisabled();
    await expect(editor).toHaveAccessibleDescription(
      strings["workbench.learning.empty"],
    );
    await editor.fill('{\n  "version":"2"\n}');
    await expect(editor).toHaveAccessibleDescription(/line 2|第 2 行/);
    await dialog.screenshot({ path: info.outputPath("learning-invalid.png") });
    await auditAccessibility(page, info, "learning-invalid");
    await editor.fill(changed);
    await editor.press("Control+End");
    await editor.press("Shift+ArrowLeft");
    const lastScroll = await editor.evaluate((field) => field.scrollTop);
    await discard.click();
    await expect(editor).toHaveCount(0);
    const undo = dialog.getByRole("button", {
      name: strings["workbench.learning.undoDiscard"],
    });
    await expect(undo).toBeFocused();
    await holdEnter(page, undo);
    await expect(editor).toHaveValue(changed);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty("selectionStart", changed.length - 1);
    await expect(editor).toHaveJSProperty("selectionEnd", changed.length);
    await expect(editor).toHaveJSProperty("selectionDirection", "backward");
    await expect(editor).toHaveJSProperty("scrollTop", lastScroll);
    await expect(ink).toHaveJSProperty("scrollTop", lastScroll);
    await expect(editor).toHaveAccessibleDescription(/1, 3, 4/);
    await dialog.screenshot({ path: info.outputPath("learning-undo.png") });
    await save.dispatchEvent("compositionstart", { data: "" });
    await save.press("Enter");
    await save.dispatchEvent("compositionend", { data: "" });
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([]);
    await editor.fill(changed);
    if (english) {
      await page.evaluate(() => {
        const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
        if (
          !native ||
          typeof native !== "object" ||
          !("invoke" in native) ||
          typeof native.invoke !== "function"
        )
          throw new Error("Expected desktop bridge");
        const invoke = native.invoke;
        native.invoke = (command: string, ...args: unknown[]) => {
          if (command === "save_text_export") {
            native.invoke = invoke;
            return Promise.resolve(null);
          }
          return Reflect.apply(invoke, native, [command, ...args]);
        };
      });
      await save.click();
      await expect(
        page.locator(`xpath=${protocolLearningNativeLocators.cancelled}`),
      ).toBeVisible();
      await expect(editor).toHaveValue(changed);
      expect(
        await page.evaluate(() => window.workbenchFixture.savedTextExports),
      ).toEqual([]);
    }
    await save.click();
    await expect(
      english
        ? page.locator(`xpath=${protocolLearningNativeLocators.saved}`)
        : dialog.getByText(strings["workbench.learning.saved"]),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([{ name: protocolLearningDraftFileName, content: changed }]);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await expect(save).toBeFocused();
    await expect(
      dialog.getByText(strings["workbench.learning.saved"], { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await auditAccessibility(page, info, "learning-saved");
    await info.attach("learning-saved", {
      body: await dialog.screenshot({
        path: info.outputPath("learning-saved.png"),
      }),
      contentType: "image/png",
    });
    await evidence
      .getByRole("button", { name: strings["workbench.learning.reveal"] })
      .first()
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("log")).toContainText("A5 F1");
    await expectNoWrites(page, ["device"]);
  });
}

test("learns variable-length samples on one archive page and reveals their recorded bytes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  const input = ["A51001", "A52002CC", "A53003DD7E"].map((hex) =>
    Buffer.from(hex, "hex"),
  );
  const origin = 9_007_199_254_740_997n;
  const blocks = [
    input[0]!.subarray(0, 2),
    input[0]!.subarray(2),
    input[1]!,
    input[2]!,
  ];
  function recorded(
    bytes: Buffer,
    byteStart: bigint,
    ordinal: number,
    sessionId = "recorded-line",
    instanceEpoch = base.instanceEpoch,
  ) {
    const record: CaptureRecord = {
      recordOrdinal: String(ordinal),
      entry: {
        kind: "event",
        value: {
          ...base,
          hostId: "recorded-host",
          instanceEpoch,
          sessionId,
          eventSeq: String(ordinal),
          kind: "rx",
          payload: {
            byteStart: String(byteStart),
            byteEnd: String(byteStart + BigInt(bytes.length)),
            bytesBase64: bytes.toString("base64"),
          },
        },
      },
    };
    return { kind: "inline" as const, record };
  }
  let position = origin;
  const records = blocks.map((bytes, index) => {
    const record = recorded(bytes, position, index + 1);
    position += BigInt(bytes.length);
    return record;
  });
  const gap: CaptureRecord = {
    recordOrdinal: "5",
    entry: {
      kind: "reader_gap",
      value: {
        hostId: "recorded-host",
        instanceEpoch: base.instanceEpoch,
        sessionId: "recorded-line",
        sessionEpoch,
        reason: "capture_overflow",
        missingEventRange: { start: "5", end: "6" },
        missingByteRanges: [
          {
            direction: "rx",
            start: String(position),
            end: String(position + 2n),
          },
        ],
      },
    },
  };
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    hostStart: "pending",
    extraActions: [learning],
    replay: {
      session: { ...session("learning-replay"), readOnly: true },
      files: {},
      page: {
        records: [],
        readerGeneration: "1",
        nextRecord: "1",
        atEnd: true,
      },
      archivePages: {
        "from:1": {
          mode: "raw",
          records: [
            ...records,
            { kind: "inline", record: gap },
            recorded(Buffer.from("EE04", "hex"), position + 2n, 6),
            recorded(Buffer.from("F10203", "hex"), origin, 7, "other-line"),
            recorded(
              Buffer.from("B10405", "hex"),
              origin + 12n,
              8,
              "other-line",
              "99",
            ),
          ],
          readerGeneration: "1",
          archiveTotalRecords: "9",
          nextRecord: "9",
          atEnd: false,
        },
        "from:9": {
          mode: "raw",
          records: [
            recorded(
              Buffer.concat([
                Buffer.from("F14005", "hex"),
                Buffer.alloc(maxLearningSamples, 0xa5),
              ]),
              position + 4n,
              9,
            ),
          ],
          readerGeneration: "1",
          archiveTotalRecords: "9",
          nextRecord: "10",
          atEnd: true,
        },
      },
    },
  });
  const analyses = await runLearningInFixture(
    page,
    protocolLearningAction,
    input,
    "learning-replay",
    session("learning-replay").sessionEpoch,
  );
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("button", { name: "Locate fixture-attached-replay" })
    .click();
  const replay = page.getByRole("region", { name: "Replay", exact: true });
  await replay
    .getByRole("button", { name: en["workbench.browseReplay"] })
    .click();
  await replay.getByRole("radio", { name: "HEX", exact: true }).click();
  const raw = replay.getByRole("log").locator("[data-hex-source]");
  await expect(raw).toHaveCount(7);
  const historicGap = replay.getByRole("log").locator('[data-direction="gap"]');
  await expect(historicGap).toContainText(
    `Capture queue overflow · Missing source events [5, 6) · Byte range RX [${position}, ${position + 2n})`,
  );
  await expect(
    page.getByText(en["workbench.gapHelp"], { exact: true }),
  ).toHaveCount(0);
  await expect(historicGap.locator(".workbench-stream-meta")).toContainText(
    "Replay · Time unavailable",
  );
  await historicGap.scrollIntoViewIfNeeded();
  expect(
    await historicGap.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await replay.screenshot({ path: info.outputPath("gap-history.png") });
  await raw.evaluateAll(([first, second]) => {
    const start = first?.firstChild;
    const end = second?.firstChild;
    if (!start || !end)
      throw new Error("Missing recorded HEX selection endpoints");
    document.getSelection()?.setBaseAndExtent(start, 0, end, 2);
  });
  await replay
    .getByRole("button", { name: en["workbench.fieldChart.fromReceive"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.fieldChart.replayTitle"],
  });
  const offset = dialog.getByLabel(en["workbench.fieldChart.replayOffset"]);
  const width = dialog.getByLabel(en["workbench.framing.fixedLength"]);
  await expect(offset).toHaveValue(String(origin));
  await expect(width).toHaveValue("3");
  const add = dialog.getByRole("button", {
    name: en["workbench.learning.addReplaySample"],
  });
  const choices = dialog
    .getByRole("group", { name: en["workbench.learning.samples"] })
    .getByRole("checkbox");
  await add.click();
  await expect(choices).toHaveCount(1);
  const source = dialog.getByRole("combobox", {
    name: "RX source",
  });
  await expect(source).toHaveText("recorded-line");
  const clearSamples = dialog.getByRole("button", {
    name: en["workbench.learning.clearReplaySamples"],
  });
  const originalWidth = await width.inputValue();
  await offset.press("End");
  await withComposition(page, async (compose) => {
    await compose("er");
    await confirmWhilePressed(page, source, () => compose(""));
  });
  await expect(offset).toBeFocused();
  await expect(source).toHaveAttribute("aria-expanded", "false");
  await expect(choices).toHaveCount(1);
  await width.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("ling");
    await expect(add).toBeDisabled();
    await expect(source).toBeDisabled();
    await confirmWhilePressed(page, clearSamples, () => commit("0"));
  });
  await expect(width).toBeFocused();
  await expect(width).toHaveValue(originalWidth + "0");
  await expect(choices).toHaveCount(1);
  await width.fill("3");
  await source.press("Enter");
  await expect(page.getByRole("option", { name: /other-line/ })).toHaveCount(2);
  const alternate = page.getByRole("option", {
    name: "other-line · instance 99",
    exact: true,
  });
  await expect(alternate).toBeVisible();
  await page.screenshot({ path: info.outputPath("replay-source-list.png") });
  await alternate.click();
  await expect(source).toBeFocused();
  await expect(choices).toHaveCount(0);
  const scan = dialog.getByRole("button", {
    name: en["workbench.framing.scan"],
  });
  await scan.click();
  await expect(
    dialog.getByText(en["workbench.fieldChart.replayAbsent"]),
  ).toBeVisible();
  await source.click();
  await page
    .getByRole("option", { name: /other-line/ })
    .first()
    .click();
  await expect(
    dialog.getByText(en["workbench.fieldChart.replayAbsent"]),
  ).toHaveCount(0);
  await scan.click();
  await expect(
    dialog.getByText("1 complete frame", { exact: true }),
  ).toBeVisible();
  await source.click();
  await page.getByRole("option", { name: /recorded-line/ }).click();
  await expect(
    dialog.getByText("1 complete frame", { exact: true }),
  ).toHaveCount(0);
  await expect(choices).toHaveCount(0);
  await width.fill("13");
  await add.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["workbench.learning.invalidReplaySample"],
  );
  position = origin;
  for (const sample of input) {
    await offset.fill(String(position));
    await width.fill(String(sample.length));
    await add.click();
    position += BigInt(sample.length);
  }
  await expect(choices).toHaveCount(input.length);
  for (const choice of await choices.all()) await choice.check();
  await dialog
    .getByRole("button", { name: en["workbench.learning.analyze"] })
    .click();
  const evidence = dialog.getByRole("region", {
    name: en["workbench.learning.evidence"],
  });
  for (const hex of ["01", "02", "03"])
    await expect(evidence.getByText(hex, { exact: true })).toBeVisible();
  await expect(evidence).toContainText("plus 2");
  expect(analyses()).toBe(1);
  const checks = await page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      (query) =>
        query.actionId === "action.check" &&
        query.params.actionId === "replay.read",
    ),
  );
  expect(checks.length).toBeGreaterThanOrEqual(3);
  expect(checks.every((query) => query.target.id === "learning-replay")).toBe(
    true,
  );
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(
    dialog.getByText(
      en["workbench.learning.draftFrames"].replace("{numbers}", "1"),
      { exact: true },
    ),
  ).toBeVisible();
  await dialog
    .getByRole("combobox", { name: en["workbench.learning.draft"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.learning.draftSize"].replace("{bytes}", "5"),
      exact: true,
    })
    .click();
  await expect(
    dialog.getByText(
      en["workbench.learning.draftFrames"].replace("{numbers}", "3"),
      { exact: true },
    ),
  ).toBeVisible();
  await expect(evidence).toContainText("Value plus 2 equals frame length");
  await expect(evidence).not.toContainText("big endian");
  await evidence.scrollIntoViewIfNeeded();
  await evidence
    .getByRole("button", { name: en["workbench.learning.reveal"] })
    .nth(1)
    .click({ trial: true });
  await expect(
    page.getByText(en["workbench.gapHelp"], { exact: true }),
  ).toHaveCount(0);
  await dialog.screenshot({
    path: info.outputPath("learning-replay.png"),
  });
  await info.attach("replay-learning-evidence", {
    body: await evidence.screenshot(),
    contentType: "image/png",
  });
  const draftEditor = dialog.getByRole("textbox", {
    name: en["workbench.learning.editor"],
  });
  await dialog
    .getByRole("button", { name: en["workbench.learning.edit"] })
    .press("Enter");
  await expect(draftEditor).toBeFocused();
  const edited = (await draftEditor.inputValue()) + " ";
  await draftEditor.fill(edited);
  // 同一来源、起点和长度的重复操作不能清掉分析结果或改变草案来源。
  const added = dialog.getByRole("button", {
    name: en["workbench.learning.sampleAdded"],
  });
  await width.fill("05");
  await expect(added).toBeDisabled();
  await added.press("Enter");
  await expect(choices).toHaveCount(3);
  for (const choice of await choices.all()) await expect(choice).toBeChecked();
  await expect(evidence).toBeVisible();
  await expect(draftEditor).toHaveValue(edited);
  await expect(
    dialog.getByText(
      en["workbench.learning.pastDraftSource"].replace("{numbers}", "3"),
      { exact: false },
    ),
  ).toHaveCount(0);
  expect(analyses()).toBe(1);
  const reveal = evidence
    .getByRole("button", { name: en["workbench.learning.reveal"] })
    .first();
  await page.setViewportSize({ width: 360, height: 510 });
  await reveal.focus();
  await expect(reveal).toBeInViewport({ ratio: 0.99 });
  await dialog.screenshot({ path: info.outputPath("learning-return.png") });
  const leave = page.getByRole("dialog", { name: en["lifecycle.title"] });
  await reveal.press("Enter");
  await expect(leave).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leave).toBeHidden();
  await expect(reveal).toBeFocused();
  await expect(reveal).toBeInViewport({ ratio: 0.99 });
  await expect(draftEditor).toHaveValue(edited);
  await expect(
    dialog.getByRole("combobox", { name: en["workbench.learning.draft"] }),
  ).toHaveText(en["workbench.learning.draftSize"].replace("{bytes}", "5"));
  const table = evidence.getByRole("table", {
    name: en["workbench.learning.evidence"],
  });
  await expect(table.locator("tbody tr td:first-of-type")).toHaveText([
    "3 B",
    "4 B",
    "5 B",
  ]);
  await expect(table.locator("tbody tr code")).toHaveText(["01", "02", "03"]);
  const geometry = await table.evaluate((el) =>
    Array.from(el.querySelectorAll("tbody tr")).map((row) => {
      const value = row.querySelector("code")!.getBoundingClientRect();
      const action = row.querySelector("button")!.getBoundingClientRect();
      return {
        x: value.x,
        dy: Math.abs(value.y + value.height / 2 - action.y - action.height / 2),
      };
    }),
  );
  for (const row of geometry) {
    expect(row.x).toBe(geometry[0]!.x);
    expect(row.dy).toBeLessThan(2);
  }
  expect(
    await table.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await reveal.press("Enter");
  await leave.getByRole("button", { name: en["lifecycle.discard"] }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([]);
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe("01");
  await replay
    .getByRole("button", { name: en["workbench.nextReplayPage"] })
    .click();
  await expect(replay.getByRole("log")).toContainText("F1 40 05");
  await expect(historicGap).toHaveCount(0);
  await replay
    .getByRole("button", { name: en["workbench.fieldChart.replayTitle"] })
    .click();
  await dialog
    .getByText(en["workbench.learning.title"], { exact: true })
    .click();
  await expect(
    dialog.getByText(en["workbench.learning.noFrames"]),
  ).toBeVisible();
  await expect(choices).toHaveCount(0);
  await width.fill("1");
  for (let i = 0; i < maxLearningSamples; i++) {
    await offset.fill(String(position + 4n + BigInt(i)));
    await add.press("Enter");
  }
  await expect(choices).toHaveCount(maxLearningSamples);
  await offset.fill(String(position + 4n + BigInt(maxLearningSamples)));
  const full = dialog.getByRole("button", {
    name: en["workbench.learning.samplesFull"].replace(
      "{limit}",
      String(maxLearningSamples),
    ),
  });
  await expect(full).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("samples-full.png") });
  await full.press("Enter");
  await expect(choices).toHaveCount(maxLearningSamples);
  await offset.fill(String(position + 4n));
  await width.fill("2");
  const replace = dialog.getByRole("button", {
    name: en["workbench.learning.replaceReplaySample"]
      .replace("{previous}", "1")
      .replace("{bytes}", "2"),
  });
  await expect(replace).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("replace-sample.png") });
  await replace.press("Enter");
  await expect(added).toBeFocused();
  await expect(choices).toHaveCount(maxLearningSamples);
  await expect(choices.first()).toHaveAccessibleName(/F1 40/);
  await added.press("Enter");
  await expect(choices).toHaveCount(maxLearningSamples);
  await choices.first().check();
  await width.fill("4096");
  await dialog
    .getByRole("button", {
      name: en["workbench.learning.replaceReplaySample"]
        .replace("{previous}", "2")
        .replace("{bytes}", "4096"),
    })
    .press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(
    en["workbench.learning.invalidReplaySample"],
  );
  await expect(choices.first()).toBeChecked();
  await expect(choices.first()).toHaveAccessibleName(/F1 40/);
  await width.fill("2");
  await expect(added).toBeDisabled();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await clearSamples.press("Enter");
  await expect(offset).toBeFocused();
  await expect(choices).toHaveCount(0);
  await expect(add).toBeEnabled();
  expect(analyses()).toBe(1);
  await expectNoWrites(page);
});
