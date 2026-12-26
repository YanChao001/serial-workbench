import { useLayoutEffect, useRef, useState } from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";

const states = [
  "waiting",
  "complete",
  "data-mode",
  "uncertain",
  "error",
] as const;
const kinds = [
  "echo",
  "response",
  "result",
  "urc",
  "prompt",
  "payload",
  "ambiguous",
  "invalid",
] as const;
export function readAtSteps(value: unknown, start: string) {
  if (!isRecord(value)) throw new ContractValidationError();
  if (value.outcome === "unavailable") return null;
  if (
    value.outcome !== "trace" ||
    !Array.isArray(value.steps) ||
    !value.steps.length ||
    value.steps.length > 64
  )
    throw new ContractValidationError();
  const end = BigInt(start) + 31n;
  let previous = BigInt(start) + 1n;
  let line = 0;
  let finished = false;
  return value.steps.map((entry: unknown) => {
    if (finished || !isRecord(entry)) throw new ContractValidationError();
    const first = parseU64(entry.firstRxSeq),
      last = parseU64(entry.lastRxSeq);
    const state = states.find((x) => x === entry.state);
    const kind = kinds.find((x) => x === entry.kind);
    const { code } = entry;
    if (
      !state ||
      !kind ||
      typeof entry.line !== "number" ||
      !Number.isInteger(entry.line) ||
      entry.line <= line ||
      entry.line > 8192 ||
      first === undefined ||
      last === undefined ||
      first < previous ||
      last < first ||
      last > end ||
      (code !== undefined &&
        (typeof code !== "string" || !/^[\x20-\x7e]{1,32}$/.test(code)))
    )
      throw new ContractValidationError();
    previous = last;
    line = entry.line;
    finished =
      state === "complete" || state === "error" || state === "data-mode";
    return {
      line,
      first: String(first),
      last: String(last),
      state,
      kind,
      code,
    };
  });
}
type Steps = NonNullable<ReturnType<typeof readAtSteps>>;

export function AtStateReplay({ steps }: { steps: Steps }) {
  const { t } = useI18n();
  const [index, select] = useState(steps.length - 1);
  const list = useRef<HTMLOListElement>(null);
  const current = steps[index]!;
  const from = steps[index - 1]?.state ?? "waiting";
  useLayoutEffect(() => {
    const box = list.current;
    const row = box?.children[index];
    if (!box || !(row instanceof HTMLElement)) return;
    const bottom = row.offsetTop + row.offsetHeight;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (bottom > box.scrollTop + box.clientHeight)
      box.scrollTop = bottom - box.clientHeight;
  }, [index]);
  return (
    <section
      aria-label={t("workbench.atTrace.title")}
      className="col-span-full min-w-0 space-y-2 tabular-nums"
    >
      <div role="status" className="grid gap-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-muted-foreground">
            {t(`workbench.atTrace.${from}`)}
          </span>
          <span aria-hidden="true">→</span>
          <strong
            className={
              current.state === "error" ? "text-destructive" : undefined
            }
          >
            {t(`workbench.atTrace.${current.state}`)}
          </strong>
        </div>
        <span className="text-xs">
          {t("workbench.atTrace.source", {
            line: current.line,
            first: current.first,
            last: current.last,
          })}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-disabled={!index}
          onClick={() => select(Math.max(0, index - 1))}
        >
          {t("workbench.atTrace.prev")}
        </Button>
        <span className="text-xs">
          {index + 1} / {steps.length}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-disabled={index === steps.length - 1}
          onClick={() => select(Math.min(steps.length - 1, index + 1))}
        >
          {t("workbench.atTrace.next")}
        </Button>
      </div>
      <ol ref={list} className="relative max-h-56 overflow-y-auto">
        {steps.map((step, i) => (
          <li key={step.line} className="relative ms-2 border-s ps-3">
            <button
              type="button"
              data-slot="at-step"
              tabIndex={i === index ? 0 : -1}
              aria-current={i === index ? "step" : undefined}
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
                const next =
                  key.key === "ArrowDown"
                    ? Math.min(steps.length - 1, i + 1)
                    : key.key === "ArrowUp"
                      ? Math.max(0, i - 1)
                      : key.key === "Home"
                        ? 0
                        : key.key === "End"
                          ? steps.length - 1
                          : undefined;
                if (next === undefined) return;
                event.preventDefault();
                select(next);
                list.current?.children[next]?.querySelector("button")?.focus();
              }}
              className="group flex w-full cursor-pointer flex-wrap items-center gap-x-2 rounded-sm px-2 py-1.5 text-start text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=step]:bg-primary/15 aria-[current=step]:font-semibold"
              onClick={() => select(i)}
            >
              <span
                aria-hidden="true"
                className="absolute -start-1 size-2 rounded-full border border-muted-foreground bg-background group-aria-[current=step]:border-primary group-aria-[current=step]:bg-primary"
              />
              <span>{t("workbench.atTrace.line", { line: step.line })}</span>
              <span>{t(`workbench.at.kind.${step.kind}`)}</span>
              {step.code && <code className="wrap-anywhere">{step.code}</code>}
              <span
                className={
                  step.state === "error"
                    ? "ms-auto text-destructive"
                    : "ms-auto"
                }
              >
                {t(`workbench.atTrace.${step.state}`)}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
