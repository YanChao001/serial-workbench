import { expect, it } from "vitest";
import { fieldAxis, fieldChartNumbers } from "./field-chart-scale";

it("keeps equal steps equal even at a large offset", () => {
  const base = 1e17;
  for (const start of [base, -base]) {
    const y = fieldAxis(start, start + 32, 144, 16);
    expect([start, start + 16, start + 32].map(y)).toEqual([144, 80, 16]);
  }
});

it("places constant, subnormal and opposite extreme readings inside the axis", () => {
  const n = Number.MAX_VALUE;
  expect([-n, 0, n].map(fieldAxis(-n, n, 0, 100))).toEqual([0, 50, 100]);
  expect(fieldAxis(n, n, 8, 88)(n)).toBe(48);
  expect(fieldAxis(0, 2 * Number.MIN_VALUE, 8, 88)(Number.MIN_VALUE)).toBe(48);
});

it.each(["en", "zh-CN"])(
  "keeps position counts exact and separates adjacent readings in %s",
  (locale) => {
    const { count, reading } = fieldChartNumbers(locale);
    expect(count.format(100000001)).toBe("100,000,001");
    expect(count.format(100000002)).toBe("100,000,002");
    expect(reading(1.000000001)).not.toBe(reading(1.000000002));
    for (const n of [1e17, 1e17 + 16, Number.MAX_VALUE, Number.MIN_VALUE]) {
      expect(Number(reading(n))).toBe(n);
      expect(reading(n).length).toBeLessThan(32);
    }
  },
);
