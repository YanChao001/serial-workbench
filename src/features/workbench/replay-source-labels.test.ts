import { expect, it } from "vitest";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { zhCN } from "@/i18n/zh-CN";
import { replaySourceOptions, sourceIdentity } from "./replay-source-labels";

const first = {
  sessionId: "bench",
  hostId: "north",
  instanceEpoch: "1",
  sessionEpoch: "2",
};

it("keeps complete keys and only shows differences within each session name", () => {
  const entries = new Map([
    ["a", first],
    ["b", { ...first, hostId: "south" }],
    ["c", { ...first, sessionEpoch: "3" }],
    ["d", { ...first, sessionId: "pump" }],
  ]);
  expect(replaySourceOptions(createTranslator(en), entries)).toEqual([
    { value: "a", label: "bench · north · session epoch 2" },
    { value: "b", label: "bench · south · session epoch 2" },
    { value: "c", label: "bench · north · session epoch 3" },
    { value: "d", label: "pump" },
  ]);
});

it("keeps details available and disambiguates names that look like qualified labels", () => {
  const t = createTranslator(zhCN);
  const entries = new Map([
    ["a", first],
    ["b", { ...first, instanceEpoch: "2" }],
    ["c", { ...first, sessionId: "bench · 实例 1" }],
  ]);
  const options = replaySourceOptions(t, entries);
  expect(new Set(options.map((item) => item.label)).size).toBe(3);
  expect(options[1]).toEqual({ value: "b", label: "bench · 实例 2" });
  expect(sourceIdentity(t, first)).toBe("bench · north · 实例 1 · 会话代次 2");
});
