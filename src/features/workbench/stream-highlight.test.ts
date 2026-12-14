import { expect, it } from "vitest";
import {
  HIGHLIGHT_BATCH_UNITS,
  findStreamHighlights,
  type StreamHighlightRule,
} from "./stream-highlight";

function rule(
  id: string,
  pattern: string,
  mode: StreamHighlightRule["mode"] = "keyword",
): StreamHighlightRule {
  return { id, enabled: true, mode, pattern, bold: true };
}

it("gives an earlier overlapping rule precedence and preserves Unicode text positions", () => {
  const result = findStreamHighlights({
    mode: "highlight",
    texts: ["😀ERR+42"],
    rules: [
      rule("keyword", "ERR+"),
      rule("expression", "ERR[+]\\d+", "regex"),
      rule("zero", "^", "regex"),
    ],
  });
  expect(result).toEqual({
    rows: [
      {
        ranges: [
          { start: 2, end: 6, rule: 0 },
          { start: 6, end: 8, rule: 1 },
        ],
      },
    ],
    invalid: [],
  });
});

it("isolates invalid and disabled rules and bounds the number of output ranges", () => {
  const result = findStreamHighlights({
    mode: "highlight",
    texts: ["ab".repeat(257), "missing", "ab".repeat(256)],
    rules: [
      rule("invalid", "[", "regex"),
      { ...rule("disabled", "missing"), enabled: false },
      rule("valid", "b"),
      { ...rule("invisible", "[", "regex"), bold: false },
    ],
  });
  expect(result.invalid).toEqual(["invalid"]);
  expect(result.rows[0]?.ranges).toHaveLength(256);
  expect(result.rows[0]?.ranges[0]).toEqual({ start: 1, end: 2, rule: 2 });
  expect(result.rows[0]?.limited).toBe(true);
  expect(result.rows[1]).toEqual({ ranges: [] });
  expect(result.rows[2]?.ranges).toHaveLength(256);
  expect(result.rows[2]?.limited).toBeUndefined();
});

it("rejects a text batch over the worker allocation budget", () => {
  expect(
    findStreamHighlights({
      mode: "highlight",
      texts: ["x".repeat(HIGHLIGHT_BATCH_UNITS + 1)],
      rules: [rule("keyword", "x")],
    }),
  ).toEqual({ rows: [], invalid: [], rejected: true });
});
