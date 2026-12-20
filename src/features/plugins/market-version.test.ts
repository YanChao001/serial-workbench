import { expect, test } from "vitest";
import { compareMarketVersions } from "./market-version";

test.each([
  ["0.1.9", "0.1.10"],
  ["0.99.99", "1.0.0-alpha"],
  ["1.0.0-alpha", "1.0.0-alpha.1"],
  ["1.0.0-alpha.9", "1.0.0-alpha.10"],
  ["1.0.0-alpha.10", "1.0.0-alpha.beta"],
  ["1.0.0-beta-A", "1.0.0-beta-a"],
  ["1.0.0-rc.1+test", "1.0.0"],
  ["9007199254740992.0.0", "9007199254740993.0.0"],
  ["1.0.0-9007199254740992", "1.0.0-9007199254740993"],
])("only %s to %s is an upgrade", (older, newer) => {
  expect(compareMarketVersions(newer, older)).toBeGreaterThan(0);
  expect(compareMarketVersions(older, newer)).toBeLessThan(0);
});

test("build metadata cannot turn a replacement into an upgrade", () => {
  expect(compareMarketVersions("1.2.3", "1.2.3")).toBe(0);
  expect(compareMarketVersions("1.2.3+2", "1.2.3+1")).toBe(0);
  expect(compareMarketVersions("1.2.3-rc.2+new", "1.2.3-rc.2")).toBe(0);
});
