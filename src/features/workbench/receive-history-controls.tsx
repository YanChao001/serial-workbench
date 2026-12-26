import { useId } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MAX_SOURCE_EVENTS,
  type ReceiveHistory,
  type ReceiveHistoryUsage,
} from "@/lib/receive-history";
import type { WorkbenchLabels } from "./labels";

const MIB = 1024 * 1024;
const RECORD_OPTIONS = [1, 10, 100, 500, 1000, 1024, 5000, 10000, 20000];
const BYTE_OPTIONS = [1, 2, 4, 8, 16].map((size) => size * MIB);

export function ReceiveHistoryControls({
  value,
  usage,
  otherUsage = [],
  onChange,
  labels,
}: {
  value: Readonly<ReceiveHistory>;
  usage?: ReceiveHistoryUsage;
  otherUsage?: readonly ReceiveHistoryUsage[];
  onChange: (value: ReceiveHistory) => void;
  labels: WorkbenchLabels;
}) {
  const id = useId();
  function evicted(count: number, bytes: number) {
    if (!count && !bytes) return null;
    return (
      <span className="block text-muted-foreground">
        {labels.historyEvicted} {count.toLocaleString()} ·{" "}
        {bytes.toLocaleString()} B
      </span>
    );
  }
  function limitOption(
    limit: number,
    text: string,
    affected: (item: ReceiveHistoryUsage) => boolean,
    current?: string,
  ) {
    const others = otherUsage.filter(affected).length;
    const impact = [
      current,
      others ? labels.historyOtherSessions(others.toLocaleString()) : undefined,
    ]
      .filter(Boolean)
      .join("\n");
    const hintId = id + "-trim-" + limit;
    return (
      <SelectItem
        key={limit}
        value={String(limit)}
        textValue={text}
        aria-describedby={impact ? hintId : undefined}
      >
        <span className="flex min-w-0 items-baseline gap-x-2 tabular-nums">
          <span className="min-w-12 shrink-0">{text}</span>
          {impact && (
            <span
              id={hintId}
              aria-hidden="true"
              className="max-w-48 text-xs text-muted-foreground whitespace-pre-line"
            >
              {impact}
            </span>
          )}
        </span>
      </SelectItem>
    );
  }
  const records = [...new Set([...RECORD_OPTIONS, value.maxRecords])].sort(
    (a, b) => a - b,
  );
  const capacities = [...new Set([...BYTE_OPTIONS, value.maxBytes])].sort(
    (a, b) => a - b,
  );
  return (
    <fieldset className="workbench-history-options">
      <legend>{labels.historyRetention}</legend>
      <p id={id + "-scope"} className="text-xs">
        {labels.historyScope}
      </p>
      <div className="workbench-history-row">
        <Label htmlFor={`${id}-records`}>{labels.historyRecords}</Label>
        <Select
          value={String(value.maxRecords)}
          onValueChange={(next) =>
            onChange({ ...value, maxRecords: Number(next) })
          }
        >
          <SelectTrigger
            id={`${id}-records`}
            aria-describedby={id + "-scope"}
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {records.map((count) =>
              limitOption(
                count,
                count.toLocaleString(),
                (item) => item.records > count,
                usage && usage.records > count
                  ? labels.historyTrimCount(
                      (usage.records - count).toLocaleString(),
                    )
                  : undefined,
              ),
            )}
          </SelectContent>
        </Select>
      </div>
      <div className="workbench-history-row">
        <Label htmlFor={`${id}-bytes`}>{labels.historyCapacity}</Label>
        <Select
          value={String(value.maxBytes)}
          onValueChange={(next) =>
            onChange({ ...value, maxBytes: Number(next) })
          }
        >
          <SelectTrigger
            id={`${id}-bytes`}
            aria-describedby={id + "-scope"}
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {capacities.map((bytes) =>
              limitOption(
                bytes,
                (bytes / MIB).toLocaleString() + " MiB",
                (item) => item.displayBytes > bytes || item.sourceBytes > bytes,
                usage &&
                  (usage.displayBytes > bytes || usage.sourceBytes > bytes)
                  ? labels.historyWillTrim +
                      " " +
                      [
                        usage.displayBytes > bytes &&
                          labels.historyDisplayUsage,
                        usage.sourceBytes > bytes && labels.historySourceUsage,
                      ]
                        .filter(Boolean)
                        .join(" / ")
                  : undefined,
              ),
            )}
          </SelectContent>
        </Select>
      </div>
      <div className="workbench-history-row">
        <Label htmlFor={`${id}-eviction`}>{labels.historyEviction}</Label>
        <Select
          value={value.preferWholeRecords ? "whole" : "tail"}
          onValueChange={(next) =>
            onChange({ ...value, preferWholeRecords: next === "whole" })
          }
        >
          <SelectTrigger
            id={`${id}-eviction`}
            aria-describedby={id + "-scope"}
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="tail">{labels.historyKeepTail}</SelectItem>
            <SelectItem value="whole">{labels.historyPreferWhole}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {value.preferWholeRecords && (
        <p className="text-muted-foreground text-xs">
          {labels.historyWholeHint}
        </p>
      )}
      {usage && (
        <dl className="grid gap-2 text-xs tabular-nums [&_dd]:ml-auto [&_dd]:text-right">
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt>{labels.historyDisplayUsage}</dt>
            <dd>
              {usage.records.toLocaleString()} /{" "}
              {value.maxRecords.toLocaleString()} ·{" "}
              {usage.displayBytes.toLocaleString()} B
              {evicted(usage.evictedRecords, usage.evictedDisplayBytes)}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt>{labels.historySourceUsage}</dt>
            <dd>
              {usage.sourceEvents.toLocaleString()} /{" "}
              {MAX_SOURCE_EVENTS.toLocaleString()} ·{" "}
              {usage.sourceBytes.toLocaleString()} B
              {evicted(usage.evictedSourceEvents, usage.evictedSourceBytes)}
            </dd>
          </div>
        </dl>
      )}
      <p className="text-muted-foreground text-xs">{labels.historyHint}</p>
    </fieldset>
  );
}
