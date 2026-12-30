import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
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
import { operation, txItem } from "./test-fixtures";
import type { RegisterFeed } from "./shared-register-read";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function access(available = true) {
  return {
    available,
    configurationRevision: "1",
    deviceId: "device",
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

function expectUnreadRange() {
  expect(
    screen.queryByRole("table", { name: en["workbench.registers.lastRead"] }),
  ).toBeNull();
  const table = screen.getByRole("table", {
    name: en["workbench.registers.preview"],
  });
  expect(screen.getByText(en["workbench.registers.unread"])).toBeVisible();
  expect(table.querySelector("tbody td")).toHaveTextContent("—");
}
function registerPanel(source: ReturnType<typeof access>) {
  const tool = (configurationRevision: string) => (
    <I18nContext.Provider value={language}>
      <ModbusRegisterTool access={{ ...source, configurationRevision }} />
    </I18nContext.Provider>
  );
  const panel = render(tool("1"));
  fireEvent.click(screen.getByText(en["workbench.registers.title"]));
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.registers.edit"] }),
  );
  return (revision = "2") => panel.rerender(tool(revision));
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

const reviewWrite = () =>
  screen.getByRole("button", { name: "Review write · FC06" });
const confirmWrite = () =>
  screen.getByRole("button", { name: en["workbench.registers.confirm"] });

it.each([
  "configuration",
  "access",
  "epoch",
  "device",
  "unit",
  "address",
  "value",
] as const)(
  "drops a pending register review on %s change without submitting",
  async (cause) => {
    const source = access();
    const refresh = registerPanel(source);
    const value = screen.getByLabelText("Value to write");
    const address = screen.getByLabelText("Write address");
    fireEvent.change(value, { target: { value: "17" } });
    fireEvent.click(reviewWrite());
    expect(screen.getByRole("dialog", { name: /FC06$/ })).toHaveTextContent(
      "0011",
    );
    const oldConfirm = confirmWrite();
    expect(
      screen.getByRole("button", { name: en["common.cancel"] }),
    ).toHaveFocus();
    if (cause === "unit") {
      fireEvent.click(
        screen.getByLabelText(en["workbench.registers.settings"]),
      );
      const unit = screen.getByLabelText(en["workbench.registers.unit"]);
      fireEvent.change(unit, { target: { value: "7" } });
      fireEvent.click(screen.getByLabelText(en["workbench.registers.edit"]));
      expect(screen.getByLabelText("Value to write")).toHaveValue("");
    } else if (cause === "address" || cause === "value") {
      fireEvent.change(cause === "address" ? address : value, {
        target: { value: "18" },
      });
    } else {
      if (cause === "device") source.deviceId = "peer";
      if (cause === "access") source.available = false;
      if (cause === "epoch")
        source.target = { ...source.target, sessionEpoch: "2" };
      refresh(cause === "configuration" ? "2" : "1");
    }
    expect(screen.queryByRole("dialog", { name: /FC06$/ })).toBeNull();
    fireEvent.click(oldConfirm);
    await act(async () => {});
    expect(source.requireAllowed).not.toHaveBeenCalled();
    expect(source.invoke).not.toHaveBeenCalled();
    if (cause === "configuration") expect(value).toHaveValue("17");
    if (cause === "device") {
      expect(value).not.toBeInTheDocument();
      expect(screen.getByLabelText("Value to write")).toHaveValue("");
    }
  },
);

it("verifies an FC06 acknowledgement on the first poll and clears it on line changes", async () => {
  const ack = matched();
  const bytes = encodeModbusFrame("rtu", "response", {
    unitId: 1,
    pdu: { functionCode: 6, address: 0, value: 42 },
  });
  const response = ack.attempts[0]!.response!;
  response.bytesBase64 = bytesToBase64(bytes);
  response.byteEnd = BigInt(bytes.length);
  const run = vi
    .spyOn(transaction, "runModbusTransaction")
    .mockResolvedValueOnce(ack)
    .mockResolvedValue(matched());
  const reconfigure = registerPanel(access());
  fireEvent.change(screen.getByLabelText("Value to write"), {
    target: { value: "42" },
  });
  fireEvent.click(reviewWrite());
  expect(run).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(confirmWrite());
  });
  const readback = () =>
    screen.queryByRole("group", { name: en["workbench.registers.readback"] });
  expect(readback()).toHaveTextContent("Awaiting FC03");
  expect(run).toHaveBeenCalledOnce();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Start watching" }));
  });
  expect(readback()).toHaveTextContent("First read matches");
  expect(readback()).toHaveTextContent("Read (HEX) 002A");
  reconfigure();
  expect(readback()).toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});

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
  fireEvent.click(screen.getByLabelText(en["workbench.registers.settings"]));
  const address = screen.getByLabelText("Register address");
  fireEvent.change(address, { target: { value: "22" } });
  const watch = screen.getByRole("button", { name: "Start watching" });
  fireEvent.click(watch);
  expect(reader).toHaveBeenCalledOnce();
  reconfigure();
  await act(async () => {
    complete(matched(2));
  });
  expectUnreadRange();
  expect(screen.queryByText(/Skipped frames/)).toBeNull();
  await waitFor(() => expect(watch).toBeEnabled());
  expect(address).toHaveValue(22);
  expect(reader).toHaveBeenCalledOnce();
});

it("shows the previous sample without a false success after a failed poll, then resets the error on edit", async () => {
  const read = vi
    .spyOn(transaction, "runModbusTransaction")
    .mockResolvedValueOnce(matched(3))
    .mockRejectedValueOnce(new Error("failed"))
    .mockResolvedValue(matched());
  registerPanel(access());
  fireEvent.click(screen.getByLabelText(en["workbench.registers.settings"]));
  fireEvent.change(screen.getByLabelText(en["workbench.registers.interval"]), {
    target: { value: "250" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Instrument panel" }));
  fireEvent.click(screen.getByRole("button", { name: "Start watching" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("table")).toHaveTextContent("42");
  expect(
    screen.getByText(en["workbench.fieldTable.previous"], {
      selector: ".modbus-state",
    }),
  ).toBeVisible();
  expect(
    screen.getByRole("region", { name: "Register reading" }),
  ).toHaveTextContent(en["workbench.instrument.previous"]);
  expect(screen.queryByText(/Matched response|Skipped frames/)).toBeNull();
  fireEvent.click(screen.getByLabelText(en["workbench.registers.settings"]));
  fireEvent.change(screen.getByLabelText("Register address"), {
    target: { value: "2" },
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expectUnreadRange();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Read once · FC03" }));
  });
  expect(
    screen.getByText(en["workbench.fieldTable.confirmed"], {
      selector: ".modbus-state",
    }),
  ).toBeVisible();
  expect(read).toHaveBeenCalledTimes(3);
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
  expectUnreadRange();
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
  expect(watch).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByText(en["workbench.registers.stopping"])).toBeVisible();
  await act(async () => {
    release();
  });
  expect(read.mock.calls[0]?.[2]?.aborted).toBe(false);
  expect(screen.getByRole("table")).toHaveTextContent("42");
  expect(watch).toBeEnabled();
  expect(source.invoke).toHaveBeenCalledOnce();
});

it.each([
  ["check", "configuration"],
  ["accepted", "configuration"],
  ["check", "device"],
  ["accepted", "device"],
] as const)(
  "invalidates a write at %s on %s change and isolates the original operation",
  async (stage, change) => {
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
    const write = reviewWrite();
    fireEvent.click(write);
    await act(async () => {
      fireEvent.click(confirmWrite());
    });
    expect(source.requireAllowed).toHaveBeenCalledOnce();
    if (change === "device") source.deviceId = "peer";
    reconfigure(change === "device" ? "1" : "2");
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
    expect(screen.getByLabelText("Value to write")).toHaveValue(
      change === "device" ? "" : "17",
    );
    if (change === "device") expect(write).toBeDisabled();
    else expect(write).toBeEnabled();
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

it("groups TCP latency by unit and PDU across transaction IDs and clears only the samples", async () => {
  const reader = vi.spyOn(transaction, "runModbusTransaction");
  render(
    <I18nContext.Provider value={language}>
      <ModbusTimelineTool access={access()} />
    </I18nContext.Provider>,
  );
  fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
  fireEvent.keyDown(screen.getByLabelText(en["workbench.modbus.transport"]), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "TCP" }), {
    key: "Enter",
  });
  const request = screen.getByLabelText(en["workbench.modbus.requestFrame"]);
  const send = screen.getByRole("button", {
    name: en["workbench.timeline.send"],
  });
  const submit = async (
    transactionId: number,
    ms: number,
    unitId = 1,
    address = 0,
  ) => {
    const wire = encodeModbusFrame("tcp", "request", {
      transactionId,
      unitId,
      pdu: { functionCode: 3, address, quantity: 1 },
    });
    const timeline = matched();
    const attempt = timeline.attempts[0]!;
    attempt.transactionId = transactionId;
    attempt.response!.last.ns = attempt.tx!.ns + BigInt(ms) * 1_000_000n;
    reader.mockResolvedValueOnce(timeline);
    fireEvent.change(request, { target: { value: formatHex(wire) } });
    await act(async () => {
      fireEvent.click(send);
    });
    expect(reader.mock.lastCall?.[1].requestBase64).toBe(bytesToBase64(wire));
  };
  await submit(65535, 50);
  for (let id = 0; id < 8; id++) await submit(id, id + 1);
  const result = screen.getByRole("region", {
    name: en["workbench.timeline.result"],
  });
  expect(result).toHaveTextContent("First-attempt samples: 8/8");
  expect(result).toHaveTextContent("1.000–8.000 ms");
  expect(result).toHaveTextContent("First-attempt latency spread 7.000 ms");
  await submit(8, 3, 2);
  expect(screen.getByText("First-attempt samples: 1/8")).toBeVisible();
  await submit(9, 4, 2, 1);
  expect(screen.getByText("First-attempt samples: 1/8")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.timeline.clearSamples"] }),
  );
  expect(
    screen.getByRole("region", { name: en["workbench.timeline.result"] }),
  ).toHaveTextContent("ID 9");
  expect(request).toHaveFocus();
  expect(reader).toHaveBeenCalledTimes(11);
  await submit(10, 5, 2, 1);
  expect(screen.getByText("First-attempt samples: 1/8")).toBeVisible();
});

it("keeps the retry stop reason with its report and rejects invalid form submission", async () => {
  const source = access();
  const attempt = {
    operationId: "timeout",
    outcome: "response_timeout",
    ignoredFrames: 0,
  };
  const result = timelineModel.parseModbusTimeline(
    { ...attempt, attempts: [attempt], retryStopped: "lease_budget" },
    source.target,
  );
  const run = vi
    .spyOn(transaction, "runModbusTransaction")
    .mockResolvedValue(result);
  render(
    <I18nContext.Provider value={language}>
      <ModbusTimelineTool access={source} />
    </I18nContext.Provider>,
  );
  fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbus.example"] }),
  );
  fireEvent.keyDown(screen.getByLabelText(en["workbench.timeline.retry"]), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "2" }), {
    key: "Enter",
  });
  const timeout = screen.getByLabelText(en["workbench.timeline.timeout"]);
  const late = screen.getByLabelText(en["workbench.timeline.lateWindow"]);
  const send = screen.getByRole("button", {
    name: en["workbench.timeline.send"],
  });
  fireEvent.change(timeout, { target: { value: "4617" } });
  expect(send).toBeDisabled();
  fireEvent.submit(send.closest("form")!);
  expect(run).not.toHaveBeenCalled();
  fireEvent.change(late, { target: { value: "49" } });
  expect(late).toHaveAccessibleDescription(/at least 50 ms/);
  fireEvent.submit(send.closest("form")!);
  expect(run).not.toHaveBeenCalled();
  fireEvent.change(timeout, { target: { value: "4616" } });
  fireEvent.change(late, { target: { value: "50" } });
  await act(async () => {
    fireEvent.click(send);
  });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]?.[1]).toMatchObject({
    retryLimit: 2,
    responseTimeoutMs: 4616,
    lateResponseWaitMs: 50,
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    en["workbench.timeline.stop.lease_budget"],
  );
});

it("counts late responses within timeouts and excludes unconfirmed writes", async () => {
  const late = matched();
  const attempt = late.attempts[0]!;
  attempt.outcome = "response_timeout";
  attempt.response!.late = true;
  vi.spyOn(transaction, "runModbusTransaction")
    .mockResolvedValueOnce(late)
    .mockResolvedValueOnce({
      turnaroundMs: undefined,
      attempts: [
        {
          operationId: "pending",
          outcome: "transmit_unconfirmed",
          ignoredFrames: 0,
        },
      ],
    });
  render(
    <I18nContext.Provider value={language}>
      <ModbusTimelineTool access={access()} />
    </I18nContext.Provider>,
  );
  fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbus.example"] }),
  );
  const send = screen.getByRole("button", {
    name: en["workbench.timeline.send"],
  });
  for (const counts of ["1/1 · Of which late 1", "0/1 · Of which late 0"]) {
    await act(async () => {
      fireEvent.click(send);
    });
    expect(
      screen.getByRole("region", { name: en["workbench.timeline.result"] }),
    ).toHaveTextContent(`Timeouts / attempts ${counts}`);
    expect(screen.getByRole("status")).toHaveTextContent(
      counts.startsWith("1/")
        ? en["workbench.timeline.outcome.response_timeout"]
        : en["workbench.timeline.outcome.transmit_unconfirmed"],
    );
  }
});

it("shows an unattributed serial retry without claiming a response latency", async () => {
  const retry = matched().attempts[0]!;
  retry.response!.attributionKnown = false;
  vi.spyOn(transaction, "runModbusTransaction").mockResolvedValue({
    turnaroundMs: undefined,
    attempts: [
      {
        operationId: "initial-timeout",
        outcome: "response_timeout",
        ignoredFrames: 0,
      },
      retry,
    ],
  });
  render(
    <I18nContext.Provider value={language}>
      <ModbusTimelineTool access={access()} />
    </I18nContext.Provider>,
  );
  fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.modbus.example"] }),
  );
  fireEvent.keyDown(screen.getByLabelText(en["workbench.timeline.retry"]), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "1" }), {
    key: "Enter",
  });
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: en["workbench.timeline.send"] }),
    );
  });
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent(en["workbench.timeline.indeterminate"]);
  expect(status).not.toHaveTextContent(en["workbench.timeline.finalLatency"]);
  expect(status).toHaveTextContent("Retries used 1 of 1");
  expect(screen.queryByText(/First-attempt samples/)).toBeNull();
});

it.each([
  "configuration",
  "access",
  "epoch",
  "device",
  "payload",
  "timeout",
] as const)(
  "invalidates an unsent master write on %s change",
  async (cause) => {
    const source = access();
    const tool = (sourceName = "bench") => (
      <I18nContext.Provider value={language}>
        <MemoryRouter>
          <ModbusTimelineTool access={{ ...source, sourceName }} />
        </MemoryRouter>
      </I18nContext.Provider>
    );
    const panel = render(tool());
    fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
    const request = screen.getByLabelText(en["workbench.modbus.requestFrame"]);
    const timeout = screen.getByLabelText(en["workbench.timeline.timeout"]);
    const wire = (value: number) =>
      formatHex(
        encodeModbusFrame("rtu", "request", {
          unitId: 5,
          pdu: { functionCode: 6, address: 12, value },
        }),
      );
    fireEvent.change(request, { target: { value: wire(65535) } });
    fireEvent.click(reviewWrite());
    const pending = confirmWrite();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "bench · RTU · Unit 5",
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("65535 · 0xFFFF");
    if (cause === "payload")
      fireEvent.change(request, { target: { value: wire(42) } });
    else if (cause === "timeout")
      fireEvent.change(timeout, { target: { value: "750" } });
    else {
      if (cause === "access") source.available = false;
      if (cause === "epoch")
        source.target = { ...source.target, sessionEpoch: "2" };
      if (cause === "configuration") source.configurationRevision = "2";
      panel.rerender(tool(cause === "device" ? "other" : "bench"));
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(pending);
    await act(async () => {});
    expect(source.requireAllowed).not.toHaveBeenCalled();
    expect(source.invoke).not.toHaveBeenCalled();
  },
);

it("keeps an ASCII coil review through cursor advancement and cancels authorization on session change", async () => {
  const source = access();
  let release!: () => void;
  source.requireAllowed.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const tool = () => (
    <I18nContext.Provider value={language}>
      <ModbusTimelineTool access={{ ...source }} />
    </I18nContext.Provider>
  );
  const panel = render(tool());
  fireEvent.click(screen.getByText(en["workbench.timeline.title"]));
  fireEvent.keyDown(screen.getByLabelText(en["workbench.modbus.transport"]), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "ASCII" }), {
    key: "Enter",
  });
  const wire = encodeModbusFrame("ascii", "request", {
    unitId: 7,
    pdu: { functionCode: 5, address: 25, value: true },
  });
  fireEvent.change(screen.getByLabelText(en["workbench.modbus.requestFrame"]), {
    target: { value: formatHex(wire) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review write · FC05" }));
  source.startEventSeq = "12";
  panel.rerender(tool());
  expect(screen.getByRole("dialog")).toHaveTextContent("Coils 1");
  expect(source.requireAllowed).not.toHaveBeenCalled();
  fireEvent.click(confirmWrite());
  expect(source.requireAllowed).toHaveBeenCalledOnce();
  expect(source.requireAllowed.mock.calls[0]?.[0].params).toMatchObject({
    startEventSeq: "12",
    requestBase64: bytesToBase64(wire),
    retryLimit: 0,
  });
  source.target = { ...source.target, sessionEpoch: "2" };
  panel.rerender(tool());
  expect(source.requireAllowed.mock.calls[0]?.[1].aborted).toBe(true);
  await act(async () => release());
  expect(source.invoke).not.toHaveBeenCalled();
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
    if (unitId === 0) {
      fireEvent.click(
        screen.getByRole("button", { name: "Review broadcast · FC06" }),
      );
    } else {
      expect(retry).toBeDisabled();
      expect(retry).toHaveTextContent("0");
      fireEvent.click(reviewWrite());
    }
    expect(reader).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: en["common.cancel"] }),
    ).toHaveFocus();
    await act(async () => {
      fireEvent.click(
        unitId === 0
          ? screen.getByRole("button", {
              name: en["workbench.timeline.confirmBroadcast"],
            })
          : confirmWrite(),
      );
    });
    expect(reader).toHaveBeenCalledOnce();
    expect(reader.mock.calls[0]?.[1]).toMatchObject({
      requestBase64: bytesToBase64(write),
      retryLimit: 0,
    });
  },
);

it("never transfers a pending write to another address or session epoch", () => {
  const source = access();
  const refresh = registerPanel(source);
  fireEvent.click(screen.getByRole("checkbox", { name: "Instrument panel" }));
  const slider = screen.getByRole("slider", { name: "Adjust pending value" });
  const draft = screen.getByLabelText(en["workbench.registers.writeValue"]);
  const target = screen.getByLabelText(en["workbench.registers.writeAddress"]);
  fireEvent.change(slider, { target: { value: "42" } });
  expect(draft).toHaveValue("42");
  fireEvent.change(target, { target: { value: "2" } });
  expect(draft).toHaveValue("");
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.change(target, { target: { value: "0" } });
  fireEvent.change(draft, { target: { value: "17" } });
  source.target = { ...source.target, sessionEpoch: "2" };
  refresh();
  expect(draft).not.toBeInTheDocument();
  fireEvent.compositionEnd(draft, { data: "42" });
  expect(
    screen.getByLabelText(en["workbench.registers.writeValue"]),
  ).toHaveValue("");
  expect(reviewWrite()).toBeDisabled();
  expect(source.invoke).not.toHaveBeenCalled();
});

function sessionRead(
  source: ReturnType<typeof access>,
  seq: number,
  address = 0,
): RegisterFeed {
  const parentId = "peer-" + seq;
  const operationId = parentId + "-tx";
  const item = txItem("tx");
  if (item.kind !== "source" || item.event.kind !== "tx")
    throw new Error("Missing receipt");
  const bytes = encodeModbusFrame("rtu", "request", {
    unitId: 1,
    pdu: { functionCode: 3, address, quantity: 1 },
  });
  const event = {
    ...item.event,
    eventSeq: String(seq),
    payload: {
      ...item.event.payload,
      operationId,
      bytesBase64: bytesToBase64(bytes),
      byteEnd: String(bytes.length),
      acceptedRanges: [{ start: "0", end: String(bytes.length) }],
    },
  };
  return {
    instanceEpoch: "1",
    items: [{ kind: "source", event }],
    operations: [
      {
        ...operation(operationId),
        actionId: "session.tx",
        target: source.target,
        rootOperationId: parentId,
        admission: {
          kind: "child",
          childKey: "1",
          parentOperationId: parentId,
          taskContextDigest: "0".repeat(64),
        },
      },
      {
        ...operation(parentId),
        actionId: timelineModel.modbusTimelineAction,
        target: source.target,
        result: {
          kind: "reference",
          value: {
            resultRef: {
              hostId: "host",
              kind: "plugin_result",
              id: parentId,
              revision: "1",
            },
          },
        },
      },
    ],
  };
}

function peerAttempt(seq: number, value: number) {
  const bytes = encodeModbusFrame("rtu", "response", {
    unitId: 1,
    pdu: { functionCode: 3, values: [value] },
  });
  const point = (n: number) => ({
    eventSeq: String(n),
    monoNs: String(n),
    clockId: "clock",
    source: "host_read",
    resolutionNs: "1",
  });
  const attempt = {
    operationId: "peer-" + seq + "-tx",
    outcome: "matched",
    ignoredFrames: 0,
    trace: { tx: point(seq), rxFirst: point(seq + 1), rxLast: point(seq + 1) },
    response: {
      bytesBase64: bytesToBase64(bytes),
      source: {
        hostId: "host",
        sessionId: "session",
        sessionEpoch: "1",
        direction: "rx",
        eventStart: String(seq + 1),
        eventEnd: String(seq + 2),
        byteStart: "0",
        byteEnd: String(bytes.length),
      },
      timing: {
        clockId: "clock",
        txMonoNs: String(seq),
        rxMonoNs: String(seq + 1),
        elapsedNs: "1",
      },
    },
  };
  return attempt;
}

it("rejects conflicting source and precision for the same Modbus event", () => {
  const attempt = peerAttempt(1, 42);
  const precision = { source: "host_read", resolutionNs: "1" };
  const timing = {
    ...attempt.response.timing,
    txPrecision: { ...precision },
    rxPrecision: { ...precision },
  };
  const item = { ...attempt, response: { ...attempt.response, timing } };
  const parse = () =>
    timelineModel.parseModbusTimeline(
      { ...item, attempts: [item] },
      access().target,
    );
  expect(parse().attempts).toHaveLength(1);
  timing.txPrecision.source = "device";
  expect(parse).toThrow("Invalid Modbus transaction timeline");
  timing.txPrecision.source = "host_read";
  timing.rxPrecision.resolutionNs = "1000";
  expect(parse).toThrow("Invalid Modbus transaction timeline");
  timing.rxPrecision.resolutionNs = "1";
  item.trace.rxFirst.monoNs = "1";
  expect(parse).toThrow("Invalid Modbus transaction timeline");
});

function peerReport(seq: number, value: number) {
  const attempt = peerAttempt(seq, value);
  return new TextEncoder().encode(
    JSON.stringify({ ...attempt, attempts: [attempt] }),
  );
}

it("rechecks identical operation IDs on a different source, explains lost evidence and recovers passively", async () => {
  const source = access(false);
  const feed = sessionRead(source, 6);
  const read = vi
    .spyOn(hostReader, "readVerifiedFile")
    .mockResolvedValueOnce(peerReport(6, 75))
    .mockRejectedValueOnce(new Error("not available"))
    .mockResolvedValueOnce(peerReport(8, 96));
  const tool = (entry: RegisterFeed, sourceKey: string) => (
    <I18nContext.Provider value={language}>
      <ModbusRegisterTool
        access={{ ...source, followOnly: true, feed: { ...entry, sourceKey } }}
      />
    </I18nContext.Provider>
  );
  const panel = render(tool(feed, "first"));
  fireEvent.click(screen.getByText(en["workbench.registers.title"]));
  expect(screen.getByText(en["workbench.instrument.followHint"])).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Instrument panel" }));
  expect(await screen.findByRole("meter")).toHaveAttribute(
    "aria-valuenow",
    "75",
  );
  panel.rerender(tool(feed, "second"));
  expect(screen.queryByRole("meter")).toBeNull();
  expect(
    await screen.findByText(en["workbench.instrument.unverified"]),
  ).toBeVisible();
  expectUnreadRange();
  panel.rerender(tool(sessionRead(source, 8), "second"));
  expect(await screen.findByRole("meter")).toHaveAttribute(
    "aria-valuenow",
    "96",
  );
  expect(screen.queryByText(en["workbench.instrument.unverified"])).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
  expect(source.invoke).not.toHaveBeenCalled();
  expect(source.requireAllowed).not.toHaveBeenCalled();
});

it("follows verified peer reads without transmitting or applying stale, foreign or revoked evidence", async () => {
  const source = access();
  let release!: (value: Uint8Array<ArrayBuffer>) => void;
  const read = vi
    .spyOn(hostReader, "readVerifiedFile")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(peerReport(8, 75))
    .mockResolvedValueOnce(peerReport(10, 96));
  const tool = (feed: RegisterFeed) => (
    <I18nContext.Provider value={language}>
      <ModbusRegisterTool access={{ ...source, feed }} />
    </I18nContext.Provider>
  );
  const panel = render(tool(sessionRead(source, 4, 3)));
  fireEvent.click(screen.getByText(en["workbench.registers.title"]));
  fireEvent.click(screen.getByRole("checkbox", { name: "Instrument panel" }));
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Follow session reads · read only" }),
  );
  expect(screen.getByRole("button", { name: "Start watching" })).toBeDisabled();
  expect(screen.queryByRole("slider")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  panel.rerender(tool(sessionRead(source, 6)));
  expect(read).toHaveBeenCalledOnce();
  panel.rerender(tool(sessionRead(source, 8)));
  expect(await screen.findByRole("meter")).toHaveAttribute(
    "aria-valuenow",
    "75",
  );
  await act(async () => {
    release(peerReport(6, 10));
  });
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "75");
  const latest = sessionRead(source, 10);
  panel.rerender(tool(latest));
  await waitFor(() =>
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "96"),
  );
  panel.rerender(
    tool({
      ...latest,
      items: [
        ...latest.items,
        {
          kind: "reader_gap",
          gap: {
            hostId: "host",
            instanceEpoch: "1",
            sessionId: "session",
            sessionEpoch: "1",
            reason: "reader_overflow",
            missingEventRange: { start: "11", end: "12" },
          },
        },
      ],
    }),
  );
  expect(screen.queryByRole("meter")).toBeNull();
  panel.rerender(tool({ ...latest, operations: [] }));
  expect(screen.queryByRole("meter")).toBeNull();
  panel.rerender(tool({ ...latest, instanceEpoch: "2" }));
  expect(read).toHaveBeenCalledTimes(3);
  expect(source.invoke).not.toHaveBeenCalled();
  expect(source.requireAllowed).not.toHaveBeenCalled();
});
