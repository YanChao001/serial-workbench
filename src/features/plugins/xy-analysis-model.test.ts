import { expect, it } from "vitest";
import { alignXY } from "../../../packages/plugin-sdk/examples/reference-statistics/align-xy";
import { parseXyReport } from "./xy-analysis-model";

const request = {
  x: {
    sourceId: "voltage",
    clockId: "meter",
    samples: [{ monoNs: "101", value: "12" }],
  },
  y: {
    sourceId: "current",
    clockId: "supply",
    samples: [
      { monoNs: "50", value: "2" },
      { monoNs: "52", value: "4" },
    ],
  },
  method: "linear",
  maxGapNs: "2",
  anchors: [{ xMonoNs: "100", yMonoNs: "50" }],
};
const report = alignXY(request, new AbortController().signal);

it("keeps both original samples of a calibrated interpolation", () => {
  const result = parseXyReport(report, request);
  expect(result.pairs[0]?.y).toMatchObject({
    status: "interpolated",
    before: { time: "50", value: "2" },
    after: { time: "52", value: "4" },
  });
});

it.each([
  ["another clock", { ...request, x: { ...request.x, clockId: "other" } }],
  [
    "another anchor",
    { ...request, anchors: [{ xMonoNs: "99", yMonoNs: "50" }] },
  ],
  [
    "another X value",
    {
      ...request,
      x: { ...request.x, samples: [{ monoNs: "101", value: "13" }] },
    },
  ],
  [
    "another Y timestamp",
    {
      ...request,
      y: {
        ...request.y,
        samples: [
          { monoNs: "49", value: "2" },
          { monoNs: "52", value: "4" },
        ],
      },
    },
  ],
  [
    "a missing right sample",
    { ...request, y: { ...request.y, samples: request.y.samples.slice(0, 1) } },
  ],
  ["an exact-only request", { ...request, method: "exact" }],
] satisfies [string, typeof request][])(
  "rejects a structurally valid report for %s",
  (_, changed) => {
    expect(() => parseXyReport(report, changed)).toThrow(
      /Invalid cross-source XY report/,
    );
  },
);
