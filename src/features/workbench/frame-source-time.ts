import type { RawEvent } from "@serial-workbench/contracts";
import { parseU64 } from "@/lib/u64";

export type Point = {
  clock: string;
  ns: bigint;
  instance: string;
  revision: string;
};

export function eventPoint(event: RawEvent | undefined): Point | undefined {
  if (!event) return;
  const ns = parseU64(event.time.sourceMonoNs);
  if (ns !== undefined)
    return {
      clock: event.time.clockId,
      ns,
      instance: event.instanceEpoch,
      revision: event.configurationRevision,
    };
}

export function eventRun(
  events: ReadonlyMap<bigint, RawEvent>,
  from: bigint,
  to: bigint,
) {
  if (to < from || to - from >= 1024n) return false;
  const start = eventPoint(events.get(from));
  if (!start) return false;
  let last = start;
  for (let seq = from; seq <= to; seq++) {
    const event = events.get(seq);
    const timestamp = eventPoint(event);
    if (
      !event ||
      event.kind === "gap" ||
      event.kind === "configuration_boundary" ||
      event.kind === "lifecycle" ||
      !timestamp ||
      timestamp.clock !== last.clock ||
      timestamp.instance !== last.instance ||
      timestamp.revision !== last.revision ||
      timestamp.ns < last.ns
    )
      return false;
    last = timestamp;
  }
  return true;
}
