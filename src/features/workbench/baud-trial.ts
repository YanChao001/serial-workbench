import type {
  Operation,
  SessionSnapshot,
  Target,
} from "@serial-workbench/contracts";
import { delayWithSignal, hostAbortError } from "@serial-workbench/host-client";
import { matchesSessionOperation } from "@/lib/host-target";
import { requestOperationCancel } from "@/lib/operation-cancel";
import { isRecord } from "@/lib/settings-model";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { validTrialRates } from "./baud-trial-rates";
import { CONFIG_FIELDS, sameSerialConfiguration } from "./serial-configuration";
import { readPluginResult } from "./uart-waveform-model";

export const baudTrialAction = "swb.market.baud-sync.observe";

export type BaudTrialAccess = Pick<
  HostContextValue,
  "checkAction" | "invoke" | "waitForOperation" | "readFile"
> & {
  requireAllowed(input: HostInvocation, signal?: AbortSignal): Promise<void>;
  readSession(target: Target, signal?: AbortSignal): Promise<SessionSnapshot>;
};

type Result = {
  status: "detected" | "ambiguous" | "insufficient" | "stopped";
  baud?: string;
  configurationRevision: string;
};

function changed(): never {
  throw { code: "AUTOMATION_SESSION_CHANGED" };
}

function ownsTrial(current: SessionSnapshot, owner: Operation) {
  const lease = current.lease;
  return lease?.kind === "configuration_trial" &&
    lease.state === "active" &&
    lease.ownerOperationId === owner.operationId &&
    lease.actorId === owner.actorId &&
    lease.sessionId === current.sessionId &&
    lease.sessionEpoch === current.sessionEpoch
    ? lease.leaseId
    : undefined;
}

export async function runBaudTrial(
  access: BaudTrialAccess,
  session: SessionSnapshot,
  target: Target,
  rates: readonly string[],
  signal: AbortSignal,
  onProgress: (rate: string) => void,
): Promise<Result> {
  const original = session.configuration;
  if (
    !validTrialRates(rates) ||
    original.dataBits !== "8" ||
    original.parity !== "none" ||
    original.stopBits !== "one" ||
    target.kind !== "session" ||
    target.id !== session.sessionId ||
    target.sessionId !== session.sessionId ||
    target.sessionEpoch !== session.sessionEpoch
  )
    throw { code: "INVALID_ARGUMENT" };

  async function snapshot(waiting?: AbortSignal) {
    const current = await access.readSession(target, waiting);
    if (
      current.deviceId !== session.deviceId ||
      current.sessionId !== session.sessionId ||
      current.sessionEpoch !== session.sessionEpoch ||
      current.state !== "open" ||
      !current.capabilities.configuration ||
      current.txGate !== "ready" ||
      current.readOnly
    )
      changed();
    return current;
  }

  async function submit(input: HostInvocation, waiting?: AbortSignal) {
    await access.requireAllowed(input, waiting);
    waiting?.throwIfAborted();
    // Keep the receipt even when Stop arrives while Host is accepting the request.
    const accepted = await access.invoke(input);
    if (
      !matchesSessionOperation(accepted, target) ||
      accepted.actionId !== input.actionId
    )
      throw { code: "INVALID_OPERATION_RESULT" };
    return accepted;
  }

  let owner: Operation | undefined;
  let leaseId: string | undefined;
  let restored = session;
  let expired = false;
  async function restore(owner: Operation) {
    try {
      if (leaseId) {
        const release = await submit({
          actionId: "lease.release",
          target,
          params: { leaseId },
          executionMode: "interactive",
        });
        await access.waitForOperation(release);
      } else {
        await requestOperationCancel(access, owner);
      }
    } catch {
      // Release can race automatic expiry, and cancellation can race rejection.
      // Only the original operation and fresh session readback can confirm restoration.
    }
    try {
      const terminal = await access.waitForOperation(
        owner,
        undefined,
        "terminal",
      );
      const restored = await snapshot();
      const finalLease =
        terminal.result?.kind === "lease" ? terminal.result.value : undefined;
      expired = finalLease?.state === "expired";
      if (
        (leaseId &&
          (terminal.state !== "succeeded" ||
            finalLease?.leaseId !== leaseId ||
            (!expired && finalLease.state !== "released"))) ||
        restored.lease?.state === "active" ||
        restored.lease?.state === "revoking" ||
        !sameSerialConfiguration(restored.configuration, original)
      )
        changed();
      return restored;
    } catch {
      throw { code: "BAUD_TRIAL_RESTORE_FAILED" };
    }
  }

  const matches: string[] = [];
  let revision = session.configurationRevision;
  try {
    signal.throwIfAborted();
    const before = await snapshot(signal);
    if (
      before.revision !== session.revision ||
      before.configurationRevision !== revision ||
      !sameSerialConfiguration(before.configuration, original) ||
      before.lease?.state === "active" ||
      before.lease?.state === "revoking"
    )
      changed();

    owner = await submit(
      {
        actionId: "lease.acquire",
        target,
        params: { kind: "configuration_trial", ttlMs: "15000" },
        expectedRevision: before.revision,
        executionMode: "interactive",
      },
      signal,
    );
    await access.waitForOperation(owner, signal, "running");
    // Running can precede publication of the active lease.
    const acquiring = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    while (!leaseId) {
      const current = await snapshot(acquiring);
      leaseId = ownsTrial(current, owner);
      if (!leaseId) await delayWithSignal(25, acquiring, hostAbortError);
    }

    for (const rate of rates) {
      signal.throwIfAborted();
      const current = await snapshot(signal);
      if (
        ownsTrial(current, owner) !== leaseId ||
        current.configurationRevision !== revision
      )
        changed();
      onProgress(rate);
      const requested = { ...original, baudRate: rate };
      const configure = await submit(
        {
          actionId: "session.configure",
          target,
          params: { requested },
          leaseId,
          expectedRevision: current.revision,
          executionMode: "interactive",
        },
        signal,
      );
      const applied = await access.waitForOperation(configure);
      signal.throwIfAborted();
      if (applied.result?.kind !== "configuration") changed();
      const receipt = applied.result.value;
      if (
        receipt.txGate !== "ready" ||
        !sameSerialConfiguration(receipt.requested, requested) ||
        BigInt(receipt.revision) <= BigInt(revision) ||
        receipt.fields.length !== CONFIG_FIELDS.length ||
        !CONFIG_FIELDS.every(
          (key) =>
            receipt.readback[key] === requested[key] &&
            receipt.fields.some(
              (field) =>
                field.field === key &&
                field.status === "applied" &&
                (field.actual === undefined || field.actual === requested[key]),
            ),
        )
      )
        changed();
      revision = receipt.revision;
      const observed = await submit(
        {
          actionId: baudTrialAction,
          target,
          executionMode: "interactive",
          params: {
            boundaryEventSeq: receipt.boundaryEventSeq,
            configurationRevision: revision,
          },
        },
        signal,
      );
      const result = await readPluginResult(
        access,
        observed,
        target,
        baudTrialAction,
        signal,
      );
      if (
        !isRecord(result) ||
        (result.status !== "matched" && result.status !== "insufficient")
      )
        changed();
      if (result.status === "matched") matches.push(rate);
      if (matches.length > 1) break;
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    if (owner) restored = await restore(owner);
  }
  const configurationRevision = restored.configurationRevision;
  if (signal.aborted) return { status: "stopped", configurationRevision };
  if (expired) changed();
  if (matches.length === 1)
    return { status: "detected", baud: matches[0], configurationRevision };
  return {
    status: matches.length ? "ambiguous" : "insufficient",
    configurationRevision,
  };
}
