import { useId, useLayoutEffect, useMemo, useRef } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  PASTE_INTERVALS,
  visiblePaste,
  type PasteInterval,
} from "./ansi-paste";
import type { WorkbenchLabels } from "./labels";
import type { useAnsiPaste } from "./use-ansi-paste";
import { useSessionAnnouncement } from "./use-session-announcement";

const intervalOptions = PASTE_INTERVALS.map((value) => ({
  value,
  label: `${value} ms`,
}));

function PasteIntervalSelect({
  label,
  defaultLabel,
  value,
  onChange,
}: {
  label: string;
  defaultLabel: string;
  value: PasteInterval | undefined;
  onChange(value: PasteInterval | "auto"): void;
}) {
  return (
    <label className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span>{label}</span>
      <span className="w-32 max-w-full">
        <OptionsSelect
          label={label}
          value={value ?? "auto"}
          options={[{ value: "auto", label: defaultLabel }, ...intervalOptions]}
          onValueChange={onChange}
        />
      </span>
    </label>
  );
}

export function AnsiPasteConfirmation({
  destination,
  labels,
  paste,
  onSend,
  onCancel,
}: {
  destination: string;
  labels: WorkbenchLabels;
  paste: ReturnType<typeof useAnsiPaste>;
  onSend(): void;
  onCancel(): void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const live = useSessionAnnouncement();
  const { preview, payload } = paste;
  const review = payload && "bytes" in payload ? payload.review : undefined;
  const text = preview?.revealed ? review?.text : undefined;
  const visible = useMemo(
    () => (text === undefined ? undefined : visiblePaste(text)),
    [text],
  );
  useLayoutEffect(() => {
    group.current?.focus();
  }, []);
  if (!preview || !payload) return null;

  return (
    <div
      ref={group}
      role="group"
      aria-label={labels.ansiPaste}
      aria-describedby={hintId}
      className="workbench-ansi-paste"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !(
            event.target instanceof Node &&
            event.currentTarget.contains(event.target)
          ) ||
          !isInitialShortcutPress(event.nativeEvent)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div
          id={hintId}
          role="status"
          aria-live={live}
          className="min-w-0 flex-1 basis-56 wrap-anywhere"
        >
          <div className="tabular-nums">
            {labels.ansiPasteTarget}{" "}
            <strong>
              <bdi>{destination}</bdi>
            </strong>
            {"bytes" in payload && (
              <>
                {" "}
                · {labels.ansiPasteBytes} {payload.bytes.length}
              </>
            )}
            {review && review.lines > 1 && (
              <>
                {" "}
                · {labels.ansiPasteLines} {review.lines}
              </>
            )}
          </div>
          {preview.modeChanged && (
            <strong>{labels.ansiPasteModeChanged}</strong>
          )}
          {"error" in payload && (
            <div className="text-destructive">
              {
                {
                  encoding: labels.unrepresentableEncoding,
                  overflow: labels.ansiPasteTooLarge,
                  bracket: labels.ansiPasteInvalidBracket,
                }[payload.error]
              }
            </div>
          )}
          {review && (
            <div className="flex flex-wrap gap-x-3">
              {review.trailingCR && <strong>{labels.ansiPasteLastCR}</strong>}
              {!preview.bracketed &&
                (review.lines > 1 || review.trailingCR) && (
                  <strong>{labels.ansiPasteEnter}</strong>
                )}
              {review.controls > 0 && (
                <span>
                  {labels.ansiPasteControls} {review.controls}
                </span>
              )}
            </div>
          )}
        </div>
        {review && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={!!preview.revealed}
            onKeyDown={guardActionEnter}
            onClick={paste.toggleReview}
          >
            {preview.revealed ? labels.ansiPasteHide : labels.ansiPasteReveal}
          </Button>
        )}
      </div>
      {visible !== undefined && (
        <pre tabIndex={0} aria-label={labels.ansiPasteReveal} dir="ltr">
          {visible}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {preview.bracketAvailable && (
          <label className="flex items-center gap-2">
            <Switch
              onKeyDown={guardActionEnter}
              checked={preview.bracketed}
              onCheckedChange={paste.setBracketed}
            />
            {labels.ansiPasteBracketed}
          </label>
        )}
        {paste.canPace && (
          <PasteIntervalSelect
            label={labels.ansiPasteCharacterInterval}
            defaultLabel={labels.ansiPasteAutoChunk}
            value={preview.pacing.characterMs}
            onChange={(ms) => paste.setIntervalMs("characterMs", ms)}
          />
        )}
        {paste.canPaceLines && (
          <PasteIntervalSelect
            label={labels.ansiPasteLineInterval}
            defaultLabel={labels.none}
            value={preview.pacing.lineMs}
            onChange={(ms) => paste.setIntervalMs("lineMs", ms)}
          />
        )}

        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            aria-describedby={hintId}
            onKeyDown={guardActionEnter}
            disabled={!("bytes" in payload)}
            onClick={onSend}
          >
            {labels.ansiPaste}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onKeyDown={guardActionEnter}
            onClick={onCancel}
          >
            {labels.cancel}
          </Button>
        </div>
      </div>
    </div>
  );
}
