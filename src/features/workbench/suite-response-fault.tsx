import { useId, useMemo, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  simulateResponseFault,
  type ResponseFault,
} from "../../../packages/plugin-sdk/examples/reference-automation/response-fault";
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

export function SuiteResponseFault({
  suite,
  disabled,
  onSave,
}: {
  suite: Suite;
  disabled: boolean;
  onSave: (json: string) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const samples = useMemo(() => responseSamples(suite), [suite]);
  const [choice, setChoice] = useState("0");
  const [kind, setKind] = useState<ResponseFault["kind"]>("flip");
  const [byte, setByte] = useState("0");
  const [bit, setBit] = useState("0");
  const [delay, setDelay] = useState("0");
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
  const result = change && simulateResponseFault(expected, timeoutMs, change);
  const frames = result?.frames.map(({ atMs, bytes }) => ({
    atMs,
    hex: formatHex(bytes),
  }));
  function input(
    key: "byte" | "bit" | "delay",
    value: string,
    max: number,
    set: (value: string) => void,
  ) {
    return (
      <label className="grid min-w-0 gap-1">
        {t(`responseFault.${key}Input`, { max })}
        <Input
          type="number"
          min={0}
          max={max}
          step={1}
          value={value}
          onChange={(event) => set(event.currentTarget.value)}
          aria-invalid={parameter(value, max) === undefined}
        />
      </label>
    );
  }
  return (
    <fieldset
      className="grid min-w-0 gap-2 rounded-md border p-2 text-sm"
      disabled={disabled}
    >
      <legend>{t("responseFault.title")}</legend>
      <p className="text-muted-foreground">{t("responseFault.hint")}</p>
      <label htmlFor={id}>{t("responseFault.sample")}</label>
      <Select
        disabled={disabled}
        value={choice}
        onValueChange={(next) => {
          if (next) {
            setChoice(next);
            setByte(
              kind === "checksum"
                ? String((samples[Number(next)]?.expected.length ?? 1) - 1)
                : "0",
            );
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
            disabled={disabled}
            value={kind}
            onValueChange={(next) => {
              const value = faults.find((v) => v === next);
              if (value) {
                setKind(value);
                if (value === "checksum") setByte(String(expected.length - 1));
                if (value === "delay") setDelay(String(timeoutMs + 1));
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
          input("byte", byte, expected.length - 1, setByte)}
        {kind === "flip" && input("bit", bit, 7, setBit)}
        {kind === "delay" &&
          input("delay", delay, responseFaultMaxDelayMs, setDelay)}
      </div>
      <p>{t("responseFault.expected", { ms: timeoutMs })}</p>
      <code className="wrap-anywhere">{formatHex(expected)}</code>
      {result && frames ? (
        <>
          <p role="status">{t(`responseFault.result.${result.outcome}`)}</p>
          <ol className="grid gap-1">
            {frames.map(({ atMs, hex }, index) => (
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
            onClick={() =>
              onSave(
                JSON.stringify(
                  {
                    version: 1,
                    kind: "offline-response-fault",
                    suite: suite.name,
                    case: sample.name,
                    round: sample.round,
                    step: sample.step,
                    source: sample.source,
                    expectedHex: formatHex(expected),
                    timeoutMs,
                    fault: change,
                    frames,
                    outcome: result.outcome,
                  },
                  null,
                  2,
                ),
              )
            }
          >
            {t("responseFault.export")}
          </Button>
        </>
      ) : (
        <p role="alert">{t("responseFault.invalid")}</p>
      )}
    </fieldset>
  );
}
