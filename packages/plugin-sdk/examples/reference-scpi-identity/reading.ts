// Keep the original precision for display. Exclude overload / invalid sentinels
// and nonzero coefficients that would silently underflow to zero.
export function validDcReading(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 48) return false;
  const match = /^[+-]?(\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.exec(value);
  if (!match) return false;
  const magnitude = Math.abs(Number(value));
  return magnitude < 9.9e37 && (magnitude !== 0 || !/[1-9]/.test(match[1]!));
}
