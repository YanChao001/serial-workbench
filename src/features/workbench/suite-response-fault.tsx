import { useId, useMemo, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { NumericDraftInput } from "./numeric-draft-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/providers/i18n";
import { compileCommandSequence } from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import {
  responseFaultMaxDelayMs,
  type ResponseFault,
} from "../../../packages/plugin-sdk/examples/reference-automation/response-fault";
import {
  createResponseFaultFile,
  parseResponseFaultFile,
  responseFaultFileMaxBytes,
} from "../../../packages/plugin-sdk/examples/reference-automation/response-fault-file";
import type { compileTestSuite } from "./test-suite";

type Suite = ReturnType<typeof compileTestSuite>;
const faults = ["flip", "checksum", "drop", "delay", "duplicate"] as const;

function responseSamples(suite: Suite) {
  return suite.cases.flatMap((item, index) =>
    item.skip
      ? []
      : compileCommandSequence(item.definition).flatMap((step, stepIndex) =>
          step.kind === "send" && step.expect
            ? [
                {
                  name: item.name,
                  round: index + 1,
                  step: stepIndex + 1,
                  source: item.source,
                  expected: step.expect.bytes,
                  timeoutMs: step.expect.timeoutMs,
                },
              ]
            : [],
        ),
  );
}

function parameter(value: string, max: number) {
  return /^\d+$/.test(value) && Number(value) <= max
    ? Number(value)
    : undefined;
}

export type ResponseFaultSettings = {
  choice: string;
  kind: ResponseFault["kind"];
  byte: string;
  bit: string;
  delay: string;
};

export const initialFaultSettings: ResponseFaultSettings = {
  choice: "0",
  kind: "flip",
  byte: "0",
  bit: "0",
  delay: "0",
};

export function SuiteResponseFault({
  settings,
  onChange,
  suite,
  disabled,
  onSave,
}: {
  settings: ResponseFaultSettings;
  onChange: (settings: ResponseFaultSettings) => void;
  suite: Suite;
  disabled: boolean;
  onSave: (json: string) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const samples = useMemo(() => responseSamples(suite), [suite]);
  const { choice, kind, byte, bit, delay } = settings;
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [issue, setIssue] = useState<"invalidFile" | "differentSample">();
  const sample = samples[Number(choice)];
  if (!sample) return <p role="status">{t("responseFault.empty")}</p>;
  const { expected, timeoutMs } = sample;
  const byteIndex = parameter(byte, expected.length - 1);
  const bitIndex = parameter(bit, 7);
  const milliseconds = parameter(delay, responseFaultMaxDelayMs);
  function fault(): ResponseFault | undefined {
    switch (kind) {
      case "flip":
        return byteIndex !== undefined && bitIndex !== undefined
          ? { kind, byte: byteIndex, bit: bitIndex }
          : undefined;
      case "checksum":
        return byteIndex !== undefined ? { kind, byte: byteIndex } : undefined;
      case "delay":
        return milliseconds !== undefined ? { kind, milliseconds } : undefined;
      default:
        return { kind };
    }
  }
  const change = fault();
  const result =
    change &&
    createResponseFaultFile({
      suite: suite.name,
      case: sample.name,
      round: sample.round,
      step: sample.step,
      source: sample.source,
      expectedHex: formatHex(expected),
      timeoutMs,
      fault: change,
    });
  async function restore(file: File) {
    if (reading || disabled) return;
    setIssue(undefined);
    if (file.size > responseFaultFileMaxBytes) {
      setIssue("invalidFile");
      return;
    }
    setReading(true);
    try {
      const bytes = await file.arrayBuffer();
      // 面板按套件和会话重新挂载，旧读取不能覆盖新选区。
      if (!picker.current) return;
      const saved = parseResponseFaultFile(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
      const index = samples.findIndex(
        (row) => row.round === saved.round && row.step === saved.step,
      );
      const row = samples[index];
      if (
        !row ||
        saved.suite !== suite.name ||
        saved.case !== row.name ||
        saved.source?.kind !== row.source?.kind ||
        saved.source?.row !== row.source?.row ||
        saved.expectedHex !== formatHex(row.expected) ||
        saved.timeoutMs !== row.timeoutMs
      ) {
        setIssue("differentSample");
        return;
      }
      const { fault } = saved;
      onChange({
        choice: String(index),
        kind: fault.kind,
        byte: "byte" in fault ? String(fault.byte) : "0",
        bit: fault.kind === "flip" ? String(fault.bit) : "0",
        delay: fault.kind === "delay" ? String(fault.milliseconds) : "0",
      });
    } catch {
      if (picker.current) setIssue("invalidFile");
    } finally {
      if (picker.current) setReading(false);
    }
  }
  function input(key: "byte" | "bit" | "delay", value: string, max: number) {
    const invalid = parameter(value, max) === undefined;
    return (
      <label className="grid min-w-0 gap-1">
        {t(`responseFault.${key}Input`, { max })}
        <NumericDraftInput
          min={0}
          max={max}
          step={1}
          value={value}
          onValueChange={(next) => onChange({ ...settings, [key]: next })}
          aria-invalid={invalid}
          aria-describedby={invalid ? id + "-parameters" : undefined}
        />
      </label>
    );
  }
  return (
    <fieldset
      className="grid min-w-0 gap-2 rounded-md border p-2 text-sm"
      disabled={disabled || reading}
    >
      <legend>{t("responseFault.title")}</legend>
      <input
        type="file"
        hidden
        ref={picker}
        accept=".json,application/json"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void restore(file);
        }}
      />
      <Button
        size="sm"
        variant="outline"
        className="justify-self-start"
        onClick={() => picker.current?.click()}
      >
        {t("responseFault.open")}
      </Button>
      {issue && <p role="alert">{t(`responseFault.${issue}`)}</p>}
      <label htmlFor={id}>{t("responseFault.sample")}</label>
      <Select
        disabled={disabled || reading}
        value={choice}
        onValueChange={(next) => {
          if (next) {
            onChange({
              ...settings,
              choice: next,
              byte:
                kind === "checksum"
                  ? String((samples[Number(next)]?.expected.length ?? 1) - 1)
                  : "0",
            });
          }
        }}
      >
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {samples.map((item, index) => (
            <SelectItem key={index} value={String(index)}>
              {t("responseFault.step", {
                round: item.round,
                step: item.step,
                name: item.name,
              })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id + "-kind"}>{t("responseFault.kind")}</label>
          <Select
            disabled={disabled || reading}
            value={kind}
            onValueChange={(next) => {
              const value = faults.find((v) => v === next);
              if (value) {
                onChange({
                  ...settings,
                  kind: value,
                  byte:
                    value === "checksum" ? String(expected.length - 1) : byte,
                  delay: value === "delay" ? String(timeoutMs + 1) : delay,
                });
              }
            }}
          >
            <SelectTrigger id={id + "-kind"}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {faults.map((v) => (
                <SelectItem key={v} value={v}>
                  {t(`responseFault.${v}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {(kind === "flip" || kind === "checksum") &&
          input("byte", byte, expected.length - 1)}
        {kind === "flip" && input("bit", bit, 7)}
        {kind === "delay" && input("delay", delay, responseFaultMaxDelayMs)}
      </div>
      <p>{t("responseFault.expected", { ms: timeoutMs })}</p>
      <code className="wrap-anywhere">{formatHex(expected)}</code>
      {result ? (
        <>
          <p role="status">{t(`responseFault.result.${result.outcome}`)}</p>
          <ol className="grid gap-1">
            {result.frames.map(({ atMs, hex }, index) => (
              <li key={index} className="wrap-anywhere">
                <code>
                  +{atMs} ms · {hex}
                </code>
              </li>
            ))}
          </ol>
          <Button
            className="justify-self-start"
            size="sm"
            variant="outline"
            onClick={() => onSave(JSON.stringify(result, null, 2))}
          >
            {t("responseFault.export")}
          </Button>
        </>
      ) : (
        <p id={id + "-parameters"} role="alert" className="text-destructive">
          {t("responseFault.invalid")}
        </p>
      )}
    </fieldset>
  );
}
