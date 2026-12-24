import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Workflow } from "lucide-react";
import { TX_MAX_BYTES } from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { TextSendPreview } from "@/lib/text-encoding";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  runSendPreprocess,
  SEND_PREPROCESS_DEFINITION_LIMIT,
  SendPreprocessError,
  type SendPreprocessQuery,
} from "./send-preprocess";
import { WorkbenchIconButton } from "./workbench-icon-button";
import type { WorkbenchLabels } from "./labels";

const example = '[{"kind":"json","field":"data","format":"text"}]';
const defaultSettings: Settings = { enabled: false, definition: "" };

type Input = { prepared: TextSendPreview; ending: Uint8Array };
type Settings = {
  enabled: boolean;
  definition: string;
  beforeExample?: string;
};
type Snapshot = {
  owner: string;
  target: string;
  revision: string | undefined;
  enabled: boolean;
  definition: string;
  input: Input | undefined;
  query: SendPreprocessQuery | undefined;
};
type Calculation = { snapshot: Snapshot } & (
  | { status: "running" }
  | { status: "ready"; bytes: Uint8Array }
  | { status: "failed"; error: SendPreprocessError }
);

export function useSendPreprocess(
  owner: string,
  target: string,
  revision: string | undefined,
  draftInput: Input | undefined,
  query?: SendPreprocessQuery,
  draftOwners?: readonly string[],
) {
  const [settings, setSettings] = useState(() => new Map<string, Settings>());
  const [calculation, setCalculation] = useState<Calculation>();
  const active = useRef<AbortController | undefined>(undefined);
  const { definition, enabled, beforeExample } =
    settings.get(owner) ?? defaultSettings;
  const input = enabled ? draftInput : undefined;
  const tooLong = definition.length > SEND_PREPROCESS_DEFINITION_LIMIT;
  const canRun = !!input && !tooLong && !!definition.trim();
  const snapshot = useMemo(
    () => ({ owner, target, revision, definition, enabled, input, query }),
    [owner, target, revision, definition, enabled, input, query],
  );
  const current = calculation?.snapshot === snapshot ? calculation : undefined;

  useEffect(() => {
    if (!draftOwners) return;
    setSettings((previous) => {
      if ([...previous.keys()].every((key) => draftOwners.includes(key)))
        return previous;
      return new Map(
        [...previous].filter(([key]) => draftOwners.includes(key)),
      );
    });
  }, [draftOwners]);

  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = undefined;
    },
    [snapshot],
  );
  const cancel = useCallback(() => {
    if (!active.current) return;
    active.current.abort();
    active.current = undefined;
    setCalculation(undefined);
  }, []);
  const reset = useCallback(() => {
    cancel();
    setSettings(new Map());
  }, [cancel]);
  const updateSettings = useCallback(
    (change: Partial<Settings>) =>
      setSettings((previous) => {
        const next = new Map(previous);
        const value = { ...defaultSettings, ...next.get(owner), ...change };
        if (value.enabled || value.definition) next.set(owner, value);
        else next.delete(owner);
        return next;
      }),
    [owner],
  );
  const run = useCallback(async () => {
    if (active.current || !canRun || !snapshot.input) return;
    const controller = new AbortController();
    active.current = controller;
    setCalculation({ snapshot, status: "running" });
    try {
      const { prepared, ending } = snapshot.input;
      const length = prepared.byteLength - ending.length;
      if (length > TX_MAX_BYTES) throw new SendPreprocessError("limit");
      const body = prepared.readBytes().subarray(0, length);
      const bytes = await runSendPreprocess(
        body,
        snapshot.definition,
        controller.signal,
        snapshot.query,
      );
      if (active.current === controller)
        setCalculation({ snapshot, status: "ready", bytes });
    } catch (error) {
      if (active.current === controller)
        setCalculation({
          snapshot,
          status: "failed",
          error:
            error instanceof SendPreprocessError
              ? error
              : new SendPreprocessError("encoding"),
        });
    } finally {
      if (active.current === controller) active.current = undefined;
    }
  }, [snapshot, canRun]);
  return useMemo(
    () => ({
      enabled,
      definition,
      beforeExample,
      dirty: settings.size > 0,
      canRun,
      tooLong,
      current,
      updateSettings,
      run,
      cancel,
      reset,
    }),
    [
      enabled,
      definition,
      beforeExample,
      settings,
      canRun,
      tooLong,
      current,
      updateSettings,
      run,
      cancel,
      reset,
    ],
  );
}

export function preprocessStatus(
  preprocess: ReturnType<typeof useSendPreprocess>,
  labels: WorkbenchLabels["preprocess"],
) {
  const { current, tooLong } = preprocess;
  if (tooLong) return labels.definitionLimit(SEND_PREPROCESS_DEFINITION_LIMIT);
  if (current?.status === "running") return labels.running;
  if (current?.status === "failed") {
    const { reason, step } = current.error;
    const message = labels.errors[reason];
    return step === undefined ? message : labels.stepError(step, message);
  }
  return labels.pending;
}

export function SendPreprocessSettings({
  preprocess,
  labels,
  final,
  previewIssue,
  disabled,
}: {
  preprocess: ReturnType<typeof useSendPreprocess>;
  labels: WorkbenchLabels["preprocess"];
  final?: TextSendPreview;
  previewIssue?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const { title } = labels;
  const {
    enabled,
    definition,
    beforeExample,
    dirty,
    tooLong,
    canRun,
    current,
    updateSettings,
    cancel,
    reset,
  } = preprocess;
  const running = current?.status === "running";
  const error = current?.status === "failed" ? current.error : undefined;
  useUnsavedWork({
    id,
    label: title,
    dirty,
    retainAfterUnmount: false,
    discard: reset,
  });
  const finalHex = useMemo(
    () => (open && final ? formatHex(final.readBytes()) : undefined),
    [open, final],
  );
  const status = tooLong
    ? preprocessStatus(preprocess, labels)
    : enabled && !final
      ? (previewIssue ?? preprocessStatus(preprocess, labels))
      : undefined;
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (!value) cancel();
      }}
    >
      <PopoverTrigger asChild>
        <WorkbenchIconButton
          label={title}
          disabled={disabled}
          variant={enabled ? "secondary" : "ghost"}
        >
          <Workflow aria-hidden="true" />
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        aria-label={title}
        side="top"
        align="start"
        className="workbench-detail-popover grid max-h-[var(--radix-popover-content-available-height)] gap-2 overflow-auto"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            <Switch
              checked={enabled}
              onCheckedChange={(enabled) => updateSettings({ enabled })}
              disabled={disabled}
            />
            {labels.enabled}
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              disabled ||
              (definition === example && beforeExample === undefined)
            }
            onKeyDown={guardActionEnter}
            onClick={() =>
              updateSettings(
                beforeExample === undefined
                  ? { definition: example, beforeExample: definition }
                  : { definition: beforeExample, beforeExample: undefined },
              )
            }
          >
            {beforeExample === undefined
              ? labels.example
              : labels.restoreDefinition}
          </Button>
        </div>
        <label htmlFor={`${id}-definition`}>{labels.definition}</label>
        <Textarea
          id={`${id}-definition`}
          ref={input}
          value={definition}
          onChange={(event) =>
            updateSettings({
              definition: event.target.value,
              beforeExample: undefined,
            })
          }
          disabled={disabled}
          aria-invalid={tooLong || error?.reason === "definition" || undefined}
          aria-describedby={status ? `${id}-status` : undefined}
          spellCheck={false}
          className="font-mono"
          rows={3}
        />
        {status && (
          <p
            id={`${id}-status`}
            role="status"
            className={
              error || tooLong || (enabled && previewIssue)
                ? "break-words text-destructive"
                : "break-words"
            }
          >
            {status}
          </p>
        )}
        <div>
          <Button
            type="button"
            size="sm"
            disabled={disabled || running || !canRun}
            onKeyDown={guardActionEnter}
            onClick={() => void preprocess.run()}
          >
            {labels.preview}
          </Button>
        </div>
        {final && finalHex !== undefined && (
          <div
            className="grid min-w-0 gap-1"
            role="region"
            aria-labelledby={`${id}-final`}
          >
            <p id={`${id}-final`}>{labels.final(final.byteLength)}</p>
            <pre
              className="max-h-24 overflow-auto whitespace-pre-wrap break-words font-mono"
              tabIndex={0}
            >
              {finalHex}
            </pre>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
