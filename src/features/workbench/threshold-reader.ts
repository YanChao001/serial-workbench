import {
  ContractValidationError,
  type DerivedSample,
  type Target,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { rawQuery } from "@/features/plugins/browser-view-raw";
import type { HostConnection } from "@/lib/host-client";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";

export const thresholdMonitorAction = "swb.reference.automation.monitor";
const pageSamples = 32;

export type ThresholdEvent = {
  position: string;
  active: boolean;
  value: number;
  byteStart: string;
  byteEnd: string;
  receivedWallTime: string;
  unit?: string;
};

function invalid() {
  return new ContractValidationError("Threshold monitor stream changed");
}

function thresholdEvent(
  { position, provenance, value }: DerivedSample,
  target: Target,
  field: string,
  configurationRevision: string,
  actionId: string,
): ThresholdEvent {
  const { sources, quality, unit } = provenance;
  const source = sources[0];
  if (
    provenance.parserId !== actionId ||
    quality.length !== 2 ||
    !quality.includes("complete") ||
    !quality.includes("transformed") ||
    sources.length !== 1 ||
    !source ||
    source.hostId !== target.hostId ||
    source.sessionId !== target.sessionId ||
    source.sessionEpoch !== target.sessionEpoch ||
    source.direction !== "rx" ||
    !source.byteStart ||
    !source.byteEnd
  )
    throw invalid();
  const eventStart = parseU64(source.eventStart);
  const eventEnd = parseU64(source.eventEnd);
  const byteStart = parseU64(source.byteStart);
  const byteEnd = parseU64(source.byteEnd);
  if (
    !eventStart ||
    !eventEnd ||
    eventEnd <= eventStart ||
    eventEnd - eventStart > 100n ||
    byteStart === undefined ||
    byteEnd === undefined ||
    byteEnd <= byteStart ||
    !isRecord(value) ||
    value.field !== field ||
    value.configurationRevision !== configurationRevision ||
    typeof value.active !== "boolean" ||
    typeof value.value !== "number" ||
    !Number.isFinite(value.value) ||
    !isRecord(value.time) ||
    typeof value.time.clockId !== "string" ||
    !value.time.clockId ||
    parseU64(value.time.sourceMonoNs) === undefined ||
    typeof value.time.receivedWallTime !== "string" ||
    !Number.isFinite(Date.parse(value.time.receivedWallTime))
  )
    throw invalid();
  return {
    position,
    active: value.active,
    value: value.value,
    byteStart: source.byteStart,
    byteEnd: source.byteEnd,
    receivedWallTime: value.time.receivedWallTime,
    ...(unit ? { unit } : {}),
  };
}

export async function readThresholdPage(
  connection: HostConnection,
  target: Target,
  operationId: string,
  field: string,
  configurationRevision: string,
  after: string,
  signal: AbortSignal,
  actionId = thresholdMonitorAction,
) {
  signal.throwIfAborted();
  let cursor = parseU64(after);
  if (
    cursor === undefined ||
    target.hostId !== connection.attachment.hostId ||
    target.kind !== "session" ||
    !target.sessionId ||
    target.sessionId !== target.id ||
    !target.sessionEpoch
  )
    throw invalid();

  for (let attempt = 0; ; attempt++) {
    let result: Awaited<ReturnType<typeof rawQuery>>;
    try {
      result = await rawQuery(
        connection,
        "stream.derivedRead",
        target,
        {
          operationId,
          after: String(cursor),
          maxSamples: String(pageSamples),
          maxBytes: "65536",
        },
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (
        !(error instanceof HostRequestError) ||
        error.code !== "CURSOR_EXPIRED" ||
        attempt >= 2
      )
        throw error;
      // 活跃流可能只剩尾部。仅接受明确前移的留存起点，并将缺口交给调用方展示。
      const oldest = parseU64(error.details.details?.oldestPosition);
      if (oldest === undefined) throw error;
      if (oldest <= cursor + 1n) throw invalid();
      cursor = oldest - 1n;
      continue;
    }
    signal.throwIfAborted();
    if (result.kind !== "stream_derived_read") throw invalid();
    const page = result.value;
    if (
      page.operationId !== operationId ||
      page.instanceEpoch !== connection.attachment.instanceEpoch ||
      page.samples.length > pageSamples ||
      (page.hasMore && !page.samples.length) ||
      parseU64(page.nextPosition) !== cursor + BigInt(page.samples.length)
    )
      throw invalid();
    const start = cursor;
    const events = page.samples.map((sample, index) => {
      if (sample.position !== String(start + BigInt(index + 1)))
        throw invalid();
      return thresholdEvent(
        sample,
        target,
        field,
        configurationRevision,
        actionId,
      );
    });
    return {
      events,
      gap: attempt > 0,
      nextPosition: page.nextPosition,
      hasMore: page.hasMore,
    };
  }
}
