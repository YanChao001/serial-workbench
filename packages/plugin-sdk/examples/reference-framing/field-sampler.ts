import {
  compileIntegerSampler,
  ProtocolFieldError,
  type FieldReading,
  type compileProtocolFields,
} from "./protocol-fields.ts";

export function isChartField(reading: FieldReading) {
  return reading.rawValue !== undefined;
}

export function checksumFailed(readings: readonly FieldReading[]) {
  return readings.some((reading) => reading.checksum?.valid === false);
}

export function chartReadingValue(
  readings: readonly FieldReading[],
  field: string,
) {
  const reading = readings.find(({ id }) => id === field);
  if (
    !reading ||
    !isChartField(reading) ||
    reading.calibration?.status === "unmapped"
  )
    return;
  const value = Number(reading.value);
  if (Number.isFinite(value)) return value;
}

export function compileChartSampler(
  {
    codec,
    definition,
  }: { codec: ReturnType<typeof compileProtocolFields>; definition: unknown },
  fields: readonly string[],
): (bytes: Uint8Array, values: Float64Array) => void | "checksum" | "decode" {
  const sample = compileIntegerSampler(definition, codec.byteLength, fields);
  if (sample) return sample;
  // 标定、校验等复杂定义仍须完整解码。缺失值保留断点，避免复用上一帧读数。
  return (bytes: Uint8Array, values: Float64Array) => {
    try {
      const readings = codec.decode(bytes);
      if (checksumFailed(readings)) {
        values.fill(NaN);
        return "checksum";
      }
      for (const [index, field] of fields.entries()) {
        values[index] = chartReadingValue(readings, field) ?? NaN;
      }
    } catch (error) {
      if (!(error instanceof ProtocolFieldError)) throw error;
      values.fill(NaN);
      return "decode";
    }
  };
}
