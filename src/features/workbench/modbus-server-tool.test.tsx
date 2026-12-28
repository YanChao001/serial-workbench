import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import * as reader from "@/lib/host-reader";
import { I18nContext } from "@/providers/i18n-context";
import {
  WorkbenchBeforeLeave,
  dismissWorkbenchPopup,
} from "./workbench-dialog-exit";
import { operation } from "./test-fixtures";
import { modbusSlaveAction } from "./framing-action";
import ModbusServerTool, { type ModbusSlaveAccess } from "./modbus-server-tool";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

function setup() {
  const accepted = {
    ...operation("slave"),
    actionId: modbusSlaveAction,
    target: {
      hostId: "host",
      kind: "session" as const,
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    state: "queued" as const,
  };
  const done: Operation = {
    ...accepted,
    state: "succeeded",
    result: {
      kind: "reference",
      value: {
        resultRef: {
          hostId: "host",
          kind: "plugin_result",
          id: "slave",
          revision: "1",
        },
      },
    },
  };
  const source = {
    available: true,
    target: accepted.target,
    configurationRevision: "1",
    sourceName: "bench",
    startEventSeq: "1",
    requireAllowed: vi
      .fn<ModbusSlaveAccess["requireAllowed"]>()
      .mockResolvedValue(undefined),
    invoke: vi.fn<ModbusSlaveAccess["invoke"]>().mockResolvedValue(accepted),
    cancel: vi
      .fn<NonNullable<ModbusSlaveAccess["cancel"]>>()
      .mockResolvedValue(undefined),
    waitForOperation: vi
      .fn<ModbusSlaveAccess["waitForOperation"]>()
      .mockResolvedValue(done),
    readFile: vi.fn<ModbusSlaveAccess["readFile"]>(),
    onReport: vi.fn(),
  } satisfies ModbusSlaveAccess;
  const listeners = new Set<() => void>();
  const tree = (patch: Partial<ModbusSlaveAccess>) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <WorkbenchBeforeLeave.Provider value={listeners}>
        <ModbusServerTool initiallyExpanded access={{ ...source, ...patch }} />
      </WorkbenchBeforeLeave.Provider>
    </I18nContext.Provider>
  );
  const panel = render(tree({}));
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbusServer.example"] }),
  );
  const start = screen.getByRole("button", {
    name: en["workbench.modbusServer.live.start"],
  });
  fireEvent.click(screen.getByLabelText(en["workbench.modbusServer.advanced"]));
  const model = screen.getByLabelText(en["workbench.modbusServer.model"]);
  const submit = async () =>
    act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: en["workbench.modbusServer.live.confirm"],
        }),
      );
    });
  return {
    source,
    start,
    model,
    submit,
    done,
    leave: () => {
      for (const listener of listeners) listener();
    },
    refresh: (patch: Partial<ModbusSlaveAccess>) => panel.rerender(tree(patch)),
  };
}
it.each([0, 248, 255])(
  "focuses an invalid serial model with unit %i before admission",
  (unitId) => {
    const { model, start, source } = setup();
    fireEvent.change(model, {
      target: {
        value: JSON.stringify({
          unitId,
          tables: { holdingRegisters: [{ start: 0, values: [0] }] },
        }),
      },
    });
    fireEvent.click(start);
    expect(model).toHaveFocus();
    expect(model).toHaveAccessibleDescription(
      en["workbench.modbusServer.serialUnit"],
    );
    expect(
      screen.queryByRole("dialog", {
        name: en["workbench.modbusServer.live.review"],
      }),
    ).toBeNull();
    expect(source.requireAllowed).not.toHaveBeenCalled();
  },
);
it.each(["access", "epoch", "configuration", "device", "duration", "model"])(
  "drops the slave review on %s change",
  (cause) => {
    const { source, start, refresh } = setup();
    const options = screen.getByLabelText(en["workbench.modbusServer.options"]);
    const advanced = screen.getByRole("button", {
      name: en["workbench.modbusServer.advanced"],
    });
    fireEvent.click(start);
    const confirm = screen.getByRole("button", {
      name: en["workbench.modbusServer.live.confirm"],
    });
    if (cause === "access") refresh({ available: false });
    if (cause === "epoch")
      refresh({ target: { ...source.target, sessionEpoch: "2" } });
    if (cause === "configuration") refresh({ configurationRevision: "2" });
    if (cause === "device") refresh({ sourceName: "bench 2" });
    if (cause === "duration") {
      fireEvent.click(options);
      fireEvent.change(
        screen.getByLabelText(en["workbench.modbusServer.live.duration"]),
        { target: { value: "300" } },
      );
    }
    if (cause === "model") {
      fireEvent.click(advanced);
      fireEvent.change(
        screen.getByLabelText(en["workbench.modbusServer.model"]),
        { target: { value: "{}" } },
      );
    }
    expect(
      screen.queryByRole("dialog", {
        name: en["workbench.modbusServer.live.review"],
      }),
    ).toBeNull();
    fireEvent.click(confirm);
    expect(source.requireAllowed).not.toHaveBeenCalled();
    expect(source.invoke).not.toHaveBeenCalled();
  },
);
it("interrupts the preflight before a leave decision without restarting on cancel", async () => {
  const { source, start, submit, leave } = setup();
  const check = gate();
  source.requireAllowed.mockReturnValue(check.wait);
  fireEvent.click(start);
  await submit();
  act(leave);
  await act(async () => check.release());
  expect(source.invoke).not.toHaveBeenCalled();
  expect(start).toBeEnabled();
});
it("cancels a reset if Escape reaches its trigger during focus transfer", () => {
  const { source } = setup();
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbusServer.local"] }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbusServer.run"] }),
  );
  const reset = screen.getByRole("button", {
    name: en["workbench.modbusServer.reset"],
  });
  fireEvent.click(reset);
  const escape = new Event(dismissWorkbenchPopup, { cancelable: true });
  fireEvent(reset, escape);
  expect(escape.defaultPrevented).toBe(true);
  expect(
    screen.queryByRole("dialog", { name: en["workbench.modbusServer.reset"] }),
  ).toBeNull();
  expect(reset).toBeEnabled();
  expect(source.invoke).not.toHaveBeenCalled();
});
it("does not resume a revoked preflight after access returns", async () => {
  const { source, start, submit, refresh } = setup();
  const check = gate();
  source.requireAllowed.mockReturnValue(check.wait);
  fireEvent.click(start);
  await submit();
  expect(screen.getByRole("status")).toHaveTextContent(
    en["workbench.modbusServer.live.submitting"],
  );
  refresh({ available: false });
  refresh({ available: true });
  expect(source.requireAllowed.mock.calls[0]?.[1].aborted).toBe(true);
  await act(async () => check.release());
  expect(source.invoke).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", {
      name: en["workbench.modbusServer.live.start"],
    }),
  ).toBeEnabled();
});
it.each(["accepted", "file"])(
  "never applies the old model across a configuration change while waiting for %s",
  async (phase) => {
    const { source, start, model, submit, refresh, done } = setup();
    const old = gate();
    if (phase === "accepted")
      source.waitForOperation.mockImplementation(async () => {
        await old.wait;
        return done;
      });
    const file = vi
      .spyOn(reader, "readVerifiedFile")
      .mockImplementation(async () => {
        await old.wait;
        return new TextEncoder().encode(
          JSON.stringify({
            reason: "request_limit",
            processed: [],
            pendingFrame: false,
            model: {
              unitId: 1,
              tables: { holdingRegisters: [{ start: 0, values: [123] }] },
            },
          }),
        );
      });
    fireEvent.click(start);
    await submit();
    expect(source.waitForOperation).toHaveBeenCalledTimes(1);
    expect(file).toHaveBeenCalledTimes(phase === "file" ? 1 : 0);
    refresh({ configurationRevision: "2" });
    expect(screen.getByRole("status")).toHaveTextContent(
      en["workbench.modbusServer.live.previous"],
    );
    expect(
      screen.queryByRole("button", {
        name: en["workbench.modbusServer.live.stop"],
      }),
    ).toBeNull();
    expect(source.waitForOperation.mock.calls[0]?.[1]?.aborted).toBe(false);
    await act(async () => old.release());
    expect(source.onReport).not.toHaveBeenCalled();
    expect(file).toHaveBeenCalledTimes(phase === "file" ? 1 : 0);
    expect(screen.queryByText(en["workbench.modbusServer.current"])).toBeNull();
    expect((model as HTMLTextAreaElement).value).toContain("holdingRegisters");
    expect(start).toBeEnabled();
  },
);
it("does not let a delayed stop response replace the completed report", async () => {
  const { source, start, submit, done } = setup();
  const task = gate(),
    stop = gate();
  source.cancel.mockImplementation(async () => {
    await stop.wait;
    throw Error("late stop");
  });
  source.waitForOperation.mockImplementation(async () => {
    await task.wait;
    return done;
  });
  vi.spyOn(reader, "readVerifiedFile").mockResolvedValue(
    new TextEncoder().encode(
      JSON.stringify({
        reason: "receive_deadline",
        processed: [],
        pendingFrame: false,
        model: {
          unitId: 1,
          tables: { holdingRegisters: [{ start: 0, values: [123] }] },
        },
      }),
    ),
  );
  fireEvent.click(start);
  await submit();
  const button = screen.getByRole("button", {
    name: en["workbench.modbusServer.live.stop"],
  });
  fireEvent.click(button);
  expect(screen.getByRole("status")).toHaveTextContent(
    en["workbench.modbusServer.live.requestingStop"],
  );
  expect(button).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(button);
  await act(async () => task.release());
  await act(async () => stop.release());
  expect(source.cancel).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    en["workbench.modbusServer.live.reason.receive_deadline"],
  );
  expect(start).toBeEnabled();
});
