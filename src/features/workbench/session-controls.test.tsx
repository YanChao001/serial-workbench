import {
  cleanup,
  act,
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster, toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import type {
  Operation,
  SerialConfiguration,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import type { HostInvocation } from "@/providers/host-context";
import {
  UnsavedWorkContext,
  type UnsavedWork,
} from "@/providers/unsaved-work-context";
import { SessionControls } from "./session-controls";
import { CONFIG_FIELDS } from "./serial-configuration";
import { operation, session } from "./test-fixtures";
import {
  allowControlActions,
  observeControlActions,
  controlLabels,
  target,
} from "./session-controls.test-fixtures";

// 参数与控制通过各自的正常面板入口验收。
const render = renderComponent;
function openReceipts() {
  fireEvent.mouseDown(screen.getByRole("tab", { name: /^Receipt \(/ }), {
    button: 0,
    ctrlKey: false,
  });
}

it("stops only this panel's BREAK and waits for the cleared terminal receipt", async () => {
  const admitted: Operation = {
    ...operation("local-break"),
    target,
    actionId: "session.break",
    state: "running",
  };
  const invoke = vi.fn().mockResolvedValue(admitted);
  const onCancelOperation = vi.fn().mockResolvedValue(undefined);
  let finish!: (value: Operation) => void;
  const waitForOperation = vi.fn(
    () =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  const content = (operations: Operation[]) => (
    <SessionControls
      mode="controls"
      session={session()}
      target={target}
      operations={operations}
      labels={controlLabels}
      invoke={invoke}
      onCancelOperation={onCancelOperation}
      watchActions={allowControlActions}
      waitForOperation={waitForOperation}
    />
  );
  const other = { ...admitted, operationId: "another-client" };
  const view = render(content([other]));
  const stop = () =>
    screen.queryByRole("button", { name: controlLabels.stopBreak });
  expect(stop()).not.toBeInTheDocument();
  view.rerender(content([]));
  const send = screen.getByRole("button", { name: controlLabels.finiteBreak });
  fireEvent.click(send);
  await waitFor(() =>
    expect(waitForOperation).toHaveBeenCalledWith(
      admitted,
      expect.any(AbortSignal),
      "terminal",
    ),
  );
  view.rerender(content([other, admitted]));
  fireEvent.click(stop()!);
  await screen.findByText(controlLabels.stoppingBreak);
  expect(onCancelOperation).toHaveBeenCalledWith(
    admitted,
    expect.any(AbortSignal),
  );
  expect(stop()).toBeDisabled();
  expect(send).toBeDisabled();
  expect(
    screen.queryByText(controlLabels.operationText.states.cancelled),
  ).not.toBeInTheDocument();
  const cleared: Operation = {
    ...admitted,
    state: "cancelled",
    revision: "3",
    result: {
      kind: "break",
      value: {
        assert: { status: "confirmed", at: "2026-11-08T01:00:00Z" },
        clear: { status: "confirmed", at: "2026-11-08T01:00:01Z" },
      },
    },
  };
  await act(async () => finish(cleared));
  view.rerender(content([cleared]));
  expect(stop()).not.toBeInTheDocument();
  expect(send).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(
    screen.getByText(controlLabels.operationText.states.cancelled),
  ).toBeVisible();
  openReceipts();
  expect(
    within(screen.getByLabelText(controlLabels.breakReceipt)).getAllByText(
      controlLabels.confirmed,
    ),
  ).toHaveLength(2);
});

it.each(["receipts", "new epoch"])(
  "keeps a late BREAK result from taking focus in %s",
  async (change) => {
    const admitted: Operation = {
      ...operation("pending-break"),
      target,
      actionId: "session.break",
      state: "running",
    };
    const invoke = vi.fn().mockResolvedValue(admitted);
    let finish!: (op: Operation) => void;
    const waitForOperation = vi.fn(
      () =>
        new Promise<Operation>((resolve) => {
          finish = resolve;
        }),
    );
    const content = (sessionEpoch: string) => (
      <SessionControls
        mode="controls"
        session={{ ...session(), sessionEpoch }}
        target={{ ...target, sessionEpoch }}
        operations={[]}
        labels={controlLabels}
        invoke={invoke}
        watchActions={allowControlActions}
        waitForOperation={waitForOperation}
      />
    );
    const view = render(content("1"));
    const send = screen.getByRole("button", {
      name: controlLabels.finiteBreak,
    });
    send.focus();
    fireEvent.click(send);
    await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
    if (change === "new epoch") view.rerender(content("2"));
    else openReceipts();
    const next =
      change === "new epoch"
        ? screen.getByLabelText(controlLabels.breakDuration)
        : screen.getByRole("tab", { name: /^Receipt \(/ });
    next.focus();
    await act(async () =>
      finish({ ...admitted, state: "cancelled", revision: "3" }),
    );
    expect(next).toHaveFocus();
    expect(invoke).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    if (change === "new epoch")
      expect(
        screen.queryByText(controlLabels.operationText.states.cancelled),
      ).toBeNull();
  },
);

it("holds control buttons until the admitted operation actually finishes", async () => {
  const accepted = {
    ...operation(),
    target,
    actionId: "session.control",
    state: "queued" as const,
  };
  const invoke = vi.fn().mockResolvedValue(accepted);
  let finish!: (value: Operation) => void;
  const waitForOperation = vi.fn(
    () =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <SessionControls
      mode="controls"
      session={session()}
      target={target}
      operations={[]}
      labels={controlLabels}
      invoke={invoke}
      watchActions={allowControlActions}
      waitForOperation={waitForOperation}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  for (let index = 0; index < 20; index++)
    fireEvent.click(screen.getByRole("button", { name: "RTS on" }));
  expect(invoke).toHaveBeenCalledOnce();
  expect(
    screen.getByText("Waiting for the device to confirm DTR on."),
  ).toHaveAttribute("role", "status");
  expect(screen.getByRole("button", { name: "DTR on" })).toBeDisabled();
  await act(async () =>
    finish({
      ...accepted,
      state: "succeeded",
      result: {
        kind: "control",
        value: {
          line: "dtr",
          requested: true,
          actual: true,
          status: "confirmed",
        },
      },
    }),
  );
  expect(
    screen.queryByText("Waiting for the device to confirm DTR on."),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "DTR on" })).toBeEnabled();
  expect(
    screen.getByRole("region", { name: controlLabels.lastLineReceipts }),
  ).toHaveTextContent("DTR · Requested: On · Actual: On · Confirmed");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(getUserLog()).toEqual([]);
});

it.each([
  { line: "dtr", requested: true, button: "DTR on" },
  { line: "rts", requested: false, button: "RTS off" },
] as const)(
  "warns once when the device confirms the opposite $line level and keeps the actual receipt",
  async ({ line, requested, button }) => {
    const accepted: Operation = {
      ...operation(`opposite-${line}`),
      actionId: "session.control",
      target,
      state: "queued",
    };
    const terminal: Operation = {
      ...accepted,
      state: "succeeded",
      result: {
        kind: "control",
        value: { line, requested, actual: !requested, status: "confirmed" },
      },
    };
    const props = {
      session: session(),
      target,
      labels: controlLabels,
      invoke: vi.fn().mockResolvedValue(accepted),
      waitForOperation: vi.fn().mockResolvedValue(terminal),
      watchActions: allowControlActions,
    };
    const view = render(
      <SessionControls mode="controls" {...props} operations={[]} />,
    );
    const action = screen.getByRole("button", { name: button });
    fireEvent.click(action);
    const expected = requested
      ? "DTR · Requested: On (Not applied) · Actual: Off · Confirmed value differs from request"
      : "RTS · Requested: Off (Not applied) · Actual: On · Confirmed value differs from request";
    const warning = requested
      ? "DTR on · Not applied · Actual: Off"
      : "RTS off · Not applied · Actual: On";
    expect(await screen.findByRole("alert")).toHaveTextContent(warning);
    expect(
      screen.getByRole("region", { name: controlLabels.lastLineReceipts }),
    ).toHaveTextContent(expected);
    expect(action).toBeEnabled();
    expect(props.invoke).toHaveBeenCalledOnce();
    view.rerender(
      <SessionControls mode="controls" {...props} operations={[terminal]} />,
    );
    openReceipts();
    expect(screen.getByLabelText("Control receipt")).toHaveTextContent(
      expected,
    );
    expect(screen.getByRole("region", { name: "Receipt" })).toHaveTextContent(
      controlLabels.operationText.states.succeeded,
    );
    expect(getUserLog()).toEqual([
      expect.objectContaining({
        module: "serial",
        level: "warning",
        message: warning,
        count: 1,
      }),
    ]);
  },
);

it("ignores a late DTR mismatch after switching session epochs", async () => {
  const admitted: Operation = {
    ...operation("retired-line"),
    actionId: "session.control",
    target,
    state: "queued",
  };
  let finish!: (value: Operation) => void;
  const waitForOperation = vi.fn(
    () =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  const invoke = vi.fn().mockResolvedValue(admitted);
  const content = (sessionEpoch: string, operations: Operation[] = []) => (
    <SessionControls
      mode="controls"
      session={{ ...session(), sessionEpoch }}
      target={{ ...target, sessionEpoch }}
      operations={operations}
      labels={controlLabels}
      invoke={invoke}
      watchActions={allowControlActions}
      waitForOperation={waitForOperation}
    />
  );
  const view = render(content("1"));
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  view.rerender(content("2"));
  const next = screen.getByRole("button", { name: "RTS off" });
  next.focus();
  const old: Operation = {
    ...admitted,
    state: "succeeded",
    result: {
      kind: "control",
      value: {
        line: "dtr",
        requested: true,
        actual: false,
        status: "confirmed",
      },
    },
  };
  await act(async () => finish(old));
  view.rerender(content("2", [old]));
  expect(next).toHaveFocus();
  expect(
    screen.queryByRole("region", { name: controlLabels.lastLineReceipts }),
  ).toBeNull();
  expect(screen.getByRole("tab", { name: "Receipt (0)" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(getUserLog()).toEqual([]);
  expect(invoke).toHaveBeenCalledOnce();
});

it("keeps parameters separate from the connected controls and receipts", () => {
  const readInputs = vi.fn();
  const view = renderComponent(
    <SessionControls
      mode="parameters"
      session={session()}
      target={target}
      operations={[]}
      labels={controlLabels}
      invoke={vi.fn()}
      watchActions={allowControlActions}
      readInputs={readInputs}
      waitForOperation={async (value) => value}
    />,
  );
  expect(screen.getByLabelText("Baud rate")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "DTR on" }),
  ).not.toBeInTheDocument();
  expect(readInputs).not.toHaveBeenCalled();
  view.rerender(
    <SessionControls
      mode="controls"
      session={session()}
      target={target}
      operations={[]}
      labels={controlLabels}
      invoke={vi.fn()}
      watchActions={allowControlActions}
      waitForOperation={async (value) => value}
    />,
  );
  expect(screen.queryByLabelText("Baud rate")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "DTR on" })).toBeInTheDocument();
});

beforeEach(() => render(<Toaster />));
afterEach(() => {
  cleanup();
  toast.dismiss();
  clearUserLog();
});
async function selectOption(label: string, name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name }));
}
it("opens themed queue selectors and applies only the option the user chooses", async () => {
  const { invoke } = setup();
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Purge direction" }));
  const directions = screen.getByRole("listbox");
  expect(within(directions).getAllByRole("option")).toHaveLength(3);
  await user.click(
    within(directions).getByRole("option", {
      name: controlLabels.tx,
    }),
  );
  expect(
    screen.getByRole("combobox", { name: "Purge direction" }),
  ).toHaveTextContent(controlLabels.tx);
  await user.click(screen.getByRole("combobox", { name: "Purge scope" }));
  await user.click(screen.getByRole("option", { name: controlLabels.driver }));
  expect(
    screen.getByRole("combobox", { name: "Purge scope" }),
  ).toHaveTextContent(controlLabels.driver);
  expect(invoke).not.toHaveBeenCalled();
});
it("closes a portalled queue selector when the session becomes read-only and does not reopen it on recovery", async () => {
  const { props, rerender, invoke } = setup();
  const user = userEvent.setup();
  const scope = screen.getByRole("combobox", { name: "Purge scope" });
  scope.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("listbox")).toBeInTheDocument();
  rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      session={{ ...props.session, readOnly: true }}
    />,
  );
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(scope).toBeDisabled();
  rerender(
    <SessionControls waitForOperation={async (value) => value} {...props} />,
  );
  expect(scope).toBeEnabled();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(scope).toHaveTextContent("Application + Driver");
  expect(invoke).not.toHaveBeenCalled();
});
it("keeps local parameters discard-only and confirms only matching applied fields after a terminal receipt", async () => {
  const work = new Map<string, UnsavedWork>();
  let finish!: (value: Operation) => void;
  const requested = {
    ...session().configuration,
    baudRate: "57600",
    readWaitMs: "23",
  };
  const admitted = {
    ...operation(),
    actionId: "session.configure",
    target,
    state: "queued" as const,
  };
  const invoke = vi.fn().mockResolvedValue(admitted);
  const onConfigurationApplied = vi.fn();
  const waitForOperation = vi.fn(
    () =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <UnsavedWorkContext.Provider
      value={{
        requestLeave: async () => true,
        releaseScope: () => {},
        register: (value) => {
          work.set(value.id, value);
        },
        unregister: (id) => {
          work.delete(id);
        },
      }}
    >
      <SessionControls
        session={session()}
        target={target}
        operations={[]}
        labels={controlLabels}
        invoke={invoke}
        watchActions={allowControlActions}
        waitForOperation={waitForOperation}
        onConfigurationApplied={onConfigurationApplied}
      />
    </UnsavedWorkContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "57600" },
  });
  fireEvent.change(screen.getByLabelText("Read wait (ms)"), {
    target: { value: "23" },
  });
  expect([...work.values()][0]?.save).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Apply configuration" }));
  await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
  expect([...work.values()][0]?.dirty).toBe(true);
  expect(
    screen.getByRole("button", { name: "Reset configuration" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "38400" },
  });
  await act(async () =>
    finish({
      ...admitted,
      state: "succeeded",
      result: {
        kind: "configuration",
        value: {
          requested,
          fields: [
            { field: "baudRate", status: "applied", actual: "57600" },
            { field: "readWaitMs", status: "unknown" },
          ],
          readback: { baudRate: "57600" },
          revision: "2",
          boundaryEventSeq: "9",
          txGate: "ready",
        },
      },
    }),
  );
  expect(screen.getByLabelText("Baud rate")).toHaveValue("38400");
  expect(screen.getByLabelText("Read wait (ms)")).toHaveValue("23");
  expect(
    screen.getByRole("button", { name: "Reset configuration" }),
  ).toHaveAccessibleDescription(/Baud rate 57600.*Read wait \(ms\) 100/);
  fireEvent.click(screen.getByText(controlLabels.configurationReceipt));
  const table = screen.getByRole("table", {
    name: controlLabels.configurationReceipt,
  });
  expect(table).toHaveTextContent("57600");
  expect(table).toHaveTextContent(controlLabels.unknown);
  expect([...work.values()][0]?.dirty).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reset configuration" }));
  expect(screen.getByLabelText("Baud rate")).toHaveValue("57600");
  expect(screen.getByLabelText("Read wait (ms)")).toHaveValue("100");
  expect(invoke).toHaveBeenCalledOnce();
  expect(onConfigurationApplied).not.toHaveBeenCalled();
});

function setupConfigurationApply(
  current: SessionSnapshot,
  requested: SerialConfiguration,
) {
  const admitted: Operation = {
    ...operation(),
    actionId: "session.configure",
    target,
    state: "queued",
  };
  const terminal = {
    ...admitted,
    state: "succeeded" as const,
    result: {
      kind: "configuration" as const,
      value: {
        requested,
        fields: CONFIG_FIELDS.map((field) => ({
          field,
          status: "applied" as const,
          actual: requested[field],
        })),
        readback: { ...requested },
        revision: "2",
        boundaryEventSeq: "9",
        txGate: "ready" as const,
      },
    },
  };
  let finish!: (value: Operation) => void;
  const waitForOperation = vi.fn(
    () =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  const onConfigurationApplied = vi.fn();
  const props = {
    session: current,
    target,
    operations: [],
    labels: controlLabels,
    invoke: vi.fn().mockResolvedValue(admitted),
    watchActions: allowControlActions,
    waitForOperation,
    onCancelOperation: vi.fn().mockResolvedValue(undefined),
    onConfigurationApplied,
  };
  const view = render(<SessionControls {...props} />);
  async function apply() {
    fireEvent.click(
      screen.getByRole("button", { name: "Apply configuration" }),
    );
    await waitFor(() => expect(waitForOperation).toHaveBeenCalledOnce());
    expect(onConfigurationApplied).not.toHaveBeenCalled();
  }
  function publish(
    configurationRevision: string,
    baudRate: string,
    revision = configurationRevision,
  ) {
    const updated = {
      ...props.session,
      revision,
      configurationRevision,
      configuration: { ...props.session.configuration, baudRate },
    };
    view.rerender(<SessionControls {...props} session={updated} />);
  }
  return {
    requested,
    invoke: props.invoke,
    apply,
    onConfigurationApplied,
    publish,
    admitted,
    onCancelOperation: props.onCancelOperation,
    project(operations: Operation[], session = current) {
      view.rerender(
        <SessionControls
          {...props}
          session={session}
          target={{ ...target, sessionEpoch: session.sessionEpoch }}
          operations={operations}
        />,
      );
    },
    settle: (result: Operation = terminal) => act(async () => finish(result)),
  };
}

it("reserves RTS/CTS for the driver-managed session and leaves software flow available", async () => {
  const current = session();
  current.capabilities = {
    ...current.capabilities,
    rts: false,
    driverRs485: {
      rs422: false,
      txRts: true,
      afterRts: false,
      beforeMs: 1,
      afterMs: 2,
      rxDuringTx: false,
    },
  };
  setupConfigurationApply(current, current.configuration);
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("combobox", { name: controlLabels.flowControl }),
  );
  expect(
    await screen.findByRole("option", { name: controlLabels.rtsCts }),
  ).toHaveAttribute("aria-disabled", "true");
  expect(
    screen.getByRole("option", { name: controlLabels.xonXoff }),
  ).not.toHaveAttribute("aria-disabled", "true");
});

async function pendingConfigurationApply(baudRate = "57600") {
  const current = session();
  const control = setupConfigurationApply(current, {
    ...current.configuration,
    baudRate,
  });
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: control.requested.baudRate },
  });
  await control.apply();
  return control;
}

it.each([
  {
    dataBits: "5",
    parity: "mark",
    stopBits: "onePointFive",
    flowControl: "rtsCts",
  },
  { dataBits: "6", parity: "space", stopBits: "two", flowControl: "dsrDtr" },
  { dataBits: "7", parity: "even", stopBits: "one", flowControl: "xonXoff" },
  { dataBits: "8", parity: "odd", stopBits: "two", flowControl: "none" },
  { dataBits: "8", parity: "none", stopBits: "one", flowControl: "none" },
] as const)(
  "submits the displayed line settings $dataBits / $parity / $stopBits / $flowControl",
  async (line) => {
    const current = session();
    current.configuration = {
      ...current.configuration,
      dataBits: line.dataBits === "8" ? "7" : "8",
      parity: line.parity === "none" ? "even" : "none",
      stopBits: line.stopBits === "one" ? "two" : "one",
      flowControl: line.flowControl === "none" ? "rtsCts" : "none",
    };
    const requested = { ...current.configuration, ...line };
    const control = setupConfigurationApply(current, requested);
    const choices = [
      [controlLabels.dataBits, line.dataBits],
      [controlLabels.parity, controlLabels[line.parity]],
      [controlLabels.stopBits, controlLabels[line.stopBits]],
      [controlLabels.flowControl, controlLabels[line.flowControl]],
    ] as const;
    for (const [label, text] of choices) await selectOption(label, text);
    for (const [label, text] of choices) {
      const trigger = screen.getByRole("combobox", { name: label });
      expect(trigger.textContent).toBe(text);
    }
    expect(control.invoke).not.toHaveBeenCalled();
    await control.apply();
    expect(control.invoke).toHaveBeenCalledExactlyOnceWith(
      {
        actionId: "session.configure",
        target,
        expectedRevision: current.revision,
        executionMode: "interactive",
        params: { requested },
      },
      expect.any(AbortSignal),
      expect.any(Function),
    );
    await control.settle();
    expect(control.onConfigurationApplied).toHaveBeenCalledExactlyOnceWith(
      requested,
    );
  },
);

it.each(["1", "1500000", "18446744073709551615"])(
  "sends exact custom baud %s and remembers it only after confirmation",
  async (baudRate) => {
    const { requested, invoke, onConfigurationApplied, settle } =
      await pendingConfigurationApply(baudRate);
    expect(screen.getByLabelText("Baud rate")).toHaveValue(baudRate);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actionId: "session.configure",
        params: { requested },
      }),
      expect.any(AbortSignal),
      expect.any(Function),
    );
    await settle();
    expect(onConfigurationApplied).toHaveBeenCalledExactlyOnceWith(requested);
  },
);

it.each(["device", "epoch"] as const)(
  "keeps a late configuration receipt and cancel action off a replacement %s",
  async (change) => {
    const control = await pendingConfigurationApply();
    const accepted = { ...control.admitted, state: "running" as const };
    control.project([accepted]);
    const cancel = screen.getByRole("button", {
      name: controlLabels.cancelConfiguration,
    });
    expect(cancel).toBeEnabled();
    const replacement = {
      ...session(),
      ...(change === "device" ? { deviceId: "other" } : { sessionEpoch: "2" }),
    };
    control.project([accepted], replacement);
    expect(cancel).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: controlLabels.cancelConfiguration }),
    ).toBeNull();
    const baud = screen.getByLabelText("Baud rate");
    fireEvent.change(baud, { target: { value: "38400" } });
    baud.focus();
    await control.settle();
    expect(baud).toHaveFocus();
    expect(baud).toHaveValue("38400");
    expect(screen.queryByText(controlLabels.configurationReceipt)).toBeNull();
    expect(control.onCancelOperation).not.toHaveBeenCalled();
    expect(control.onConfigurationApplied).not.toHaveBeenCalled();
    expect(control.invoke).toHaveBeenCalledOnce();
  },
);

it("accepts the current configuration receipt after an unrelated session revision", async () => {
  const { requested, onConfigurationApplied, publish, settle } =
    await pendingConfigurationApply();
  publish("2", "57600", "3");
  await settle();
  expect(onConfigurationApplied).toHaveBeenCalledExactlyOnceWith(requested);
});

it.each(["clean", "edited"])(
  "keeps the newer configuration as the baseline for a %s draft after a late receipt",
  async (draft) => {
    const { onConfigurationApplied, publish, settle } =
      await pendingConfigurationApply();
    const baud = screen.getByLabelText("Baud rate");
    const reset = screen.getByRole("button", { name: "Reset configuration" });
    publish("2", "57600");
    publish("3", "38400");
    expect(baud).toHaveValue("38400");
    if (draft === "edited") {
      fireEvent.change(baud, { target: { value: "19200" } });
    }
    await settle();
    expect(screen.queryByText(controlLabels.configurationReceipt)).toBeNull();
    if (draft === "edited") {
      expect(baud).toHaveValue("19200");
      expect(reset).toBeEnabled();
      fireEvent.click(reset);
    }
    expect(baud).toHaveValue("38400");
    expect(reset).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Apply configuration" }),
    ).toBeDisabled();
    expect(onConfigurationApplied).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it.each([
  "failed",
  "wrong-target",
  "wrong-operation",
  "wrong-action",
  "wrong-configuration",
  "queued",
])(
  "retains the requested draft after %s configuration result",
  async (failure) => {
    const requested = { ...session().configuration, baudRate: "57600" };
    const admitted: Operation = {
      ...operation(),
      actionId: "session.configure",
      target,
      state: "queued",
    };
    const result: Operation = {
      ...admitted,
      state: "succeeded",
      result: {
        kind: "configuration",
        value: {
          requested,
          fields: [{ field: "baudRate", status: "applied", actual: "57600" }],
          readback: {},
          revision: "2",
          boundaryEventSeq: "9",
          txGate: "ready",
        },
      },
    };
    if (failure === "failed") result.state = "failed";
    if (failure === "queued") result.state = "queued";
    if (failure === "wrong-target")
      result.target = { ...target, sessionEpoch: "2" };
    if (failure === "wrong-operation") result.operationId = "other";
    if (failure === "wrong-action") result.actionId = "session.tx";
    if (
      failure === "wrong-configuration" &&
      result.result?.kind === "configuration"
    )
      result.result.value.requested = session().configuration;
    render(
      <SessionControls
        session={session()}
        target={target}
        operations={[]}
        labels={controlLabels}
        invoke={vi.fn().mockResolvedValue(admitted)}
        watchActions={allowControlActions}
        waitForOperation={vi.fn().mockResolvedValue(result)}
      />,
    );
    fireEvent.change(screen.getByLabelText("Baud rate"), {
      target: { value: "57600" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Apply configuration" }),
    );
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Baud rate")).toHaveValue("57600");
    expect(
      screen.getByRole("button", { name: "Reset configuration" }),
    ).toBeEnabled();
  },
);
const setup = (
  value = session(),
  mode: "parameters" | "controls" = "controls",
) => {
  const invoke = vi.fn(async (input: HostInvocation) => ({
    ...operation(),
    actionId: input.actionId,
    target: input.target,
    state: "succeeded" as const,
  }));
  const props = {
    mode,
    session: value,
    target,
    operations: [],
    watchActions: allowControlActions,
    labels: controlLabels,
    invoke,
  };
  return {
    invoke,
    props,
    ...render(
      <SessionControls waitForOperation={async (value) => value} {...props} />,
    ),
  };
};

it("registers only the unsubmitted configuration and aborts a pending apply on unmount in StrictMode", async () => {
  const work = new Map<string, UnsavedWork>();
  let finish: ((value: Operation) => void) | undefined;
  let signal: AbortSignal | undefined;
  const invoke = vi.fn(
    (_input: HostInvocation, requestSignal?: AbortSignal) => {
      signal = requestSignal;
      return new Promise<Operation>((resolve) => {
        finish = resolve;
      });
    },
  );
  const view = render(
    <StrictMode>
      <UnsavedWorkContext.Provider
        value={{
          requestLeave: async () => true,
          releaseScope: () => {},
          register: (value) => {
            work.set(value.id, value);
          },
          unregister: (id) => {
            work.delete(id);
          },
        }}
      >
        <SessionControls
          waitForOperation={async (value) => value}
          session={session()}
          target={target}
          operations={[]}
          watchActions={allowControlActions}
          labels={controlLabels}
          invoke={invoke}
        />
      </UnsavedWorkContext.Provider>
    </StrictMode>,
  );
  expect([...work.values()].some((value) => value.dirty)).toBe(false);
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "57600" },
  });
  expect([...work.values()].some((value) => value.dirty)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Apply configuration" }));
  expect(signal?.aborted).toBe(false);
  view.unmount();
  expect(signal?.aborted).toBe(true);
  finish?.(operation());
  await Promise.resolve();
  expect(work.size).toBe(0);
});

it("keeps temporary trial values out of the editable configuration", () => {
  const { props, rerender } = setup(session(), "parameters");
  const current = props.session;
  const baud = screen.getByLabelText("Baud rate");
  rerender(
    <SessionControls
      {...props}
      session={{
        ...current,
        configuration: { ...current.configuration, baudRate: "19200" },
        lease: {
          leaseId: "trial",
          ownerOperationId: "op-1",
          actorId: operation().actorId,
          kind: "configuration_trial",
          sessionId: current.sessionId,
          sessionEpoch: current.sessionEpoch,
          expiresAtMonoNs: "15000000000",
          state: "active",
          executionMode: "interactive",
        },
      }}
      waitForOperation={async (value) => value}
    />,
  );
  expect(baud).toHaveValue(current.configuration.baudRate);
  expect(baud).toBeDisabled();
});

it("keeps only edited fields per device and follows a new baseline when the original returns", () => {
  const { props, rerender, invoke } = setup(session(), "parameters");
  const show = (deviceId: string, portName: string, readWaitMs = "100") =>
    rerender(
      <SessionControls
        {...props}
        session={{
          ...props.session,
          deviceId,
          configuration: { ...props.session.configuration, readWaitMs },
        }}
        portName={portName}
        waitForOperation={async (value) => value}
      />,
    );
  const baud = () => screen.getByLabelText("Baud rate");
  fireEvent.change(baud(), { target: { value: "57600" } });
  show(props.session.deviceId, "Port · device");
  expect(baud()).toHaveValue("57600");
  show("peer", "Port · peer");
  expect(baud()).toHaveValue(props.session.configuration.baudRate);
  fireEvent.change(baud(), { target: { value: "38400" } });
  show(props.session.deviceId, "Port", "27");
  expect(baud()).toHaveValue("57600");
  expect(screen.getByLabelText("Read wait (ms)")).toHaveValue("27");
  fireEvent.click(screen.getByRole("button", { name: "Reset configuration" }));
  show("peer", "Port");
  expect(baud()).toHaveValue("38400");
  expect(
    screen.queryByText(controlLabels.otherConfigurationDrafts),
  ).not.toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();
});

it("drops a purge review on a different device even with identical port text and revision", async () => {
  const { props, rerender, invoke } = setup();
  const show = (deviceId: string) =>
    rerender(
      <SessionControls
        {...props}
        session={{ ...props.session, deviceId }}
        portName="Port"
        waitForOperation={async (value) => value}
      />,
    );
  show(props.session.deviceId);
  fireEvent.click(screen.getByRole("button", { name: controlLabels.purge }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("Port");
  show("peer");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  show(props.session.deviceId);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();
});

it("submits a custom baud and independent timeouts with the exact session revision", async () => {
  const { invoke } = setup(session(), "parameters");
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "250000" },
  });
  fireEvent.change(screen.getByLabelText("Read wait (ms)"), {
    target: { value: "11" },
  });
  fireEvent.change(screen.getByLabelText("Write wait (ms)"), {
    target: { value: "22" },
  });
  fireEvent.change(screen.getByLabelText("Reconnect backoff (ms)"), {
    target: { value: "33" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply configuration" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  expect(invoke.mock.calls[0]?.[0]).toMatchObject({
    actionId: "session.configure",
    target,
    expectedRevision: "1",
    executionMode: "interactive",
    params: {
      requested: {
        baudRate: "250000",
        readWaitMs: "11",
        writeWaitMs: "22",
        reconnectBackoffMs: "33",
      },
    },
  });
});

it("routes an action failure to the serial log and floating notification using only its safe code", async () => {
  const invoke = vi.fn().mockRejectedValue({
    code: "PERMISSION_DENIED",
    message: "private device path and secret",
  });
  const view = render(
    <SessionControls
      mode="controls"
      waitForOperation={async (value) => value}
      session={session()}
      target={target}
      operations={[]}
      labels={controlLabels}
      invoke={invoke}
      watchActions={allowControlActions}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    controlLabels.failure("PERMISSION_DENIED"),
  );
  expect(view.container.querySelector('[role="alert"]')).toBeNull();
  expect(screen.queryByText(/private device path/)).not.toBeInTheDocument();
  expect(getUserLog()).toEqual([
    expect.objectContaining({
      module: "serial",
      code: "PERMISSION_DENIED",
      count: 1,
    }),
  ]);
});

it("keeps a historical failed receipt readable without making it a current fault or replaying a notice", async () => {
  const result: Operation = {
    ...operation(),
    actionId: "session.control",
    target,
    state: "failed",
    error: {
      code: "PERMISSION_DENIED",
      message: "private device path and secret",
      retryable: false,
    },
  };
  const props = {
    waitForOperation: async (value: Operation) => value,
    session: session(),
    target,
    operations: [result],
    labels: controlLabels,
    invoke: vi.fn(),
    watchActions: allowControlActions,
  };
  const view = render(<SessionControls mode="controls" {...props} />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  openReceipts();
  const receipts = screen.getByRole("region", { name: "Receipt" });
  expect(receipts).toHaveTextContent(controlLabels.controlLines);
  expect(receipts).toHaveTextContent(controlLabels.operationText.states.failed);
  expect(receipts).not.toHaveTextContent(result.operationId);
  expect(receipts).not.toHaveTextContent(result.actionId);
  expect(receipts).not.toHaveTextContent("private device path");
  view.rerender(
    <SessionControls mode="controls" {...props} operations={[{ ...result }]} />,
  );
  expect(getUserLog()).toEqual([]);
  fireEvent.click(
    within(receipts).getByRole("button", {
      name: /^View details · Control lines · /,
    }),
  );
  const details = screen.getByRole("dialog", {
    name: /^View details · Control lines · /,
  });
  expect(details).toHaveTextContent(controlLabels.operationText.states.failed);
  expect(details).not.toHaveTextContent(result.operationId);
  expect(details).not.toHaveTextContent("private device path");
});

it("clears the current request fault after a successful retry while preserving the failed receipt across tool reopening", async () => {
  const previous: Operation = {
    ...operation("previous-control"),
    actionId: "session.control",
    target,
    state: "failed",
    error: {
      code: "PERMISSION_DENIED",
      message: "not for display",
      retryable: false,
    },
  };
  const invoke = vi
    .fn()
    .mockRejectedValueOnce({ code: "PERMISSION_DENIED" })
    .mockResolvedValueOnce({
      ...operation("retry-control"),
      actionId: "session.control",
      target,
    });
  const props = {
    session: session(),
    target,
    operations: [previous],
    labels: controlLabels,
    watchActions: allowControlActions,
    invoke,
    waitForOperation: async (value: Operation) => value,
  };
  const view = render(<SessionControls mode="controls" {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "DTR off" }));
  await waitFor(() =>
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
  );
  expect(invoke).toHaveBeenCalledTimes(2);
  openReceipts();
  expect(screen.getByRole("region", { name: "Receipt" })).toHaveTextContent(
    controlLabels.operationText.states.failed,
  );
  expect(getUserLog()[0]?.count).toBe(1);
  view.unmount();
  render(<SessionControls mode="controls" {...props} />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(getUserLog()[0]?.count).toBe(1);
});

it.each(["succeeded", "unknown"] as const)(
  "allows explicit reapplication of the entire configuration after a %s pending receipt, without remembering it",
  async (state) => {
    const current = {
      ...session(),
      txGate: "configuration_pending" as const,
      revision: "8",
    };
    const requested = current.configuration;
    const result: Operation = {
      ...operation(),
      target,
      actionId: "session.configure",
      state,
      result: {
        kind: "configuration",
        value: {
          requested,
          fields: CONFIG_FIELDS.map((field) => ({
            field,
            status:
              field === "parity"
                ? state === "unknown"
                  ? "unknown"
                  : "rejected"
                : "applied",
            actual: field === "parity" ? undefined : requested[field],
          })),
          readback: { baudRate: requested.baudRate },
          revision: "9",
          boundaryEventSeq: "3",
          txGate: "configuration_pending",
        },
      },
    };
    const props = {
      session: current,
      target,
      labels: controlLabels,
      operations: [],
      invoke: vi
        .fn()
        .mockResolvedValue({ ...result, state: "queued", result: undefined }),
      watchActions: allowControlActions,
      waitForOperation: vi.fn().mockResolvedValue(result),
      onConfigurationApplied: vi.fn(),
    };
    const view = render(<SessionControls {...props} />);
    const button = screen.getByRole("button", {
      name: controlLabels.applyConfiguration,
    });
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleDescription(
      controlLabels.gates.configuration_pending,
    );
    expect(props.invoke).not.toHaveBeenCalled();
    await userEvent.setup().click(button);
    await waitFor(() => expect(props.waitForOperation).toHaveBeenCalledOnce());
    expect(props.waitForOperation).toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "session.configure" }),
      expect.any(AbortSignal),
      "terminal",
    );
    expect(props.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: "8",
        actionId: "session.configure",
        target,
        params: { requested },
      }),
      expect.any(AbortSignal),
      expect.any(Function),
    );
    expect(props.onConfigurationApplied).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(button).toBeEnabled();
    view.rerender(
      <SessionControls {...props} session={{ ...current, readOnly: true }} />,
    );
    expect(button).toBeDisabled();
    view.rerender(<SessionControls {...props} mode="controls" />);
    expect(
      screen.getByRole("button", { name: controlLabels.dtrOn }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: controlLabels.drain }),
    ).toBeDisabled();
    expect(props.invoke).toHaveBeenCalledOnce();
  },
);

it.each(["cancelled", "succeeded", "unknown"] as const)(
  "requests cancellation of the admitted configuration and follows the %s result",
  async (state) => {
    const control = await pendingConfigurationApply();
    const { admitted, requested, project } = control;
    const accepted: Operation = {
      ...admitted,
      state: "running",
      revision: "2",
    };
    project([{ ...accepted, operationId: "unrelated" }, accepted]);
    const apply = screen.getByRole("button", {
      name: controlLabels.applyConfiguration,
    });
    const cancel = screen.getByRole("button", {
      name: controlLabels.cancelConfiguration,
    });
    fireEvent.click(cancel);
    const states = controlLabels.operationText.states;
    await screen.findByText(states.cancel_requested);
    expect(control.onCancelOperation).toHaveBeenCalledWith(
      accepted,
      expect.any(AbortSignal),
    );
    expect(cancel).toBeDisabled();
    expect(apply).toBeDisabled();
    expect(screen.queryByText(states.cancelled)).not.toBeInTheDocument();

    const terminal: Operation = { ...accepted, state, revision: "3" };
    if (state !== "cancelled")
      terminal.result = {
        kind: "configuration",
        value: {
          requested,
          fields: CONFIG_FIELDS.map((field) =>
            field === "baudRate"
              ? { field, status: state === "unknown" ? "unknown" : "rejected" }
              : { field, status: "applied", actual: requested[field] },
          ),
          readback: { ...session().configuration },
          revision: "2",
          boundaryEventSeq: "3",
          txGate: "configuration_pending",
        },
      };
    const pending: SessionSnapshot = {
      ...session(),
      revision: "3",
      configurationRevision: "2",
      txGate: "configuration_pending",
    };
    await control.settle(terminal);
    project([terminal], state === "cancelled" ? session() : pending);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Baud rate")).toHaveValue("57600");
    expect(apply).toBeEnabled();
    expect(control.invoke).toHaveBeenCalledOnce();
    expect(control.onConfigurationApplied).not.toHaveBeenCalled();
    if (state === "cancelled") {
      expect(screen.getByText(states.cancelled)).toBeInTheDocument();
      return;
    }
    expect(
      screen.getByText(controlLabels.pendingConfigurationHint),
    ).toBeVisible();
    fireEvent.click(screen.getByText(controlLabels.configurationReceipt));
    const receipt = screen.getByRole("table", {
      name: controlLabels.configurationReceipt,
    });
    expect(receipt).toHaveTextContent("57600");
    expect(receipt).toHaveTextContent(
      state === "unknown" ? controlLabels.unknown : controlLabels.rejected,
    );
    project([terminal], { ...pending, configurationRevision: "3" });
    expect(receipt).not.toBeInTheDocument();
  },
);

it("keeps wait preferences separate from unavailable serial configuration and control lines", async () => {
  const current = session();
  const observer = observeControlActions();
  const onMode = vi.fn();
  const props = {
    session: {
      ...current,
      capabilities: { ...current.capabilities, configuration: false },
    },
    target,
    operations: [],
    labels: {
      ...controlLabels,
      configurationUnavailable: "No serial configuration",
    },
    invoke: vi.fn(),
    watchActions: observer.watchActions,
    waitForOperation: async (value: Operation) => value,
    writeWaitLabels: {
      title: "Write mode",
      automatic: "Automatic",
      fixed: "Fixed",
    },
    writeWaitMode: "automatic" as const,
    onWriteWaitModeChange: onMode,
  };
  const { rerender } = render(<SessionControls {...props} />);
  expect(screen.getByText("No serial configuration")).toBeVisible();
  expect(screen.queryByLabelText("Baud rate")).not.toBeInTheDocument();
  expect(screen.queryByText("Apply configuration")).not.toBeInTheDocument();
  expect(observer.subscriptions).toHaveLength(0);
  await selectOption("Write mode", "Fixed");
  expect(onMode).toHaveBeenCalledWith("fixed");
  expect(props.invoke).not.toHaveBeenCalled();
  rerender(
    <SessionControls
      {...props}
      session={{ ...props.session, readOnly: true }}
    />,
  );
  expect(screen.getByRole("combobox", { name: "Write mode" })).toBeDisabled();
  rerender(
    <SessionControls
      {...props}
      mode="controls"
      watchActions={allowControlActions}
    />,
  );
  expect(screen.getByRole("button", { name: "DTR on" })).toBeEnabled();
});

it("retains edits across a capability change without accepting old configuration checks", () => {
  const observer = observeControlActions();
  const current = session();
  const panel = (configuration: boolean) => (
    <SessionControls
      session={{
        ...current,
        capabilities: { ...current.capabilities, configuration },
      }}
      target={target}
      operations={[]}
      labels={controlLabels}
      invoke={vi.fn()}
      watchActions={observer.watchActions}
      waitForOperation={async (value) => value}
    />
  );
  const { rerender } = render(panel(true));
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "57600" },
  });
  const previous = observer.subscriptions.at(-1)!;
  rerender(panel(false));
  expect(previous.stopped).toBe(true);
  expect(screen.getByText("Reset configuration")).toBeEnabled();
  rerender(panel(true));
  act(() => observer.publish(previous, () => true));
  expect(screen.getByLabelText("Baud rate")).toHaveValue("57600");
  const apply = screen.getByRole("button", { name: "Apply configuration" });
  expect(apply).toBeDisabled();
  act(() => observer.publish(observer.subscriptions.at(-1)!, () => true));
  expect(apply).toBeEnabled();
});

it("refreshes confirmed values from another view without overwriting local parameter edits", () => {
  const { props, rerender } = setup(session(), "parameters");
  const baud = screen.getByLabelText("Baud rate");
  fireEvent.change(baud, { target: { value: "57600" } });
  const updated = {
    ...props.session,
    revision: "2",
    configurationRevision: "2",
    configuration: {
      ...props.session.configuration,
      baudRate: "38400",
      readWaitMs: "33",
    },
  };
  rerender(
    <SessionControls
      {...props}
      session={updated}
      waitForOperation={async (value) => value}
    />,
  );
  expect(baud).toHaveValue("57600");
  expect(screen.getByLabelText("Read wait (ms)")).toHaveValue("33");
  fireEvent.click(screen.getByRole("button", { name: "Reset configuration" }));
  expect(baud).toHaveValue("38400");
  expect(
    screen.getByRole("button", { name: "Apply configuration" }),
  ).toBeDisabled();
});

it("blocks invalid numeric models and respects configuration and unknown control gates", () => {
  const { invoke, props, rerender } = setup(session(), "parameters");
  const baud = screen.getByLabelText("Baud rate");
  const apply = screen.getByRole("button", { name: "Apply configuration" });
  for (const value of ["0", "18446744073709551616"]) {
    fireEvent.change(baud, { target: { value } });
    expect(baud).toBeInvalid();
    expect(baud).toHaveAccessibleDescription(
      value === "0" ? controlLabels.invalidBaud : controlLabels.baudTooLarge,
    );
    expect(apply).toBeDisabled();
    fireEvent.click(apply);
  }
  rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      mode="controls"
      session={{
        ...session(),
        txGate: "control_unknown",
        controlState: "unknown",
      }}
    />,
  );
  expect(screen.getByRole("button", { name: "DTR on" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Finite BREAK" })).toBeDisabled();
  expect(invoke).not.toHaveBeenCalled();
});

it("shows requested configuration separately from unknown actual fields and real readback", () => {
  const result = {
    ...operation(),
    actionId: "session.configure",
    target,
    result: {
      kind: "configuration" as const,
      value: {
        requested: session().configuration,
        fields: [{ field: "baudRate", status: "unknown" as const }],
        readback: { baudRate: "57600" },
        revision: "2",
        boundaryEventSeq: "9",
        txGate: "ready" as const,
      },
    },
  };
  render(
    <SessionControls
      mode="controls"
      waitForOperation={async (value) => value}
      session={session()}
      target={target}
      operations={[result]}
      watchActions={allowControlActions}
      labels={controlLabels}
      invoke={vi.fn()}
    />,
  );
  openReceipts();
  expect(
    screen.getByRole("table", { name: "Configuration receipt" }),
  ).toHaveTextContent("115200");
  expect(
    screen.getByRole("table", { name: "Configuration receipt" }),
  ).toHaveTextContent("unknown");
  expect(screen.queryByLabelText("Driver readback")).not.toBeInTheDocument();
  fireEvent.click(
    within(screen.getByRole("region", { name: "Receipt" })).getByRole(
      "button",
      { name: /^View details · / },
    ),
  );
  const detail = screen.getByRole("dialog", { name: /^View details · / });
  expect(detail).toHaveTextContent(
    controlLabels.operationText.states.succeeded,
  );
  expect(detail).not.toHaveTextContent(result.operationId);
  const readback = within(detail).getByRole("region", {
    name: "Driver readback",
  });
  expect(readback).toHaveTextContent("57600");
  expect(readback).not.toHaveTextContent("115200");
});

it("never presents application RX as a purgeable buffer and confirms only pending application sends", async () => {
  const { invoke } = setup();
  const trigger = () =>
    screen.getByRole("button", { name: controlLabels.purge });
  await selectOption("Purge direction", "RX");
  await selectOption("Purge scope", "Application");
  expect(trigger()).toBeDisabled();
  expect(screen.getByText(controlLabels.purgeNoRx)).toBeInTheDocument();
  await selectOption("Purge direction", "TX");
  fireEvent.click(trigger());
  const review = within(
    screen.getByRole("dialog", { name: controlLabels.purgeTitle }),
  );
  expect(review.getByText("TX · Application")).toBeInTheDocument();
  expect(review.getByText(controlLabels.purgeApplication)).toBeInTheDocument();
  expect(review.queryByText(controlLabels.purgeDriver)).not.toBeInTheDocument();
  fireEvent.click(review.getByRole("button", { name: "Cancel" }));
  expect(invoke).not.toHaveBeenCalled();
});
it("invalidates a purge review when a writable session changes revision", () => {
  const { props, rerender, invoke } = setup();
  fireEvent.click(screen.getByRole("button", { name: controlLabels.purge }));
  const confirm = screen.getByRole("dialog", {
    name: controlLabels.purgeTitle,
  });
  const old = within(confirm).getByRole("button", {
    name: controlLabels.purge,
  });
  for (const revision of ["2", "1"]) {
    rerender(
      <SessionControls
        {...props}
        waitForOperation={async (v) => v}
        session={{ ...props.session, revision }}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  }
  fireEvent.click(old);
  expect(invoke).not.toHaveBeenCalled();
});
it("shows partial purge effects separately from unknown discarded ranges", () => {
  const { props, rerender } = setup();
  const make = (id: string, partial: boolean): Operation => ({
    ...operation(id),
    target,
    actionId: "session.purge",
    state: partial ? "cancelled" : "succeeded",
    result: {
      kind: "purged",
      value: {
        direction: "both",
        scope: "both",
        outcome: partial ? "partial" : "unknown",
        affectedOperationIds: partial ? ["pending-42"] : [],
        unknownExtent: !partial,
        ranges: partial
          ? []
          : [
              {
                direction: "rx",
                start: "9007199254740993",
                end: "9007199254741001",
              },
            ],
      },
    },
  });
  rerender(
    <SessionControls
      {...props}
      waitForOperation={async (v) => v}
      operations={[make("cancelled-purge", true), make("unknown-purge", false)]}
    />,
  );
  openReceipts();
  expect(
    screen.getByText(
      "RX + TX · Application + Driver · " + controlLabels.partial,
    ),
  ).toBeVisible();
  expect(screen.getByText(controlLabels.purgeUnknownExtent)).toBeVisible();
  fireEvent.click(screen.getByText("Affected sends (1)"));
  expect(screen.getByText("pending-42")).toBeVisible();
  fireEvent.click(screen.getByText("Discarded byte ranges (1)"));
  expect(
    screen.getByText("RX [9007199254740993, 9007199254741001)"),
  ).toBeVisible();
});

it("offers only queue entries executed on the same host and session generation", async () => {
  const { props, rerender, invoke } = setup();
  const item = (id: string, actionId = "session.tx"): Operation => ({
    ...operation(id),
    target,
    actionId,
  });
  rerender(
    <SessionControls
      {...props}
      waitForOperation={async (value) => value}
      operations={[
        {
          ...item("execution", "tx.drain"),
          state: "running",
          executionHostId: "other",
        },
        { ...item("host"), target: { ...target, hostId: "other" } },
        { ...item("id"), target: { ...target, id: "other" } },
        { ...item("session"), target: { ...target, sessionId: "other" } },
        { ...item("epoch"), target: { ...target, sessionEpoch: "2" } },
        item("purged", "session.purge"),
        item("waiting", "tx.waitBoundary"),
        { ...item("valid-tx"), acceptedAt: "2026-11-08T00:00:00.500Z" },
        item("valid-drain", "tx.drain"),
      ]}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("combobox", { name: controlLabels.recentQueue }),
  );
  const choices = await screen.findAllByRole("option");
  expect(choices).toHaveLength(2);
  expect(choices[0]).toHaveTextContent("valid-tx");
  expect(choices[1]).toHaveTextContent("valid-drain");
  await user.click(choices[1]!);
  expect(screen.getByLabelText(controlLabels.throughOperation)).toHaveValue(
    "valid-drain",
  );
  expect(invoke).not.toHaveBeenCalled();
});

it("checks only valid queue waits in read-only mode and honors revoked access", () => {
  const { props, rerender, invoke } = setup({ ...session(), readOnly: true });
  const observer = observeControlActions();
  rerender(
    <SessionControls
      {...props}
      waitForOperation={async (value) => value}
      watchActions={observer.watchActions}
    />,
  );
  const field = screen.getByLabelText(controlLabels.throughOperation);
  const button = screen.getByRole("button", {
    name: controlLabels.waitBoundary,
  });
  const id = "a".repeat(128);
  for (const value of ["  ", id + "x", "bad/id"]) {
    fireEvent.change(field, { target: { value } });
    expect(field).toBeInvalid();
    expect(button).toBeDisabled();
  }
  expect(observer.subscriptions).toHaveLength(0);
  fireEvent.change(field, { target: { value: " " + id + " " } });
  const active = observer.subscriptions.at(-1)!;
  expect(active.inputs).toEqual([
    {
      actionId: "tx.waitBoundary",
      params: { throughOperationId: id, queueWaitMs: "1000" },
      target,
    },
  ]);
  act(() => observer.publish(active, () => true));
  expect(button).toBeEnabled();
  expect(
    screen.getByRole("button", { name: controlLabels.drain }),
  ).toBeDisabled();
  act(() => observer.publish(active, () => false));
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(invoke).not.toHaveBeenCalled();
});

it("does not claim another client's pending queue wait", () => {
  const { props, rerender } = setup();
  const cancel = vi.fn();
  rerender(
    <SessionControls
      {...props}
      waitForOperation={async (value) => value}
      onCancelOperation={cancel}
      operations={[
        {
          ...operation("other"),
          actionId: "tx.waitBoundary",
          target,
          state: "running",
        },
      ]}
    />,
  );
  expect(
    screen.queryByRole("button", { name: controlLabels.cancelBoundary }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: controlLabels.drain }),
  ).toBeDisabled();
  expect(cancel).not.toHaveBeenCalled();
});

it("uses real typed control, finite BREAK, purge, drain and boundary actions", async () => {
  const { invoke } = setup();
  for (const name of [
    "DTR on",
    "RTS off",
    "Finite BREAK",
    "Purge queues",
    "Drain",
  ]) {
    fireEvent.click(screen.getByRole("button", { name }));
    if (name === "Purge queues") {
      const modal = within(
        screen.getByRole("dialog", { name: controlLabels.purgeTitle }),
      );
      expect(invoke).toHaveBeenCalledTimes(3);
      fireEvent.click(modal.getByRole("button", { name }));
    }
    await waitFor(() =>
      expect(screen.getByRole("button", { name })).not.toBeDisabled(),
    );
  }
  fireEvent.change(screen.getByLabelText("Through operation"), {
    target: { value: "transmit-1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Wait boundary" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(6));
  expect(invoke.mock.calls.map((call) => call[0].actionId)).toEqual([
    "session.control",
    "session.control",
    "session.break",
    "session.purge",
    "tx.drain",
    "tx.waitBoundary",
  ]);
  expect(invoke.mock.calls[0]?.[0].params).toEqual({
    line: "dtr",
    value: true,
  });
  expect(invoke.mock.calls[1]?.[0].params).toEqual({
    line: "rts",
    value: false,
  });
  expect(invoke.mock.calls[2]?.[0].params).toEqual({ durationMs: "100" });
  expect(
    screen.getByText("CTS / DSR / RI / CD sampling is unavailable"),
  ).toBeVisible();
});

it("locks only the line owned by the current flow mode and releases it on change", () => {
  const { invoke, props, rerender } = setup();
  for (const [flowControl, owned] of [
    ["rtsCts", "RTS"],
    ["dsrDtr", "DTR"],
    ["xonXoff", null],
    ["none", null],
  ] as const) {
    rerender(
      <SessionControls
        {...props}
        waitForOperation={async (value) => value}
        session={{
          ...props.session,
          configuration: { ...props.session.configuration, flowControl },
        }}
      />,
    );
    for (const line of ["DTR", "RTS"]) {
      for (const level of ["on", "off"]) {
        const button = screen.getByRole("button", { name: `${line} ${level}` });
        if (line === owned) {
          expect(button).toBeDisabled();
          expect(button).toHaveAccessibleDescription(
            line === "RTS" ? "RTS/CTS controls RTS." : "DSR/DTR controls DTR.",
          );
          fireEvent.click(button);
        } else {
          expect(button).toBeEnabled();
          expect(button).not.toHaveAttribute("aria-describedby");
        }
      }
    }
    expect(invoke).not.toHaveBeenCalled();
  }
});

it("names both owners when the driver manages RTS and flow control manages DTR", () => {
  const { invoke, props, rerender } = setup();
  rerender(
    <SessionControls
      {...props}
      waitForOperation={async (value) => value}
      session={{
        ...props.session,
        configuration: {
          ...props.session.configuration,
          flowControl: "dsrDtr",
        },
        capabilities: {
          ...props.session.capabilities,
          driverRs485: {
            rs422: false,
            txRts: true,
            afterRts: false,
            beforeMs: 1,
            afterMs: 2,
            rxDuringTx: false,
          },
        },
      }}
    />,
  );
  for (const line of ["RTS", "DTR"]) {
    const button = screen.getByRole("button", { name: line + " on" });
    expect(button).toHaveAccessibleDescription(
      line === "RTS" ? "Driver controls RTS." : "DSR/DTR controls DTR.",
    );
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(invoke).not.toHaveBeenCalled();
});

it("disables read-only line controls and displays shared BREAK uncertainty", () => {
  const { props, rerender } = setup();
  const receipt = {
    ...operation(),
    target,
    actionId: "session.break",
    result: {
      kind: "break" as const,
      value: {
        assert: { status: "confirmed" as const, at: "2026-11-08T01:00:00Z" },
        clear: { status: "unknown" as const, at: "2026-11-08T01:00:01Z" },
      },
    },
  };
  rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      session={{ ...props.session, readOnly: true }}
      operations={[receipt]}
    />,
  );
  expect(screen.getByRole("button", { name: "DTR on" })).toBeDisabled();
  openReceipts();
  expect(screen.getByLabelText("BREAK receipt")).toHaveTextContent("unknown");
  expect(screen.queryByText(receipt.operationId)).not.toBeInTheDocument();
});

it.each(["parameters", "controls"] as const)(
  "keeps unknown or denied %s actions non-executable while drafts stay editable",
  (mode) => {
    const observer = observeControlActions();
    const invoke = vi.fn();
    render(
      <SessionControls
        mode={mode}
        session={session()}
        target={target}
        operations={[]}
        labels={controlLabels}
        invoke={invoke}
        watchActions={observer.watchActions}
        waitForOperation={async (value) => value}
      />,
    );
    if (mode === "parameters")
      fireEvent.change(screen.getByLabelText("Baud rate"), {
        target: { value: "57600" },
      });
    else
      fireEvent.change(screen.getByLabelText("Through operation"), {
        target: { value: "transmit-1" },
      });
    const names =
      mode === "parameters"
        ? ["Apply configuration"]
        : ["DTR on", "Finite BREAK", "Purge queues", "Drain", "Wait boundary"];
    for (const name of names)
      expect(screen.getByRole("button", { name })).toBeDisabled();
    act(() => observer.publish(observer.subscriptions.at(-1)!, () => false));
    for (const name of names) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(invoke).not.toHaveBeenCalled();
  },
);

it("authorizes each exact action independently with current requested parameters", async () => {
  const observer = observeControlActions();
  const { props, rerender, invoke } = setup();
  rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      watchActions={observer.watchActions}
    />,
  );

  fireEvent.change(screen.getByLabelText("Through operation"), {
    target: { value: "transmit-9" },
  });
  const latest = observer.subscriptions.at(-1)!;
  expect(latest.inputs).toHaveLength(8);
  expect(latest.inputs).toEqual(
    expect.arrayContaining([
      { actionId: "session.break", params: { durationMs: "100" }, target },
      {
        actionId: "session.purge",
        params: { direction: "both", scope: "both" },
        target,
      },
      { actionId: "tx.drain", params: { writeWaitMs: "100" }, target },
      {
        actionId: "tx.waitBoundary",
        params: { throughOperationId: "transmit-9", queueWaitMs: "1000" },
        target,
      },
    ]),
  );
  act(() =>
    observer.publish(
      latest,
      (input) =>
        input.actionId === "session.control" &&
        input.params.line === "dtr" &&
        input.params.value === true,
    ),
  );
  expect(screen.getByRole("button", { name: "DTR on" })).toBeEnabled();
  for (const name of [
    "DTR off",
    "RTS on",
    "Finite BREAK",
    "Purge queues",
    "Drain",
    "Wait boundary",
  ]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
  expect(invoke.mock.calls[0]?.[0]).toMatchObject({
    actionId: "session.control",
    params: { line: "dtr", value: true },
    target,
    expectedRevision: "1",
  });
});

it.each(["parameters", "controls"] as const)(
  "accepts a fresh checked invocation when the %s observation expires",
  async (mode) => {
    const observer = observeControlActions();
    const invoke = vi.fn().mockRejectedValue({ code: "PERMISSION_DENIED" });
    render(
      <SessionControls
        mode={mode}
        session={session()}
        target={target}
        operations={[]}
        labels={controlLabels}
        invoke={invoke}
        watchActions={observer.watchActions}
        waitForOperation={async (value) => value}
      />,
    );
    if (mode === "parameters")
      fireEvent.change(screen.getByLabelText("Baud rate"), {
        target: { value: "57600" },
      });
    const subscription = observer.subscriptions.at(-1)!;
    const name = mode === "parameters" ? "Apply configuration" : "DTR on";
    act(() => observer.publish(subscription, () => true));
    expect(screen.getByRole("button", { name })).toBeEnabled();
    act(() => observer.publish(subscription, () => null));
    expect(screen.getByRole("button", { name })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    expect(invoke.mock.calls[0]?.[0]).toMatchObject({
      actionId: mode === "parameters" ? "session.configure" : "session.control",
      target,
      expectedRevision: "1",
      params:
        mode === "parameters"
          ? { requested: { ...session().configuration, baudRate: "57600" } }
          : { line: "dtr", value: true },
    });
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        controlLabels.failure("PERMISSION_DENIED"),
      ),
    );
    act(() => observer.publish(subscription, () => false));
    expect(screen.getByRole("button", { name })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name }));
    expect(invoke).toHaveBeenCalledOnce();
  },
);

it.each([
  ["Baud rate", "57600", "Apply configuration", "session.configure"],
  ["BREAK duration (ms)", "200", "Finite BREAK", "session.break"],
  ["Purge scope", "driver", "Purge queues", "session.purge"],
  ["Purge direction", "tx", "Purge queues", "session.purge"],
  ["Drain timeout (ms)", "23", "Drain", "tx.drain"],
  ["Queue wait (ms)", "24", "Wait boundary", "tx.waitBoundary"],
  ["Through operation", "transmit-2", "Wait boundary", "tx.waitBoundary"],
])(
  "clears old allowed observation when %s changes",
  async (label, value, button, actionId) => {
    const observer = observeControlActions();
    const { props, rerender, invoke } = setup(
      session(),
      actionId === "session.configure" ? "parameters" : "controls",
    );
    rerender(
      <SessionControls
        waitForOperation={async (value) => value}
        {...props}
        watchActions={observer.watchActions}
      />,
    );
    if (actionId === "session.configure")
      fireEvent.change(screen.getByLabelText("Baud rate"), {
        target: { value: "230400" },
      });
    if (actionId !== "session.configure")
      fireEvent.change(screen.getByLabelText("Through operation"), {
        target: { value: "transmit-1" },
      });
    const old = observer.subscriptions.at(-1)!;
    act(() => observer.publish(old, (input) => input.actionId === actionId));
    expect(screen.getByRole("button", { name: button })).toBeEnabled();
    if (label === "Purge scope")
      await selectOption(label, controlLabels.driver);
    else if (label === "Purge direction")
      await selectOption(label, controlLabels.tx);
    else fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(screen.getByRole("button", { name: button })).toBeDisabled();
    act(() => observer.publish(old, () => true));
    expect(screen.getByRole("button", { name: button })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: button }));
    expect(invoke).not.toHaveBeenCalled();
    act(() =>
      observer.publish(
        observer.subscriptions.at(-1)!,
        (input) => input.actionId === actionId,
      ),
    );
    expect(screen.getByRole("button", { name: button })).toBeEnabled();
  },
);

it("isolates old target and epoch callbacks and disposes StrictMode observations", async () => {
  const observer = observeControlActions();
  const props = {
    mode: "controls" as const,
    session: session(),
    target,
    operations: [],
    labels: controlLabels,
    invoke: vi.fn().mockResolvedValue(operation()),
    watchActions: observer.watchActions,
  };
  const view = render(
    <StrictMode>
      <SessionControls waitForOperation={async (value) => value} {...props} />
    </StrictMode>,
  );
  expect(observer.subscriptions.filter((item) => !item.stopped)).toHaveLength(
    1,
  );
  const first = observer.subscriptions.at(-1)!;
  act(() => observer.publish(first, () => true));
  expect(screen.getByRole("button", { name: "DTR on" })).toBeEnabled();
  view.rerender(
    <StrictMode>
      <SessionControls
        waitForOperation={async (value) => value}
        {...props}
        target={{ ...target, hostId: "other-host" }}
      />
    </StrictMode>,
  );
  expect(first.stopped).toBe(true);
  act(() => observer.publish(first, () => true));
  expect(screen.getByRole("button", { name: "DTR on" })).toBeDisabled();
  const second = observer.subscriptions.at(-1)!;
  act(() => observer.publish(second, () => true));
  view.rerender(
    <StrictMode>
      <SessionControls
        waitForOperation={async (value) => value}
        {...props}
        session={{ ...session(), sessionEpoch: "2", revision: "7" }}
        target={{ ...target, sessionEpoch: "2" }}
      />
    </StrictMode>,
  );
  act(() => observer.publish(second, () => true));
  expect(screen.getByRole("button", { name: "DTR on" })).toBeDisabled();
  const current = observer.subscriptions.at(-1)!;
  expect(current.inputs[0]?.target.sessionEpoch).toBe("2");
  act(() => observer.publish(current, () => true));
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  await waitFor(() => expect(props.invoke).toHaveBeenCalledOnce());
  expect(props.invoke.mock.calls[0]?.[0]).toMatchObject({
    actionId: "session.control",
    params: { line: "dtr", value: true },
    target: { ...target, sessionEpoch: "2" },
    expectedRevision: "7",
  });
  view.unmount();
  expect(observer.subscriptions.every((item) => item.stopped)).toBe(true);
  act(() => observer.publish(current, () => true));
  expect(props.invoke).toHaveBeenCalledOnce();
});

it("clears previous availability when the catalog-filtered watcher changes", () => {
  const { props, rerender, invoke } = setup();
  expect(screen.getByRole("button", { name: "DTR on" })).toBeEnabled();
  const observer = observeControlActions();
  rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      watchActions={observer.watchActions}
    />,
  );
  expect(screen.getByRole("button", { name: "DTR on" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "DTR on" }));
  expect(invoke).not.toHaveBeenCalled();
});

it("samples actual modem inputs on opening the controls", async () => {
  const readInputs = vi.fn().mockResolvedValue({
    sessionId: "session",
    sessionEpoch: "1",
    sampledAt: "2026-11-08T00:00:00Z",
    sampledMonoNs: "123",
    cts: true,
    dsr: false,
    ri: true,
    cd: false,
  });
  render(
    <SessionControls
      mode="controls"
      waitForOperation={async (value) => value}
      session={session()}
      target={target}
      operations={[]}
      labels={controlLabels}
      invoke={vi.fn()}
      watchActions={allowControlActions}
      {...{ readInputs }}
    />,
  );
  await waitFor(() => expect(readInputs).toHaveBeenCalledWith(target));
  await waitFor(() =>
    expect(screen.getByLabelText("Sampled at")).toHaveAttribute(
      "dateTime",
      "2026-11-08T00:00:00Z",
    ),
  );
  expect(screen.queryByText("2026-11-08T00:00:00Z")).not.toBeInTheDocument();
  expect(screen.queryByText("123 ns")).not.toBeInTheDocument();
});

it("polls inputs every 500ms with one actual inflight read and detaches on unmount", async () => {
  vi.useFakeTimers();
  try {
    const sample = {
      sessionId: "session",
      sessionEpoch: "1",
      sampledAt: "2026-11-08T00:00:00Z",
      sampledMonoNs: "123",
      cts: true,
      dsr: false,
      ri: true,
      cd: false,
    };
    let finish!: (value: typeof sample) => void;
    let pending: AbortSignal | undefined;
    const readInputs = vi
      .fn()
      .mockResolvedValueOnce(sample)
      .mockResolvedValueOnce(sample)
      .mockImplementationOnce((_target: unknown, signal?: AbortSignal) => {
        pending = signal;
        return new Promise((done) => {
          finish = done;
        });
      });
    const view = render(
      <SessionControls
        mode="controls"
        waitForOperation={async (value) => value}
        session={session()}
        target={target}
        operations={[]}
        labels={{
          ...controlLabels,
          inputSignals: "Input signals",
          sampledAt: "Sampled at",
          on: "On",
          off: "Off",
        }}
        invoke={vi.fn()}
        watchActions={allowControlActions}
        {...{ readInputs }}
      />,
    );
    await act(async () => {});
    expect(readInputs).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(readInputs).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByRole("button", { name: "Refresh inputs" }),
    ).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(readInputs).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(readInputs).toHaveBeenCalledTimes(3);
    view.unmount();
    expect(pending).toBeUndefined();
    await act(async () => finish(sample));
  } finally {
    vi.useRealTimers();
  }
});
it("clears old input booleans on an unsupported result and retries only after epoch change", async () => {
  vi.useFakeTimers();
  try {
    const sample = {
      sessionId: "session",
      sessionEpoch: "1",
      sampledAt: "2026-11-08T00:00:00Z",
      sampledMonoNs: "123",
      cts: true,
      dsr: false,
      ri: true,
      cd: false,
    };
    const readInputs = vi
      .fn()
      .mockResolvedValueOnce(sample)
      .mockRejectedValueOnce(
        Object.assign(new Error("not supported"), {
          code: "UNSUPPORTED_CAPABILITY",
        }),
      )
      .mockResolvedValue({
        ...sample,
        sessionEpoch: "2",
        sampledAt: "2026-11-08T00:00:01Z",
      });
    const props = {
      mode: "controls" as const,
      target,
      operations: [],
      labels: {
        ...controlLabels,
        inputSignals: "Input signals",
        sampledAt: "Sampled at",
        on: "On",
        off: "Off",
      },
      invoke: vi.fn(),
      watchActions: allowControlActions,
      readInputs,
    };
    const view = render(
      <SessionControls
        waitForOperation={async (value) => value}
        {...props}
        session={session()}
      />,
    );
    await act(async () => {});
    expect(screen.getByLabelText("Sampled at")).toHaveAttribute(
      "dateTime",
      sample.sampledAt,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.getByLabelText("Sampled at")).not.toHaveAttribute("dateTime");
    expect(
      screen.getAllByRole("cell", { name: controlLabels.unknown }),
    ).toHaveLength(4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(readInputs).toHaveBeenCalledTimes(2);
    view.rerender(
      <SessionControls
        waitForOperation={async (value) => value}
        {...props}
        session={{ ...session(), sessionEpoch: "2" }}
        target={{ ...target, sessionEpoch: "2" }}
      />,
    );
    await act(async () => {});
    expect(readInputs).toHaveBeenCalledTimes(3);
    expect(screen.getByLabelText("Sampled at")).toHaveAttribute(
      "dateTime",
      "2026-11-08T00:00:01Z",
    );
  } finally {
    vi.useRealTimers();
  }
});

it("discards a late old-epoch input sample and clears all booleans while disconnected", async () => {
  const sample = {
    sessionId: "session",
    sessionEpoch: "1",
    sampledAt: "2026-11-08T00:00:00Z",
    sampledMonoNs: "123",
    cts: true,
    dsr: false,
    ri: true,
    cd: false,
  };
  let finish!: (value: typeof sample) => void;
  let oldSignal: AbortSignal | undefined;
  const readInputs = vi
    .fn()
    .mockImplementationOnce((_target: unknown, signal?: AbortSignal) => {
      oldSignal = signal;
      return new Promise((done) => {
        finish = done;
      });
    })
    .mockResolvedValue({
      ...sample,
      sessionEpoch: "2",
      sampledAt: "2026-11-08T00:00:01Z",
    });
  const props = {
    mode: "controls" as const,
    target,
    operations: [],
    labels: controlLabels,
    invoke: vi.fn(),
    watchActions: allowControlActions,
    readInputs,
  };
  const view = render(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      session={session()}
    />,
  );
  await waitFor(() => expect(readInputs).toHaveBeenCalledOnce());
  view.rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      session={{ ...session(), sessionEpoch: "2" }}
      target={{ ...target, sessionEpoch: "2" }}
    />,
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Sampled at")).toHaveAttribute(
      "dateTime",
      "2026-11-08T00:00:01Z",
    ),
  );
  expect(oldSignal).toBeUndefined();
  await act(async () => finish(sample));
  expect(screen.getByLabelText("Sampled at")).toHaveAttribute(
    "dateTime",
    "2026-11-08T00:00:01Z",
  );
  view.rerender(
    <SessionControls
      waitForOperation={async (value) => value}
      {...props}
      session={{ ...session(), sessionEpoch: "2", state: "disconnected" }}
      target={{ ...target, sessionEpoch: "2" }}
    />,
  );
  expect(screen.getByLabelText("Sampled at")).not.toHaveAttribute("dateTime");
  expect(
    screen.getAllByRole("cell", { name: controlLabels.unknown }),
  ).toHaveLength(4);
});
