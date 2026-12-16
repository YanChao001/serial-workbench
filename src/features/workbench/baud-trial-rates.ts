export function validTrialRates(rates: readonly string[]): boolean {
  return (
    rates.length >= 2 &&
    rates.length <= 8 &&
    new Set(rates).size === rates.length &&
    rates.every(
      (rate) => /^[1-9][0-9]{0,6}$/.test(rate) && Number(rate) <= 4_000_000,
    )
  );
}
