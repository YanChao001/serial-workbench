import { useId, useMemo, useState, type FormEvent } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  formatHex,
  HexInputError,
  parseHex,
} from "@serial-workbench/host-client";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/code-block";
import { JsonTextarea } from "./json-textarea";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { changedDraft, ProtocolDraftButton } from "./protocol-draft-button";
import {
  focusDraftIssue,
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import {
  compareModbusExchange,
  type ModbusExchange,
  type ModbusUnitRouting,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-exchange";
import {
  decodeModbusFrame,
  encodeModbusFrame,
  modbusFrameLimits,
  type ModbusTransport,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import type { ModbusDirection } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-pdu";

type Mode = "decode" | "encode" | "compare";
type Draft = {
  mode: Mode;
  transport: ModbusTransport;
  direction: ModbusDirection;
  unitRouting: ModbusUnitRouting;
  inputs: Record<Mode | "response", string>;
};
type Result =
  | { kind: "decoded"; data: ReturnType<typeof decodeModbusFrame> }
  | { kind: "encoded"; hex: string; ascii?: string }
  | { kind: "compared"; data: ModbusExchange };
const initialDraft: Draft = {
  mode: "decode",
  transport: "rtu",
  direction: "request",
  unitRouting: "gateway",
  inputs: { decode: "", encode: "", compare: "", response: "" },
};

const hexTextLimit = modbusFrameLimits.ascii * 3;
const packetTextLimit = 24_576;
type FrameIssue = { response: boolean } & (
  { path: string } | { textLimit: number } | { hex: true }
);

function frameExample(
  transport: ModbusTransport,
  direction: ModbusDirection,
  mode: Mode,
) {
  const header = {
    unitId: 1,
    ...(transport === "tcp" ? { transactionId: 1 } : {}),
  };
  const request = {
    ...header,
    pdu: { functionCode: 3, address: 0, quantity: 2 },
  };
  const response = {
    ...header,
    pdu: { functionCode: 3, values: [0x1234, 0x5678] },
  };
  if (mode === "compare")
    return {
      input: formatHex(encodeModbusFrame(transport, "request", request)),
      response: formatHex(encodeModbusFrame(transport, "response", response)),
    };
  const packet = direction === "request" ? request : response;
  return {
    input:
      mode === "decode"
        ? formatHex(encodeModbusFrame(transport, direction, packet))
        : JSON.stringify(packet, null, 2),
  };
}

export default function ModbusFrameTool() {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState(initialDraft);
  const input = draft.inputs[draft.mode];
  const [result, setResult] = useState<Result>();
  const [issue, setIssue] = useState<FrameIssue>();
  const message = useDraftPreedit(input, (value) =>
    changeInput(draft.mode, value),
  );
  const responseDraft = useDraftPreedit(draft.inputs.response, (value) =>
    change({ inputs: { ...draft.inputs, response: value } }),
  );
  const composing = message.composing || responseDraft.composing;
  useUnsavedWork({
    id,
    label: t("workbench.modbus.title"),
    dirty: Object.values(draft.inputs).some((value) => value.trim() !== ""),
    discard: () => {
      message.reset();
      responseDraft.reset();
      change(initialDraft);
    },
    retainAfterUnmount: false,
  });

  function change(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setResult(undefined);
    setIssue(undefined);
  }

  function changeInput(mode: Mode, input: string) {
    change({ mode, inputs: { ...draft.inputs, [mode]: input } });
  }

  const editor = useDraftInput();
  const reply = useDraftInput(draft.mode === "compare");
  const example = useMemo(
    () => frameExample(draft.transport, draft.direction, draft.mode),
    [draft.transport, draft.direction, draft.mode],
  );
  const packetText =
    result?.kind === "decoded"
      ? JSON.stringify(result.data.packet, null, 2)
      : undefined;

  const comparing = draft.mode === "compare";
  const responseIssue = !!issue?.response;
  const inputIssue = !!issue && !responseIssue;

  function report(problem: FrameIssue, range?: { start: number; end: number }) {
    setIssue(problem);
    const field = problem.response ? reply.current : editor.current;
    focusDraftIssue(field, range);
  }

  function readHex(text: string, response = false) {
    try {
      return parseHex(text);
    } catch (error) {
      if (!(error instanceof HexInputError)) throw error;
      report({ response, hex: true }, error);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing) return;
    setResult(undefined);
    setIssue(undefined);
    const textLimit = draft.mode === "encode" ? packetTextLimit : hexTextLimit;
    if (input.length > textLimit)
      return report(
        { response: false, textLimit },
        { start: textLimit, end: input.length },
      );
    if (comparing && draft.inputs.response.length > hexTextLimit)
      return report(
        { response: true, textLimit: hexTextLimit },
        { start: hexTextLimit, end: draft.inputs.response.length },
      );
    try {
      if (draft.mode === "encode") {
        const packet: unknown = JSON.parse(input);
        const bytes = encodeModbusFrame(
          draft.transport,
          draft.direction,
          packet,
        );
        setResult({
          kind: "encoded",
          hex: formatHex(bytes),
          ascii:
            draft.transport === "ascii"
              ? JSON.stringify(new TextDecoder().decode(bytes))
              : undefined,
        });
        return;
      }
      const bytes = readHex(input);
      if (!bytes) return;
      if (comparing) {
        let response: Uint8Array | undefined;
        if (draft.inputs.response.trim()) {
          response = readHex(draft.inputs.response, true);
          if (!response) return;
        }
        const data = compareModbusExchange(
          draft.transport,
          bytes,
          response,
          draft.unitRouting,
        );
        setResult({ kind: "compared", data });
      } else {
        const data = decodeModbusFrame(draft.transport, draft.direction, bytes);
        setResult({ kind: "decoded", data });
      }
    } catch (error) {
      if (error instanceof SyntaxError && draft.mode === "encode")
        return report({ response: false, path: "packet.json" });
      if (!(error instanceof ProtocolFieldError)) throw error;
      report({
        response: comparing && error.path.startsWith("response."),
        path: error.path,
      });
    }
  }

  function issueText(problem: FrameIssue) {
    if ("textLimit" in problem)
      return t("workbench.escape.textLimit", { textLimit: problem.textLimit });
    if ("hex" in problem) return t("workbench.escape.hex");
    const { path } = problem;
    if (path === "packet.json") return t("workbench.modbus.invalidJson");
    if (path.endsWith("frame.crc") || path.endsWith("frame.lrc"))
      return t("workbench.modbus.checksumError", { path });
    if (path.endsWith("frame.length"))
      return t("workbench.modbus.lengthError", { path });
    return t("workbench.modbus.invalid", { path });
  }
  const inputLabel =
    draft.mode === "encode"
      ? "workbench.modbus.packet"
      : comparing
        ? "workbench.modbus.requestFrame"
        : "workbench.modbus.frame";
  const submitLabel =
    draft.mode === "encode"
      ? "workbench.modbus.build"
      : comparing
        ? "workbench.modbus.compare"
        : "workbench.modbus.verify";

  return (
    <details
      data-protocol-tool="modbus"
      onKeyDownCapture={guardControlActivation}
      className="space-y-3 border-t pt-3"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.modbus.title")}
      </summary>
      <form className="@container space-y-3" onSubmit={submit}>
        <fieldset
          disabled={composing}
          {...(composing && keepComposition)}
          className="workbench-protocol-controls flex flex-wrap gap-2 [&>label]:min-w-0 [&>label]:grow"
        >
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-mode"}>
            {t("workbench.modbus.mode")}
            <OptionsSelect<Mode>
              id={id + "-mode"}
              value={draft.mode}
              options={[
                { value: "decode", label: t("workbench.modbus.decode") },
                { value: "encode", label: t("workbench.modbus.encode") },
                { value: "compare", label: t("workbench.modbus.compare") },
              ]}
              onValueChange={(mode) => {
                if (mode !== draft.mode) change({ mode });
              }}
            />
          </label>
          <label className="grid gap-1.5 text-sm" htmlFor={id + "-transport"}>
            {t("workbench.modbus.transport")}
            <OptionsSelect<ModbusTransport>
              id={id + "-transport"}
              value={draft.transport}
              options={[
                { value: "rtu", label: "RTU" },
                { value: "ascii", label: "ASCII" },
                { value: "tcp", label: "TCP" },
              ]}
              onValueChange={(transport) => change({ transport })}
            />
          </label>
          {!comparing ? (
            <label className="grid gap-1.5 text-sm" htmlFor={id + "-direction"}>
              {t("workbench.modbus.direction")}
              <OptionsSelect<ModbusDirection>
                id={id + "-direction"}
                value={draft.direction}
                options={[
                  { value: "request", label: t("workbench.modbus.request") },
                  { value: "response", label: t("workbench.modbus.response") },
                ]}
                onValueChange={(direction) => change({ direction })}
              />
            </label>
          ) : draft.transport === "tcp" ? (
            <label className="grid gap-1.5 text-sm" htmlFor={id + "-routing"}>
              {t("workbench.modbus.routing")}
              <OptionsSelect<ModbusUnitRouting>
                id={id + "-routing"}
                value={draft.unitRouting}
                options={[
                  { value: "gateway", label: t("workbench.modbus.gateway") },
                  { value: "direct", label: t("workbench.modbus.direct") },
                ]}
                onValueChange={(unitRouting) => change({ unitRouting })}
              />
            </label>
          ) : null}
        </fieldset>
        <div
          className={
            comparing ? "grid min-w-0 gap-3 @xl:grid-cols-2" : "grid min-w-0"
          }
        >
          <label
            className="grid min-w-0 gap-1.5 text-sm"
            htmlFor={id + "-input"}
          >
            {t(inputLabel)}
            <JsonTextarea
              ref={editor}
              id={id + "-input"}
              className={draft.mode === "encode" ? "h-44 min-h-20" : "min-h-20"}
              highlight={draft.mode === "encode"}
              {...message.input}
              aria-invalid={inputIssue}
              aria-describedby={id + (inputIssue ? "-error" : "-help")}
            />
          </label>
          {comparing ? (
            <label
              className="grid min-w-0 gap-1.5 text-sm"
              htmlFor={id + "-response"}
            >
              {t("workbench.modbus.responseFrame")}
              <JsonTextarea
                ref={reply}
                id={id + "-response"}
                className="min-h-20"
                highlight={false}
                {...responseDraft.input}
                aria-invalid={responseIssue}
                aria-describedby={id + (responseIssue ? "-error" : "-help")}
              />
            </label>
          ) : null}
        </div>
        <p id={id + "-help"} className="text-xs text-muted-foreground">
          {t(
            draft.mode === "encode"
              ? "workbench.modbus.packetHelp"
              : comparing
                ? "workbench.modbus.compareHelp"
                : "workbench.modbus.hexHelp",
          )}
        </p>
        {issue ? (
          <p
            id={id + "-error"}
            className="text-sm text-destructive"
            role="alert"
          >
            {t(responseIssue ? "workbench.modbus.responseFrame" : inputLabel)} ·{" "}
            {issueText(issue)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={composing || !input.trim()}
            {...(composing && keepComposition)}
          >
            {t(submitLabel)}
          </Button>
          <ProtocolDraftButton
            composing={composing}
            label={t("workbench.modbus.example")}
            affected={[
              changedDraft(t(inputLabel), input, example.input),
              example.response !== undefined &&
                changedDraft(
                  t("workbench.modbus.responseFrame"),
                  draft.inputs.response,
                  example.response,
                ),
            ]}
            onApply={() => {
              const response = example.response ?? draft.inputs.response;
              if (input === example.input && draft.inputs.response === response)
                return;
              change({
                inputs: {
                  ...draft.inputs,
                  [draft.mode]: example.input,
                  response,
                },
              });
            }}
          />
        </div>
      </form>
      {result?.kind === "compared" ? (
        <p role="status" className="text-sm">
          {result.data.status === "mismatch"
            ? t(`workbench.modbus.mismatch.${result.data.reason}`)
            : result.data.status === "device-exception"
              ? t("workbench.modbus.deviceException", {
                  code: result.data.exceptionCode,
                })
              : t(`workbench.modbus.result.${result.data.status}`)}
        </p>
      ) : null}
      {result?.kind === "decoded" && packetText ? (
        <div className="space-y-2">
          <p role="status" className="text-sm">
            {t(
              result.data.broadcast
                ? "workbench.modbus.broadcast"
                : "workbench.modbus.verified",
            )}
          </p>
          <CodeBlock
            language="json"
            code={packetText}
            aria-label={t("workbench.modbus.packet")}
            className="max-h-52 rounded-md border p-2"
          />
          <ProtocolDraftButton
            composing={composing}
            label={t("workbench.modbus.edit")}
            destination={editor}
            affected={[
              changedDraft(
                t("workbench.modbus.packet"),
                draft.inputs.encode,
                packetText,
              ),
            ]}
            onApply={() => changeInput("encode", packetText)}
          />
        </div>
      ) : null}
      {result?.kind === "encoded" ? (
        <div className="space-y-2">
          <label htmlFor={id + "-hex"} className="text-sm">
            {t("workbench.modbus.generated")}
          </label>
          <output
            id={id + "-hex"}
            className="block wrap-anywhere rounded-md border p-2 font-mono text-xs"
          >
            {result.hex}
          </output>
          {result.ascii ? (
            <code className="block wrap-anywhere text-xs">{result.ascii}</code>
          ) : null}
          <ProtocolDraftButton
            composing={composing}
            label={t("workbench.modbus.loadGenerated")}
            destination={editor}
            affected={[
              changedDraft(
                t("workbench.modbus.frame"),
                draft.inputs.decode,
                result.hex,
              ),
            ]}
            onApply={() => changeInput("decode", result.hex)}
          />
        </div>
      ) : null}
    </details>
  );
}
