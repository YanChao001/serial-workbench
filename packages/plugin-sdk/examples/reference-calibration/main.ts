import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";
import { calibratePolynomial } from "../reference-framing/calibration-polynomial.ts";

const actionId = "swb.market.calibration.interpolate";
const decimalPlaces = 18;
const scale = 10n ** BigInt(decimalPlaces);
const coefficientLimit = 10n ** BigInt(40 + decimalPlaces);
const minimumSignedCode = -(1n << 63n);
const maximumUnsignedCode = (1n << 64n) - 1n;
const maximumSignedCode = (1n << 63n) - 1n;
const rawPattern = /^-?(?:0|[1-9]\d{0,19})$/;
const decimalPattern = /^(-?)(0|[1-9]\d{0,39})(?:\.(\d{1,18}))?$/;
const revisionPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

type Sample = { raw: bigint; reference: bigint };

class InvalidCalibration extends Error {
  readonly path: string;
  readonly reason: string;

  constructor(path: string, reason: string) {
    super(reason);
    this.path = path;
    this.reason = reason;
  }
}

function readSample(value: unknown, index: number): Sample {
  const path = `points[${index}]`;
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new InvalidCalibration(path, "invalid-point");
  const point = value as Record<string, unknown>;
  if (Object.keys(point).some((key) => key !== "raw" && key !== "value"))
    throw new InvalidCalibration(path, "invalid-point");
  if (typeof point.raw !== "string" || !rawPattern.test(point.raw))
    throw new InvalidCalibration(`${path}.raw`, "invalid-raw-code");
  const raw = BigInt(point.raw);
  if (raw < minimumSignedCode || raw > maximumUnsignedCode)
    throw new InvalidCalibration(`${path}.raw`, "invalid-raw-code");
  const parts =
    typeof point.value === "string" && decimalPattern.exec(point.value);
  if (!parts)
    throw new InvalidCalibration(`${path}.value`, "invalid-reference-value");
  const [, sign, whole, fraction = ""] = parts;
  const reference = BigInt(whole + fraction.padEnd(decimalPlaces, "0"));
  return { raw, reference: sign === "-" ? -reference : reference };
}

function decimal(value: bigint) {
  const magnitude = value < 0n ? -value : value;
  const integer = magnitude / scale;
  const fraction = (magnitude % scale)
    .toString()
    .padStart(decimalPlaces, "0")
    .replace(/0+$/, "");
  return `${value < 0n ? "-" : ""}${integer}${fraction ? `.${fraction}` : ""}`;
}

function basis(samples: readonly Sample[], selected: Sample) {
  let terms = [1n];
  let divisor = 1n;
  for (const sample of samples) {
    if (sample === selected) continue;
    const previous = terms;
    terms = previous.map(
      (term, index) => (previous[index - 1] ?? 0n) - term * sample.raw,
    );
    terms.push(previous[previous.length - 1]!);
    divisor *= selected.raw - sample.raw;
  }
  return { terms, divisor, reference: selected.reference };
}

function roundQuotient(numerator: bigint, divisor: bigint) {
  const quotient = numerator / divisor;
  const remainder = numerator % divisor;
  const magnitude = remainder < 0n ? -remainder : remainder;
  if (magnitude * 2n < divisor) return quotient;
  return quotient + (numerator < 0n ? -1n : 1n);
}

function interpolate(samples: readonly Sample[]) {
  // NIST DLMF 3.3.1，先合并有理系数，再按字段格式统一舍入。
  const bases = samples.map((sample) => basis(samples, sample));
  const divisor = bases.reduce(
    (product, term) =>
      product * (term.divisor < 0n ? -term.divisor : term.divisor),
    1n,
  );
  const numerators = new Array<bigint>(samples.length).fill(0n);
  for (const { reference, divisor: termDivisor, terms } of bases) {
    const multiplier = (divisor / termDivisor) * reference;
    for (const [index, term] of terms.entries())
      numerators[index] = numerators[index]! + term * multiplier;
  }
  const coefficients = numerators.map((value) => roundQuotient(value, divisor));
  if (
    coefficients.some(
      (term) => term <= -coefficientLimit || term >= coefficientLimit,
    )
  )
    throw new InvalidCalibration("points", "coefficient-out-of-range");
  while (coefficients.length > 1 && coefficients.at(-1) === 0n)
    coefficients.pop();
  return coefficients;
}

function generate({ revision, unit, points }: Record<string, unknown>) {
  if (typeof revision !== "string" || !revisionPattern.test(revision))
    throw new InvalidCalibration("revision", "invalid-revision");
  if (
    unit !== undefined &&
    (typeof unit !== "string" || Array.from(unit).length > 24)
  )
    throw new InvalidCalibration("unit", "invalid-unit");
  if (!Array.isArray(points) || points.length < 2 || points.length > 6)
    throw new InvalidCalibration("points", "invalid-point-count");
  const samples = points.map(readSample);
  const codes = new Set(samples.map(({ raw }) => raw));
  if (codes.size !== samples.length)
    throw new InvalidCalibration("points", "duplicate-raw-code");
  const domain = samples.reduce(
    ({ min, max }, { raw }) => ({
      min: raw < min ? raw : min,
      max: raw > max ? raw : max,
    }),
    { min: samples[0]!.raw, max: samples[0]!.raw },
  );
  if (domain.min < 0n && domain.max > maximumSignedCode)
    throw new InvalidCalibration("points", "incompatible-raw-range");
  const coefficients = interpolate(samples);
  const profile = { ...domain, coefficients };
  const readings = samples.map(({ raw, reference }) => {
    const predicted = calibratePolynomial(profile, raw)!;
    return {
      raw: raw.toString(),
      reference: decimal(reference),
      predicted: decimal(predicted),
      residual: decimal(predicted - reference),
    };
  });
  return {
    status: "generated",
    calibration: {
      kind: "polynomial",
      revision,
      coefficients: coefficients.map(decimal),
      rawRange: { min: domain.min.toString(), max: domain.max.toString() },
    },
    ...(unit !== undefined && { unit }),
    exact: readings.every(({ residual }) => residual === "0"),
    points: readings,
  };
}

export const register: NodeRegister = (context) => {
  context.actions.register(actionId, ({ params }, { signal }) => {
    signal.throwIfAborted();
    try {
      const output = generate(params);
      signal.throwIfAborted();
      return output;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof InvalidCalibration)) throw error;
      return { status: "invalid", path: error.path, reason: error.reason };
    }
  });
  return () => {};
};
