import { useId, useLayoutEffect, useRef } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { HighlightTextInput } from "./highlight-text-input";
import { keepComposition } from "./use-draft-input";
import type { WorkbenchLabels } from "./labels";
import {
  hasVisibleHighlightStyle,
  MAX_HIGHLIGHT_RULES,
  type StreamHighlightRule,
} from "./stream-highlight";

export type HighlightRuleProps = {
  composing: boolean;
  onComposingChange: (active: boolean) => void;
  rules: readonly StreamHighlightRule[];
  onRulesChange: (rules: StreamHighlightRule[]) => void;
  invalid?: readonly string[];
  labels: WorkbenchLabels;
};

export default function HighlightRuleControls({
  composing,
  onComposingChange,
  rules,
  onRulesChange,
  invalid,
  labels,
}: HighlightRuleProps) {
  const id = useId();
  const protect = composing ? keepComposition : undefined;
  const focusTarget = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = undefined;
    document.getElementById(target)?.focus();
  }, [rules]);

  function remove(index: number) {
    const next = rules.filter((_, position) => position !== index);
    const neighbor = next[index] ?? next[index - 1];
    focusTarget.current = neighbor
      ? `${id}-pattern-${neighbor.id}`
      : `${id}-add`;
    onRulesChange(next);
  }

  function add() {
    const ruleId = crypto.randomUUID();
    focusTarget.current = `${id}-pattern-${ruleId}`;
    onRulesChange([
      ...rules,
      { id: ruleId, enabled: true, mode: "keyword", pattern: "", bold: true },
    ]);
  }

  function patch(index: number, change: Partial<StreamHighlightRule>) {
    onRulesChange(
      rules.map((rule, position) =>
        position === index ? { ...rule, ...change } : rule,
      ),
    );
  }

  function move(index: number, target: number) {
    if (target < 0 || target >= rules.length) return;
    const next = [...rules];
    const [rule] = next.splice(index, 1);
    if (!rule) return;
    next.splice(target, 0, rule);
    const control =
      target === 0 || target === next.length - 1
        ? "pattern"
        : target < index
          ? "up"
          : "down";
    focusTarget.current = `${id}-${control}-${rule.id}`;
    onRulesChange(next);
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <span className="text-xs tabular-nums text-muted-foreground">
          {labels.highlightRule} · {rules.length}/{MAX_HIGHLIGHT_RULES}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={composing || rules.length >= MAX_HIGHLIGHT_RULES}
          {...protect}
          id={`${id}-add`}
          onClick={add}
        >
          {labels.highlightAdd}
        </Button>
      </div>
      {rules.length > 0 && (
        <ol className="-m-1 grid min-h-24 min-w-0 gap-2 overflow-y-auto overscroll-contain p-1">
          {rules.map((rule, index) => (
            <li key={rule.id}>
              <fieldset className="grid gap-2 rounded-md border p-2">
                <legend className="px-1">
                  {labels.highlightRule} {index + 1}
                </legend>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2">
                    <Switch
                      disabled={composing}
                      {...protect}
                      checked={rule.enabled}
                      onCheckedChange={(enabled) => patch(index, { enabled })}
                    />
                    {labels.highlightEnabled}
                  </label>
                  <div className="flex items-center gap-1">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      id={`${id}-up-${rule.id}`}
                      aria-label={labels.highlightUp}
                      title={labels.highlightUp}
                      disabled={composing || index === 0}
                      {...protect}
                      onClick={() => move(index, index - 1)}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      id={`${id}-down-${rule.id}`}
                      aria-label={labels.highlightDown}
                      title={labels.highlightDown}
                      disabled={composing || index === rules.length - 1}
                      {...protect}
                      onClick={() => move(index, index + 1)}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={labels.highlightRemove}
                      title={labels.highlightRemove}
                      disabled={composing}
                      {...protect}
                      onClick={() => remove(index)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  <Select
                    value={rule.mode}
                    disabled={composing}
                    onValueChange={(mode) => {
                      if (mode === "keyword" || mode === "regex")
                        patch(index, { mode });
                    }}
                  >
                    <SelectTrigger aria-label={labels.highlightMode}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="keyword">
                        {labels.highlightKeyword}
                      </SelectItem>
                      <SelectItem value="regex">
                        {labels.highlightRegex}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <HighlightTextInput
                    onComposingChange={onComposingChange}
                    id={`${id}-pattern-${rule.id}`}
                    label={labels.highlightPattern}
                    tooLong={labels.highlightTooLong}
                    error={
                      invalid?.includes(rule.id)
                        ? labels.highlightInvalid
                        : undefined
                    }
                    value={rule.pattern}
                    onChange={(pattern) => patch(index, { pattern })}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="flex items-center gap-2">
                    <Switch
                      disabled={composing}
                      {...protect}
                      checked={rule.bold}
                      onCheckedChange={(bold) => patch(index, { bold })}
                    />
                    {labels.highlightBold}
                  </label>
                  {(
                    [
                      ["foreground", labels.highlightForeground, "#b84615"],
                      ["background", labels.highlightBackground, "#ffeb99"],
                    ] as const
                  ).map(([property, label, fallback]) => (
                    <HighlightColor
                      key={property}
                      composing={composing}
                      label={label}
                      value={rule[property]}
                      fallback={fallback}
                      onChange={(color) => patch(index, { [property]: color })}
                    />
                  ))}
                </div>
                {rule.enabled &&
                  rule.pattern &&
                  !hasVisibleHighlightStyle(rule) && (
                    <p className="text-xs text-muted-foreground" role="status">
                      {labels.highlightNoStyle}
                    </p>
                  )}
              </fieldset>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function HighlightColor({
  composing,
  label,
  value,
  fallback,
  onChange,
}: {
  label: string;
  composing: boolean;
  value: string | undefined;
  fallback: string;
  onChange: (color: string | undefined) => void;
}) {
  const previous = useRef(fallback);
  return (
    <div className="flex items-center gap-1.5">
      <label className="flex items-center gap-2">
        <Switch
          disabled={composing}
          {...(composing && keepComposition)}
          checked={!!value}
          onCheckedChange={(checked) => {
            if (value) previous.current = value;
            onChange(checked ? previous.current : undefined);
          }}
        />
        {label}
      </label>
      {value && (
        <Input
          className="h-7 w-9 p-0.5"
          aria-label={label}
          type="color"
          disabled={composing}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
