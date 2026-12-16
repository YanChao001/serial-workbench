import { createHash, webcrypto } from "node:crypto";
import type { Lease, Operation, Target } from "@serial-workbench/contracts";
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
            baudRate: rates[pause.mock.calls.length - 1]!,
          };
          expect(input).toMatchObject({
            leaseId: lease.leaseId,
            expectedRevision: current.revision,
            params: { requested },
          });
          current = {
            ...current,
            revision,
            configurationRevision: revision,
            configuration: requested,
          };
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
          return { ...receipt, result: { kind: "lease", value: released } };
        default:
          throw new Error("Unexpected action: " + op.actionId);
      }
    },
    readFile: async ({ fileRef }) => {
      const status = matches.includes(current.configuration.baudRate)
        ? "matched"
        : "insufficient";
      const bytes = Buffer.from(JSON.stringify({ status }));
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
