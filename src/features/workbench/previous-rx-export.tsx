import { useMemo, useState } from "react";
import type { StreamItem } from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { restorePickerFocus } from "./file-picker-focus";
import { useToolAction } from "./transfer-capture-actions";

// Reserve space for the envelope within the native 8 MiB text export limit.
// Size Base64 directly so opening history never serializes the payloads.
export function previousRxParts(items: readonly StreamItem[]) {
  const parts: StreamItem[][] = [];
  const encoder = new TextEncoder();
  const budget = 8 * 1024 * 1024 - 256;
  let remaining = 0;
  let part: StreamItem[] = [];
  for (const item of items) {
    let record: StreamItem;
    if (item.kind === "reader_gap") record = { kind: item.kind, gap: item.gap };
    else if (item.event.kind === "rx" || item.event.kind === "gap")
      record = { kind: item.kind, event: item.event };
    else continue;
    const payload =
      record.kind === "source" && record.event.kind === "rx"
        ? record.event.payload
        : undefined;
    const metadata = JSON.stringify(record, (key, value: unknown) =>
      key === "bytesBase64" ? "" : value,
    );
    const size =
      encoder.encode(metadata).length + (payload?.bytesBase64.length ?? 0) + 1;
    if (size > remaining) {
      part = [];
      parts.push(part);
      remaining = budget;
    }
    part.push(record);
    remaining -= size;
  }
  return parts;
}

export function PreviousRxExport({
  items,
  sessionEpoch,
  trimmed,
}: {
  items: readonly StreamItem[];
  sessionEpoch: string;
  trimmed: boolean;
}) {
  const { t } = useI18n();
  const parts = useMemo(() => previousRxParts(items), [items]);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState<{ part: number; saved: boolean }>();
  const action = useToolAction(() => t("workbench.reconnect.exportFailed"));
  const current = Math.min(index, parts.length - 1);
  const part = parts[current];
  if (!part)
    return (
      <p className="text-xs text-muted-foreground wrap-anywhere">
        {t("workbench.reconnect.exportEmpty", { epoch: sessionEpoch })}
      </p>
    );
  const multiple = parts.length > 1;
  function save(trigger: HTMLButtonElement) {
    void action.run(async (signal) => {
      trigger.focus({ preventScroll: true });
      setAttempt({ part: current, saved: false });
      const file = multiple
        ? `previous-rx-${current + 1}-of-${parts.length}.json`
        : "previous-rx.json";
      const content = JSON.stringify({
        schemaVersion: 1,
        sessionEpoch,
        trimmed,
        ...(multiple && { part: current + 1, parts: parts.length }),
        items: part,
      });
      try {
        const result = await saveTextExport(file, content);
        if (!signal.aborted)
          setAttempt(result ? { part: current, saved: true } : undefined);
      } finally {
        if (!signal.aborted) restorePickerFocus(trigger);
      }
    });
  }
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-xs"
      onKeyDownCapture={guardControlActivation}
    >
      <span className="min-w-0 flex-1 basis-44 text-muted-foreground wrap-anywhere">
        {t("workbench.reconnect.exportHint", { epoch: sessionEpoch })}
        {attempt?.part === current &&
          (action.error ? (
            <span className="ms-2 text-destructive" role="alert">
              {action.error}
            </span>
          ) : (
            <span className="ms-2 text-foreground" role="status">
              {attempt.saved
                ? t(
                    isTauri()
                      ? "workbench.reconnect.exportSaved"
                      : "workbench.reconnect.exportRequested",
                  )
                : t("workbench.reconnect.exportBusy")}
            </span>
          ))}
      </span>
      {multiple && (
        <OptionsSelect
          className="w-auto"
          label={t("workbench.reconnect.exportPart")}
          value={String(current)}
          options={parts.map((_, i) => ({
            value: String(i),
            label: t("workbench.reconnect.part", {
              part: i + 1,
              total: parts.length,
            }),
          }))}
          disabled={action.busy}
          onValueChange={(v) => {
            setIndex(Number(v));
            setAttempt(undefined);
          }}
        />
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-disabled={action.busy || undefined}
        aria-busy={action.busy || undefined}
        className="aria-disabled:opacity-50"
        onClick={(event) => save(event.currentTarget)}
      >
        {t("workbench.reconnect.exportRx")}
      </Button>
    </div>
  );
}
