import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation } from "@serial-workbench/contracts";
import { LOCALES } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostContextValue } from "@/providers/host-context";
import { CommandSequenceTool } from "./command-sequence-tool";
import { builtinCommandSequenceAction } from "./sequence-workbench-model";
import { operation, session } from "./test-fixtures";

afterEach(cleanup);
const t = createTranslator(LOCALES.en.messages);
const target = {
  ...operation().target,
  sessionId: "session",
  sessionEpoch: "1",
};
const accepted: Operation = {
  ...operation("sequence"),
  target,
  executionMode: "independent",
  actionId: builtinCommandSequenceAction,
  state: "running",
};
const fileStep = {
  kind: "file",
  input: "payload",
  offset: "0",
  length: "2",
  chunkBytes: "2",
  bytesPerSecond: "1048576",
  interChunkMs: "0",
  writeWaitMs: "2000",
};

function setup(credential = false) {
  const definition = JSON.stringify(
    credential
      ? {
          version: 3,
          steps: [{ kind: "credential", input: "login", writeWaitMs: 500 }],
        }
      : { version: 2, steps: [fileStep] },
  );
  const send =
    vi.fn<NonNullable<HostContextValue["browserSequence"]>["send"]>();
  const recover =
    vi.fn<NonNullable<HostContextValue["browserSequence"]>["recover"]>();
  const hasPending = vi.fn(() => false);
  const run = vi.fn(async () => accepted);
  const invoke = vi.fn<HostContextValue["invoke"]>();
  const readCursor = vi.fn(async () => "1");
  const cancel = vi.fn(async (_operation: Operation) => {});
  const access = {
    session: session(),
    target,
    port: "Virtual",
    readCursor,
    verify: vi.fn(async () => {}),
    invoke,
    readFile: vi.fn<HostContextValue["readFile"]>(),
    waitForOperation: vi.fn(() => new Promise<Operation>(() => {})),
    cancel,
    browserSequence: credential ? undefined : { send, recover, hasPending },
    credentials: credential
      ? {
          sessionRevision: "1",
          configurationRevision: "1",
          run,
          pending: () => undefined,
          lookup: vi.fn(),
        }
      : undefined,
  };
  function panel(readOnly: boolean, operations: Operation[] = []) {
    return (
      <I18nContext.Provider value={{ t, language: "en" }}>
        <CommandSequenceTool
          access={{ ...access, session: { ...session(), readOnly } }}
          actionId={builtinCommandSequenceAction}
          operations={operations}
          beforeReplace={async () => true}
          draft={{ definition, saved: definition }}
          onDraftChange={() => {}}
        />
      </I18nContext.Provider>
    );
  }
  const view = render(panel(false));
  function bind() {
    fireEvent.click(
      screen.getByRole("button", { name: "Bind file for payload" }),
    );
    const input = Array.from(
      view.container.querySelectorAll<HTMLInputElement>('input[type="file"]'),
    ).find((input) => !input.accept);
    if (!input) throw new Error("No file picker");
    fireEvent.change(input, {
      target: { files: [new File(["AB"], "payload.bin")] },
    });
  }
  return {
    update: (readOnly: boolean, operations?: Operation[]) =>
      view.rerender(panel(readOnly, operations)),
    bind,
    send,
    recover,
    hasPending,
    run,
    invoke,
    readCursor,
    waitForOperation: access.waitForOperation,
    cancel,
  };
}
const button = (name: string) => screen.getByRole("button", { name });

it.each([false, true])(
  "only abandons the upload until Host submission (handed off %s)",
  async (submitted) => {
    const ui = setup();
    ui.bind();
    let resolve!: (value: Operation | null) => void;
    ui.send.mockImplementation((_target, _draft, report) => {
      report({ kind: "upload", received: 0, total: 2 });
      if (submitted) report({ kind: "submitting" });
      return new Promise((done) => {
        resolve = done;
      });
    });
    fireEvent.click(button("Run sequence"));
    expect(ui.send).toHaveBeenCalledTimes(1);
    ui.update(true);
    expect(ui.send.mock.calls[0]![3].aborted).toBe(!submitted);
    await act(async () => resolve(submitted ? accepted : null));
    if (submitted) {
      fireEvent.click(button("Stop sequence"));
      expect(ui.cancel.mock.calls[0]?.[0]).toEqual(accepted);
    } else {
      expect(screen.getByText("Bound to payload.bin")).toBeVisible();
      expect(screen.getByText(t("repeatSend.changed"))).toBeVisible();
      ui.update(false);
      expect(button("Run sequence")).toBeEnabled();
    }
    expect(ui.invoke).not.toHaveBeenCalled();
    expect(ui.send).toHaveBeenCalledTimes(1);
  },
);

it.each([true, false])(
  "a late stop reply cannot reopen or overwrite an observed terminal state (success %s)",
  async (success) => {
    const ui = setup();
    ui.bind();
    ui.send.mockResolvedValue(accepted);
    ui.waitForOperation
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce({ operationState: "cancelled" });
    let finishStop!: () => void;
    ui.cancel.mockReturnValue(
      new Promise<void>((resolve, reject) => {
        finishStop = () =>
          success ? resolve() : reject(new Error("late stop failure"));
      }),
    );
    fireEvent.click(button("Run sequence"));
    const retry = await screen.findByRole("button", {
      name: "Check task again",
    });
    fireEvent.click(button("Stop sequence"));
    fireEvent.click(retry);
    await screen.findByText("Host confirmed that the task stopped.");
    await act(async () => finishStop());
    expect(ui.waitForOperation).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Host confirmed that the task stopped.",
    );
    expect(ui.send).toHaveBeenCalledTimes(1);
  },
);

it("allows receipt-only recovery in read-only mode without another browser submission", async () => {
  const ui = setup();
  ui.hasPending.mockReturnValue(true);
  ui.recover.mockResolvedValue(accepted);
  ui.update(true);
  fireEvent.click(button("Check previous run receipt"));
  await screen.findByRole("button", { name: "Stop sequence" });
  expect(ui.recover).toHaveBeenCalledTimes(1);
  expect(ui.send).not.toHaveBeenCalled();
  expect(ui.invoke).not.toHaveBeenCalled();
});

it("reveals the stop control if a running sequence arrives during credential review", async () => {
  const ui = setup(true);
  fireEvent.change(
    screen.getByRole("textbox", { name: "Local credential name for login" }),
    { target: { value: "original" } },
  );
  fireEvent.click(button("Review credential run…"));
  await screen.findByRole("dialog");
  ui.update(false, [accepted]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(button("Stop sequence")).toBeEnabled();
  await waitFor(() => expect(screen.getByRole("status")).toHaveFocus());
  expect(ui.run).not.toHaveBeenCalled();
  fireEvent.click(button("Stop sequence"));
  expect(ui.cancel).toHaveBeenCalledWith(accepted, expect.any(AbortSignal));
});
it("expires a confirmed credential intent while the stream cursor is pending", async () => {
  const ui = setup(true);
  let release!: (value: string) => void;
  ui.readCursor.mockImplementation(
    () =>
      new Promise<string>((done) => {
        release = done;
      }),
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Local credential name for login" }),
    { target: { value: "example" } },
  );
  fireEvent.click(button("Review credential run…"));
  fireEvent.click(button("Confirm credential sequence"));
  expect(ui.readCursor).toHaveBeenCalledTimes(1);
  ui.update(true);
  ui.update(false);
  await act(async () => release("42"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(ui.run).not.toHaveBeenCalled();
  expect(ui.invoke).not.toHaveBeenCalled();
  expect(button("Review credential run…")).toBeEnabled();
  expect(screen.getByText(t("repeatSend.changed"))).toBeVisible();
});
