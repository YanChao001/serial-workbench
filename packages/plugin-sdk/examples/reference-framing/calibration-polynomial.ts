type RawDomain = { min: bigint; max: bigint };

export type CalibrationPolynomial = RawDomain & {
  coefficients: readonly bigint[];
};

function evaluate(coefficients: readonly bigint[], raw: bigint): bigint {
  let value = 0n;
  for (let index = coefficients.length - 1; index >= 0; index--)
    value = value * raw + coefficients[index]!;
  return value;
}

export function calibratePolynomial(
  profile: CalibrationPolynomial,
  raw: bigint,
) {
  if (raw < profile.min || raw > profile.max) return;
  return evaluate(profile.coefficients, raw);
}

/** Exact coefficients of P(x+1) - P(x), from the binomial expansion. */
function difference(coefficients: readonly bigint[]) {
  const result = new Array<bigint>(coefficients.length - 1).fill(0n);
  for (let power = 1; power < coefficients.length; power++) {
    let choose = 1n;
    for (let exponent = 0; exponent < power; exponent++) {
      result[exponent] = result[exponent]! + coefficients[power]! * choose;
      choose = (choose * BigInt(power - exponent)) / BigInt(exponent + 1);
    }
  }
  return result;
}

function lowerBound(min: bigint, max: bigint, after: (raw: bigint) => boolean) {
  while (min < max) {
    const middle = min + (max - min) / 2n;
    if (after(middle)) max = middle;
    else min = middle + 1n;
  }
  return min;
}

function monotoneDomains(
  coefficients: readonly bigint[],
  { min, max }: RawDomain,
): RawDomain[] {
  if (coefficients.length <= 2 || max - min <= 1n) return [{ min, max }];
  const step = difference(coefficients);
  return monotoneDomains(step, { min, max: max - 1n }).flatMap((edge) => {
    const left = evaluate(step, edge.min);
    const right = evaluate(step, edge.max);
    // A step at x links the two raw codes x and x+1. Adjacent domains
    // share endpoint codes so extremal and flat values are still searched.
    if ((left < 0n && right > 0n) || (left > 0n && right < 0n)) {
      const turn = lowerBound(edge.min, edge.max, (raw) => {
        const value = evaluate(step, raw);
        return left < 0n ? value >= 0n : value <= 0n;
      });
      return [
        { min: edge.min, max: turn },
        { min: turn, max: edge.max + 1n },
      ];
    }
    return [{ min: edge.min, max: edge.max + 1n }];
  });
}

export function uncalibratePolynomial(
  profile: CalibrationPolynomial,
  value: bigint,
): bigint | "ambiguous" | undefined {
  const { coefficients } = profile;
  let match: bigint | undefined;
  for (const { min, max } of monotoneDomains(coefficients, profile)) {
    const increasing =
      evaluate(coefficients, min) <= evaluate(coefficients, max);
    const code = lowerBound(min, max, (raw) => {
      const physical = evaluate(coefficients, raw);
      return increasing ? physical >= value : physical <= value;
    });
    if (evaluate(coefficients, code) !== value) continue;
    if (
      (match !== undefined && match !== code) ||
      (code < max && evaluate(coefficients, code + 1n) === value)
    )
      return "ambiguous";
    match = code;
  }
  return match;
}
