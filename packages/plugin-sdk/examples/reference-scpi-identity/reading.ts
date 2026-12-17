export function scpiQuery(command: string) {
  if (/^\*IDN\?\r?\n$/i.test(command)) return "identity";
  // Only explicit DC queries establish both the quantity and the unit.
  const match = /^:?MEAS(?:URE)?:(VOLT(?:AGE)?|CURR(?:ENT)?):DC\?\r?\n$/i.exec(
    command,
  );
  if (match) return /^V/i.test(match[1]!) ? "voltage" : "current";
}

// Keep the original precision for display. Exclude overload / invalid sentinels
// and nonzero coefficients that would silently underflow to zero.
export function validDcReading(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 48) return false;
  const match = /^[+-]?(\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.exec(value);
  if (!match) return false;
  const magnitude = Math.abs(Number(value));
  return magnitude < 9.9e37 && (magnitude !== 0 || !/[1-9]/.test(match[1]!));
}
