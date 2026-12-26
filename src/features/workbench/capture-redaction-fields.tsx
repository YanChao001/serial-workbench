import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  CaptureRedactionPreviewParams,
  CaptureRedactionPreviewResult,
  CaptureRedactionRule,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { preventEditorEnter } from "@/commands/guard-action-enter";
import { useDraftInput } from "./use-draft-input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isRecord } from "@/lib/settings-model";
import { nativeErrorCode } from "@/lib/native-error";

export type RedactionRuleDraft = CaptureRedactionRule & { id: number };
export type RedactionPreview = (
  params: CaptureRedactionPreviewParams,
  signal: AbortSignal,
) => Promise<CaptureRedactionPreviewResult>;
export type CaptureRedactionLabels = {
  rules: string;
  edit: string;
  preview: string;
  pattern: string;
  replacement: string;
  add: string;
  remove: string;
  sample: string;
  run: string;
  result: string;
  replacements: (count: string) => string;
  patternLimit: string;
  replacementLimit: string;
  sampleLimit: string;
  fixRules: string;
  invalidRule: string;
};

const maxRules = 16;
const maxPatternBytes = 256;
const maxReplacementBytes = 128;
const encoder = new TextEncoder();
export const emptyRedactionRules: readonly RedactionRuleDraft[] = [
  { id: 0, pattern: "", replacement: "" },
];

export function redactionRuleParams(rules: readonly RedactionRuleDraft[]) {
  return rules.map(({ pattern, replacement }) => ({ pattern, replacement }));
}

// Host validates Rust regex syntax and budgets at preview and at start.
export function redactionRulesReady(rules: readonly RedactionRuleDraft[]) {
  return (
    rules.length > 0 &&
    rules.length <= maxRules &&
    rules.every(
      ({ pattern, replacement }) =>
        validPattern(pattern) && validReplacement(replacement),
    )
  );
}
function exceeds(text: string, maxBytes: number) {
  return text.length > maxBytes || encoder.encode(text).length > maxBytes;
}

function validPattern(pattern: string) {
  return (
    !!pattern && !exceeds(pattern, maxPatternBytes) && !/[\r\n]/.test(pattern)
  );
}
// Host 的替换值允许制表符，其他控制字符会导致整条规则被拒绝。
function validReplacement(text: string) {
  return (
    !exceeds(text, maxReplacementBytes) &&
    !/\p{Cc}/u.test(text.replaceAll("\t", ""))
  );
}
function validSample(text: string) {
  if (!text || exceeds(text, 8192)) return false;
  // 末尾换行归属上一行，和 Host split_inclusive 一致。
  return (
    text.replace(/\n$/, "").split("\n").length <= 64 &&
    !/\p{Cc}/u.test(text.replace(/[\t\n]/g, ""))
  );
}

export function redactionRuleIndex(reason: unknown): number | undefined {
  // HostRequestError wraps the protocol error; operation failures expose it directly.
  if (!isRecord(reason) || !isRecord(reason.details)) return;
  const payload = isRecord(reason.details.details)
    ? reason.details.details
    : reason.details;
  const index = payload.ruleIndex;
  if (
    typeof index === "number" &&
    Number.isInteger(index) &&
    index >= 1 &&
    index <= maxRules
  )
    return index - 1;
}

export function CaptureRedactionFields({
  rules,
  onRulesChange,
  labels,
  preview,
  disabled,
  rejectedRule,
  formatError,
}: {
  rules: readonly RedactionRuleDraft[];
  onRulesChange: (rules: readonly RedactionRuleDraft[]) => void;
  labels: CaptureRedactionLabels;
  preview: RedactionPreview;
  disabled: boolean;
  rejectedRule?: number;
  formatError: (code?: string) => string;
}) {
  const [tab, setTab] = useState("rules");
  const [sample, setSample] = useState("token=demo-123\n");
  const id = useId();
  const sampleRef = useDraftInput(tab === "preview");
  const [pending, setPending] = useState(false);
  const sampleInvalid = !validSample(sample);
  const rulesReady = redactionRulesReady(rules);
  const ready = rulesReady && !sampleInvalid && !disabled && !pending;
  const [result, setResult] = useState<CaptureRedactionPreviewResult>();
  const [error, setError] = useState<string>();
  const [invalidRule, setInvalidRule] = useState<number>();
  const inFlight = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const focusRule = useRef<number | undefined>(undefined);
  const nextId = useRef(Math.max(0, ...rules.map((rule) => rule.id)) + 1);
  const invalid = rejectedRule ?? invalidRule;

  const resetPreview = useCallback(() => {
    inFlight.current?.abort();
    inFlight.current = null;
    setPending(false);
    setResult(undefined);
    setError(undefined);
    setInvalidRule(undefined);
  }, []);
  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => resetPreview(), [rules, resetPreview]);
  useEffect(() => {
    if (disabled) resetPreview();
  }, [disabled, resetPreview]);
  useLayoutEffect(() => {
    if (rejectedRule === undefined || disabled || !rules[rejectedRule]) return;
    focusRule.current = rules[rejectedRule].id;
    setTab("rules");
  }, [rejectedRule, rules, disabled]);
  const focusPattern = useCallback(
    (input: HTMLTextAreaElement | null | undefined) => {
      if (!input || input.dataset.rulePattern !== String(focusRule.current))
        return;
      input.focus();
      if (document.activeElement === input) focusRule.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    if (tab !== "rules" || focusRule.current === undefined || disabled) return;
    focusPattern(
      root.current?.querySelector<HTMLTextAreaElement>(
        `[data-rule-pattern="${focusRule.current}"]`,
      ),
    );
  }, [tab, rules, invalid, disabled, focusPattern]);

  function changeRules(value: readonly RedactionRuleDraft[]) {
    resetPreview();
    onRulesChange(value);
  }
  function updateRule(id: number, patch: Partial<CaptureRedactionRule>) {
    changeRules(
      rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    );
  }
  function removeRule(position: number) {
    if (rules.length === 1) {
      focusRule.current = 0;
      changeRules(emptyRedactionRules);
      return;
    }
    focusRule.current = (rules[position + 1] ?? rules[position - 1])?.id;
    changeRules(rules.filter((_, index) => index !== position));
  }
  async function runPreview() {
    if (inFlight.current || !ready) return;
    resetPreview();
    const controller = new AbortController();
    inFlight.current = controller;
    setPending(true);
    try {
      const value = await preview(
        { rules: redactionRuleParams(rules), sample },
        controller.signal,
      );
      if (!controller.signal.aborted) setResult(value);
    } catch (reason: unknown) {
      if (controller.signal.aborted) return;
      const position = redactionRuleIndex(reason);
      if (position !== undefined && rules[position]) {
        setInvalidRule(position);
        focusRule.current = rules[position].id;
        setTab("rules");
      } else {
        setError(formatError(nativeErrorCode(reason)));
      }
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setPending(false);
      }
    }
  }

  return (
    <div ref={root} className="workbench-redaction-fields">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={labels.rules}>
          <TabsTrigger value="rules">{labels.edit}</TabsTrigger>
          <TabsTrigger value="preview">{labels.preview}</TabsTrigger>
        </TabsList>
        <div
          className="workbench-redaction-layout text-sm"
          data-result={tab === "preview" || !!result}
        >
          <TabsContent value="rules" className="workbench-form-fields">
            {rules.map((rule, position) => {
              const patternError =
                invalid === position
                  ? labels.invalidRule
                  : rule.pattern && !validPattern(rule.pattern)
                    ? labels.patternLimit
                    : undefined;
              const replacementError = !validReplacement(rule.replacement);
              const errorId = id + "-" + rule.id;
              return (
                <div
                  key={rule.id}
                  role="group"
                  aria-label={`${labels.rules} ${position + 1}`}
                  className="workbench-redaction-rule"
                >
                  <label className="workbench-form-row">
                    <span>{labels.pattern}</span>
                    <Textarea
                      ref={focusPattern}
                      data-rule-pattern={rule.id}
                      className="font-mono"
                      value={rule.pattern}
                      spellCheck={false}
                      rows={patternError ? 2 : 1}
                      wrap={patternError ? "soft" : "off"}
                      onKeyDown={preventEditorEnter}
                      aria-invalid={!!patternError}
                      aria-describedby={
                        patternError ? errorId + "-pattern" : undefined
                      }
                      onChange={(event) =>
                        updateRule(rule.id, { pattern: event.target.value })
                      }
                    />
                  </label>
                  {patternError && (
                    <p
                      role="alert"
                      id={errorId + "-pattern"}
                      className="text-sm text-destructive wrap-anywhere"
                    >
                      {patternError}
                    </p>
                  )}
                  <label className="workbench-form-row">
                    <span>{labels.replacement}</span>
                    <Textarea
                      className="font-mono"
                      value={rule.replacement}
                      spellCheck={false}
                      rows={replacementError ? 2 : 1}
                      wrap={replacementError ? "soft" : "off"}
                      onKeyDown={preventEditorEnter}
                      aria-invalid={replacementError}
                      aria-describedby={
                        replacementError ? errorId + "-replacement" : undefined
                      }
                      onChange={(event) =>
                        updateRule(rule.id, { replacement: event.target.value })
                      }
                    />
                  </label>
                  {replacementError && (
                    <p
                      role="alert"
                      id={errorId + "-replacement"}
                      className="text-sm text-destructive wrap-anywhere"
                    >
                      {labels.replacementLimit}
                    </p>
                  )}
                  <div className="workbench-toolbar justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => removeRule(position)}
                    >
                      {labels.remove}
                    </Button>
                  </div>
                </div>
              );
            })}
            <div className="workbench-toolbar">
              <Button
                size="sm"
                variant="outline"
                disabled={rules.length >= maxRules}
                onClick={() => {
                  const id = nextId.current++;
                  focusRule.current = id;
                  changeRules([...rules, { id, pattern: "", replacement: "" }]);
                }}
              >
                {labels.add}
              </Button>
            </div>
          </TabsContent>
          <TabsContent
            value="preview"
            className="workbench-form-fields"
            aria-busy={pending}
          >
            <label className="workbench-redaction-sample">
              <span>{labels.sample}</span>
              <Textarea
                className="font-mono"
                rows={4}
                ref={sampleRef}
                aria-invalid={sampleInvalid}
                aria-describedby={sampleInvalid ? id + "-sample" : undefined}
                spellCheck={false}
                value={sample}
                onChange={(event) => {
                  resetPreview();
                  setSample(event.target.value);
                }}
              />
            </label>
            {sampleInvalid && (
              <p
                id={id + "-sample"}
                role="alert"
                className="text-sm text-destructive wrap-anywhere"
              >
                {labels.sampleLimit}
              </p>
            )}
            {!rulesReady && (
              <p className="text-sm text-muted-foreground">{labels.fixRules}</p>
            )}
            <div className="workbench-toolbar">
              <Button
                size="sm"
                variant="outline"
                disabled={!ready}
                onClick={() => void runPreview()}
              >
                {labels.run}
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </TabsContent>
          {(tab === "preview" || result) && (
            <div className="workbench-redaction-sample" aria-live="polite">
              <span>{labels.result}</span>
              <pre
                aria-label={labels.result}
                className="workbench-redaction-output"
              >
                {result?.text}
              </pre>
              {result && (
                <span className="text-muted-foreground">
                  {labels.replacements(result.replacements)}
                </span>
              )}
            </div>
          )}
        </div>
      </Tabs>
    </div>
  );
}
