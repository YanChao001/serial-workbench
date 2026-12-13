import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, SessionSnapshot } from "@serial-workbench/contracts";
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

function setup(initial: SessionSnapshot[], language: Language = "en") {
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
  const panel = (sessions: SessionSnapshot[]) => {
    const host = {
      connection: { attachment: { hostId: "host" } },
      state: { status: "ready", sessions, devices: [], catalog: actionCatalog },
      checkAction,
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
  const confirm = screen.getByRole("button", {
    name: t("broadcastSend.confirm"),
  });
  const reset = () =>
    screen.queryByRole("button", { name: t("broadcastSend.resetTargets") });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "AA" } });
  return {
    update: (sessions: SessionSnapshot[]) => view.rerender(panel(sessions)),
    checkbox,
    confirm,
    reset,
    checkAction,
    invoke,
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

it("blocks the entire selection while a port is configuring and uses its restored revision", async () => {
  const ui = setup([a, b]);
  fireEvent.click(ui.checkbox(a));
  fireEvent.click(ui.checkbox(b));
  expect(ui.confirm).toBeEnabled();
  ui.update([a, { ...b, txGate: "configuration_pending" }]);
  expect(ui.confirm).toBeDisabled();
  expect(ui.reset()).toBeVisible();
  expect(screen.getByText(ui.hint)).toBeVisible();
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
  fireEvent.click(ui.reset()!);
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
