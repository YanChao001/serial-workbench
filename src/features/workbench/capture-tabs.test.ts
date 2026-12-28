import { expect, it } from "vitest";
import {
  appendCaptureTabs,
  captureTab,
  snapshotCaptures,
} from "./capture-tabs";

it("keeps unchanged links behind deduplicated tabs but records closes, moves and new revisions", () => {
  const a = {
    hostId: "host",
    kind: "capture",
    id: "recording",
    revision: "1",
  } as const;
  const b = { ...a, revision: "2" };
  const saved = [a, b, a];
  const tabs = appendCaptureTabs([], saved.map(captureTab));
  const extra = captureTab({ ...a, hostId: "peer" });
  expect(
    snapshotCaptures(saved, [...tabs, { ...extra, transientCapture: true }]),
  ).toBe(saved);
  expect(snapshotCaptures(saved, tabs.slice(1))).toEqual([b]);
  expect(snapshotCaptures(saved, [...tabs].reverse())).toEqual([b, a]);
  expect(snapshotCaptures(saved, [...tabs, extra])).toEqual([
    a,
    b,
    extra.captureRef,
  ]);
  expect(snapshotCaptures(saved, [])).toEqual([]);
});
