import { setTimeout as delay } from "node:timers/promises";
import type { NodeActionHandler } from "@serial-workbench/plugin-sdk/node";
import {
  builtinCommandSequenceAction,
  compileCommandSequence,
  responseFramesConflict,
  type CommandSequenceStep,
} from "./command-sequence-model.ts";
import {
  resolveSequenceFiles,
  type PortableSequenceStep,
} from "./command-sequence-file-model.ts";
import {
  compileCredentialSequence,
  credentialWriteRange,
  type CredentialSequenceStep,
} from "./command-sequence-credential-model.ts";
import { readExpectedResponse, type StepResult } from "./session-response.ts";
import {
  acquireTransaction,
  maxPageReads,
  pollMs,
  readSession,
  releaseTransaction,
  sendTransaction,
  sendTransactionWithDeadline,
} from "./session-transaction.ts";

export { commandSequenceAction } from "./command-sequence-model.ts";

type SequenceWait = (
  milliseconds: number,
  signal: AbortSignal,
) => void | Promise<void>;
type Attempt = (StepResult | { operationId: string; outcome: "written" }) & {
  path: string;
};
type SendStep = Extract<CommandSequenceStep, { kind: "send" }>;
type FileStep = Extract<PortableSequenceStep, { kind: "file" }>;
type CredentialStep = Extract<CredentialSequenceStep, { kind: "credential" }>;
type SendAttempt = { path: string; bytes: Uint8Array; response?: Uint8Array };

function expiredCursor(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "CURSOR_EXPIRED"
  );
}

export function createCommandSequence(
  wait: SequenceWait = (milliseconds, signal) =>
    delay(milliseconds, undefined, { signal }),
): NodeActionHandler {
  return async ({ actionId, target, params }, task) => {
    const { sessionId, sessionEpoch } = target;
    if (
      target.kind !== "session" ||
      target.id !== sessionId ||
      !sessionId ||
      !sessionEpoch
    )
      throw new Error("A command sequence requires an exact session");
    const session = { ...target, sessionId, sessionEpoch };
    const startEventSeq = params.startEventSeq;
    if (
      typeof startEventSeq !== "string" ||
      !/^[1-9][0-9]{0,19}$/.test(startEventSeq) ||
      BigInt(startEventSeq) > 18_446_744_073_709_551_615n
    )
      throw new Error(
        "A command sequence requires a current source event cursor",
      );
    let cursor = startEventSeq;
    const product = actionId === builtinCommandSequenceAction;
    const plan = product
      ? compileCredentialSequence(params.definition)
      : compileCommandSequence(params.definition);
    let credentialConfigurationRevision: string | undefined;
    if (plan.some(({ kind }) => kind === "credential")) {
      const {
        credentialBindingDigest,
        sessionRevision,
        configurationRevision,
      } = params;
      if (
        typeof credentialBindingDigest !== "string" ||
        !/^[0-9a-f]{64}$/.test(credentialBindingDigest) ||
        typeof sessionRevision !== "string" ||
        typeof configurationRevision !== "string"
      )
        throw new Error("Credential sequence requires local confirmation");
      credentialConfigurationRevision = configurationRevision;
    }
    const files = resolveSequenceFiles(
      plan.filter((step) => step.kind !== "credential"),
      params.fileBindings,
      target.hostId,
    );
    const attempts: Attempt[] = [];
    const unresolvedReplies: Uint8Array[] = [];
    const writesWithoutReply = new Set<string>();
    const redactedWrites = new Map<string, string>();
    let completedSteps = 0;
    let stoppedAt: string | undefined;

    async function advanceWithinSession(
      afterTimeout: boolean,
      expectsReply: boolean,
    ) {
      for (let index = 0; index < maxPageReads; index++) {
        const page = await readSession(task, session, cursor).catch(
          (error: unknown) => {
            if (!expiredCursor(error)) throw error;
          },
        );
        if (!page) return false;
        for (const event of page.events) {
          if (
            event.hostId !== session.hostId ||
            event.sessionId !== session.sessionId ||
            event.sessionEpoch !== session.sessionEpoch ||
            event.eventSeq !== cursor
          )
            return false;
          if (event.kind === "gap") {
            const gap = event.payload;
            const range = gap.missingByteRange;
            if (
              gap.reason !== "redacted" ||
              !gap.knownExtent ||
              gap.direction !== "tx" ||
              gap.missingEventRange !== undefined ||
              range?.direction !== "tx" ||
              redactedWrites.get(range.start) !== range.end
            )
              return false;
            redactedWrites.delete(range.start);
          }
          if (
            event.kind === "configuration_boundary" ||
            (afterTimeout &&
              ((expectsReply && event.kind === "rx") ||
                (event.kind === "tx_intent" &&
                  !writesWithoutReply.has(event.payload.operationId)) ||
                (event.kind === "tx" &&
                  !writesWithoutReply.has(event.payload.operationId) &&
                  (event.payload.acceptedRanges.length !== 0 ||
                    event.payload.unknownRanges.length !== 0))))
          )
            return false;
          cursor = String(BigInt(cursor) + 1n);
        }
        if (page.nextEventSeq !== cursor) return false;
        if (!page.hasMore) return true;
      }
      return false;
    }

    async function transmit(
      step: SendStep,
      candidate: SendAttempt,
      afterTimeout: boolean,
    ) {
      const leaseId = await acquireTransaction(task, session);
      try {
        if (
          !(await advanceWithinSession(
            afterTimeout,
            candidate.response !== undefined,
          ))
        )
          return;
        const bytes = Buffer.from(candidate.bytes).toString("base64");
        const { confirmed, operationId } =
          step.writeWaitMs === undefined
            ? await sendTransaction(task, session, leaseId, bytes)
            : await sendTransactionWithDeadline(
                task,
                session,
                leaseId,
                bytes,
                step.writeWaitMs,
              );
        if (!confirmed)
          return { operationId, outcome: "transmit_unconfirmed" } as const;
        if (!step.expect || !candidate.response) {
          // These confirmed writes may still be behind the next step's Raw cursor.
          writesWithoutReply.add(operationId);
          return { operationId, outcome: "written" } as const;
        }
        try {
          const response = await readExpectedResponse(
            task,
            session,
            operationId,
            Buffer.from(candidate.response),
            cursor,
            step.expect.timeoutMs,
            0,
            undefined,
            step.expect.retry.length || afterTimeout ? bytes : undefined,
          );
          cursor = response.nextEventSeq;
          return response.result;
        } catch (error) {
          if (!expiredCursor(error)) throw error;
          return { operationId, outcome: "source_changed" } as const;
        }
      } finally {
        // 任务停止后由 Host 结算已接纳的写入并清退租约。
        if (!task.signal.aborted)
          await releaseTransaction(task, session, leaseId);
      }
    }

    async function runSend(step: SendStep) {
      const candidates: SendAttempt[] = [
        { path: step.path, bytes: step.bytes, response: step.expect?.bytes },
        ...(step.expect?.retry ?? []),
      ];
      let last:
        | Attempt
        | { path: string; outcome: "source_changed"; operationId?: never } = {
        path: step.path,
        outcome: "source_changed",
      };
      for (const candidate of candidates) {
        const response = candidate.response;
        if (
          response &&
          unresolvedReplies.some((previous) =>
            responseFramesConflict(previous, response),
          )
        )
          return {
            path: candidate.path,
            outcome: "response_ambiguous",
          } as const;
        const attempt = await transmit(
          step,
          candidate,
          unresolvedReplies.length > 0,
        );
        if (!attempt)
          return { path: candidate.path, outcome: "source_changed" } as const;
        last = { ...attempt, path: candidate.path };
        attempts.push(last);
        if (attempt.outcome !== "response_timeout") break;
        if (response) unresolvedReplies.push(response);
      }
      return last;
    }

    async function runFile(step: FileStep) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 沿用已签名归档的编译字节，解构只为从传输参数排除步骤类型。
      const { input, kind, path, ...options } = step;
      const sourceRef = files.get(input);
      if (
        !sourceRef ||
        !(await advanceWithinSession(unresolvedReplies.length > 0, false))
      )
        return "source_changed";
      task.signal.throwIfAborted();
      const admitted = await task.actions.invokeChild({
        actionId: "transfer.file",
        target: session,
        params: { sourceRef, ...options },
      });
      let child = admitted;
      // A file keeps its own transfer lease. Wait for the actual Host terminal state.
      while (["queued", "running", "cancel_requested"].includes(child.state)) {
        await delay(pollMs, undefined, { signal: task.signal });
        child = await task.operations.get({
          operationId: admitted.operationId,
        });
      }
      const sameFileTransfer =
        child.operationId === admitted.operationId &&
        child.actionId === "transfer.file" &&
        child.target.hostId === session.hostId &&
        child.target.kind === "session" &&
        child.target.id === session.id &&
        child.target.sessionId === session.sessionId &&
        child.target.sessionEpoch === session.sessionEpoch;
      const receipt =
        child.result?.kind === "file_transfer" ? child.result.value : undefined;
      const written =
        sameFileTransfer &&
        child.state === "succeeded" &&
        receipt?.requested === options.length &&
        receipt.accepted === options.length &&
        receipt.unknown === "0";
      const outcome = written ? "written" : "transmit_unconfirmed";
      attempts.push({ path, operationId: admitted.operationId, outcome });
      if (written) writesWithoutReply.add(admitted.operationId);
      return outcome;
    }

    async function runCredential(step: CredentialStep) {
      if (!credentialConfigurationRevision)
        throw new Error("Credential sequence requires local confirmation");
      const leaseId = await acquireTransaction(task, session);
      try {
        if (!(await advanceWithinSession(unresolvedReplies.length > 0, false)))
          return "source_changed";
        task.signal.throwIfAborted();
        const admitted = await task.actions.invokeChild({
          actionId: "session.txCredential",
          target: session,
          leaseId,
          params: {
            credentialRef: {
              hostId: session.hostId,
              slot: step.input,
              referenceId: step.input,
            },
            configurationRevision: credentialConfigurationRevision,
            writeWaitMs: String(step.writeWaitMs),
          },
        });
        let child = admitted;
        while (
          ["queued", "running", "cancel_requested"].includes(child.state)
        ) {
          await delay(pollMs, undefined, { signal: task.signal });
          child = await task.operations.get({
            operationId: admitted.operationId,
          });
        }
        const dest = child.target;
        const result = child.result;
        const range =
          child.operationId === admitted.operationId &&
          child.actionId === "session.txCredential" &&
          child.executionHostId === session.hostId &&
          dest.hostId === session.hostId &&
          dest.kind === "session" &&
          dest.id === session.id &&
          dest.sessionId === session.sessionId &&
          dest.sessionEpoch === session.sessionEpoch &&
          child.state === "succeeded" &&
          result?.kind === "credential_tx"
            ? credentialWriteRange(result.value)
            : undefined;
        const outcome = range ? "written" : "transmit_unconfirmed";
        attempts.push({
          path: step.path,
          operationId: admitted.operationId,
          outcome,
        });
        if (range) redactedWrites.set(range.start, range.end);
        return outcome;
      } finally {
        if (!task.signal.aborted)
          await releaseTransaction(task, session, leaseId);
      }
    }

    async function runSteps(
      steps: readonly CredentialSequenceStep[],
    ): Promise<StepResult["outcome"] | undefined> {
      for (const step of steps) {
        task.signal.throwIfAborted();
        let branch: readonly CommandSequenceStep[] | undefined;
        if (step.kind === "delay") {
          await wait(step.milliseconds, task.signal);
        } else if (step.kind === "file" || step.kind === "credential") {
          const outcome =
            step.kind === "file"
              ? await runFile(step)
              : await runCredential(step);
          if (outcome !== "written") {
            stoppedAt = step.path;
            return outcome;
          }
        } else {
          const attempt = await runSend(step);
          switch (attempt.outcome) {
            case "written":
              break;
            case "matched":
              branch = step.expect?.onMatch;
              break;
            case "response_timeout": {
              // 用完明确配置的尝试后，仍由超时收尾分支处理。
              const fallback = step.expect?.onTimeout;
              const failed = fallback && (await runSteps(fallback));
              stoppedAt ??= attempt.path;
              return failed ?? attempt.outcome;
            }
            default:
              stoppedAt = attempt.path;
              return attempt.outcome;
          }
        }
        task.signal.throwIfAborted();
        completedSteps++;
        task.progress.report({
          completed: String(completedSteps),
          unit: "steps",
        });
        if (branch) {
          const outcome = await runSteps(branch);
          if (outcome) return outcome;
        }
      }
    }

    const outcome = (await runSteps(plan)) ?? "completed";
    return {
      outcome,
      completedSteps,
      attempts,
      ...(stoppedAt !== undefined && { stoppedAt }),
    };
  };
}
