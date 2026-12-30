import { History, TriangleAlert } from "lucide-react";
import { useId, useRef, useState } from "react";
import { AnsiToolPanel } from "./ansi-tool-panel";
import { Button } from "@/components/ui/button";
import { NumericDraftInput } from "./numeric-draft-input";
import { Label } from "@/components/ui/label";
import { MAX_ANSI_SCROLLBACK_LINES } from "@/lib/client-settings";
import type { AnsiHistorySnapshot } from "./ansi-history";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
import { useSessionAnnouncement } from "./use-session-announcement";
import type { WorkbenchLabels } from "./labels";

function wholeNumber(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return;
  const number = Number(value);
  if (Number.isSafeInteger(number)) return number;
}

export function AnsiHistoryControls({
  compact,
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
  compact?: boolean;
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
  const [lineInput, setLineInput] = useState<string>();
  const [limitInput, setLimitInput] = useState<string>();
  const limitRef = useRef<HTMLInputElement>(null);
  const lineDraft = useSingleLinePreedit(lineInput ?? "", setLineInput);
  const limitDraft = useSingleLinePreedit(
    limitInput ?? String(limit),
    setLimitInput,
  );
  const composing = lineDraft.composing || limitDraft.composing;
  const protect = composing && keepComposition;
  const currentLimit =
    labels.ansiScrollbackLimit + " " + limit.toLocaleString();
  const trimmed = snapshot?.lostEarlierLines
    ? " · " + labels.ansiScrollbackTrimmed
    : "";
  const line = wholeNumber(lineInput ?? "");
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
    <AnsiToolPanel
      compact={compact}
      className="workbench-ansi-history"
      label={labels.ansiScrollback}
      title={labels.ansiScrollback + " · " + currentLimit + trimmed}
      onClose={() => {
        limitDraft.reset();
        lineDraft.reset();
      }}
      trigger={
        <>
          {compact && trimmed ? (
            <TriangleAlert aria-hidden="true" className="ansi-tool-icon" />
          ) : (
            <History aria-hidden="true" className="ansi-tool-icon" />
          )}
          <span className="ansi-tool-label">
            {labels.ansiScrollback} · {currentLimit}
            {snapshot && " · "}
          </span>
          {snapshot && snapshot.cols + " × " + snapshot.rows}
          {trimmed && <span className="ansi-tool-label">{trimmed}</span>}
        </>
      }
    >
      <div className="grid min-w-0 gap-2">
        {snapshot && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span id={id + "-range"} className="tabular-nums">
              {labels.ansiScrollbackRange
                .replace("{first}", snapshot.first.toLocaleString())
                .replace("{last}", snapshot.last.toLocaleString())
                .replace("{count}", snapshot.retained.toLocaleString())}
              {snapshot.alternate && ` · ${labels.ansiScrollbackAlternate}`}
              {compact && trimmed}
            </span>
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={composing || snapshot.first === 1}
                {...protect}
                onClick={() => onJump(1)}
              >
                {labels.ansiScrollbackFirst}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={composing || snapshot.atLatest}
                {...protect}
                onClick={() => onJump("latest")}
              >
                {labels.ansiScrollbackLatest}
              </Button>
            </div>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!composing && canJump) onJump(line);
              }}
            >
              <Label htmlFor={id + "-line"}>{labels.ansiScrollbackLine}</Label>
              <NumericDraftInput
                className="w-24"
                id={id + "-line"}
                min={1}
                max={snapshot.retained}
                step={1}
                aria-describedby={id + "-range"}
                aria-invalid={lineInput !== undefined && !canJump}
                {...lineDraft.input}
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={composing || !canJump}
                {...protect}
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
                if (composing || !canSave) return;
                limitRef.current?.focus({ preventScroll: true });
                onLimitChange(proposedLimit);
                setLimitInput(undefined);
              }}
            >
              <Label htmlFor={id + "-limit"}>
                {labels.ansiScrollbackLimit}
              </Label>
              <NumericDraftInput
                className="w-24"
                id={id + "-limit"}
                min={0}
                max={MAX_ANSI_SCROLLBACK_LINES}
                step={1}
                aria-invalid={!validLimit}
                aria-describedby={id + "-hint"}
                ref={limitRef}
                {...limitDraft.input}
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={composing || !canSave}
                {...protect}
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
              {compact && proposedLimit !== limit && currentLimit + " · "}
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
              disabled={composing || !onExport}
              {...protect}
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
    </AnsiToolPanel>
  );
}
