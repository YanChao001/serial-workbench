import { expect, it } from "vitest";
import { collectColumnTrace, sampleFieldTrace } from "./field-chart-trace";

const points = (values: number[], start = 0) =>
  values.map((value, offset) => ({ index: start + offset, value }));

it("keeps absolute indices and gaps across a circular column wrap", () => {
  const trace = collectColumnTrace(
    Float64Array.of(-8, NaN, 3, 5, 6),
    Uint8Array.of(0, 0, 0, 0, 1),
    3,
    8,
  );
  expect(trace).toEqual({
    segments: [points([5], 3), points([6, -8], 4), points([3], 7)],
    min: -8,
    max: 6,
    scale: 8,
    end: 8,
    validCount: 4,
  });
});

it("chooses largest triangles between original endpoints", () => {
  const samples = points([0, 0, 10, 0, 0, -9, 0, 0, 11, 0, 0]);
  const [selected] = sampleFieldTrace([samples], 5, 11);
  expect(selected).toEqual([0, 2, 5, 8, 10].map((index) => samples[index]));
  expect(selected?.[1]).toBe(samples[2]);
});

it("keeps discontinuities as independent segments even below the endpoint budget", () => {
  const left = points([0, 5, 0, 0]);
  const lone = points([4], 6);
  const right = points([1, -4, 6, 0, 0, 1], 10);
  const segments = [left, lone, right];
  expect(sampleFieldTrace(segments, 11, 6)).toBe(segments);
  expect(
    sampleFieldTrace(segments, 7, 6).map((segment) => segment.length),
  ).toEqual([2, 1, 4]);
  expect(sampleFieldTrace(segments, 3, 6)).toEqual([
    [left[0], left.at(-1)],
    lone,
    [right[0], right.at(-1)],
  ]);
});

it("compares triangle areas for large finite values without overflowing", () => {
  const scale = Number.MAX_VALUE;
  const samples = points([0, 0, scale, 0, 0, -scale, 0, 0, scale, 0, 0]);
  const [selected] = sampleFieldTrace([samples], 5, scale);
  expect(selected?.map(({ index }) => index)).toEqual([0, 2, 5, 8, 10]);
});

it("selects only original points from a million samples in the default drawing budget", () => {
  const samples = Array.from({ length: 1_000_000 }, (_, index) => ({
    index,
    value: Math.sin(index / 500) + (index % 997 === 0 ? 10 : 0),
  }));
  const [drawn] = sampleFieldTrace([samples], 640, 11);
  if (!drawn) throw new Error("Missing reduced trace");
  expect(drawn).toHaveLength(640);
  expect(drawn[0]).toBe(samples[0]);
  expect(drawn.at(-1)).toBe(samples.at(-1));
  expect(
    drawn.every(
      (point, offset) =>
        samples[point.index] === point &&
        (offset === 0 || point.index > drawn[offset - 1]!.index),
    ),
  ).toBe(true);
  expect(samples).toHaveLength(1_000_000);
});
