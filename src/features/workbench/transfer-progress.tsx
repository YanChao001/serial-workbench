import { useEffect, useMemo, useRef, useState } from "react";
import type { ObjectRef, Operation } from "@serial-workbench/contracts";
import { isOperationActive } from "@/lib/operation-state";
import { Progress } from "@/components/ui/progress";
import { parseU64 } from "@/lib/u64";
import { formatByteSize, formatElapsedTime } from "./metric-format";

import type { TransferProgressLabels } from "./operation-text";
import type { HostContextValue } from "@/providers/host-context";

export type TransferReadProgressReader = NonNullable<
  HostContextValue["readTransferProgress"]
>;

type Reading = { accepted: bigint; observedMs: number };
const minimumSampleMs = 250;
const expiryMs = 5000;

function useObservedRate(accepted: bigint | undefined, running: boolean) {
  const previous = useRef<Reading | undefined>(undefined);
  const [rate, setRate] = useState<bigint>();

  useEffect(() => {
    if (!running || accepted === undefined) {
      previous.current = undefined;
      setRate(undefined);
      return;
    }
    const observedMs = Math.floor(performance.now());
    const baseline = previous.current;
    if (!baseline || accepted < baseline.accepted) {
      previous.current = { accepted, observedMs };
      setRate(undefined);
      return;
    }
    const elapsed = observedMs - baseline.observedMs;
    if (accepted === baseline.accepted || elapsed < minimumSampleMs) return;
    previous.current = { accepted, observedMs };
    const delta = accepted - baseline.accepted;
    setRate((delta * 1000n) / BigInt(elapsed) || undefined);
  }, [accepted, running]);

  useEffect(() => {
    if (rate === undefined || !running) return;
    const timer = window.setTimeout(() => setRate(undefined), expiryMs);
    return () => window.clearTimeout(timer);
  }, [rate, running, accepted]);

  return running ? rate : undefined;
}

function useSourceRead(
  receiptsRef: ObjectRef | undefined,
  active: boolean,
  reader: TransferReadProgressReader | undefined,
) {
  const { hostId, id, revision, kind } = receiptsRef ?? {};
  // 同号回执可能换版。终态也要单独取样，不能把上一次运行中的读数当成最终值。
  const query = useMemo(() => {
    if (!reader || !hostId || !id || kind !== "transfer_receipts") return;
    return {
      reader,
      active,
      reference: {
        hostId,
        id,
        kind,
        ...(revision === undefined ? {} : { revision }),
      },
    };
  }, [reader, active, hostId, id, kind, revision]);
  const [snapshot, setSnapshot] = useState<{
    query: NonNullable<typeof query>;
    read?: bigint;
    failed: boolean;
  }>();
  useEffect(() => {
    if (!query) return;
    const current = query;
    const controller = new AbortController();
    let timer: number | undefined;
    async function sample() {
      let read: bigint | undefined;
      let failed = false;
      try {
        const value = await current.reader(
          { receiptsRef: current.reference },
          controller.signal,
        );
        read = parseU64(value.read ?? "");
      } catch {
        failed = true;
      }
      if (controller.signal.aborted) return;
      setSnapshot((prev) =>
        prev?.query === current && prev.read === read && prev.failed === failed
          ? prev
          : { query: current, read, failed },
      );
      if (current.active) timer = window.setTimeout(() => void sample(), 500);
    }
    void sample();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);
  return snapshot?.query === query ? snapshot : undefined;
}

export function TransferProgressBar({
  completed,
  total,
  succeeded,
  label,
  valueText,
}: {
  completed?: bigint;
  total?: bigint;
  succeeded: boolean;
  label: string;
  valueText?: string;
}) {
  const value =
    completed === undefined || total === undefined || completed > total
      ? null
      : total === 0n
        ? succeeded
          ? 1000
          : 0
        : Number((completed * 1000n) / total);
  return (
    <Progress
      max={1000}
      value={value}
      aria-label={label}
      aria-valuetext={valueText}
      className="h-1.5 bg-muted [&>[data-slot=progress-indicator]]:bg-primary"
    />
  );
}

export function TransferProgress(props: {
  operation: Operation;
  labels: TransferProgressLabels;
  readProgress?: TransferReadProgressReader;
}) {
  const { operation } = props;
  return (
    <TransferProgressView
      key={JSON.stringify([
        operation.executionHostId,
        operation.operationId,
        operation.target.sessionEpoch,
      ])}
      {...props}
    />
  );
}

function TransferProgressView({
  operation,
  labels,
  readProgress,
}: {
  operation: Operation;
  labels: TransferProgressLabels;
  readProgress?: TransferReadProgressReader;
}) {
  const result =
    operation.result?.kind === "file_transfer"
      ? operation.result.value
      : undefined;
  const progress =
    operation.progress?.unit === "bytes" ? operation.progress : undefined;
  const requested = parseU64(result?.requested ?? progress?.total ?? "");
  const accepted = parseU64(result?.accepted ?? progress?.completed ?? "");
  const unknown = parseU64(result?.unknown ?? "");
  const valid =
    accepted !== undefined &&
    requested !== undefined &&
    accepted + (unknown ?? 0n) <= requested;
  const running = operation.state === "running";
  const sourceRead = useSourceRead(
    operation.actionId === "transfer.file" ? result?.receiptsRef : undefined,
    isOperationActive(operation.state),
    readProgress,
  );
  const rate = useObservedRate(valid ? accepted : undefined, running);
  const eta =
    rate && valid && requested > accepted
      ? ((requested - accepted + rate - 1n) / rate) * 1000n
      : undefined;
  const bytes = (amount?: bigint) => formatByteSize(amount?.toString());

  return (
    <div className="grid gap-2">
      <TransferProgressBar
        completed={valid ? accepted : undefined}
        total={requested}
        succeeded={operation.state === "succeeded"}
        label={labels.bar}
        valueText={
          valid ? bytes(accepted) + " / " + bytes(requested) : undefined
        }
      />
      <dl className="workbench-transfer-result">
        <div>
          <dt>{labels.requestedBytes}</dt>
          <dd aria-label={labels.requestedBytes}>{bytes(requested)}</dd>
        </div>
        <div>
          <dt>{labels.acceptedBytes}</dt>
          <dd aria-label={labels.acceptedBytes}>{bytes(accepted)}</dd>
        </div>
        {operation.actionId === "transfer.file" && (
          <div>
            <dt>{labels.readBytes}</dt>
            <dd aria-label={labels.readBytes}>
              {sourceRead?.failed
                ? labels.readFailed
                : sourceRead?.read !== undefined &&
                    requested !== undefined &&
                    sourceRead.read <= requested
                  ? bytes(sourceRead.read)
                  : "—"}
            </dd>
          </div>
        )}
        {result && (
          <div>
            <dt>{labels.unknownBytes}</dt>
            <dd aria-label={labels.unknownBytes}>{bytes(unknown)}</dd>
          </div>
        )}
        {running && (
          <>
            <div>
              <dt>{labels.rate}</dt>
              <dd aria-label={labels.rate}>
                {rate === undefined ? "—" : bytes(rate) + "/s"}
              </dd>
            </div>
            <div>
              <dt>{labels.eta}</dt>
              <dd aria-label={labels.eta}>
                {eta === undefined ? "—" : formatElapsedTime(eta.toString())}
              </dd>
            </div>
          </>
        )}
      </dl>
      {operation.state === "unknown" && (
        <p role="status">{labels.unknownHint}</p>
      )}
      {result && (
        <p>
          {result.peerAcknowledged
            ? labels.peerConfirmed
            : labels.peerUnconfirmed}
        </p>
      )}
    </div>
  );
}
