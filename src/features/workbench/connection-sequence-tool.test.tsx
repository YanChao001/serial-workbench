import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, SessionSnapshot } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue } from "@/providers/host-context";
import { I18nContext } from "@/providers/i18n-context";
import ConnectionSequenceTool from "./connection-sequence-tool";
import { operation, session } from "./test-fixtures";

afterEach(cleanup);

const opened = session();
const device = { hostId: "host", deviceId: opened.deviceId, systemName: "A" };
const root: Operation = {
  ...operation("sequence"),
  actionId: "swb.builtin.automation.connect",
  target: { hostId: device.hostId, kind: "device", id: device.deviceId },
  executionMode: "independent",
  state: "cancelled",
};
// A sequence can be cancelled after its open step succeeded.
const child: Operation = {
  ...operation("open"),
  actionId: "device.open",
  target: root.target,
  rootOperationId: root.operationId,
  admission: {
    kind: "child",
    parentOperationId: root.operationId,
    taskContextDigest: "0".repeat(64),
    childKey: "1",
  },
  result: {
    kind: "opened",
    value: {
      sessionId: opened.sessionId,
      sessionEpoch: opened.sessionEpoch,
      revision: opened.revision,
      reused: false,
    },
  },
};

it.each(["confirm", "operation", "reply", "error", "unmount", "current"])(
  "shows only the session still owned by the inspected sequence (%s)",
  async (change) => {
    let confirm!: (allowed: boolean) => void;
    const approval = new Promise<boolean>((resolve) => {
      confirm = resolve;
    });
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const adopt = vi.fn(async () => {
      await waiting;
      if (change === "error") throw { code: "EPOCH_MISMATCH" };
      return { kind: "session", value: opened };
    });
    const inspect = vi.fn();
    const panel = (
      sessions: SessionSnapshot[],
      operations: Operation[] = [root, child],
    ) => {
      const host = {
        connection: { attachment: { actorId: root.actorId } },
        state: { sessions, operations, devices: [], operationSummaries: [] },
        connectionSequenceIntent: change === "confirm" ? undefined : adopt,
      } as unknown as HostContextValue;
      return (
        <I18nContext.Provider
          value={{ language: "en", t: createTranslator(en) }}
        >
          <ConnectionSequenceTool
            host={host}
            device={device}
            configuration={opened.configuration}
            canOpen={!sessions.length}
            beforeInspect={() => approval}
            inspectSession={inspect}
          />
        </I18nContext.Provider>
      );
    };
    const next = { ...opened, sessionEpoch: "2" };
    const view = render(panel(change === "confirm" ? [opened] : []));
    fireEvent.click(screen.getByRole("button", { name: "Show session" }));
    if (change === "confirm") view.rerender(panel([next]));
    if (change === "operation") {
      const newer: Operation = {
        ...root,
        operationId: "next",
        rootOperationId: "next",
        acceptedAt: "2026-11-08T00:00:01Z",
        state: "running",
      };
      view.rerender(panel([], [newer, root, child]));
    }
    await act(async () => confirm(true));
    if (change === "confirm" || change === "operation") {
      expect(adopt).not.toHaveBeenCalled();
    } else {
      expect(adopt).toHaveBeenCalledOnce();
      if (change === "unmount") view.unmount();
      else view.rerender(panel([change === "current" ? opened : next]));
    }
    if (change === "reply") {
      expect(
        screen.queryByRole("button", { name: "Show session" }),
      ).not.toBeInTheDocument();
      view.rerender(panel([opened]));
      expect(
        screen.getByRole("button", { name: "Show session" }),
      ).toBeEnabled();
    }
    await act(async () => finish());
    expect(inspect).toHaveBeenCalledTimes(change === "current" ? 1 : 0);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);
