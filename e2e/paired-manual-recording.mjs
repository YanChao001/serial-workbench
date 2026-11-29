import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";

export async function checkManualRecording({
  page,
  readRaw,
  source,
  output,
  handoffs,
}) {
  const before = await readRaw("manual-recording-before");
  const receive = page.getByRole("region", { name: /^(Receive|接收)$/ });
  const send = page.getByRole("region", { name: /^(Send|发送)$/ });
  const recorder = send.getByRole("button", {
    name: /^(Record manual sends|录制手工发送)$/,
  });
  const recorded = page.getByRole("dialog", {
    name: /^(Record manual sends|录制手工发送)$/,
  });
  await recorder.click();
  await recorded
    .getByRole("checkbox", {
      name: /^(Store sent bytes as input references|将发送字节保存为输入引用)$/,
    })
    .check();
  await recorded
    .getByRole("button", { name: /^(Start recording|开始录制)$/ })
    .click();
  const manual = "RECORD-ONE";
  const recordedSelection = Buffer.from("<&");
  const replacementFile = Buffer.from([0, 255, 63, 43]);
  const draft = send.getByRole("textbox", { name: /Send draft|发送草稿/ });
  await draft.fill(manual);
  await send.getByRole("button", { name: /^(Send|发送)$/ }).click();
  await recorder.click();
  await expect(recorded.getByRole("status")).toContainText(
    /Confirmed sends: 1\.|已确认 1 次发送。/,
  );
  await page.keyboard.press("Escape");

  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = receive.getByRole("log");
  const previewTitle = /^(Preview send selection|预览发送选区)$/;
  const preview = page.getByRole("dialog", { name: previewTitle });
  const sample = log.locator(
    '[data-direction="rx"] [data-hex-byte-start="' +
      source.payload.byteStart +
      '"]',
  );
  const sampleBytes = Buffer.from(source.payload.bytesBase64, "base64");
  const selectFrom = (sampleBytes.length - 2) * 3;
  const selectTo = selectFrom + 5;
  async function openPreview() {
    await sample.scrollIntoViewIfNeeded();
    await sample.evaluate(
      (element, { from, to }) => {
        const text = element.firstChild;
        if (!text) throw new Error("Missing real RX payload");
        document.getSelection()?.setBaseAndExtent(text, from, text, to);
      },
      { from: selectFrom, to: selectTo },
    );
    await log.press("Shift+F10");
    await page.getByRole("menuitem", { name: previewTitle }).click();
    await expect(preview.locator("pre")).toHaveText("3C 26");
  }

  const sentBytes = (page) =>
    page.events
      .filter(({ kind }) => kind === "tx")
      .map(({ payload }) => {
        assert.equal(payload.outcome, "accepted");
        return Buffer.from(payload.bytesBase64, "base64");
      });
  await openPreview();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(log).toBeFocused();
  assert.deepEqual(
    sentBytes(await readRaw("manual-recording-cancel", before.nextEventSeq)),
    [Buffer.from(manual)],
  );
  await openPreview();
  await preview
    .getByRole("button", { name: /^(Confirm send|确认发送)$/ })
    .click();
  await expect(
    preview.getByRole("status").filter({ hasText: /[0-9a-f-]{36}/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(draft).toHaveValue(manual);

  await recorder.click();
  await recorded
    .getByRole("button", { name: /^(Stop recording|停止录制)$/ })
    .click();
  await expect(recorded.getByRole("status")).toContainText(
    /Confirmed sends: 2\.|已确认 2 次发送。/,
  );
  await recorded
    .getByRole("button", {
      name: /^(Review in command sequence|在命令序列中查看)$/,
    })
    .click();
  const sequence = page.getByRole("dialog", {
    name: /^(Command sequence|命令序列)$/,
  });
  const editor = sequence.getByRole("textbox", {
    name: /^(Sequence definition \(JSON\)|序列定义（JSON）)$/,
  });
  const serialized = await editor.inputValue();
  const definition = JSON.parse(serialized);
  const inputNames = ["recorded_send_1", "recorded_send_2"];
  assert.equal(definition.version, 1);
  assert.deepEqual(definition.variables, {
    recorded_send_1: null,
    recorded_send_2: null,
  });
  assert.deepEqual(
    definition.steps.map(({ kind }) => kind),
    ["send", "delay", "send"],
  );
  const steps = definition.steps.filter(({ kind }) => kind === "send");
  assert.deepEqual(
    steps.map(({ hex }) => hex),
    inputNames.map((name) => "$" + "{" + name + "}"),
  );
  assert.ok(
    !serialized.includes("3C 26") &&
      !serialized.includes("52 45 43 4F 52 44 2D 4F 4E 45"),
  );
  const originalWrites = sentBytes(
    await readRaw("manual-recording-review", before.nextEventSeq),
  );
  assert.deepEqual(originalWrites, [Buffer.from(manual), recordedSelection]);
  const run = sequence.getByRole("button", {
    name: /^(Run sequence|运行序列)$/,
  });
  const first = sequence.getByLabel(inputNames[0], { exact: true });
  const second = sequence.getByLabel(inputNames[1], { exact: true });
  const chooseSecond = sequence.getByRole("button", {
    name: /^(Choose file for recorded_send_2|为 recorded_send_2 选择文件)$/,
  });
  async function pickBinary(buffer) {
    const picked = page.waitForEvent("filechooser");
    await chooseSecond.click();
    const chooser = await picked;
    await chooser.setFiles(
      buffer === undefined
        ? []
        : {
            name: "bench-input.bin",
            mimeType: "application/octet-stream",
            buffer,
          },
    );
  }
  const bound = sequence
    .getByRole("status")
    .filter({ hasText: /Bound 4 bytes from a file|已从文件绑定 4 字节/ });
  const invalidSize = sequence
    .getByRole("status")
    .filter({ hasText: /between 1 and 256 bytes|1 至 256 字节/ });
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 460, height: 640 });
  await expect(run).toBeDisabled();
  await expect(first).toHaveAttribute("type", "password");
  await expect(
    sequence.getByText(/^(Send input|发送输入) recorded_send_1$/),
  ).toBeVisible();
  await first.fill("52 45 50 4C 41 59");
  await second.fill("GG");
  await expect(run).toBeDisabled();
  await expect(
    sequence.getByRole("status").filter({ hasText: /Check HEX|检查/ }),
  ).toBeVisible();
  await second.fill("3F 2B");
  await expect(run).toBeEnabled();
  await pickBinary(replacementFile);
  await expect(bound).toBeVisible();
  await expect(second).toHaveValue("00 FF 3F 2B");
  await pickBinary(undefined);
  await expect(second).toHaveValue("00 FF 3F 2B");
  for (const invalid of [Buffer.alloc(0), Buffer.alloc(257)]) {
    await pickBinary(invalid);
    await expect(invalidSize).toBeVisible();
    await expect(second).toHaveValue("00 FF 3F 2B");
  }
  await pickBinary(replacementFile);
  await expect(invalidSize).toHaveCount(0);
  await expect(
    sequence.getByText(/52 45 50 4C 41 59|00 FF 3F 2B|bench-input.bin/),
  ).toHaveCount(0);
  await bound.scrollIntoViewIfNeeded();
  await sequence.screenshot({
    path: join(output, "manual-reference-inputs.png"),
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    sequence
      .getByRole("button", { name: /^(Download JSON|下载 JSON)$/ })
      .click(),
  ]);
  const saved = join(output, "manual-reference-sequence.json");
  await download.saveAs(saved);
  assert.equal(await readFile(saved, "utf8"), serialized);
  const unsaved = page.getByRole("dialog", {
    name: /^(Save unfinished work|保存未完成的工作)$/,
  });
  await sequence.locator("input[type=file][accept]").setInputFiles(saved);
  await unsaved
    .getByRole("button", { name: /^(Discard and continue|放弃并继续)$/ })
    .click();
  await expect(editor).toHaveValue(serialized);
  await expect(first).toHaveValue("");
  await expect(second).toHaveValue("");
  await expect(bound).toHaveCount(0);
  await expect(run).toBeDisabled();

  steps[1].expect = {
    hex: "00 FF 3F 2B",
    timeoutMs: 1_000,
    retry: [
      { hex: "$" + "{retry_zero}", expectHex: "A5" },
      { hex: "01", expectHex: "01" },
      { hex: "02", expectHex: "02" },
    ],
  };
  definition.variables.retry_zero = " 00 ";
  await editor.fill(JSON.stringify(definition));
  await expect(second).toHaveValue("");
  await first.fill("52 45 50 4C 41 59");
  await pickBinary(Buffer.from([0]));
  await expect(
    sequence.getByRole("status").filter({
      hasText: "$.steps[2].expect.retry[0].hex",
    }),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  const writesBeforeRetry = sentBytes(
    await readRaw("manual-recording-retry-conflict", before.nextEventSeq),
  );
  assert.deepEqual(writesBeforeRetry, originalWrites);

  await pickBinary(replacementFile);
  await expect(bound).toBeVisible();
  await run.click();
  await expect(
    sequence
      .getByRole("status")
      .filter({ hasText: /Command sequence completed\.|命令序列已完成。/ }),
  ).toBeVisible();
  const replayedWrites = sentBytes(
    await readRaw("manual-recording-replay", before.nextEventSeq),
  );
  assert.deepEqual(replayedWrites, [
    Buffer.from(manual),
    recordedSelection,
    Buffer.from("REPLAY"),
    replacementFile,
  ]);
  await expect(first).toHaveValue("");
  await expect(second).toHaveValue("");
  await sequence
    .getByRole("button", { name: /^(Close view|关闭视图)$/ })
    .click();
  await unsaved
    .getByRole("button", { name: /^(Discard and continue|放弃并继续)$/ })
    .click();
  await expect(sequence).toBeHidden();
  if (viewport) await page.setViewportSize(viewport);
  await receive.getByRole("radio", { name: /^(Text|文本)$/ }).click();
  const recordedFileRange = await checkRecordedFileRange({
    page,
    readRaw,
    output,
    recorder,
    recorded,
    sequence,
    editor,
    unsaved,
    handoffs,
  });
  return {
    sourceEvent: source.eventSeq,
    sourceHex: "3C 26",
    inputNames,
    savedContainsOnlyReferences: true,
    importClearedInputs: true,
    reboundAsExpected: true,
    selectedFileHex: replacementFile.toString("hex"),
    rejectedReplacementPreservedBinding: true,
    conflictingRetryBlocked: true,
    unexpectedRetryWrites:
      replayedWrites.length - originalWrites.length - steps.length,
    writeWaitMs: steps.map(({ writeWaitMs }) => writeWaitMs),
    durationBetweenWrites: definition.steps[1].milliseconds,
    cancelledPreviewTxCount: 0,
    originalWrites: originalWrites.length,
    replayedWrites: replayedWrites.length - originalWrites.length,
    recordedFileRange,
  };
}

async function checkRecordedFileRange({
  page,
  readRaw,
  output,
  recorder,
  recorded,
  sequence,
  editor,
  unsaved,
  handoffs,
}) {
  const before = await readRaw("manual-recorded-file-before");
  await recorder.click();
  await recorded
    .getByRole("button", { name: /^(Start recording|开始录制)$/ })
    .click();
  await page.keyboard.press("Escape");
  await expect(recorded).toBeHidden();

  await page
    .getByRole("button", { name: /^(Workspace menu|工作区菜单)$/ })
    .press("ArrowDown");
  const transferTitle = /^(File transfer|文件传输)$/;
  await page.getByRole("menuitem", { name: transferTitle }).click();
  const transfer = page.getByRole("dialog", { name: transferTitle });
  const fileName = "recorded-long-range.bin";
  const buffer = Buffer.from(Array.from({ length: 770 }, (_, i) => i % 251));
  const selected = page.waitForEvent("filechooser");
  await transfer
    .getByRole("button", { name: /^(Select source file|选择源文件)$/ })
    .click();
  await (
    await selected
  ).setFiles({
    name: fileName,
    mimeType: "application/octet-stream",
    buffer,
  });
  await transfer.getByLabel(/^(Byte offset|字节偏移)$/).fill("1");
  await transfer.getByLabel(/^(Length \(bytes\)|长度（字节）)$/).fill("768");
  await transfer.getByRole("tab", { name: /^(Advanced|高级)$/ }).click();
  await transfer
    .getByLabel(/^(Chunk size \(bytes\)|分块大小（字节）)$/)
    .fill("256");
  await transfer
    .getByLabel(/^(Write wait \(ms\)|写入等待（毫秒）)$/)
    .fill("2000");
  const writes = async (name) =>
    (await readRaw(name, before.nextEventSeq)).events.filter(
      ({ kind }) => kind === "tx",
    );
  assert.deepEqual(await writes("manual-recorded-file-preview"), []);
  await transfer
    .getByRole("button", { name: /^(Send file|发送文件)$/ })
    .click();
  await expect(
    transfer.getByRole("progressbar", {
      name: /^(Transfer progress|传输进度)$/,
    }),
  ).toHaveAttribute("aria-valuetext", "768 B / 768 B");
  await transfer
    .getByRole("button", { name: /^(Close view|关闭视图)$/ })
    .click();
  await unsaved
    .getByRole("button", { name: /^(Discard and continue|放弃并继续)$/ })
    .click();
  await expect(transfer).toBeHidden();
  await recorder.click();
  await recorded
    .getByRole("button", { name: /^(Stop recording|停止录制)$/ })
    .click();
  await expect(recorded.getByRole("status")).toContainText(
    /Confirmed sends: 1\.|已确认 1 次发送。/,
  );
  await recorded
    .getByRole("button", {
      name: /^(Review in command sequence|在命令序列中查看)$/,
    })
    .click();
  const definition = await editor.inputValue();
  const plan = JSON.parse(definition);
  assert.equal(plan.version, 2);
  assert.equal(plan.steps.length, 1);
  const [range] = plan.steps;
  assert.equal(range.kind, "file");
  assert.equal(range.input, "recorded_file_1");
  assert.equal(range.offset, "1");
  assert.equal(range.length, "768");
  assert.equal(range.chunkBytes, "256");
  assert.ok(
    !Object.hasOwn(range, "sourceRef") && !definition.includes(fileName),
  );
  const transferred = await writes("manual-recorded-file-sent");
  assert.equal(transferred.length, 3);
  for (const [index, { payload }] of transferred.entries()) {
    assert.equal(payload.outcome, "accepted");
    assert.equal(payload.operationId, transferred[0].payload.operationId);
    assert.deepEqual(
      Buffer.from(payload.bytesBase64, "base64"),
      buffer.subarray(1 + index * 256, 1 + (index + 1) * 256),
    );
  }
  const savedFile = join(output, "manual-file-range-sequence.json");
  const downloaded = page.waitForEvent("download");
  await sequence
    .getByRole("button", { name: /^(Download JSON|下载 JSON)$/ })
    .click();
  await (await downloaded).saveAs(savedFile);
  assert.equal(await readFile(savedFile, "utf8"), definition);
  await editor.fill("{}");
  await sequence.locator("input[type=file][accept]").setInputFiles(savedFile);
  await unsaved
    .getByRole("button", { name: /^(Discard and continue|放弃并继续)$/ })
    .click();
  await expect(editor).toHaveValue(definition);
  const run = sequence.getByRole("button", {
    name: /^(Run sequence|运行序列)$/,
  });
  await expect(run).toBeDisabled();
  const second = { ...range, input: "second_file", offset: "5", length: "512" };
  const edited = JSON.stringify({
    version: 2,
    steps: [
      { kind: "send", hex: "FE" },
      range,
      second,
      { kind: "send", hex: "FD" },
    ],
  });
  await editor.fill(edited);
  const replacement = Buffer.from(
    Array.from({ length: 770 }, (_, i) => (i * 3 + 7) % 251),
  );
  const other = Buffer.from(
    Array.from({ length: 520 }, (_, i) => (i * 7 + 3) % 253),
  );
  async function bind(input, name, buffer) {
    const picked = page.waitForEvent("filechooser");
    await sequence
      .getByRole("button", {
        name: new RegExp(`^(Bind file for ${input}|为 ${input} 绑定文件)$`),
      })
      .click();
    await (
      await picked
    ).setFiles({ name, mimeType: "application/octet-stream", buffer });
    await expect(
      sequence.getByText(new RegExp(`^(Bound to|已绑定) ${name}`)),
    ).toBeVisible();
  }
  const replayStart = (await readRaw("manual-file-replay-start")).nextEventSeq;
  const earlierHandoffs = handoffs().length;
  const viewport = page.viewportSize();
  await sequence.screenshot({
    path: join(output, "manual-file-rebound-wide.png"),
  });
  await page.setViewportSize({ width: 430, height: 640 });
  await bind(range.input, "replacement.bin", replacement);
  await expect(run).toBeDisabled();
  await bind(second.input, "another.bin", other);
  await expect(editor).toHaveValue(edited);
  await expect(run).toBeEnabled();
  const preview = await readRaw("manual-file-replay-preview", replayStart);
  assert.equal(handoffs().length, earlierHandoffs);
  assert.deepEqual(
    preview.events.filter(({ kind }) => kind === "tx"),
    [],
  );
  await sequence.screenshot({
    path: join(output, "manual-file-rebound-narrow.png"),
  });
  await run.focus();
  await expect(run).toBeInViewport();
  await run.press("Enter");
  await expect(
    sequence
      .getByRole("status")
      .filter({ hasText: /Command sequence completed\.|命令序列已完成。/ }),
  ).toBeVisible({ timeout: 15000 });
  const replay = await readRaw("manual-file-replay-result", replayStart);
  const uploads = handoffs().slice(earlierHandoffs);
  const uploadPhases = uploads.map(({ handoff }) => handoff);
  assert.deepEqual(uploadPhases, ["begin", "append", "seal", "submitSequence"]);
  assert.equal(uploads.at(-1).handoffMatchesCall, true);
  const txEvents = replay.events.filter(({ kind }) => kind === "tx");
  const emitted = txEvents.map(({ payload }) => {
    assert.equal(payload.outcome, "accepted");
    return Buffer.from(payload.bytesBase64, "base64");
  });
  assert.deepEqual(emitted, [
    Buffer.from([0xfe]),
    replacement.subarray(1, 257),
    replacement.subarray(257, 513),
    replacement.subarray(513, 769),
    other.subarray(5, 261),
    other.subarray(261, 517),
    Buffer.from([0xfd]),
  ]);
  const portableCredentials = JSON.stringify({
    version: 3,
    steps: [
      { kind: "send", hex: "FA" },
      { kind: "credential", input: "login", writeWaitMs: 1000 },
    ],
  });
  const credentialCursor = replay.nextEventSeq;
  await editor.fill(portableCredentials);
  await expect(
    sequence.getByText(/^(Send credential input login|发送凭据输入 login)$/),
  ).toBeVisible();
  await expect(
    sequence.getByText(
      /Open this sequence in the local desktop app|在本机桌面应用打开此序列/,
    ),
  ).toBeVisible();
  await expect(
    sequence.getByRole("textbox", {
      name: /Local credential name|本机凭据名称/,
    }),
  ).toHaveCount(0);
  await expect(run).toBeDisabled();
  assert.equal(handoffs().length, earlierHandoffs + uploads.length);
  const credentialPreview = await readRaw(
    "manual-credential-paired-preview",
    credentialCursor,
  );
  assert.deepEqual(
    credentialPreview.events.filter(({ kind }) => kind === "tx"),
    [],
  );
  await sequence.screenshot({
    path: join(output, "manual-credential-paired-preview.png"),
  });
  if (viewport) await page.setViewportSize(viewport);
  await sequence
    .getByRole("button", { name: /^(Close view|关闭视图)$/ })
    .click();
  await unsaved
    .getByRole("button", { name: /^(Discard and continue|放弃并继续)$/ })
    .click();
  await expect(sequence).toBeHidden();
  return {
    input: range.input,
    offset: range.offset,
    length: range.length,
    chunks: transferred.length,
    reopenedDownloadedDefinition: true,
    replayedSlots: [range, second].map(({ input, offset, length }) => ({
      input,
      offset,
      length,
    })),
    previewTxCount: 0,
    previewUploadFrameCount: 0,
    replayedOperations: txEvents.map(({ eventSeq, payload }) => ({
      eventSeq,
      operationId: payload.operationId,
    })),
    replayedChunkBytes: emitted.map((chunk) => chunk.length),
    replayedSha256: createHash("sha256")
      .update(Buffer.concat(emitted))
      .digest("hex"),
    uploadRequestId: uploads.at(-1).requestId,
    uploadPhases,
    credentialPreviewRequiresLocalConfirmation: true,
  };
}
