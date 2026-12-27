import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation } from "@serial-workbench/contracts";
import { LOCALES } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostContextValue } from "@/providers/host-context";
import { builtinRepeatSendAction } from "./repeat-send-model";
import { RepeatSendTool } from "./repeat-send-tool";
import { operation, session } from "./test-fixtures";

afterEach(cleanup);
const t = createTranslator(LOCALES.en.messages);
const target = {
  ...operation().target,
  sessionId: "session",
  sessionEpoch: "1",
};
const admitted: Operation = {
  ...operation("repeat"),
  target,
  actionId: builtinRepeatSendAction,
  executionMode: "independent",
  state: "running",
};
const cancelled: Operation = { ...admitted, state: "cancelled" };
function setup(restore = true) {
  const waitForOperation = vi.fn(() => new Promise<Operation>(() => {}));
  let stop!: (success: boolean) => void;
  const cancel = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        stop = (success) =>
          success ? resolve() : reject(new Error("late stop failure"));
      }),
  );
  const invoke = vi.fn<HostContextValue["invoke"]>();
  const pending = { operation: admitted, remember: vi.fn(), forget: vi.fn() };
  const access = {
    session: session(),
    target,
    port: "Virtual",
    startEventSeq: "1",
    requireAllowed: vi.fn(async () => {}),
    verify: vi.fn(async () => {}),
    invoke,
    waitForOperation,
    readFile: vi.fn<HostContextValue["readFile"]>(),
    cancel,
  };
  function panel(operations: Operation[], startEventSeq = "1") {
    return (
      <I18nContext.Provider value={{ t, language: "en" }}>
        <RepeatSendTool
          access={{ ...access, startEventSeq }}
          actionId={builtinRepeatSendAction}
          operations={operations}
          pending={restore ? pending : undefined}
        />
      </I18nContext.Provider>
    );
  }
  const view = render(panel(restore ? [admitted] : []));
  return {
    cancel,
    invoke,
    waitForOperation,
    pending,
    stop: (success: boolean) => act(async () => stop(success)),
    replyAfterTerminal: () =>
      pending.forget.mockImplementationOnce(() =>
        queueMicrotask(() => stop(true)),
      ),
    update: (op: Operation) => view.rerender(panel([op])),
    receive: (cursor: string) => view.rerender(panel([], cursor)),
  };
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

it("keeps the press across ordinary receive traffic and submits with the new cursor", async () => {
  const ui = setup(false);
  ui.invoke.mockResolvedValue(admitted);
  const field = screen.getByRole("textbox", { name: "Bytes to send (HEX)" });
  fireEvent.change(field, { target: { value: "01 FF" } });
  const start = () =>
    screen.getByRole("button", { name: "Start scheduled send" });
  const held = start();
  fireEvent.pointerDown(held, { button: 0, isPrimary: true });
  ui.receive("27");
  expect(start()).toBe(held);
  expect(screen.queryByText(t("repeatSend.changed"))).toBeNull();
  expect(ui.invoke).not.toHaveBeenCalled();
  fireEvent.pointerUp(held, { button: 0, isPrimary: true });
  fireEvent.click(held);
  await screen.findByRole("button", { name: "Stop scheduled send" });
  expect(ui.invoke).toHaveBeenCalledTimes(1);
  expect(ui.invoke.mock.calls[0]?.[0].params).toMatchObject({
    startEventSeq: "27",
    sendBase64: "Af8=",
  });
});
it.each([true, false])(
  "rechecks a restored task during stop and ignores a late stop response (success %s)",
  async (success) => {
    const ui = setup();
    ui.waitForOperation.mockResolvedValueOnce(cancelled);
    click("Stop scheduled send");
    click("Check task again");
    expect(ui.waitForOperation).toHaveBeenCalledTimes(1);
    await screen.findByText(t("repeatSend.cancelled"));
    await ui.stop(success);
    expect(ui.pending.forget).toHaveBeenCalledWith(admitted.operationId);
    expect(ui.waitForOperation).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      t("repeatSend.cancelled"),
    );
    expect(screen.getByRole("status")).not.toHaveTextContent(
      t("repeatSend.running"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(ui.invoke).not.toHaveBeenCalled();
  },
);

it("keeps one observer when the stop receipt arrives during a recheck", async () => {
  const ui = setup();
  click("Stop scheduled send");
  click("Check task again");
  expect(ui.waitForOperation).toHaveBeenCalledTimes(1);
  await ui.stop(true);
  expect(ui.waitForOperation).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent(
    t("repeatSend.cancelling"),
  );
  expect(ui.pending.forget).not.toHaveBeenCalled();
});

it("keeps the task after a failed observation following stop", async () => {
  const ui = setup();
  ui.waitForOperation
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(cancelled);
  click("Stop scheduled send");
  await ui.stop(true);
  expect(screen.getByRole("status")).toHaveTextContent(
    t("repeatSend.unobserved"),
  );
  expect(ui.pending.forget).not.toHaveBeenCalled();
  click("Check task again");
  await screen.findByText(t("repeatSend.cancelled"));
  expect(ui.cancel).toHaveBeenCalledTimes(1);
  expect(ui.invoke).not.toHaveBeenCalled();
});

it("drops a late stop failure when the task list already reports a terminal state", async () => {
  const ui = setup();
  click("Check task again");
  click("Stop scheduled send");
  ui.update(cancelled);
  await ui.stop(false);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    t("commandSequence.readingResult"),
  );
});

it("ignores a stop receipt between terminal confirmation and the next render", async () => {
  const ui = setup();
  ui.waitForOperation.mockResolvedValueOnce(cancelled);
  ui.replyAfterTerminal();
  click("Stop scheduled send");
  click("Check task again");
  await screen.findByText(t("repeatSend.cancelled"));
  expect(ui.pending.forget).toHaveBeenCalledWith(admitted.operationId);
  expect(ui.waitForOperation).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent(
    t("repeatSend.cancelled"),
  );
});

it("allows another stop request after rejection while keeping the original task", async () => {
  const ui = setup();
  click("Stop scheduled send");
  await ui.stop(false);
  expect(screen.getByRole("alert")).toBeVisible();
  ui.waitForOperation.mockResolvedValueOnce(cancelled);
  click("Stop scheduled send");
  await ui.stop(true);
  expect(ui.cancel).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    t("repeatSend.cancelled"),
  );
});
