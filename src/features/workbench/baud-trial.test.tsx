import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { NodeTaskContext } from "@serial-workbench/plugin-sdk/node";
import type {
  Lease,
  Operation,
  Target,
  SessionSnapshot,
  StreamReadParams,
  StreamReadResult,
} from "@serial-workbench/contracts";
import { observe as observeBytes } from "../../../packages/plugin-sdk/examples/reference-baud-sync/observe";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { SessionControls } from "./session-controls";
import {
  allowControlActions,
  controlLabels,
} from "./session-controls.test-fixtures";
import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { runBaudTrial, type BaudTrialAccess } from "./baud-trial";
import { operation, session } from "./test-fixtures";

const rates = ["9600", "19200"];
const observe = "swb.market.baud-sync.observe";

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

function fixture(matches = ["19200"]) {
  vi.stubGlobal("crypto", webcrypto);
  const initial = session();
  const target: Target = {
    hostId: "host",
    kind: "session",
    id: initial.sessionId,
    sessionId: initial.sessionId,
    sessionEpoch: initial.sessionEpoch,
  };
  const controller = new AbortController();
  const progress = vi.fn();
  const lease: Lease = {
    leaseId: "trial",
    ownerOperationId: "op-1",
    actorId: operation().actorId,
    kind: "configuration_trial",
    sessionId: initial.sessionId,
    sessionEpoch: initial.sessionEpoch,
    expiresAtMonoNs: "15000000000",
    state: "active",
    executionMode: "interactive",
  };
  let current = initial;
  const publish = vi.fn<(value: SessionSnapshot) => void>();
  const reports = new Map<string, unknown>();
  const plugin = vi.fn(
    async (_op: Operation, snapshot: SessionSnapshot): Promise<unknown> => ({
      status: matches.includes(snapshot.configuration.baudRate)
        ? "matched"
        : "insufficient",
    }),
  );
  const requests = new Map<string, Parameters<BaudTrialAccess["invoke"]>[0]>();
  const pause = vi.fn(() => Promise.resolve());
  const authorize = vi.fn(() => Promise.resolve());
  const access: BaudTrialAccess = {
    readSession: async () => current,
    requireAllowed: authorize,
    checkAction: async ({ actionId, target }) => ({
      actionId,
      target,
      allowed: true,
    }),
    invoke: async (input) => {
      const id = "op-" + (requests.size + 1);
      requests.set(id, input);
      return {
        ...operation(id),
        target,
        actionId: input.actionId,
        state: "queued",
        executionMode: input.executionMode,
      };
    },
    waitForOperation: async (op, signal, until) => {
      signal?.throwIfAborted();
      const receipt: Operation = { ...op, state: "succeeded", revision: "2" };
      const revision = String(Number(current.revision) + 1);
      const released: Lease = { ...lease, state: "released" };
      switch (op.actionId) {
        case "lease.acquire":
          if (until === "terminal") {
            expect(current.lease).toBeUndefined();
            return { ...receipt, result: { kind: "lease", value: released } };
          }
          expect(until).toBe("running");
          current = { ...current, revision, lease };
          publish(current);
          return {
            ...receipt,
            state: "running",
            result: { kind: "lease", value: lease },
          };
        case "session.configure": {
          await pause();
          signal?.throwIfAborted();
          const input = requests.get(op.operationId)!;
          const requested = {
            ...initial.configuration,
            baudRate: current.lease
              ? rates[pause.mock.calls.length - 1]!
              : "19200",
          };
          expect(input).toMatchObject({
            ...(current.lease ? { leaseId: lease.leaseId } : {}),
            expectedRevision: current.revision,
            params: { requested },
          });
          current = {
            ...current,
            revision,
            configurationRevision: revision,
            configuration: requested,
          };
          publish(current);
          return {
            ...receipt,
            result: {
              kind: "configuration",
              value: {
                requested,
                fields: Object.entries(requested).map(([field, actual]) => ({
                  field,
                  actual,
                  status: "applied" as const,
                })),
                readback: requested,
                revision,
                boundaryEventSeq: revision + "0",
                txGate: "ready",
              },
            },
          };
        }
        case observe:
          expect(requests.get(op.operationId)?.params).toEqual({
            boundaryEventSeq: current.revision + "0",
            configurationRevision: current.configurationRevision,
          });
          reports.set(op.operationId, await plugin(op, current));
          return {
            ...receipt,
            result: {
              kind: "reference",
              value: {
                resultRef: {
                  hostId: "host",
                  kind: "plugin_result",
                  id: op.operationId,
                  revision: "1",
                },
              },
            },
          };
        case "lease.release":
          expect(requests.get(op.operationId)?.params).toEqual({
            leaseId: lease.leaseId,
          });
          current = { ...initial, revision, configurationRevision: revision };
          publish(current);
          return { ...receipt, result: { kind: "lease", value: released } };
        default:
          throw new Error("Unexpected action: " + op.actionId);
      }
    },
    readFile: async ({ fileRef }) => {
      const bytes = Buffer.from(JSON.stringify(reports.get(fileRef.id)));
      return {
        fileRef,
        offset: "0",
        nextOffset: String(bytes.length),
        totalBytes: String(bytes.length),
        atEnd: true,
        bytesBase64: bytes.toString("base64"),
        fingerprint: createHash("sha256").update(bytes).digest("hex"),
      };
    },
  };
  const run = () =>
    runBaudTrial(access, initial, target, rates, controller.signal, progress);
  const actions = () => [...requests.values()].map((call) => call.actionId);
  return {
    initial,
    target,
    publish,
    plugin,
    run,
    actions,
    requests,
    progress,
    pause,
    authorize,
    controller,
    access,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("observes each confirmed boundary and reports the unique match only after restoring", async () => {
  const f = fixture();
  expect(await f.run()).toEqual({
    status: "detected",
    baud: "19200",
    configurationRevision: "5",
  });
  expect(f.requests.get("op-1")).toMatchObject({
    expectedRevision: "1",
    executionMode: "interactive",
    params: { kind: "configuration_trial" },
  });
  expect(f.actions()).toEqual([
    "lease.acquire",
    "session.configure",
    observe,
    "session.configure",
    observe,
    "lease.release",
  ]);
  expect(f.progress.mock.calls).toEqual([["9600"], ["19200"]]);
});

it.each([
  { matches: rates, status: "ambiguous" },
  { matches: [], status: "insufficient" },
])("returns $status without suggesting a rate", async ({ matches, status }) => {
  const f = fixture(matches);
  expect(await f.run()).toEqual({ status, configurationRevision: "5" });
  expect(f.actions().at(-1)).toBe("lease.release");
});

it("settles an accepted configuration before releasing when stopped", async () => {
  const f = fixture();
  const pending = gate();
  f.pause.mockReturnValueOnce(pending.wait);
  const result = f.run();
  await vi.waitFor(() => expect(f.pause).toHaveBeenCalledOnce());
  f.controller.abort();
  expect(f.actions()).toEqual(["lease.acquire", "session.configure"]);
  pending.open();
  expect(await result).toMatchObject({
    status: "stopped",
    configurationRevision: "4",
  });
  expect(f.actions()).toEqual([
    "lease.acquire",
    "session.configure",
    "lease.release",
  ]);
});

it("checks automatic restoration after release loses the expiry race and discards the result", async () => {
  const f = fixture();
  const wait = f.access.waitForOperation;
  const read = vi.spyOn(f.access, "readSession");
  f.access.waitForOperation = async (op, signal, until) => {
    const done = await wait(op, signal, until);
    if (op.actionId === "lease.release") {
      read.mockClear();
      throw { code: "LEASE_EXPIRED" };
    }
    if (until === "terminal" && done.result?.kind === "lease")
      return {
        ...done,
        result: {
          kind: "lease",
          value: { ...done.result.value, state: "expired" },
        },
      };
    return done;
  };
  await expect(f.run()).rejects.toMatchObject({
    code: "AUTOMATION_SESSION_CHANGED",
  });
  expect(read).toHaveBeenCalledOnce();
});

it("rejects a confirmed candidate if the restored readback differs", async () => {
  const f = fixture();
  const read = f.access.readSession;
  f.access.readSession = async (...args) => {
    const snapshot = await read(...args);
    return snapshot.revision === "5"
      ? {
          ...snapshot,
          configuration: { ...snapshot.configuration, baudRate: "19200" },
        }
      : snapshot;
  };
  await expect(f.run()).rejects.toMatchObject({
    code: "BAUD_TRIAL_RESTORE_FAILED",
  });
});

it("stopping during permission checks admits no lease or configuration", async () => {
  const f = fixture();
  const pending = gate();
  f.authorize.mockReturnValueOnce(pending.wait);
  const result = f.run();
  await vi.waitFor(() => expect(f.authorize).toHaveBeenCalled());
  f.controller.abort();
  pending.open();
  await expect(result).resolves.toMatchObject({ status: "stopped" });
  expect(f.actions()).toEqual([]);
});

function trialView(f: ReturnType<typeof fixture>, snapshot = f.initial) {
  return (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SessionControls
        session={snapshot}
        target={f.target}
        operations={[]}
        labels={controlLabels}
        invoke={f.access.invoke}
        watchActions={allowControlActions}
        waitForOperation={f.access.waitForOperation}
        baudTrial={f.access}
      />
    </I18nContext.Provider>
  );
}

it("clears the previous consent after editing the configuration or the candidate rates", async () => {
  const f = fixture();
  render(trialView(f));
  const consent = screen.getByRole("checkbox", {
    name: en["baudTrial.confirm"],
  });
  const start = screen.getByRole("button", { name: en["baudTrial.start"] });
  fireEvent.click(consent);
  expect(start).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Baud rate"), {
    target: { value: "57600" },
  });
  expect(consent).not.toBeChecked();
  expect(start).toBeDisabled();
  expect(screen.getByText(en["baudTrial.draft"])).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: controlLabels.resetConfiguration }),
  );
  expect(start).toBeDisabled();
  fireEvent.click(consent);
  fireEvent.change(screen.getByLabelText(en["baudTrial.rates"]), {
    target: { value: rates.join(", ") },
  });
  expect(start).toBeDisabled();
  expect(consent).not.toBeChecked();
  expect(f.actions()).toEqual([]);
});

it("keeps stop reachable and waits for release before returning focus to the rates", async () => {
  const f = fixture();
  const pending = gate();
  f.pause.mockReturnValueOnce(pending.wait);
  const { rerender } = render(trialView(f));
  f.publish.mockImplementation((value) => rerender(trialView(f, value)));
  const input = screen.getByLabelText(en["baudTrial.rates"]);
  fireEvent.change(input, { target: { value: rates.join(", ") } });
  fireEvent.click(
    screen.getByRole("checkbox", { name: en["baudTrial.confirm"] }),
  );
  const start = screen.getByRole("button", { name: en["baudTrial.start"] });
  start.focus();
  fireEvent.click(start);
  await waitFor(() => expect(f.pause).toHaveBeenCalledOnce());
  const stop = screen.getByRole("button", { name: en["baudTrial.stop"] });
  expect(stop).toHaveFocus();
  expect(fireEvent.keyDown(stop, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(stop, { key: "Enter", isComposing: true })).toBe(
    false,
  );
  fireEvent.click(stop);
  expect(stop).toBeDisabled();
  expect(screen.getByText(en["baudTrial.stopping"])).toBeVisible();
  expect(f.actions()).toEqual(["lease.acquire", "session.configure"]);
  pending.open();
  await screen.findByText(en["baudTrial.stopped"]);
  expect(f.actions()).toEqual([
    "lease.acquire",
    "session.configure",
    "lease.release",
  ]);
  expect(input).toHaveFocus();
  expect(input).toHaveValue("9600, 19200");
  expect(screen.getByLabelText("Baud rate")).toHaveValue("115200");
  expect(
    screen.queryByRole("button", { name: en["baudTrial.apply"] }),
  ).toBeNull();
});

it("keeps trial readbacks out of the draft until the operator accepts a restored, unique plugin match", async () => {
  const f = fixture();
  f.plugin.mockImplementation(async (op, current) => {
    const params = f.requests.get(op.operationId)!.params!;
    const boundary = Number(params.boundaryEventSeq);
    const source = {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: current.sessionId,
      sessionEpoch: current.sessionEpoch,
      configurationRevision: current.configurationRevision,
      time: {
        clockId: "clock",
        sourceMonoNs: "1",
        receivedWallTime: "2026-11-09T00:00:00Z",
        precision: {
          source: "host_read",
          resolutionNs: "1",
          syncMethod: "none",
        },
      },
    } as const;
    const read = async ({
      startEventSeq,
    }: StreamReadParams): Promise<StreamReadResult> => {
      const nextEventSeq = String(boundary + 2);
      if (startEventSeq === nextEventSeq)
        return { events: [], nextEventSeq, hasMore: false };
      expect(startEventSeq).toBe(String(boundary));
      const data = current.configuration.baudRate === "19200" ? "UUUU" : "UUUX";
      return {
        events: [
          {
            ...source,
            eventSeq: startEventSeq,
            kind: "configuration_boundary",
            payload: {
              revision: current.configurationRevision,
              certainty: "confirmed",
              receiptRef: {
                hostId: "host",
                kind: "operation",
                id: current.revision,
              },
            },
          },
          {
            ...source,
            eventSeq: String(boundary + 1),
            kind: "rx",
            payload: { byteStart: "0", byteEnd: "4", bytesBase64: btoa(data) },
          },
        ],
        nextEventSeq,
        hasMore: false,
      };
    };
    return observeBytes(
      {
        protocolVersion: "1.0",
        hostId: "host",
        instanceEpoch: "1",
        actorId: op.actorId,
        requestId: op.requestId,
        requestContext: "test",
        actionId: op.actionId,
        target: op.target,
        params,
        revealTarget: { pageId: "workbench" },
      },
      { signal: f.controller.signal, streams: { read } } as NodeTaskContext,
    );
  });
  const invoke = vi.fn(f.access.invoke);
  const applied = vi.fn();
  const view = (snapshot: SessionSnapshot) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <SessionControls
        session={snapshot}
        target={f.target}
        operations={[]}
        labels={controlLabels}
        invoke={invoke}
        onConfigurationApplied={applied}
        watchActions={allowControlActions}
        waitForOperation={f.access.waitForOperation}
        baudTrial={f.access}
      />
    </I18nContext.Provider>
  );
  const { rerender } = render(view(f.initial));
  f.publish.mockImplementation((next) => rerender(view(next)));
  const baud = screen.getByLabelText("Baud rate");
  fireEvent.change(screen.getByLabelText(en["baudTrial.rates"]), {
    target: { value: rates.join(", ") },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: en["baudTrial.confirm"] }),
  );
  fireEvent.click(screen.getByRole("button", { name: en["baudTrial.start"] }));
  await waitFor(() => expect(f.plugin).toHaveBeenCalled());
  expect(baud).toBeDisabled();
  expect(baud).toHaveValue("115200");
  const fill = await screen.findByRole(
    "button",
    { name: en["baudTrial.apply"] },
    { timeout: 4000 },
  );
  expect(f.actions().at(-1)).toBe("lease.release");
  expect(baud).toHaveValue("115200");
  fireEvent.click(fill);
  expect(baud).toHaveFocus();
  expect(baud).toHaveValue("19200");
  expect(invoke).not.toHaveBeenCalled();
  expect(applied).not.toHaveBeenCalled();
  const apply = screen.getByRole("button", { name: "Apply configuration" });
  expect(apply).toBeEnabled();
  fireEvent.click(apply);
  await waitFor(() =>
    expect(applied).toHaveBeenCalledWith({
      ...f.initial.configuration,
      baudRate: "19200",
    }),
  );
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke.mock.calls[0]![0]).toMatchObject({
    actionId: "session.configure",
    expectedRevision: "5",
  });
  expect(invoke.mock.calls[0]![0].leaseId).toBeUndefined();
});
