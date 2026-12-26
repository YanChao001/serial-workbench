import { expect, it } from "vitest";
import { prepareCalendar, type CalendarDraft } from "./calendar-tool-model";

function preview(now: string, changes: Partial<CalendarDraft> = {}) {
  const prepared = prepareCalendar({
    mode: "cron",
    at: "",
    hex: "00",
    count: "5",
    timeZone: "UTC",
    expression: "* * * * *",
    endAt: "2026-03-01T12:02:00Z",
    ...changes,
  });
  if (!prepared.params || !prepared.preview)
    throw Error("Expected a valid cron plan");
  const before = JSON.stringify(prepared.params);
  const result = prepared.preview(Date.parse(now));
  expect(JSON.stringify(prepared.params)).toBe(before);
  return result.slots;
}
it("excludes the cursor and includes an exact deadline without changing the request", () => {
  expect(preview("2026-03-01T12:00:00Z")).toEqual([
    "2026-03-01T12:01:00.000Z",
    "2026-03-01T12:02:00.000Z",
  ]);
  expect(preview("2026-03-01T12:02:00Z")).toEqual([]);
  expect(preview("2026-03-01T12:00:00Z", { expression: "0 1 * * *" })).toEqual(
    [],
  );
  expect(
    preview("2026-03-01T12:00:00Z", { endAt: "2028-12-01T12:00:00Z" }),
  ).toBe("beyondWindow");
});
it("applies the same skipped and repeated local times as the Host", () => {
  expect(
    preview("2026-03-07T07:30:00Z", {
      timeZone: "America/New_York",
      expression: "30 2 * * *",
      endAt: "2026-03-09T06:30:00Z",
    }),
  ).toEqual(["2026-03-09T06:30:00.000Z"]);
  expect(
    preview("2026-11-01T05:29:59Z", {
      timeZone: "America/New_York",
      expression: "30 1 * * *",
      endAt: "2026-11-01T06:30:00Z",
    }),
  ).toEqual(["2026-11-01T05:30:00.000Z"]);
});

it("reports invalid calendar fields independently of the send frame", () => {
  const result = prepareCalendar({
    mode: "cron",
    at: "",
    hex: "A",
    endAt: "2026-02-31T08:00:00Z",
    expression: "* * * * *".padEnd(160) + "no",
    timeZone: "UTC".padEnd(100) + "bad",
    count: "33",
  });
  expect(result).toMatchObject({
    problem: "schedule",
    invalid: ["expression", "timeZone", "endAt", "count"],
    error: "invalid",
  });
  expect(result.params).toBeUndefined();
});

it("only validates visible schedule fields and rejects a bad suffix after a valid time", () => {
  const draft: CalendarDraft = {
    mode: "once",
    at: "2026-12-31T08:30:00+08:00",
    count: "0",
    timeZone: "unknown",
    expression: "bad",
    endAt: "bad",
    hex: "FF",
  };
  expect(
    prepareCalendar({ ...draft, at: draft.at.padEnd(35) + "junk" }),
  ).toMatchObject({ problem: "schedule", invalid: ["at"] });
  expect(prepareCalendar(draft).params?.schedule).toEqual({
    kind: "once",
    at: draft.at,
  });
});
