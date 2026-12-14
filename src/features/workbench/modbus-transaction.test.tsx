import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { formatHex } from "@serial-workbench/host-client";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { bytesToBase64 } from "@/lib/base64";
import * as hostReader from "@/lib/host-reader";
import { I18nContext } from "@/providers/i18n-context";
import { encodeModbusFrame } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import * as transaction from "./modbus-transaction";
import * as timelineModel from "./modbus-timeline-model";
import ModbusRegisterTool from "./modbus-register-tool";
import ModbusTimelineTool from "./modbus-timeline-tool";
import { operation } from "./test-fixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function access() {
  return {
    available: true,
    configurationRevision: "1",
    target: {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    startEventSeq: "1",
    requireAllowed: vi
      .fn<transaction.ModbusTransactionAccess["requireAllowed"]>()
      .mockResolvedValue(undefined),
    invoke: vi.fn<transaction.ModbusTransactionAccess["invoke"]>(),
    waitForOperation:
      vi.fn<transaction.ModbusTransactionAccess["waitForOperation"]>(),
    readFile: vi.fn<transaction.ModbusTransactionAccess["readFile"]>(),
  } satisfies transaction.ModbusTransactionAccess;
}

const language = { language: "en", t: createTranslator(en) } as const;
type Timeline = ReturnType<typeof timelineModel.parseModbusTimeline>;

function registerPanel(source: ReturnType<typeof access>) {
  const tool = (configurationRevision: string) => (
    <I18nContext.Provider value={language}>
      <ModbusRegisterTool access={{ ...source, configurationRevision }} />
    </I18nContext.Provider>
  );
  const panel = render(tool("1"));
  fireEvent.click(screen.getByText(en["workbench.registers.title"]));
  return () => panel.rerender(tool("2"));
}

function matched(ignoredFrames = 0): Timeline {
  const bytes = encodeModbusFrame("rtu", "response", {
    unitId: 1,
    pdu: { functionCode: 3, values: [42] },
  });
  const tx = {
    event: 1n,
    ns: 10n,
    clockId: "test",
    source: "host_read",
    resolution: 1n,
  } as const;
  const rx = { ...tx, event: 2n, ns: 20n };
  return {
    turnaroundMs: undefined,
    attempts: [
      {
        operationId: "tx",
        outcome: "matched",
        ignoredFrames,
        tx,
        response: {
          first: rx,
          last: rx,
          late: false,
          attributionKnown: true,
          byteStart: 0n,
          byteEnd: BigInt(bytes.length),
          bytesBase64: bytesToBase64(bytes),
        },
      },
    ],
  };
}

it("stops polling and ignores a read settling after a configuration change in the same session", async () => {
  const source = access();
  const reader = vi.spyOn(transaction, "runModbusTransaction");
  let complete!: (value: Timeline) => void;
  reader.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  const reconfigure = registerPanel(source);
  const address = screen.getByLabelText("Register address");
  fireEvent.change(address, { target: { value: "22" } });
  const watch = screen.getByRole("button", { name: "Start watching" });
  fireEvent.click(watch);
  expect(reader).toHaveBeenCalledOnce();
  reconfigure();
  await act(async () => {
    complete(matched(2));
  });
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText(/Skipped frames/)).toBeNull();
  await waitFor(() => expect(watch).toBeEnabled());
  expect(address).toHaveValue(22);
  expect(reader).toHaveBeenCalledOnce();
});

it("clears previous confirmed values and ends the interval between reads", async () => {
  const reader = vi
    .spyOn(transaction, "runModbusTransaction")
    .mockResolvedValue(matched(3));
  const reconfigure = registerPanel(access());
  const watch = screen.getByRole("button", { name: "Start watching" });
  await act(async () => {
    fireEvent.click(watch);
  });
  expect(screen.getByRole("table")).toHaveTextContent("42");
  expect(screen.getByText(/Skipped frames/)).toHaveTextContent(
    "Skipped frames 3",
  );
  reconfigure();
  await waitFor(() => expect(watch).toBeEnabled());
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText(/Skipped frames/)).toBeNull();
  expect(reader).toHaveBeenCalledOnce();
});

it.each(["stop", "collapse"] as const)(
  "does not submit a watch read when the user chooses %s during the permission check",
  async (mode) => {
    const source = access();
    let release!: () => void;
    source.requireAllowed.mockImplementationOnce(async (_, signal) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (mode === "stop") signal.throwIfAborted();
    });
    registerPanel(source);
    const watch = screen.getByRole("button", { name: "Start watching" });
    fireEvent.click(watch);
    const heading = screen.getByText(en["workbench.registers.title"]);
    fireEvent.click(
      mode === "stop"
        ? screen.getByRole("button", { name: "Stop watching" })
        : heading,
    );
    expect(source.requireAllowed.mock.calls[0]?.[1].aborted).toBe(true);
    await act(async () => {
      release();
    });
    if (mode === "collapse") fireEvent.click(heading);
    expect(watch).toBeEnabled();
    expect(source.invoke).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  },
);

it("keeps the last accepted read and its confirmation when watching stops", async () => {
  const source = access();
  const accepted = {
    ...operation("last-read"),
    actionId: timelineModel.modbusTimelineAction,
    target: source.target,
    state: "queued" as const,
  };
  source.invoke.mockResolvedValueOnce(accepted);
  let release!: () => void;
  source.waitForOperation.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      ...accepted,
      state: "succeeded",
      result: {
        kind: "reference",
        value: {
          resultRef: {
            hostId: "host",
            kind: "plugin_result",
            id: accepted.operationId,
            revision: "1",
          },
        },
      },
    };
  });
  const read = vi
    .spyOn(hostReader, "readVerifiedFile")
    .mockResolvedValue(new TextEncoder().encode("{}"));
  vi.spyOn(timelineModel, "parseModbusTimeline").mockReturnValue(matched());
  registerPanel(source);
  const watch = screen.getByRole("button", { name: "Start watching" });
  await act(async () => {
    fireEvent.click(watch);
  });
  fireEvent.click(screen.getByRole("button", { name: "Stop watching" }));
  expect(source.waitForOperation.mock.calls[0]?.[1]?.aborted).toBe(false);
  expect(watch).toBeDisabled();
  await act(async () => {
    release();
  });
  expect(read.mock.calls[0]?.[2]?.aborted).toBe(false);
  expect(screen.getByRole("table")).toHaveTextContent("42");
  expect(watch).toBeEnabled();
  expect(source.invoke).toHaveBeenCalledOnce();
});

it.each(["check", "accepted"] as const)(
  "invalidates a write at %s without rebinding the operation or erasing the draft",
  async (stage) => {
    const source = access();
    const accepted = {
      ...operation("old-write"),
      actionId: timelineModel.modbusTimelineAction,
      target: source.target,
      state: "queued" as const,
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    if (stage === "check") source.requireAllowed.mockReturnValueOnce(gate);
    source.invoke.mockResolvedValueOnce(accepted);
    source.waitForOperation.mockImplementationOnce(async () => {
      await gate;
      return { ...accepted, state: "succeeded" };
    });
    const reconfigure = registerPanel(source);
    const value = screen.getByLabelText("Value to write");
    fireEvent.change(value, { target: { value: "17" } });
    const write = screen.getByRole("button", { name: "Write value · FC06" });
    await act(async () => {
      fireEvent.click(write);
    });
    expect(source.requireAllowed).toHaveBeenCalledOnce();
    reconfigure();
    expect(source.requireAllowed.mock.calls[0]?.[1].aborted).toBe(true);
    if (stage === "accepted") {
      const [owner, signal] = source.waitForOperation.mock.calls[0]!;
      expect(owner).toBe(accepted);
      expect(signal?.aborted).toBe(false);
    }
    await act(async () => {
      release();
    });
    expect(source.invoke).toHaveBeenCalledTimes(stage === "check" ? 0 : 1);
    expect(source.readFile).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(value).toHaveValue("17");
    expect(write).toBeEnabled();
  },
);

it("retains the request draft but resets timing and jitter when the line configuration changes", async () => {
  const source = access();
  const reader = vi
    .spyOn(transaction, "runModbusTransaction")
    .mockResolvedValue(matched());
  const tool = (configurationRevision: string) => (
    <I18nContext.Provider value={language}>
      <ModbusTimelineTool access={{ ...source, configurationRevision }} />
    </I18nContext.Provider>
  );
  const panel = render(tool("1"));
  fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbus.example"] }),
  );
  const request = screen.getByLabelText<HTMLTextAreaElement>(
    en["workbench.modbus.requestFrame"],
  );
  const initial = request.value;
  const send = screen.getByRole("button", {
    name: en["workbench.timeline.send"],
  });
  const submit = () =>
    act(async () => {
      fireEvent.click(send);
    });
  await submit();
  await submit();
  const result = () =>
    screen.queryByRole("region", { name: en["workbench.timeline.result"] });
  expect(result()).toHaveTextContent(en["workbench.timeline.jitter"]);
  panel.rerender(tool("2"));
  expect(result()).toBeNull();
  expect(request).toHaveValue(initial);
  await submit();
  expect(result()).not.toHaveTextContent(en["workbench.timeline.jitter"]);
  expect(reader).toHaveBeenCalledTimes(3);
});

it.each([1, 0])(
  "never carries read retries into a write request (unit %i)",
  async (unitId) => {
    const reader = vi
      .spyOn(transaction, "runModbusTransaction")
      .mockResolvedValue(matched());
    render(
      <I18nContext.Provider value={language}>
        <ModbusTimelineTool access={access()} />
      </I18nContext.Provider>,
    );
    fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
    fireEvent.click(
      screen.getByRole("button", { name: en["workbench.modbus.example"] }),
    );
    const retry = screen.getByLabelText(en["workbench.timeline.retry"]);
    fireEvent.keyDown(retry, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "1" }), {
      key: "Enter",
    });
    expect(retry).toHaveTextContent("1");
    const write = encodeModbusFrame("rtu", "request", {
      unitId,
      pdu: { functionCode: 6, address: 4, value: 7 },
    });
    fireEvent.change(
      screen.getByLabelText(en["workbench.modbus.requestFrame"]),
      { target: { value: formatHex(write) } },
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: en["workbench.timeline.send"] }),
      );
    });
    expect(reader.mock.calls[0]?.[1]).toMatchObject({
      requestBase64: bytesToBase64(write),
      retryLimit: 0,
    });
    expect(retry).toBeDisabled();
    expect(retry).toHaveTextContent("0");
  },
);
