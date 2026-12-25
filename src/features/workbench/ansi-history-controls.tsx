import { useId, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_ANSI_SCROLLBACK_LINES } from "@/lib/client-settings";
import type { AnsiHistorySnapshot } from "./ansi-history";
import { useSessionAnnouncement } from "./use-session-announcement";
import type { WorkbenchLabels } from "./labels";

function wholeNumber(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return;
  const number = Number(value);
  if (Number.isSafeInteger(number)) return number;
}

export function AnsiHistoryControls({
  labels,
  limit,
  onLimitChange,
  snapshot,
  rawTrimmed,
  onExport,
  onJump,
  exporting,
  exportError,
}: {
  labels: WorkbenchLabels;
  limit: number;
  onLimitChange?: (value: number) => void;
  snapshot?: AnsiHistorySnapshot;
  rawTrimmed?: boolean;
  onExport?: () => void;
  exporting: boolean;
  exportError?: string;
  onJump: (line: number | "latest") => void;
}) {
  const id = useId();
  const live = useSessionAnnouncement();
  const summary = useRef<HTMLElement>(null);
  const [lineInput, setLineInput] = useState("");
  const [limitInput, setLimitInput] = useState<string>();
  const line = wholeNumber(lineInput);
  const proposedLimit = wholeNumber(limitInput ?? String(limit));
  const canJump =
    snapshot && line !== undefined && line >= 1 && line <= snapshot.retained;
  const validLimit =
    proposedLimit !== undefined && proposedLimit <= MAX_ANSI_SCROLLBACK_LINES;
  const canSave = validLimit && proposedLimit !== limit;
  const limitHint = labels.ansiScrollbackBounds.replace(
    "{max}",
    MAX_ANSI_SCROLLBACK_LINES.toLocaleString(),
  );

  return (
    <details
      className="workbench-ansi-history"
      onKeyDown={(event) => {
        guardActionEnter(event);
        if (
          event.key !== "Escape" ||
          !event.currentTarget.open ||
          !isInitialShortcutPress(event.nativeEvent)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        summary.current?.focus();
      }}
    >
      <summary ref={summary}>
        {labels.ansiScrollback} · {labels.ansiScrollbackLimit}{" "}
        {limit.toLocaleString()}
        {snapshot && " · " + snapshot.cols + " × " + snapshot.rows}
        {snapshot?.lostEarlierLines && ` · ${labels.ansiScrollbackTrimmed}`}
      </summary>
      <div className="grid min-w-0 gap-2 px-3 pb-2">
        {snapshot && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span id={id + "-range"} className="tabular-nums">
              {labels.ansiScrollbackRange
                .replace("{first}", snapshot.first.toLocaleString())
                .replace("{last}", snapshot.last.toLocaleString())
                .replace("{count}", snapshot.retained.toLocaleString())}
              {snapshot.alternate && ` · ${labels.ansiScrollbackAlternate}`}
            </span>
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={snapshot.first === 1}
                onClick={() => onJump(1)}
              >
                {labels.ansiScrollbackFirst}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={snapshot.atLatest}
                onClick={() => onJump("latest")}
              >
                {labels.ansiScrollbackLatest}
              </Button>
            </div>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (canJump) onJump(line);
              }}
            >
              <Label htmlFor={id + "-line"}>{labels.ansiScrollbackLine}</Label>
              <Input
                className="w-24"
                id={id + "-line"}
                type="number"
                min={1}
                max={snapshot.retained}
                step={1}
                aria-describedby={id + "-range"}
                aria-invalid={!!lineInput && !canJump}
                value={lineInput}
                onChange={(event) => setLineInput(event.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={!canJump}
              >
                {labels.ansiScrollbackJump}
              </Button>
            </form>
          </div>
        )}
        {onLimitChange && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canSave) return;
                onLimitChange(proposedLimit);
                setLimitInput(undefined);
              }}
            >
              <Label htmlFor={id + "-limit"}>
                {labels.ansiScrollbackLimit}
              </Label>
              <Input
                className="w-24"
                id={id + "-limit"}
                type="number"
                min={0}
                max={MAX_ANSI_SCROLLBACK_LINES}
                step={1}
                aria-invalid={!validLimit}
                aria-describedby={id + "-hint"}
                value={limitInput ?? String(limit)}
                onChange={(event) => setLimitInput(event.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={!canSave}
                aria-describedby={id + "-hint"}
              >
                {labels.ansiScrollbackApply}
              </Button>
            </form>
            <span
              id={id + "-hint"}
              className="min-w-0 flex-1 basis-56"
              aria-live={live}
            >
              {!validLimit ? (
                <span className="text-destructive">{limitHint}</span>
              ) : proposedLimit < limit ? (
                <strong className="text-foreground">
                  {proposedLimit === 0 && limitHint + " "}
                  {labels.ansiScrollbackReduce}
                </strong>
              ) : (
                limitHint
              )}
            </span>
          </div>
        )}
        {rawTrimmed && <span>{labels.historyTrimmed}</span>}
        <span>{labels.ansiScrollbackHelp}</span>
        {snapshot && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-auto whitespace-normal"
              aria-describedby={id + "-export"}
              disabled={!onExport}
              aria-disabled={exporting || undefined}
              onClick={exporting ? undefined : onExport}
            >
              {labels.ansiCastExport}
            </Button>
            <span className="min-w-0 flex-1 basis-64" id={id + "-export"}>
              {labels.ansiCastHint}
            </span>
            {exportError && (
              <span
                className="basis-full text-destructive"
                role="status"
                aria-live={live}
              >
                {exportError}
              </span>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
