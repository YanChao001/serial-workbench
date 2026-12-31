import { rejectLongHex } from "./automation-hex";
import {
  confirmWhilePressed,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import {
  releaseAfterEdit,
  releaseAfterGateChange,
} from "./schedule-activation";
import { en } from "../../src/i18n/en";
import { expect, test, type Page } from "@playwright/test";
import {
  fixtureDevice,
  seedWorkbenchFixture,
  publishSessionChange,
  waitForAutomationCancellation,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import { builtinAutomation } from "./json-fixtures";
import {
  builtinCommandSequenceAction,
  commandSequenceMaxBytes,
} from "../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";

const action = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === builtinCommandSequenceAction,
);
if (!validateActionSpec(action))
  throw new Error("Missing built-in command-sequence action");

async function selectSerial(page: Page, device = "Virtual serial") {
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open " + device, exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: device, exact: true }),
  ).toBeVisible();
}

async function openSequence(page: Page) {
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Command sequence", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Command sequence", exact: true });
}

test("closing the sequence editor during loading keeps the draft and session", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("retain me");
  const { release, requests } = await holdWorkbenchChunk(
    page,
    "command-sequence-tool",
  );
  try {
    const dialog = await openSequence(page);
    await expect.poll(requests).toBe(1);
    await expect(dialog.getByRole("status")).toHaveText("Loading…");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Workspace menu", exact: true }),
    ).toBeFocused();
  } finally {
    release();
  }
  const dialog = await openSequence(page);
  await expect(
    dialog.getByRole("button", { name: "Load example" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("retain me");
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
});

test("a recorded sequence survives dismissal while the editor loads", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    manualSendReceipts: true,
  });
  await selectSerial(page);
  const composer = page.getByRole("region", { name: "Send", exact: true });
  const recorder = composer.getByRole("button", {
    name: "Record manual sends",
  });
  const start = page.getByRole("button", {
    name: "Start recording",
    exact: true,
  });
  const review = page.getByRole("button", {
    name: "Review in command sequence",
  });
  const dialog = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  await recorder.click();
  await start.click();
  await composer.getByRole("textbox", { name: "Send draft" }).fill("A");
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await recorder.click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await page
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();

  const { release, requests } = await holdWorkbenchChunk(
    page,
    "command-sequence-tool",
  );
  try {
    await review.click();
    await expect.poll(requests).toBe(1);
    await expect(dialog.getByRole("status")).toHaveText("Loading…");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  } finally {
    release();
  }

  await recorder.click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await review.click();
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  expect(JSON.parse(await editor.inputValue())).toMatchObject({
    version: 1,
    steps: [{ kind: "send", hex: "41", writeWaitMs: 1001 }],
  });
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name: "Unfinished work" })
    .getByRole("button", { name: "Discard and continue" })
    .click();
  await expect(dialog).toBeHidden();
  await recorder.click();
  await expect(start).toBeEnabled();
  await expect(review).toHaveCount(0);
  expect(
    await page.evaluate(
      (actionId) => ({
        sent: window.workbenchFixture.sentBytes,
        ran: window.workbenchFixture.invocations.some(
          (call) => call.actionId === actionId,
        ),
      }),
      builtinCommandSequenceAction,
    ),
  ).toEqual({ sent: ["QQ=="], ran: false });
});

for (const label of ["Run sequence", "Save JSON"]) {
  test(`sequence composition blocks ${label} even for a valid byte`, async ({
    page,
  }, info) => {
    await seedWorkbenchFixture(page, {
      automation: { action, state: "ready" },
    });
    await selectSerial(page);
    const dialog = await openSequence(page);
    const editor = dialog.getByRole("textbox", {
      name: "Sequence definition (JSON)",
    });
    const text = '{"version":1,"steps":[{"kind":"send","hex":"41"}]}';
    await editor.fill(text);
    await editor.evaluate((field: HTMLTextAreaElement) => {
      const pos = field.value.indexOf("41");
      field.setSelectionRange(pos, pos + 2);
    });
    const button = dialog.getByRole("button", { name: label, exact: true });
    await withComposition(page, async (compose, commit) => {
      await compose("fa");
      await expect(editor).toHaveValue(text.replace("41", "fa"));
      await expect(dialog.getByText("Send 41", { exact: true })).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Load example" }),
      ).toBeDisabled();
      await button.scrollIntoViewIfNeeded();
      await dialog.screenshot({
        path: info.outputPath("preedit-sequence.png"),
      });
      await confirmWhilePressed(page, button, async () => {
        await expect(editor).toBeFocused();
        await commit("42");
      });
    });
    const confirmed = text.replace("41", "42");
    await expect(editor).toHaveValue(confirmed);
    await expect(dialog.getByText("Send 42", { exact: true })).toBeVisible();
    const requests = () =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.invocations
            .filter((call) => call.actionId === id)
            .map((call) => call.params),
        builtinCommandSequenceAction,
      );
    expect(
      await page.evaluate(() => window.workbenchFixture.savedTextExports),
    ).toEqual([]);
    expect(await requests()).toEqual([]);
    await expect(editor).toBeFocused();
    await button.press("Enter");
    if (label === "Run sequence") {
      await expect
        .poll(requests)
        .toEqual([expect.objectContaining({ definition: confirmed })]);
      expect(
        await page.evaluate(() => window.workbenchFixture.savedTextExports),
      ).toEqual([]);
    } else {
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.savedTextExports),
        )
        .toEqual([{ name: "command-sequence.json", content: confirmed }]);
      expect(await requests()).toEqual([]);
    }
  });
}

test("command sequence previews configured branches and submits the current cursor only when run", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const run = dialog.getByRole("button", { name: "Run sequence" });
  await expect(run).toBeDisabled();
  await dialog.getByRole("button", { name: "Load example" }).click();
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const definition = await editor.inputValue();
  await expect(
    dialog.locator(".workbench-json-ink [data-token=property]").first(),
  ).toBeVisible();
  await expect(dialog.getByText(/Destination Virtual serial/)).toBeVisible();
  await expect(dialog.getByText("Send 41", { exact: true })).toBeVisible();
  await dialog.getByText("On timeout, then stop", { exact: true }).click();
  await expect(dialog.getByText("Send 58", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Wait 100 ms", { exact: true })).toBeVisible();

  await editor.fill("{}");
  await expect(run).toBeDisabled();
  await expect(
    dialog.getByText("Check the definition at $.version."),
  ).toBeVisible();
  await editor.fill(definition);
  await editor.press("End");
  await repeatEnterAfterTab(page, editor, run);
  await expect(run).toBeEnabled();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(0);
  const edited = await editor.inputValue();
  await dialog.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedTextExports))
    .toEqual([{ name: "command-sequence.json", content: edited }]);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "41";
  });
  await run.press("Enter");
  await expect(dialog.getByRole("status")).toContainText(
    "Command sequence completed.",
  );
  const calls = await page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === id,
      ),
    builtinCommandSequenceAction,
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    executionMode: "independent",
    target: { sessionId: "session", sessionEpoch: "1" },
    params: { definition: edited, startEventSeq: "42" },
  });
  await dialog.getByText("Write receipts", { exact: true }).click();
  await expect(dialog.getByText("RX bytes [0, 1)")).toBeVisible();
  await editor.fill('{"version":1,"steps":[{"kind":"send","hex":"A2"}]}');
  await expect(dialog.getByText("Send A2", { exact: true })).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("sequence-after-edit.png") });
  await expect(dialog.getByRole("status")).toContainText("Last run", {
    timeout: 1200,
  });
  await expect(dialog.getByText("RX bytes [0, 1)")).toBeVisible();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id)
          .length,
      builtinCommandSequenceAction,
    ),
  ).toBe(1);
});

test("command sequence imports a definition and recovers an accepted task until Host actually stops it", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await dialog.locator("input[type=file]").setInputFiles({
    name: "sequence.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1,"steps":[{"kind":"send","hex":"AA"}]}'),
  });
  await dialog.getByRole("button", { name: "Run sequence" }).click();
  await expect(dialog.getByRole("status")).toContainText("Completed steps 1");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openSequence(page);
  const stop = dialog.getByRole("button", { name: "Stop sequence" });
  await expect(stop).toBeEnabled();
  await repeatEnterAfterTab(page, dialog, stop);
  await expect(stop).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.some(
        (call) => call.actionId === "operation.cancel",
      ),
    ),
  ).toBe(false);
  await stop.press("Enter");
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for Host to stop the task",
  );
  await waitForAutomationCancellation(page, "fixture-sequence");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(1);
});

test("a long file step exports its range and runs only after a file is rebound", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 430, height: 620 });
  const sourceRef = {
    hostId: "workbench-gui-host",
    kind: "file",
    id: "replacement-file",
    revision: "2",
  };
  const source = {
    reference: sourceRef,
    name: "replacement.bin",
    length: "770",
    mime: "application/octet-stream",
  };
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    transferSource: source,
    batchSources: [
      source,
      {
        ...source,
        name: "second.bin",
        reference: { ...sourceRef, id: "second-file" },
      },
      source,
      {
        ...source,
        name: "short.bin",
        length: "768",
        reference: { ...sourceRef, id: "short-file" },
      },
      source,
      source,
    ],
  });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const file = {
    kind: "file",
    input: "recorded_file_1",
    offset: "1",
    length: "768",
    chunkBytes: "256",
    bytesPerSecond: "1048576",
    interChunkMs: "2",
    writeWaitMs: "2000",
  };
  const definition = JSON.stringify({ version: 2, steps: [file] });
  await editor.fill(definition);
  const preview = dialog.getByText(
    "Send file input recorded_file_1 · 768 bytes from offset 1",
    { exact: true },
  );
  await expect(preview).toBeVisible();
  const run = dialog.getByRole("button", { name: "Run sequence" });
  await expect(run).toBeDisabled();
  await dialog.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedTextExports))
    .toEqual([{ name: "command-sequence.json", content: definition }]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await preview.scrollIntoViewIfNeeded();
  await dialog.screenshot({
    path: info.outputPath("long-file-range-preview.png"),
  });

  await editor.fill(
    JSON.stringify({
      version: 2,
      steps: [{ ...file, sourceRef: { id: "stale-reference" } }],
    }),
  );
  await expect(
    dialog.getByText("Check the definition at $.steps[0]."),
  ).toBeVisible();
  await expect(preview).toBeHidden();
  await expect(run).toBeDisabled();

  await editor.fill(definition);
  const bind = dialog.getByRole("button", {
    name: "Bind file for recorded_file_1",
    exact: true,
  });
  const bound = dialog.getByText("Bound to replacement.bin");
  const pair = JSON.stringify({
    version: 2,
    steps: [file, { ...file, input: "recorded_file_2" }],
  });
  await editor.fill(pair);
  await bind.click();
  await dialog
    .getByRole("button", { name: "Bind file for recorded_file_2", exact: true })
    .click();
  await expect(run).toBeEnabled();
  await dialog
    .getByRole("button", { name: "Unbind file for recorded_file_1" })
    .click();
  await expect(dialog.getByText("Bound to second.bin")).toBeVisible();
  await expect(run).toBeDisabled();
  await dialog.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.savedTextExports.at(-1)?.content,
      ),
    )
    .toBe(pair);
  await dialog.getByText("Bound to second.bin").scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("file-inputs.png") });
  await editor.fill(definition);
  await bind.click();
  await expect(bound).toBeVisible();
  await bind.click();
  await expect(
    dialog.getByText("Choose a file with at least 769 bytes."),
  ).toBeVisible();
  await expect(bound).toBeHidden();
  await expect(run).toBeDisabled();
  await bind.click();
  await expect(bound).toBeVisible();
  await dialog
    .getByRole("button", { name: "Unbind file for recorded_file_1" })
    .click();
  await expect(bind).toBeFocused();
  await expect(run).toBeDisabled();
  await bind.click();
  await expect(bound).toBeVisible();
  await bind.click(); // Exhausted picker queue represents cancellation.
  await expect(bound).toBeVisible();
  await expect(editor).toHaveValue(definition);
  await expect(run).toBeEnabled();
  const submissions = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ),
      builtinCommandSequenceAction,
    );
  expect(await submissions()).toHaveLength(0);
  await run.click();
  await expect.poll(submissions).toMatchObject([
    {
      executionMode: "independent",
      target: { sessionId: "session", sessionEpoch: "1" },
      params: {
        definition,
        fileBindings: [{ input: "recorded_file_1", sourceRef }],
      },
    },
  ]);
});

test("masked sequence input keeps its binding until committed and requires a new run press", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 690 });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const definition = {
    version: 1,
    variables: { payload: null },
    steps: [{ kind: "send", hex: "$" + "{payload}" }],
  };
  await dialog
    .getByRole("textbox", { name: "Sequence definition (JSON)" })
    .fill(JSON.stringify(definition));
  const run = dialog.getByRole("button", { name: "Run sequence" });
  const field = dialog.getByLabel("payload", { exact: true });
  const choose = dialog.getByRole("button", {
    name: "Choose file for payload",
  });
  const picker = page.waitForEvent("filechooser");
  await choose.click();
  await (
    await picker
  ).setFiles({
    name: "input.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0xaa]),
  });
  const bound = dialog.getByText("Bound 1 B from a file.");
  await expect(bound).toBeVisible();
  await expect(field).toHaveValue("AA");
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id),
      builtinCommandSequenceAction,
    );
  let pickers = 0;
  page.on("filechooser", () => {
    pickers++;
  });
  await field.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose(" BB");
    await expect(field).toHaveValue("AA BB");
    await choose.scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("sequence-masked.png") });
    await expect(run).toBeDisabled();
    await expect(bound).toBeVisible();
    await confirmWhilePressed(page, choose, () => compose(""));
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("AA");
    await expect(bound).toBeVisible();
    expect(pickers).toBe(0);
    await compose(" DD");
    await confirmWhilePressed(page, run, () => commit(" CC"));
  });
  await expect(field).toHaveValue("AA CC");
  await expect(bound).toHaveCount(0);
  expect(await calls()).toHaveLength(0);
  await run.click();
  await expect.poll(calls).toHaveLength(1);
  expect((await calls())[0]?.params.definition).toBe(
    JSON.stringify({ ...definition, variables: { payload: "AA CC" } }),
  );
});

test("a failed binary replacement blocks old bytes until that input is repaired", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 412, height: 610 });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const definition = {
    version: 1,
    variables: { payload: null, tail: null },
    steps: [
      { kind: "send", hex: "$" + "{payload}" },
      { kind: "send", hex: "$" + "{tail}" },
    ],
  };
  await dialog.locator("input[type=file][accept]").setInputFiles({
    name: "two-inputs.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(definition)),
  });
  const run = dialog.getByRole("button", { name: "Run sequence" });
  const payload = dialog.getByLabel("payload", { exact: true });
  const tail = dialog.getByLabel("tail", { exact: true });
  async function choose(name: string, bytes: number[]) {
    const picker = page.waitForEvent("filechooser");
    await dialog
      .getByRole("button", { name: "Choose file for " + name })
      .click();
    await (
      await picker
    ).setFiles({
      name: "bytes.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(bytes),
    });
  }
  await tail.fill("BB");
  await choose("payload", [0xaa]);
  await expect(run).toBeEnabled();
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  await editor.press("Control+Home");
  await withComposition(page, async (compose) => {
    await compose("quxiao");
    await expect(run).toBeDisabled();
    await compose("");
  });
  await expect(payload).toHaveValue("AA");
  await expect(tail).toHaveValue("BB");
  await expect(run).toBeEnabled();
  await choose("payload", []);
  const issue = dialog.getByText(/1 and .* bytes/);
  await expect(issue).toBeVisible();
  await issue.scrollIntoViewIfNeeded();
  await dialog.screenshot({
    path: info.outputPath("sequence-replacement.png"),
  });
  await expect(run).toBeDisabled({ timeout: 1200 });
  await expect(payload).toHaveValue("AA");
  await expect(payload).toHaveAccessibleDescription(/1 and .* bytes/);
  await expect(dialog.getByText(/Bound .* B from a file/)).toHaveCount(0);
  await payload.press("End");
  await withComposition(page, async (compose) => {
    await compose(" BB");
    await expect(payload).toHaveAccessibleDescription(/1 and .* bytes/);
    await compose("");
  });
  await expect(payload).toHaveValue("AA");
  await expect(payload).toHaveAccessibleDescription(/1 and .* bytes/);
  await expect(run).toBeDisabled();
  await tail.fill("BC");
  await expect(run).toBeDisabled();
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read;
      throw new Error("fixture file read failed");
    };
  });
  await choose("tail", [0xcc]);
  await expect(tail).toHaveAttribute("aria-invalid", "true");
  await expect(payload).toHaveAttribute("aria-invalid", "true");
  await choose("payload", [0xdd]);
  await expect(payload).toHaveValue("DD");
  await expect(run).toBeDisabled();
  await expect(tail).toHaveValue("BC");
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id),
      builtinCommandSequenceAction,
    );
  expect(await calls()).toHaveLength(0);
  await tail.fill("EF");
  await expect(run).toBeEnabled();
  await run.click();
  await expect.poll(async () => (await calls()).length).toBe(1);
  expect((await calls())[0]?.params.definition).toBe(
    JSON.stringify({ ...definition, variables: { payload: "DD", tail: "EF" } }),
  );
});

test("closing a sequence drops a late binary input read and leaves its file reference unbound", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const referenced = {
    version: 1,
    variables: { fixture_bytes: null },
    steps: [{ kind: "send", hex: "$" + "{fixture_bytes}" }],
  };
  const referenceFile = {
    name: "reference.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(referenced)),
  };
  await dialog.locator("input[type=file][accept]").setInputFiles(referenceFile);
  const value = dialog.getByLabel("fixture_bytes", { exact: true });
  await expect(value).toHaveValue("");
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === "delayed-reference.bin") {
        document.documentElement.dataset.sequenceRead = "waiting";
        await new Promise<void>((resolve) => {
          document.addEventListener(
            "test-sequence-release-file",
            () => resolve(),
            { once: true },
          );
        });
        File.prototype.arrayBuffer = read;
        const bytes = await read.call(this);
        document.documentElement.dataset.sequenceRead = "released";
        return bytes;
      }
      return read.call(this);
    };
  });
  const choose = dialog.getByRole("button", {
    name: "Choose file for fixture_bytes",
  });
  const picked = page.waitForEvent("filechooser");
  await choose.click();
  await (
    await picked
  ).setFiles({
    name: "delayed-reference.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0, 255]),
  });
  await expect(page.locator("html")).toHaveAttribute(
    "data-sequence-read",
    "waiting",
  );
  await expect(
    dialog.getByRole("button", { name: "Run sequence" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Close view" }).click();
  await expect(dialog).toBeHidden();
  const reopened = await openSequence(page);
  await reopened
    .locator("input[type=file][accept]")
    .setInputFiles(referenceFile);
  await expect(
    reopened.getByLabel("fixture_bytes", { exact: true }),
  ).toHaveValue("");
  await page.evaluate(() =>
    document.dispatchEvent(new Event("test-sequence-release-file")),
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-sequence-read",
    "released",
  );
  await expect(
    reopened.getByLabel("fixture_bytes", { exact: true }),
  ).toHaveValue("");
  await expect(
    reopened.getByRole("button", { name: "Run sequence" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) => actionId === id,
        ),
      builtinCommandSequenceAction,
    ),
  ).toHaveLength(0);
});

test("command sequence uses Host authorization before admitting any send", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "denied" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await dialog.getByRole("button", { name: "Load example" }).click();
  await dialog.getByRole("button", { name: "Run sequence" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    /not authorized|permissions/i,
  );
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(0);
});

test("command sequence leaves an edited draft intact after an empty or invalid import", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const draft = '{"version":1,"steps":[{"kind":"send","hex":"A1"}]}';
  await editor.fill(draft);

  const empty = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Open JSON" }).click();
  await (await empty).setFiles([]);
  await expect(editor).toHaveValue(draft);

  const invalid = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Open JSON" }).click();
  await (
    await invalid
  ).setFiles({
    name: "future.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":999,"steps":[]}'),
  });
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("$.version");
  await expect(editor).toHaveValue(draft);
  await dialog.screenshot({
    path: info.outputPath("sequence-invalid-import.png"),
  });
  await expect(alert).toBeInViewport({ ratio: 1, timeout: 1200 });
  await expect(alert).toBeFocused();
  await expect(alert).toContainText("current definition is unchanged");
  await expect(
    dialog.getByRole("button", { name: "Open JSON" }),
  ).toHaveAccessibleDescription(/current definition is unchanged/);
  await editor.fill(draft.replace("A1", "A2"));
  await expect(alert).toHaveCount(0);
  await expect(dialog.getByText("Send A2", { exact: true })).toBeVisible();
  const save = dialog.getByRole("button", { name: "Save JSON" });
  await save.click();
  await expect(save).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedTextExports))
    .toEqual([
      { name: "command-sequence.json", content: draft.replace("A1", "A2") },
    ]);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id),
      builtinCommandSequenceAction,
    ),
  ).toHaveLength(0);
});

test("a transient status read failure leaves task observation and stopping available", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await page.evaluate(() => {
    window.workbenchFixture.automationObserveFailures = 1;
  });
  await dialog.getByRole("button", { name: "Load example" }).click();
  await dialog.getByRole("button", { name: "Run sequence" }).click();

  const stop = dialog.getByRole("button", { name: "Stop sequence" });
  const retry = dialog.getByRole("button", { name: "Check task again" });
  await expect(retry).toBeVisible();
  await expect(stop).toBeEnabled();
  const status = dialog.getByRole("status");
  const target = dialog.getByText(/Destination Virtual serial/);
  await expect(
    dialog.getByRole("button", { name: "Run sequence" }),
  ).toBeHidden();
  for (const button of [retry, stop]) {
    await expect(button).toHaveAccessibleDescription(
      /Destination Virtual serial · session generation 1 .*Task fixture-sequence/,
    );
    await expect(button).toBeInViewport({ ratio: 1 });
  }
  const left = (await retry.boundingBox())!;
  const right = (await stop.boundingBox())!;
  expect(left.y).toBeCloseTo(right.y, 0);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  await dialog.screenshot({ path: info.outputPath("sequence-unobserved.png") });
  await expect(status).toContainText("Task status is unconfirmed.");
  await expect(status).not.toContainText("Command sequence is running.");
  await expect(status).not.toContainText("Completed steps");
  await expect(status).toBeFocused({ timeout: 1000 });
  await expect(target).toBeInViewport({ ratio: 1, timeout: 1000 });
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  await page.keyboard.down("Enter");
  await expect(retry).toBeHidden();
  await expect(status).toContainText("Completed steps 1");
  await expect(status).toBeFocused({ timeout: 1000 });
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "operation.cancel",
      ),
    ),
  ).toHaveLength(0);
  await stop.press("Enter");
  await expect(status).toContainText("Waiting for Host to stop");
  await expect(stop).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("sequence-stopping.png") });
  await expect(status).toBeFocused({ timeout: 1000 });
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for Host to stop the task",
  );
  await waitForAutomationCancellation(page, "fixture-sequence");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  const calls = await page.evaluate(
    (actionId) =>
      window.workbenchFixture.invocations
        .filter(
          (call) =>
            call.actionId === actionId || call.actionId === "operation.cancel",
        )
        .map((call) => [call.actionId, call.target.id]),
    builtinCommandSequenceAction,
  );
  expect(calls).toEqual([
    [builtinCommandSequenceAction, "session"],
    ["operation.cancel", "fixture-sequence"],
  ]);
});

test("sequence rejects a long paste without turning its valid prefix into a runnable plan", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const panel = await openSequence(page);
  const editor = panel.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const run = panel.getByRole("button", { name: "Run sequence", exact: true });
  const valid = JSON.stringify({
    version: 1,
    steps: [{ kind: "send", hex: "01" }],
  });
  const pasted = valid.padEnd(commandSequenceMaxBytes) + "02";
  await editor.focus();
  await page.keyboard.insertText(pasted);
  await page.screenshot({ path: info.outputPath("sequence-too-long.png") });
  await expect(editor).toHaveValue(pasted);
  await expect(
    panel.getByText("Fix the definition errors to preview the steps."),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(editor).toHaveAccessibleDescription(/32 KiB/);
  await editor.fill("串".repeat(Math.ceil(commandSequenceMaxBytes / 3)));
  await expect(editor).toHaveAccessibleDescription(/32 KiB/);
  await expect(run).toBeDisabled();
  await editor.fill(valid);
  await expect(run).toBeEnabled();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(0);
});

for (const input of ["pointer", "Space", "edit"] as const) {
  test(`command sequence start press expires after a gate or draft change (${input})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 410, height: 540 });
    await seedWorkbenchFixture(page, {
      watchSessionChanges: true,
      automation: { action, state: "ready" },
    });
    await selectSerial(page);
    const dialog = await openSequence(page);
    await dialog.getByRole("button", { name: "Load example" }).click();
    const editor = dialog.getByRole("textbox", {
      name: "Sequence definition (JSON)",
    });
    const initial = await editor.inputValue();
    const draft = input === "edit" ? initial.replace('"41"', '"44"') : initial;
    const run = dialog.getByRole("button", { name: "Run sequence" });
    const calls = () =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.invocations.filter(
            (call) => call.actionId === id,
          ),
        builtinCommandSequenceAction,
      );
    if (input === "edit") await releaseAfterEdit(page, run, editor, draft);
    else await releaseAfterGateChange(page, run, input);
    await dialog.screenshot({
      path: info.outputPath(`sequence-${input}-released.png`),
    });
    expect(await calls()).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await expect(editor).toHaveValue(draft);
    const destination = dialog.locator('[id$="-destination"]');
    await expect(input === "edit" ? editor : destination).toBeFocused();
    await expect(destination.getByRole("status")).toHaveText(
      en["repeatSend.changed"],
    );
    await expect(run).toHaveAccessibleDescription(
      /Destination Virtual serial · session generation 1/,
    );

    await run.press("Enter");
    await expect(dialog.getByRole("status")).toContainText(
      "Command sequence completed.",
    );
    await expect(destination.getByRole("status")).toHaveCount(0);
    const submitted = await calls();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      target: { sessionId: "session", sessionEpoch: "1" },
      params: { definition: draft },
    });
  });
}

test("sequence retains its draft when a gate changes and allows stopping after read-only", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 540 });
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
    automation: { action, state: "held", delayAutomationCheck: 1 },
  });
  await selectSerial(page, "Virtual serial · device");
  const dialog = await openSequence(page);
  await dialog.getByRole("button", { name: "Load example" }).click();
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const draft = await editor.inputValue();
  const run = dialog.getByRole("button", { name: "Run sequence" });
  const submitted = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    );
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });

  const destination = dialog.getByText(
    "Destination Virtual serial · device · session generation 1",
    { exact: true },
  );
  await expect(destination).toBeInViewport({ ratio: 1, timeout: 2000 });
  await expect(run).toBeDisabled();
  await expect(
    dialog.getByText("Connection parameters need confirmation"),
  ).toBeVisible();
  await expect(run).toHaveAccessibleDescription(
    /Virtual serial · device.*Connection parameters need confirmation/,
  );
  await dialog.screenshot({ path: info.outputPath("sequence-restricted.png") });
  await publishSessionChange(page, 3);
  await expect(run).toHaveAccessibleDescription(
    "Destination Virtual serial · device · session generation 1",
  );
  await run.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await publishSessionChange(page, 4, { txGate: "control_unknown" });
  await expect(
    dialog.getByText("Outcome unknown. Sending paused."),
  ).toBeVisible();
  await publishSessionChange(page, 5);
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect(run).toBeEnabled();
  await expect(editor).toHaveValue(draft);
  expect(await submitted()).toBe(0);
  await run.click();
  await expect(dialog.getByRole("status")).toContainText("Completed steps 1");
  await publishSessionChange(page, 6, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  await expect(destination).toBeInViewport({ ratio: 1 });
  const stop = dialog.getByRole("button", { name: "Stop sequence" });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("sequence-running.png") });
  await stop.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for Host to stop",
  );
  await waitForAutomationCancellation(page, "fixture-sequence");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  await expect(run).toBeDisabled();
  expect(await submitted()).toBe(1);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.find((call) => call.actionId === id)
          ?.target,
      builtinCommandSequenceAction,
    ),
  ).toMatchObject({ sessionId: "session", sessionEpoch: "1" });
});

test("sequence abandons pending approval before asking about unsaved edits", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "held", delayAutomationCheck: 1 },
  });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await dialog.getByRole("button", { name: "Load example" }).click();
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const draft = await editor.inputValue();
  const run = dialog.getByRole("button", { name: "Run sequence" });
  await run.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Unfinished work" }),
  ).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(false);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toHaveValue(draft);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(0);
  await expect(run).toBeEnabled();
});

test("protocol ownership acquired during sequence approval blocks dispatch until explicit retry", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayAutomationCheck: 1 },
  });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await dialog.getByRole("button", { name: "Load example" }).click();
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const definition = await editor.inputValue();
  const run = dialog.getByRole("button", { name: "Run sequence" });
  const submitted = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    );
  await run.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = "active";
    window.workbenchFixture.releaseAutomationCheck();
  });
  await expect(dialog.getByRole("status")).toContainText(
    /file protocol took exclusive control/,
  );
  await expect(editor).toHaveValue(definition);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = undefined;
  });
  expect(await submitted()).toBe(0);
  await run.click();
  await expect.poll(submitted).toBe(1);
});

test("a cursor for another Raw scope cannot start a sequence", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorScope = "raw:other:1";
  });
  await dialog.getByRole("button", { name: "Load example" }).click();
  await dialog.getByRole("button", { name: "Run sequence" }).click();
  await expect(dialog.getByRole("status")).not.toBeEmpty();
  await expect(
    dialog.getByRole("button", { name: "Run sequence" }),
  ).toBeEnabled();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(0);
});

test("line input records one CRLF and replays exact bytes independently of RX width", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    automation: { action, state: "ready" },
    manualSendReceipts: true,
  });
  await selectSerial(page);
  const send = page.getByRole("region", { name: "Send", exact: true });
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft" });
  const recorder = send.getByRole("button", { name: "Record manual sends" });
  const hex = receive.getByRole("radio", { name: "HEX", exact: true });
  await hex.click();
  const options = receive.getByRole("button", { name: "Display options" });
  await options.click();
  const width = page.getByRole("combobox", { name: "HEX bytes per line" });
  await width.click();
  await page.getByRole("option", { name: "8", exact: true }).click();
  await width.press("Escape");
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (sample?.kind !== "source") throw Error("Missing RX sample");
  const events: unknown[] = [
    {
      kind: "source",
      event: {
        ...sample.event,
        payload: { bytesBase64: "QUJDREVGR0hJ", byteStart: "0", byteEnd: "9" },
      },
    },
  ];
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    events,
  );
  const rx = receive.locator("[data-direction=rx] [data-hex-source]");
  const rows = "41 42 43 44 45 46 47 48\n49";
  await expect(rx).toHaveText(rows, { useInnerText: true });
  const line = send.getByRole("radio", { name: "Line", exact: true });
  await line.click();
  const ending = send.getByRole("combobox", { name: "Line ending" });
  await ending.click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  await draft.fill("XPING");
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Character remapping", exact: true })
    .click();
  const mapping = page.getByRole("dialog", { name: "Character remapping" });
  await mapping.getByRole("radio", { name: "Send preview" }).click();
  await mapping.getByRole("button", { name: "Add replacement" }).click();
  await mapping.getByRole("textbox", { name: "Source character" }).fill("X");
  await mapping.getByRole("textbox", { name: "Replacement text" }).clear();
  await mapping.getByRole("button", { name: "Apply to send" }).click();
  await expect(mapping.getByRole("status")).toHaveText("Send mapping active");
  await page.keyboard.press("Escape");
  await expect(mapping).toBeHidden();
  await recorder.click();
  await page
    .getByRole("button", { name: "Start recording", exact: true })
    .click();
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  for (const invalid of ["A\nB", "", "X"]) {
    await draft.fill(invalid);
    await expect(
      send.getByRole("button", { name: "Send", exact: true }),
    ).toBeDisabled();
    await draft.press("Enter");
    await expect(draft).toHaveValue(invalid);
  }
  await draft.fill("XPING");
  await draft.press("Shift+Enter");
  await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await draft.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await expect(draft).toHaveValue("XPING");
  expect(await writes()).toEqual([]);
  await draft.press("Enter");
  await expect.poll(writes).toEqual(["UElORw0K"]);
  await recorder.click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await page
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Review in command sequence" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  const definition = await dialog
    .getByRole("textbox", { name: "Sequence definition (JSON)" })
    .inputValue();
  expect(JSON.parse(definition)).toMatchObject({
    version: 1,
    steps: [{ kind: "send", hex: "50 49 4E 47 0D 0A", writeWaitMs: 1001 }],
  });
  const runs = () =>
    page.evaluate(
      (actionId) =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId === actionId)
          .map((call) => call.params.definition),
      builtinCommandSequenceAction,
    );
  expect(await runs()).toEqual([]);
  await dialog.getByRole("button", { name: "Run sequence" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Command sequence completed.",
  );
  expect(await runs()).toEqual([definition]);
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name: "Unfinished work" })
    .getByRole("button", { name: "Discard and continue" })
    .click();
  await expect(dialog).toBeHidden();
  await expect(line).toBeChecked();
  await expect(ending).toHaveText("CRLF");
  await expect(hex).toBeChecked();
  await expect.poll(() => rx.allTextContents()).toEqual([rows]);
  expect(await writes()).toEqual(["UElORw0K"]);
});

test("records composer bytes and confirmed receive selections, then replays only when asked", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    manualSendReceipts: true,
  });
  await selectSerial(page);
  const composer = page.getByRole("region", { name: "Send", exact: true });
  const recorder = composer.getByRole("button", {
    name: "Record manual sends",
    exact: true,
  });
  const draft = composer.getByRole("textbox", { name: "Send draft" });
  const send = composer.getByRole("button", { name: "Send", exact: true });
  await recorder.click();
  await page
    .getByRole("button", { name: "Start recording", exact: true })
    .click();
  await draft.fill("A");
  await send.click();
  await recorder.click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await recorder.press("Escape");
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    workbenchStreamItems().filter(
      (item) => item.kind === "source" && item.event.kind === "rx",
    ) as unknown[],
  );
  const hex = log.locator("[data-direction=rx] [data-hex-source]");
  await expect(hex).toHaveText("4F 4B 0D 0A");
  const preview = page.getByRole("dialog", { name: "Preview send selection" });
  async function previewSelection() {
    await hex.evaluate((element) => {
      const text = element.firstChild;
      if (!text) throw new Error("Missing RX bytes");
      document.getSelection()?.setBaseAndExtent(text, 0, text, 5);
    });
    await log.press("Shift+F10");
    await page
      .getByRole("menuitem", { name: "Preview send selection" })
      .click();
    await expect(preview.locator("pre")).toHaveText("4F 4B");
  }
  await previewSelection();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    "QQ==",
  ]);
  await previewSelection();
  await preview.getByRole("button", { name: "Confirm send" }).click();
  await expect(preview.getByRole("status")).toContainText("manual-tx-2");
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(draft).toHaveValue("A");
  const writeWaitMs = await page.evaluate(() =>
    Number(
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId === "session.tx")
        .at(-1)?.params.writeWaitMs,
    ),
  );
  await recorder.click();
  await page
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await expect(page.getByText("Confirmed sends: 2.")).toBeVisible();
  await page
    .getByRole("button", { name: "Review in command sequence" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  await expect(editor).toBeVisible();
  await expect(dialog.getByText("Send 41", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Send 4F 4B", { exact: true })).toBeVisible();
  const definition = await editor.inputValue();
  expect(JSON.parse(definition)).toMatchObject({
    version: 1,
    steps: [
      { kind: "send", hex: "41", writeWaitMs: 1001 },
      { kind: "delay", milliseconds: expect.any(Number) },
      { kind: "send", hex: "4F 4B", writeWaitMs },
    ],
  });
  expect(
    await page.evaluate(
      (actionId) => ({
        sent: window.workbenchFixture.sentBytes,
        automation: window.workbenchFixture.invocations.filter(
          (call) => call.actionId === actionId,
        ).length,
        saves: window.workbenchFixture.savedTextExports.length,
      }),
      builtinCommandSequenceAction,
    ),
  ).toEqual({ sent: ["QQ==", "T0s="], automation: 0, saves: 0 });
  await dialog.getByRole("button", { name: "Run sequence" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Command sequence completed.",
  );
  expect(
    await page.evaluate(
      (actionId) =>
        window.workbenchFixture.invocations.find(
          (call) => call.actionId === actionId,
        )?.params,
      builtinCommandSequenceAction,
    ),
  ).toMatchObject({ definition });
});

test("records a confirmed resend from history and keeps previews silent", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    manualSendReceipts: true,
    sendHistory: true,
  });
  await selectSerial(page);
  const recorder = page
    .getByRole("region", { name: "Send", exact: true })
    .getByRole("button", { name: "Record manual sends" });
  await recorder.click();
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(recorder).toBeFocused();

  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Send history", exact: true })
    .click();
  const history = page.getByRole("dialog", {
    name: "Send history",
    exact: true,
  });
  await history
    .getByRole("checkbox", { name: /Virtual serial.*ui-send/ })
    .check();
  await history.getByRole("button", { name: "Preview selected bytes" }).click();
  await expect(history.getByText("53 54 41 54 55 53 3F")).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await history
    .getByRole("button", { name: "Resend in preview order" })
    .click();
  await expect(history.getByRole("status")).toContainText(
    "All 1 writes confirmed.",
  );
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();

  await recorder.click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await page
    .getByRole("button", { name: "Review in command sequence" })
    .click();
  const sequence = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  const editor = sequence.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  expect(JSON.parse(await editor.inputValue())).toEqual({
    version: 1,
    steps: [{ kind: "send", hex: "53 54 41 54 55 53 3F", writeWaitMs: 1001 }],
  });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    "U1RBVFVTPw==",
  ]);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.some(
          (call) => call.actionId === id,
        ),
      builtinCommandSequenceAction,
    ),
  ).toBe(false);
});

test("records a completed file range after closing the transfer tool", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    transferSource: {
      reference: {
        hostId: "workbench-gui-host",
        kind: "file",
        id: "local-file-1",
        revision: "1",
      },
      name: "fixture.bin",
      length: "770",
      mime: "application/octet-stream",
    },
  });
  await selectSerial(page);
  const recorder = page.getByRole("button", {
    name: "Record manual sends",
    exact: true,
  });
  await recorder.click();
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(recorder).toBeFocused();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "File transfer", exact: true })
    .click();
  const transfer = page.getByRole("dialog", {
    name: "File transfer",
    exact: true,
  });
  await transfer.getByRole("button", { name: "Select source file" }).click();
  await transfer.getByRole("tab", { name: "Advanced", exact: true }).click();
  await transfer.getByLabel("Byte offset", { exact: true }).fill("1");
  await transfer.getByLabel("Length (bytes)", { exact: true }).fill("768");
  await transfer.getByLabel("Chunk size (bytes)", { exact: true }).fill("256");
  const send = transfer.getByRole("button", { name: "Send file", exact: true });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "transfer.file",
      ),
    ),
  ).toEqual([]);
  await send.click();
  await expect(
    transfer.getByRole("progressbar", { name: "Transfer progress" }),
  ).toHaveAttribute("aria-valuetext", "0 B / 768 B");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.invocations.find(
            (call) => call.actionId === "transfer.file",
          )?.expectedRevision,
      ),
    )
    .toBe("1");
  await page.keyboard.press("Escape");
  const unfinished = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Unfinished work" }),
  });
  await unfinished
    .getByRole("button", { name: "Discard and continue" })
    .click();
  await expect(transfer).toBeHidden();

  await recorder.click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  const review = page.getByRole("button", {
    name: "Review in command sequence",
  });
  await expect(review).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.setTransferProgress(
          "768",
          "0",
          "succeeded",
          "768",
        ),
      ),
    )
    .toBeGreaterThan(0);
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await review.click();
  const sequence = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  const definition = await sequence
    .getByRole("textbox", { name: "Sequence definition (JSON)" })
    .inputValue();
  expect(JSON.parse(definition)).toMatchObject({
    version: 2,
    steps: [
      {
        kind: "file",
        input: "recorded_file_1",
        offset: "1",
        length: "768",
        chunkBytes: "256",
      },
    ],
  });
  expect(definition).not.toContain("local-file-1");
  expect(definition).not.toContain("fixture.bin");
  await expect(
    sequence.getByRole("button", { name: "Run sequence" }),
  ).toBeDisabled();
});

test("a stale session revision cannot add a write to the previous recording", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready" },
    manualSendReceipts: true,
  });
  await selectSerial(page);
  const composer = page.getByRole("region", { name: "Send", exact: true });
  const recorder = composer.getByRole("button", {
    name: "Record manual sends",
    exact: true,
  });
  const draft = composer.getByRole("textbox", { name: "Send draft" });
  const send = composer.getByRole("button", { name: "Send", exact: true });
  await recorder.click();
  await page
    .getByRole("button", { name: "Start recording", exact: true })
    .click();
  await draft.fill("A");
  await send.click();
  await recorder.click();
  await expect(page.getByText("Confirmed sends: 1.")).toBeVisible();
  await recorder.press("Escape");

  await page.evaluate(() => {
    window.workbenchFixture.manualSendRevision = "2";
  });
  await draft.fill("B");
  await send.click();
  await recorder.click();
  await expect(
    page.getByText(/A write lacks a complete receipt/),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Review in command sequence" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Command sequence",
    exact: true,
  });
  await expect(dialog.getByText("Send 41", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Send 42", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    "QQ==",
  ]);
});

test("command sequence previews safe retry frames and shows both Host receipts", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", sequenceRetry: true },
  });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const editor = dialog.getByRole("textbox", {
    name: "Sequence definition (JSON)",
  });
  const run = dialog.getByRole("button", { name: "Run sequence" });
  const definition = (expectHex: string) =>
    JSON.stringify({
      version: 1,
      steps: [
        {
          kind: "send",
          hex: "53",
          expect: {
            hex: "A4",
            timeoutMs: 100,
            retry: [{ hex: "54", expectHex }],
          },
        },
      ],
    });
  await editor.fill(definition("A4"));
  await expect(
    dialog.getByText(
      "Check the definition at $.steps[0].expect.retry[0].expectHex.",
    ),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  await editor.fill(definition("A5"));
  await expect(
    dialog.getByText("Retry after confirmed write and response timeout"),
  ).toBeVisible();
  await expect(
    dialog.getByText("Send 54 · Expect A5", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinCommandSequenceAction,
    ),
  ).toBe(0);
  await run.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Command sequence completed.",
  );
  await dialog.getByText("Write receipts", { exact: true }).click();
  await expect(
    dialog.getByText("sequence-tx-1", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("$.steps[0].expect.retry[0]", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("sequence-tx-2", { exact: true }),
  ).toBeVisible();
  const receipts = dialog
    .locator("details")
    .filter({ hasText: "Write receipts" });
  await expect(receipts.getByRole("listitem").first()).toContainText(
    "Expect within 100 ms A4",
  );
  await expect(receipts.getByRole("listitem").last()).toContainText(
    "Expect within 100 ms A5",
  );
  await editor.fill(definition("B6"));
  await expect(
    dialog.getByText("Send 54 · Expect B6", { exact: true }),
  ).toBeVisible();
  await expect(receipts).toContainText("Expect within 100 ms A5");
  await expect(receipts).not.toContainText("B6");
  await expect(
    dialog.getByText("RX bytes [0, 1)", { exact: true }),
  ).toBeVisible();
});

test("an unconfirmed write stops the assertion sequence without claiming a timeout or retry", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", sequenceWriteUnconfirmed: true },
  });
  await selectSerial(page);
  const dialog = await openSequence(page);
  await dialog
    .getByRole("textbox", { name: "Sequence definition (JSON)" })
    .fill(
      JSON.stringify({
        version: 1,
        steps: [
          {
            kind: "send",
            hex: "53",
            expect: {
              hex: "A4",
              timeoutMs: 100,
              retry: [{ hex: "54", expectHex: "A5" }],
            },
          },
        ],
      }),
    );
  await dialog.getByRole("button", { name: "Run sequence" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Host could not confirm a complete write.",
  );
  await expect(dialog.getByRole("status")).toContainText(
    "stopped without retrying this write",
  );
  await dialog.getByText("Write receipts", { exact: true }).click();
  const receipts = dialog
    .locator("details")
    .filter({ hasText: "Write receipts" });
  await expect(receipts.getByRole("listitem")).toHaveCount(1);
  await expect(receipts).toContainText("Expect within 100 ms A4");
  await expect(receipts).not.toContainText("A5");
});

test("an unbound send can preview retries before its actual bytes are validated", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", sequenceRetry: true },
  });
  await selectSerial(page);
  const dialog = await openSequence(page);
  const run = dialog.getByRole("button", { name: "Run sequence" });
  const definition = {
    version: 1,
    variables: { payload: null, zero: " 00 " },
    steps: [
      {
        kind: "send",
        hex: "$" + "{payload}",
        expect: {
          hex: "A4",
          timeoutMs: 100,
          retry: [
            { hex: "$" + "{zero}", expectHex: "A5" },
            { hex: "01", expectHex: "A6" },
            { hex: "02", expectHex: "A7" },
          ],
        },
      },
    ],
  };
  await dialog.locator("input[type=file][accept]").setInputFiles({
    name: "referenced-retry.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(definition)),
  });
  await expect(
    dialog.getByText("Send input payload", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Send 00 · Expect A5", { exact: true }),
  ).toBeVisible();
  await expect(run).toBeDisabled();

  const file = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Choose file for payload" }).click();
  await (
    await file
  ).setFiles({
    name: "conflicting-retry.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0]),
  });
  await expect(
    dialog.getByText(
      "Check HEX and sequence limits at $.steps[0].expect.retry[0].hex.",
    ),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) => actionId === id,
        ),
      builtinCommandSequenceAction,
    );
  expect(await calls()).toHaveLength(0);

  await rejectLongHex(dialog.getByLabel("payload", { exact: true }), run);
  expect(await calls()).toHaveLength(0);
  await dialog.getByLabel("payload", { exact: true }).fill("FF");
  await expect(run).toBeEnabled();
  await expect(
    dialog.getByText("Send input payload", { exact: true }),
  ).toBeVisible();
  await run.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Command sequence completed.",
  );
  const dispatched = await calls();
  expect(dispatched).toHaveLength(1);
  expect(dispatched[0]?.params.definition).toBe(
    JSON.stringify({
      ...definition,
      variables: { zero: " 00 ", payload: "FF" },
    }),
  );
});
