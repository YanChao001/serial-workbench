import { useId, useRef, useState, type ReactNode } from "react";
import type {
  CaptureRecord,
  EventTime,
  ReplayRecord,
} from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import type { CaptureProvenanceLabels as Labels } from "./capture-provenance-labels";

import { directionalRange, interval } from "./capture-ranges";
import { captureReceipt } from "./capture-record-items";
import type { WorkbenchLabels } from "./labels";
import { workbenchStatus } from "./stream-presentation";
import { TxReceiptFacts } from "./tx-receipt-facts";

type Fact = readonly [string, ReactNode];

function Facts({ rows }: { rows: readonly Fact[] }) {
  return (
    <dl className="workbench-capture-values">
      {rows.map(([label, value]) =>
        value === undefined ? null : (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

function nanoseconds(value: string | undefined) {
  return value === undefined ? undefined : value + " ns";
}

function wallTime(value: string | undefined) {
  if (!value) return value;
  const split = value.indexOf("T");
  if (split < 0) return value;
  return (
    <time dateTime={value}>
      {value.slice(0, split)}
      <wbr />
      {value.slice(split)}
    </time>
  );
}

function SourceClock({ time, labels }: { time: EventTime; labels: Labels }) {
  const { precision } = time;
  return (
    <details>
      <summary className="cursor-pointer">
        {labels.clock} · {labels.timeSources[precision.source]}
      </summary>
      <SourceClockFacts time={time} labels={labels} />
    </details>
  );
}

export function SourceClockFacts({
  time,
  labels,
}: {
  time: EventTime;
  labels: Labels;
}) {
  const { precision } = time;
  return (
    <Facts
      rows={[
        [labels.clockId, time.clockId],
        [labels.monotonic, nanoseconds(time.sourceMonoNs)],
        [labels.received, wallTime(time.receivedWallTime)],
        [labels.sourceWall, wallTime(time.sourceWallTime)],
        [labels.precision, nanoseconds(precision.resolutionNs)],
        [
          labels.sync,
          precision.syncMethod === "none"
            ? labels.unsynced
            : precision.syncMethod,
        ],
        [labels.offset, nanoseconds(precision.offsetEstimateNs)],
        [
          labels.uncertainty,
          nanoseconds(precision.offsetErrorNs) ??
            (precision.offsetEstimateNs === undefined
              ? undefined
              : labels.unknown),
        ],
        [labels.roundTrip, nanoseconds(precision.rttNs)],
      ]}
    />
  );
}

function sourceFacts({ entry }: CaptureRecord, labels: Labels): Fact[] {
  const row = entry.value;
  const session =
    entry.kind === "tx_settlement" ? entry.value.receipt : entry.value;
  const facts: Fact[] = [
    [labels.host, row.hostId + " @ " + row.instanceEpoch],
    [labels.session, session.sessionId + " @ " + session.sessionEpoch],
  ];
  if (entry.kind === "event")
    facts.push(
      [labels.sequence, entry.value.eventSeq],
      [labels.configuration, entry.value.configurationRevision],
    );
  return facts;
}

function recordType({ entry }: CaptureRecord, labels: Labels): string {
  switch (entry.kind) {
    case "tx_settlement":
      return labels.settlement;
    case "reader_gap":
      return labels.readerGap;
    case "redacted":
      return labels.redacted;
    case "event": {
      const event = entry.value;
      switch (event.kind) {
        case "rx":
          return labels.read;
        case "tx_intent":
          return labels.write;
        case "tx":
          return labels.settlement;
        case "gap":
          return labels.gap;
        case "configuration_boundary":
          return labels.configurationChanged;
        case "control":
          return labels.control;
        case "lifecycle":
          return event.payload.state === "disconnected"
            ? labels.disconnect
            : event.payload.state === "closed"
              ? labels.closed
              : labels.lifecycle;
      }
    }
  }
}

function recordFacts({ entry }: CaptureRecord, labels: Labels): Fact[] {
  switch (entry.kind) {
    case "event": {
      const event = entry.value;
      if (event.kind === "rx" || event.kind === "tx_intent")
        return [
          [labels.direction, event.kind === "rx" ? "RX" : "TX"],
          [
            labels.bytes,
            interval({
              start: event.payload.byteStart,
              end: event.payload.byteEnd,
            }),
          ],
        ];
      if (event.kind === "gap") {
        const gap = event.payload;
        return [
          [labels.gapReason, labels.gapReasons[gap.reason]],
          [
            labels.direction,
            (gap.direction ?? gap.missingByteRange?.direction)?.toUpperCase(),
          ],
          [
            labels.missingEvents,
            gap.missingEventRange && interval(gap.missingEventRange),
          ],
          [
            labels.bytes,
            gap.missingByteRange && interval(gap.missingByteRange),
          ],
        ];
      }
      return [];
    }
    case "reader_gap": {
      const gap = entry.value;
      return [
        [labels.gapReason, labels.gapReasons[gap.reason]],
        [labels.missingEvents, interval(gap.missingEventRange)],
        [
          labels.bytes,
          gap.missingByteRanges?.map(directionalRange).join(" · "),
        ],
      ];
    }
    case "tx_settlement":
      return [];
    case "redacted": {
      const redacted = entry.value;
      return [
        [
          labels.sequence,
          interval({ start: redacted.eventStart, end: redacted.eventEnd }),
        ],
        [labels.direction, redacted.byteRange?.direction.toUpperCase()],
        [labels.bytes, redacted.byteRange && interval(redacted.byteRange)],
        [labels.received, wallTime(redacted.timestamp)],
      ];
    }
  }
}

function ordinal(record: ReplayRecord) {
  return record.kind === "inline"
    ? record.record.recordOrdinal
    : record.recordOrdinal;
}

export function CaptureProvenance({
  records,
  expanded,
  labels: workbench,
  replay,
}: {
  records: readonly ReplayRecord[];
  expanded?: Readonly<Record<string, CaptureRecord>>;
  labels: WorkbenchLabels;
  replay?: {
    busy: boolean;
    read: (record: Extract<ReplayRecord, { kind: "reference" }>) => void;
  };
}) {
  const labels = workbench.captureProvenance;
  const id = useId();
  const recordPicker = useRef<HTMLButtonElement>(null);
  const [recordId, setRecordId] = useState<string>();
  const entry =
    records.find((record) => ordinal(record) === recordId) ?? records[0];
  if (!entry) return null;

  function content(record: ReplayRecord) {
    return record.kind === "inline"
      ? record.record
      : expanded?.[record.recordOrdinal];
  }
  const body = content(entry);
  const receipt = body && captureReceipt(body);
  const settlement = receipt && (
    <div className="grid min-w-0 gap-0.5 text-xs tabular-nums wrap-anywhere">
      <p className="font-medium">
        <span>TX</span> ·{" "}
        <span>{workbenchStatus(receipt.outcome, workbench)}</span>
      </p>
      <TxReceiptFacts receipt={receipt} labels={workbench} />
    </div>
  );
  const rows: Fact[] = [[labels.device, entry.deviceId ?? labels.unknown]];
  if (body) rows.push(...sourceFacts(body, labels));
  const facts = body ? recordFacts(body, labels) : [];
  const clock = body?.entry.kind === "event" && (
    <SourceClock time={body.entry.value.time} labels={labels} />
  );
  const selector = (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
      <label htmlFor={id}>{labels.record}</label>
      <OptionsSelect
        id={id}
        triggerRef={recordPicker}
        value={ordinal(entry)}
        onValueChange={setRecordId}
        multiline
        options={records.map((record) => {
          const data = content(record);
          const value = ordinal(record);
          return {
            value,
            label:
              "#" +
              value +
              " · " +
              (data ? recordType(data, labels) : labels.unread),
          };
        })}
      />
    </div>
  );

  if (replay)
    return (
      <div className="workbench-replay-record">
        {selector}
        {body ? (
          (settlement ?? (facts.length ? <Facts rows={facts} /> : null))
        ) : entry.kind === "reference" ? (
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={replay.busy}
              onClick={() => {
                recordPicker.current?.focus({ preventScroll: true });
                replay.read(entry);
              }}
            >
              {labels.load}
            </Button>
          </div>
        ) : null}
        <details className="workbench-record-provenance">
          <summary className="cursor-pointer">{labels.title}</summary>
          <div className="workbench-record-provenance-body">
            <Facts rows={rows} />
            {clock}
          </div>
        </details>
      </div>
    );
  return (
    <details className="workbench-record-provenance">
      <summary className="cursor-pointer">{labels.title}</summary>
      <div className="workbench-record-provenance-body">
        {selector}
        {settlement}
        <Facts rows={[...rows, ...facts]} />
        {clock}
      </div>
    </details>
  );
}
