import { useId, useRef, useState, type ReactNode } from "react";
import type {
  CaptureRecord,
  EventTime,
  ReplayRecord,
  TxReceipt,
} from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import type { CaptureProvenanceLabels as Labels } from "./capture-provenance-labels";

import { directionalRange, interval } from "./capture-ranges";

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

function recordFacts({ entry }: CaptureRecord, labels: Labels): Fact[] {
  const rows: Fact[] = [];
  switch (entry.kind) {
    case "event": {
      const event = entry.value;
      switch (event.kind) {
        case "rx":
          rows.push(
            [labels.kind, labels.read],
            [labels.direction, "RX"],
            [
              labels.bytes,
              interval({
                start: event.payload.byteStart,
                end: event.payload.byteEnd,
              }),
            ],
          );
          break;
        case "tx":
        case "tx_intent":
          rows.push(
            [
              labels.kind,
              event.kind === "tx" ? labels.settlement : labels.write,
            ],
            [labels.direction, "TX"],
            [
              labels.bytes,
              interval({
                start: event.payload.byteStart,
                end: event.payload.byteEnd,
              }),
            ],
          );
          break;
        case "gap": {
          const gap = event.payload;
          rows.push(
            [labels.kind, labels.gap + " · " + labels.gapReasons[gap.reason]],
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
          );
          break;
        }
        case "configuration_boundary":
          rows.push([labels.kind, labels.configurationChanged]);
          break;
        case "lifecycle": {
          const state = event.payload.state;
          const kind =
            state === "disconnected"
              ? labels.disconnect
              : state === "closed"
                ? labels.closed
                : labels.lifecycle;
          rows.push([labels.kind, kind]);
          break;
        }
        case "control":
          rows.push([labels.kind, labels.control]);
          break;
      }
      break;
    }
    case "reader_gap": {
      const gap = entry.value;
      rows.push(
        [labels.kind, labels.gap + " · " + labels.gapReasons[gap.reason]],
        [labels.missingEvents, interval(gap.missingEventRange)],
        [
          labels.bytes,
          gap.missingByteRanges?.map(directionalRange).join(" · "),
        ],
      );
      break;
    }
    case "tx_settlement": {
      const receipt = entry.value.receipt;
      rows.push(
        [labels.kind, labels.settlement],
        [labels.direction, "TX"],
        [
          labels.bytes,
          interval({ start: receipt.byteStart, end: receipt.byteEnd }),
        ],
      );
      break;
    }
    case "redacted": {
      const redacted = entry.value;
      rows.push(
        [labels.kind, labels.redacted],
        [
          labels.sequence,
          interval({ start: redacted.eventStart, end: redacted.eventEnd }),
        ],
        [labels.direction, redacted.byteRange?.direction.toUpperCase()],
        [labels.bytes, redacted.byteRange && interval(redacted.byteRange)],
        [labels.received, redacted.timestamp],
      );
      break;
    }
  }
  return rows;
}

function ordinal(record: ReplayRecord) {
  return record.kind === "inline"
    ? record.record.recordOrdinal
    : record.recordOrdinal;
}

export function CaptureProvenance({
  records,
  expanded,
  labels,
  replay,
}: {
  records: readonly ReplayRecord[];
  expanded?: Readonly<Record<string, CaptureRecord>>;
  labels: Labels;
  replay?: {
    busy: boolean;
    read: (record: Extract<ReplayRecord, { kind: "reference" }>) => void;
    receipt: (receipt: TxReceipt) => ReactNode;
  };
}) {
  const id = useId();
  const recordPicker = useRef<HTMLButtonElement>(null);
  const [recordId, setRecordId] = useState<string>();
  const entry =
    records.find((record) => ordinal(record) === recordId) ?? records[0];
  if (!entry) return null;

  const body =
    entry.kind === "inline" ? entry.record : expanded?.[entry.recordOrdinal];
  const rows: Fact[] = [[labels.device, entry.deviceId ?? labels.unknown]];
  if (body) rows.push(...sourceFacts(body, labels));
  const facts = body ? recordFacts(body, labels) : [];
  const clock = body?.entry.kind === "event" && (
    <SourceClock time={body.entry.value.time} labels={labels} />
  );
  const selector = (
    <div className="workbench-form-row">
      <label htmlFor={id}>{labels.record}</label>
      <OptionsSelect
        id={id}
        triggerRef={recordPicker}
        value={ordinal(entry)}
        onValueChange={setRecordId}
        options={records.map((record) => ({
          value: ordinal(record),
          label: "#" + ordinal(record),
        }))}
      />
    </div>
  );

  if (replay)
    return (
      <div className="workbench-replay-record">
        {selector}
        {body ? (
          <Facts rows={facts} />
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
        {body?.entry.kind === "tx_settlement" &&
          replay.receipt(body.entry.value.receipt)}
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
        <Facts rows={[...rows, ...facts]} />
        {clock}
        {!body && <p className="text-muted-foreground">{labels.unread}</p>}
      </div>
    </details>
  );
}
