import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TX_MAX_BYTES } from "@serial-workbench/contracts";
import type {
  DeviceDescriptor,
  Operation,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import { LOCALES, type Language } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue } from "@/providers/host-context";
import { I18nContext } from "@/providers/i18n-context";
import BroadcastSendTool, { type BroadcastMemory } from "./broadcast-send-tool";
import { actionCatalog, operation, session } from "./test-fixtures";

afterEach(cleanup);

const port = (id: string) => ({ ...session(id), deviceId: id });
const a = port("Port-A");
const b = port("Port-B");
const c = port("Port-C");

function leased(state: "active" | "revoking"): SessionSnapshot {
  return {
    ...b,
    lease: {
      kind: "file_protocol",
      state,
      leaseId: "transfer",
      actorId: "sender",
      sessionId: b.sessionId,
      sessionEpoch: b.sessionEpoch,
      ownerOperationId: "operation",
      executionMode: "independent",
      expiresAtMonoNs: "5000",
    },
  };
}

function setup(
  initial: SessionSnapshot[],
  language: Language = "en",
  devices: DeviceDescriptor[] = [],
) {
  const t = createTranslator(LOCALES[language].messages);
  const memory: BroadcastMemory = new Map();
  const checkAction = vi.fn<HostContextValue["checkAction"]>(async (input) => ({
    ...input,
    allowed: true,
  }));
  const invoke = vi.fn<HostContextValue["invoke"]>(
    async ({ target }): Promise<Operation> => ({
      ...operation("tx-" + target.id, target.id),
      actionId: "session.tx",
      target,
      executionMode: "independent",
      state: "cancelled",
    }),
  );
  const waitForOperation = vi.fn<HostContextValue["waitForOperation"]>();
  const query = vi.fn().mockRejectedValue(new Error("Transport unavailable"));
  const panel = (sessions: SessionSnapshot[]) => {
    const host = {
      connection: {
        attachment: { hostId: "host" },
        client: { query },
        buildQuery: (actionId: string, _target: unknown, params: unknown) => ({
          actionId,
          params,
        }),
      },
      waitForOperation,
      state: { status: "ready", sessions, devices, catalog: actionCatalog },
      checkAction,
      watchActions: () => () => {},
      invoke,
    } as unknown as HostContextValue;
    return (
      <I18nContext.Provider value={{ language, t }}>
        <BroadcastSendTool host={host} memory={memory} scope="host" />
      </I18nContext.Provider>
    );
  };
  const view = render(panel(initial));
  const checkbox = ({ deviceId }: SessionSnapshot) =>
    screen.getByRole("checkbox", { name: new RegExp(deviceId) });
  const reset = () =>
    screen.queryByRole("button", { name: t("broadcastSend.resetTargets") });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "AA" } });
  return {
    update: (sessions: SessionSnapshot[]) => view.rerender(panel(sessions)),
    checkbox,
    get confirm() {
      return screen.getByRole("button", {
        name: (name) =>
          name === t("broadcastSend.confirm") ||
          name === t("broadcastSend.resend"),
      });
    },
    reset,
    checkAction,
    invoke,
    waitForOperation,
    query,
    hint: t("broadcastSend.openTwo"),
  };
}

it.each(["zh", "en"] as const)(
  "explains when no broadcast port is writable in %s",
  (language) => {
    const { confirm, hint } = setup(
      [
        { ...a, readOnly: true },
        leased("active"),
        { ...c, txGate: "control_unknown" },
      ],
      language,
    );
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByText(hint)).toBeVisible();
    expect(confirm).toBeDisabled();
  },
);

it("keeps matching port names distinct when a target temporarily stops accepting writes", () => {
  const devices = [a, b].map(
    ({ deviceId, capabilities }): DeviceDescriptor => ({
      hostId: "host",
      deviceId,
      systemName: "COM11",
      capabilities,
      fingerprint: { transport: "serial", evidence: "unreliable" },
    }),
  );
  const ui = setup([a, b], "en", devices);
  expect(screen.getByText("COM11 · Port-A")).toBeVisible();
  expect(screen.getByText("COM11 · Port-B")).toBeVisible();
  fireEvent.click(ui.checkbox(b));
  ui.update([b, { ...a, readOnly: true }]);
  expect(ui.checkbox(b)).toBeChecked();
  expect(screen.getByText("COM11 · Port-B")).toBeVisible();
  expect(ui.invoke).not.toHaveBeenCalled();
});

it("blocks the entire selection while a port is configuring and uses its restored revision", async () => {
  const ui = setup([a, b]);
  fireEvent.click(ui.checkbox(a));
  fireEvent.click(ui.checkbox(b));
  expect(ui.confirm).toBeEnabled();
  ui.confirm.focus();
  ui.update([a, { ...b, txGate: "configuration_pending" }]);
  expect(
    screen
      .getByText(/1 of 2 selected ports writable/)
      .closest('[role="status"]'),
  ).toHaveFocus();
  expect(screen.queryByText(/Not sent\./)).not.toBeInTheDocument();
  expect(ui.confirm).toBeDisabled();
  expect(ui.reset()).toBeVisible();
  expect(ui.confirm).toHaveAccessibleDescription(
    /1 of 2 selected ports writable/,
  );
  fireEvent.click(ui.confirm);
  expect(ui.checkAction).not.toHaveBeenCalled();
  expect(ui.invoke).not.toHaveBeenCalled();

  ui.update([a, { ...b, revision: "3" }]);
  expect(ui.checkbox(b)).toBeChecked();
  expect(ui.reset()).toBeNull();
  expect(ui.confirm).toBeEnabled();
  expect(ui.invoke).not.toHaveBeenCalled();
  fireEvent.click(ui.confirm);
  await waitFor(() => expect(ui.invoke).toHaveBeenCalledTimes(2));
  expect(
    ui.invoke.mock.calls.map(([call]) => [
      call.target.id,
      call.expectedRevision,
    ]),
  ).toEqual([
    [a.sessionId, "1"],
    [b.sessionId, "3"],
  ]);
});

it("keeps a leased selection until explicitly removed even when another port is checked", async () => {
  const ui = setup([a, b, c]);
  for (const target of [a, b, c]) fireEvent.click(ui.checkbox(target));
  ui.update([a, leased("active"), c]);
  expect(ui.confirm).toBeDisabled();
  fireEvent.click(ui.checkbox(c));
  fireEvent.click(ui.checkbox(c));
  ui.update([a, leased("revoking"), c]);
  expect(ui.confirm).toBeDisabled();
  fireEvent.click(ui.confirm);
  expect(ui.checkAction).not.toHaveBeenCalled();
  expect(ui.confirm).toHaveAccessibleDescription(
    /2 of 3 selected ports writable/,
  );
  fireEvent.click(ui.reset()!);
  expect(ui.checkbox(a)).toHaveFocus();
  expect(ui.reset()).toBeNull();
  expect(ui.confirm).toBeEnabled();
  ui.update([a, b, c]);
  expect(ui.checkbox(b)).not.toBeChecked();
  fireEvent.click(ui.confirm);
  await waitFor(() => expect(ui.invoke).toHaveBeenCalledTimes(2));
  expect(ui.invoke.mock.calls.map(([call]) => call.target.id)).toEqual([
    a.sessionId,
    c.sessionId,
  ]);
});

it("keeps stopped and unknown receipts and only rechecks the selected operation on request", async () => {
  const ui = setup([a, b]);
  ui.invoke.mockImplementation(async ({ target }): Promise<Operation> => ({
    ...operation("tx-" + target.id, target.id),
    actionId: "session.tx",
    target,
    executionMode: "independent",
    state: "queued",
  }));
  ui.waitForOperation.mockImplementation(async (admitted, _signal, until) => {
    // 默认只等成功时，Host 控制器会将非成功终态转为异常。
    if (until !== "terminal") throw new Error("Operation did not succeed");
    const stopped = admitted.target.id === a.sessionId;
    return {
      ...admitted,
      revision: "2",
      state: stopped ? "cancelled" : "unknown",
      result: {
        kind: "tx",
        value: {
          operationId: admitted.operationId,
          sessionId: admitted.target.id,
          sessionEpoch: "1",
          outcome: stopped ? "rejected" : "unknown",
          bytesBase64: "qrs=",
          byteStart: "0",
          byteEnd: "2",
          acceptedRanges: stopped ? [] : [{ start: "0", end: "1" }],
          unknownRanges: stopped ? [] : [{ start: "1", end: "2" }],
          peerAcknowledged: false,
        },
      },
    };
  });

  fireEvent.change(screen.getByRole("textbox"), { target: { value: "AA BB" } });
  fireEvent.click(ui.checkbox(a));
  fireEvent.click(ui.checkbox(b));
  fireEvent.click(ui.confirm);
  await waitFor(() => expect(ui.confirm).toBeEnabled());
  expect(ui.waitForOperation).toHaveBeenCalledTimes(2);
  expect(ui.confirm).toHaveAccessibleName("Send again to all selected ports");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "AA " } });
  expect(ui.confirm).toHaveAccessibleDescription(
    /all selected ports, including those that may already have received data/,
  );
  expect(ui.query).not.toHaveBeenCalled();
  const stopped = screen.getByText("tx-Port-A").closest("li");
  const unknown = screen.getByText("tx-Port-B").closest("li");
  expect(stopped).toHaveTextContent("Stopped");
  expect(stopped).toHaveTextContent("0 bytes accepted · 0 bytes unconfirmed");
  expect(unknown).toHaveTextContent("1 bytes accepted · 1 bytes unconfirmed");
  expect(screen.queryByRole("button", { name: "Stop this port" })).toBeNull();

  const recheck = screen.getByRole("button", { name: "Check this receipt" });
  recheck.focus();
  fireEvent.click(recheck);
  expect(unknown).toHaveFocus();
  await waitFor(() => expect(ui.confirm).toBeEnabled());
  expect(ui.query).toHaveBeenCalledTimes(1);
  expect(ui.query.mock.calls[0]?.[0]).toMatchObject({
    actionId: "operation.get",
    params: { operationId: "tx-Port-B" },
  });
  expect(unknown).toHaveTextContent("1 bytes accepted · 1 bytes unconfirmed");
  expect(ui.invoke).toHaveBeenCalledTimes(2);
});

it.each([
  ["configuration pending", { txGate: "configuration_pending" }],
  ["session revision", { revision: "2" }],
  ["configuration revision", { configurationRevision: "5" }],
  ["reopened session", { sessionEpoch: "2" }],
  ["read-only", { readOnly: true }],
  ["leased", { lease: leased("active").lease }],
] as const)(
  "withdraws only a pending broadcast on %s, even if the port recovers",
  async (_, change) => {
    const ui = setup([a, b]);
    let release!: () => void;
    const hold = new Promise<void>((done) => {
      release = done;
    });
    ui.checkAction.mockImplementation(async (input) => {
      if (input.target.id === a.sessionId) await hold;
      return { ...input, allowed: true };
    });
    fireEvent.click(ui.checkbox(a));
    fireEvent.click(ui.checkbox(b));
    fireEvent.click(ui.confirm);
    await screen.findByText("tx-Port-B");
    ui.update([{ ...a, ...change }, b]);
    ui.update([a, b]);
    release();
    await waitFor(() => expect(ui.confirm).toBeEnabled());
    expect(ui.invoke.mock.calls.map(([call]) => call.target.id)).toEqual([
      b.sessionId,
    ]);
    expect(screen.getByText("Not sent")).toBeVisible();
    expect(screen.getByText("tx-Port-B")).toBeVisible();
  },
);

it("keeps the selected port and generation visible when it is replaced", () => {
  const ui = setup([a, b]);
  fireEvent.click(ui.checkbox(a));
  fireEvent.click(ui.checkbox(b));
  ui.update([{ ...a, sessionEpoch: "2" }, b]);
  expect(ui.checkbox(a)).not.toBeChecked();
  expect(ui.confirm).toBeDisabled();
  expect(screen.getByText("Port-A · session generation 1")).toBeVisible();
  fireEvent.click(ui.reset()!);
  expect(ui.reset()).toBeNull();
  expect(ui.confirm).toBeDisabled();
});

it("validates the full broadcast payload without clipping input to the repeat-send limit", () => {
  const ui = setup([a, b]);
  fireEvent.click(ui.checkbox(a));
  fireEvent.click(ui.checkbox(b));
  const editor = screen.getByRole("textbox");
  const maximum = "AB ".repeat(TX_MAX_BYTES);
  fireEvent.change(editor, { target: { value: maximum } });
  expect(ui.confirm).toBeEnabled();
  expect(screen.getByText("First 64 bytes")).toBeVisible();
  fireEvent.change(editor, { target: { value: maximum + "CD" } });
  expect(ui.confirm).toBeDisabled();
  expect(editor).toHaveAccessibleDescription(
    "Send up to " + TX_MAX_BYTES + " bytes per port.",
  );
  expect(ui.invoke).not.toHaveBeenCalled();
});
