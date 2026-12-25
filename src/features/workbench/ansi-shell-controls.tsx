import { useId, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MAX_ANSI_WINDOW_DIMENSION } from "./ansi-keyboard";
import {
  ansiShellCommand,
  ANSI_SHELL_TERMS,
  shellDimension,
  validShellTerm,
  type ShellColorCapability,
} from "./ansi-shell-profile";
import type { WorkbenchLabels } from "./labels";
import { pasteSeparatedLines } from "./single-line-paste";

const COLORS = ["mono", "basic", "indexed", "truecolor"] as const;

export function AnsiShellControls({
  disabled,
  destination,
  labels,
  live,
  size,
  insert,
}: {
  disabled: boolean;
  destination: string;
  labels: WorkbenchLabels;
  live: "off" | "polite";
  size: { rows: number; cols: number } | undefined;
  insert: (command: string) => boolean;
}) {
  const id = useId();
  const summary = useRef<HTMLElement>(null);
  const [color, setColor] = useState<ShellColorCapability>("indexed");
  const [term, setTerm] = useState<string>(ANSI_SHELL_TERMS.indexed);
  const [rows, setRows] = useState("");
  const [cols, setCols] = useState("");
  const [result, setResult] = useState<{ command: string; queued: boolean }>();
  const colors = {
    mono: labels.ansiShellMono,
    basic: labels.ansiShellBasic,
    indexed: labels.ansiShellIndexed,
    truecolor: labels.ansiShellTruecolor,
  };
  const validTerm = validShellTerm(term);
  const height = shellDimension(rows, size?.rows);
  const width = shellDimension(cols, size?.cols);
  const command =
    height && width ? ansiShellCommand(term, color, height, width) : undefined;
  if (result && result.command !== command) setResult(undefined);
  const invalidSize = (rows !== "" && !height) || (cols !== "" && !width);

  function dimension(
    axis: "rows" | "cols",
    value: string,
    current: number | undefined,
    change: (text: string) => void,
  ) {
    const label =
      axis === "rows" ? labels.ansiShellRows : labels.ansiShellColumns;
    const fieldId = id + "-" + axis;
    const invalid = value !== "" && !current;
    function step(delta: number) {
      if (current)
        change(
          String(
            Math.min(MAX_ANSI_WINDOW_DIMENSION, Math.max(1, current + delta)),
          ),
        );
    }
    return (
      <div className="grid min-w-0 gap-1 tabular-nums">
        <div className="flex gap-1">
          <label htmlFor={fieldId}>{label}</label>
          {!value && <span>· {labels.ansiShellAuto}</span>}
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <Input
            id={fieldId}
            className="w-full"
            inputMode="numeric"
            role="spinbutton"
            aria-valuemin={1}
            aria-valuemax={MAX_ANSI_WINDOW_DIMENSION}
            aria-valuenow={current}
            aria-invalid={invalid}
            aria-describedby={invalid ? id + "-size-error" : id + "-hint"}
            value={value}
            placeholder={current?.toString()}
            onPaste={(event) => pasteSeparatedLines(event, change)}
            onChange={(event) => change(event.target.value)}
            onKeyDown={(event) => {
              const key = event.nativeEvent;
              if (
                key.isComposing ||
                key.keyCode === 229 ||
                key.altKey ||
                key.ctrlKey ||
                key.metaKey ||
                key.shiftKey
              )
                return;
              if (!current) return;
              switch (key.key) {
                case "ArrowUp":
                  step(1);
                  break;
                case "ArrowDown":
                  step(-1);
                  break;
                case "Home":
                  change("1");
                  break;
                case "End":
                  change(String(MAX_ANSI_WINDOW_DIMENSION));
                  break;
                default:
                  return;
              }
              event.preventDefault();
            }}
          />
          {[-1, 1].map((delta) => (
            <Button
              key={delta}
              type="button"
              variant="outline"
              size="icon-sm"
              tabIndex={-1}
              aria-label={label + (delta < 0 ? " −1" : " +1")}
              disabled={
                !current ||
                (delta < 0
                  ? current === 1
                  : current === MAX_ANSI_WINDOW_DIMENSION)
              }
              onClick={() => step(delta)}
            >
              {delta < 0 ? "−" : "+"}
            </Button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <details
      className="workbench-ansi-shell"
      onKeyDown={(event) => {
        if (
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        )
          return;
        if (!(event.target instanceof HTMLInputElement))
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
      <summary ref={summary}>{labels.ansiShell}</summary>
      <div className="grid min-w-0 gap-2 px-2 pb-2">
        <p id={id + "-hint"}>{labels.ansiShellHint}</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid min-w-0 flex-[1_1_10rem] gap-1">
            <label htmlFor={id + "-color"}>{labels.ansiShellColor}</label>
            <Select
              value={color}
              onValueChange={(next) => {
                const choice = COLORS.find((candidate) => candidate === next);
                if (!choice) return;
                setColor(choice);
                setTerm(ANSI_SHELL_TERMS[choice]);
              }}
            >
              <SelectTrigger id={id + "-color"} aria-describedby={id + "-hint"}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COLORS.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {colors[choice]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="grid min-w-0 flex-[2_1_10rem] gap-1">
            TERM
            <Input
              className="font-mono"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              value={term}
              aria-invalid={!validTerm}
              aria-describedby={validTerm ? undefined : id + "-term-error"}
              onPaste={(event) => pasteSeparatedLines(event, setTerm)}
              onChange={(event) => setTerm(event.target.value)}
            />
          </label>
          <div className="grid min-w-0 flex-[1_1_16rem] grid-cols-2 gap-2">
            {dimension("rows", rows, height, setRows)}
            {dimension("cols", cols, width, setCols)}
          </div>
        </div>
        {!validTerm && (
          <p className="text-destructive" id={id + "-term-error"}>
            {labels.ansiShellTermError}
          </p>
        )}
        {invalidSize && (
          <p className="text-destructive" id={id + "-size-error"}>
            {labels.ansiShellSizeError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div className="grid min-w-0 flex-[1_1_20rem] gap-1 wrap-anywhere">
            <p id={id + "-target"}>
              {labels.ansiPasteTarget}{" "}
              <bdi className="font-medium text-foreground">{destination}</bdi>
            </p>
            <p
              role="status"
              aria-live={result ? live : "off"}
              className="workbench-ansi-command"
              id={id + "-preview"}
            >
              {result
                ? result.queued
                  ? labels.ansiShellQueued
                  : labels.ansiShellRetry
                : labels.ansiShellPreview}{" "}
              <code>{command ?? "—"}</code>
            </p>
          </div>
          <Button
            type="button"
            aria-describedby={id + "-target " + id + "-preview " + id + "-hint"}
            size="sm"
            variant="outline"
            disabled={disabled || !command}
            onClick={() => {
              if (!disabled && command)
                setResult({ command, queued: insert(command) });
            }}
          >
            {labels.ansiShellInsert}
          </Button>
        </div>
      </div>
    </details>
  );
}
