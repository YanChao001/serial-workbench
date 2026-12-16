import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";
import { maxCaptureBytes, unsignedTick, type Capture } from "./capture.ts";
import { parseDigitalCsv } from "./digital-csv.ts";
import { parseVcd } from "./vcd.ts";
import { decodeLane, type Parity, type Uart } from "./decode.ts";

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Expected waveform parameters");
  return value as Record<string, unknown>;
}

export function captureFrom(
  params: Record<string, unknown>,
  signal: AbortSignal,
) {
  const { captureBase64, format, sampleRateHz } = params;
  if (
    typeof captureBase64 !== "string" ||
    captureBase64.length > (maxCaptureBytes / 3) * 4
  )
    throw new Error("Waveform input exceeds its byte budget");
  const bytes = Buffer.from(captureBase64, "base64");
  if (
    !bytes.length ||
    bytes.length > maxCaptureBytes ||
    bytes.toString("base64") !== captureBase64
  )
    throw new Error("Invalid waveform input");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (format === "vcd") return parseVcd(text, signal);
  if (format === "csv" && typeof sampleRateHz === "string")
    return parseDigitalCsv(text, unsignedTick(sampleRateHz), signal);
  throw new Error("CSV needs an explicit sample rate");
}

function report(capture: Capture) {
  return {
    kind: capture.kind,
    startTick: String(capture.start),
    endTick: String(capture.end),
    tickFs: String(capture.tickFs),
    tickDivisor: String(capture.tickDivisor),
    ...(capture.sampleRateHz === undefined
      ? {}
      : { sampleRateHz: String(capture.sampleRateHz) }),
    channels: capture.lanes.map((lane) => lane.name),
  };
}

function uartFrom(value: unknown): Uart {
  const { baud, dataBits, parity, stopBits, inverted } = record(value);
  if (
    typeof baud !== "string" ||
    (dataBits !== 5 && dataBits !== 6 && dataBits !== 7 && dataBits !== 8) ||
    typeof parity !== "string" ||
    !["none", "even", "odd", "mark", "space"].includes(parity) ||
    (stopBits !== "1" && stopBits !== "1.5" && stopBits !== "2") ||
    typeof inverted !== "boolean"
  )
    throw new Error("Invalid UART settings");
  return {
    baud: unsignedTick(baud),
    dataBits,
    parity: parity as Parity,
    stopBits,
    inverted,
  };
}

export const registerWaveform =
  (id: string): NodeRegister =>
  (context) => {
    context.actions.register(`${id}.inspect`, ({ params }, task) => {
      return report(captureFrom(params, task.signal));
    });
    context.actions.register(`${id}.decode`, ({ params }, task) => {
      const capture = captureFrom(params, task.signal);
      const uart = uartFrom(params.uart);
      const decode = (channel: unknown, after: unknown) => {
        if (channel === undefined) return undefined;
        if (typeof channel !== "string")
          throw new Error("Invalid UART channel");
        const lane = capture.lanes.find((item) => item.name === channel);
        if (!lane) throw new Error("UART channel is absent");
        if (
          after !== undefined &&
          (typeof after !== "string" || !/^-?\d{1,36}$/.test(after))
        )
          throw new Error("Invalid waveform continuation");
        return decodeLane(
          capture,
          lane,
          uart,
          task.signal,
          after === undefined ? undefined : BigInt(after),
        );
      };
      if (params.rx === params.tx)
        throw new Error("Choose one or two distinct UART channels");
      const rx = decode(params.rx, params.rxAfter);
      const tx = decode(params.tx, params.txAfter);
      return { clock: report(capture), ...(rx && { rx }), ...(tx && { tx }) };
    });
    return () => {};
  };

export const register = registerWaveform("swb.reference.uart-waveform");
