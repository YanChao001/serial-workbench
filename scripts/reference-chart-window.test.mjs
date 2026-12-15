import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { sampleStatistics } from "../packages/plugin-sdk/examples/reference-chart/sample-statistics.ts";
import {
  voltageFormats,
  voltageScale,
} from "../packages/plugin-sdk/examples/reference-chart/voltage-scale.ts";
import {
  voltageCycles,
  channelStatistics,
} from "../packages/plugin-sdk/examples/reference-chart/voltage-cycles.ts";
import { VoltageWindow } from "../packages/plugin-sdk/examples/reference-chart/sample-window.ts";

function point(position, value, unit = "V") {
  return {
    position: String(position),
    value,
    provenance: { unit, sources: [] },
  };
}

function fixture(t) {
  const { window } = new JSDOM("<table><tbody></tbody></table>");
  t.after(() => window.close());
  const table = window.document.querySelector("tbody");
  const trace = new VoltageWindow();
  const { reading } = voltageFormats("en");
  const append = (samples) => {
    const mutations = new window.MutationObserver(() => {});
    mutations.observe(table, { childList: true });
    const changed = trace.append(
      { samples, nextPosition: samples.at(-1).position },
      table,
      reading,
    );
    const changes = mutations.takeRecords();
    mutations.disconnect();
    assert.ok(table.rows.length <= 128);
    assert.deepEqual(
      Array.from(table.rows, (row) =>
        Array.from(row.cells, (cell) => cell.textContent),
      ),
      trace.samples.map(({ position, voltage }) => [
        position,
        reading(voltage),
      ]),
    );
    const added = changes.flatMap((change) => [...change.addedNodes]);
    assert.equal(changed, added.length > 0);
    return added;
  };
  const summary = () => trace.statistics();
  return { table, trace, append, summary };
}

for (const locale of ["en", "zh-CN"]) {
  test(`voltage readings and axis ticks preserve small changes in ${locale}`, () => {
    const formats = voltageFormats(locale);
    const parse = (text) => Number(text.replaceAll(",", ""));
    for (const value of [
      -0.000002,
      0.000001,
      -2e-31,
      999999.9999999999,
      Number.MIN_VALUE,
    ]) {
      assert.equal(parse(formats.reading(value)), value);
      assert.notEqual(parse(formats.detail(value)), 0);
    }
    assert.equal(formats.reading(-0), "0");
    const flat = voltageScale(-1e-12, -1e-12, formats);
    assert.deepEqual(flat.labels.map(parse), [-1e-12]);
    assert.equal(flat.position(-1e-12), 0.5);
    for (const [low, high] of [
      [1e-6, 2e-6],
      [-7e-22, -4e-22],
      [999999.99999, 1000000],
      [1, 1 + Number.EPSILON],
      [-Number.MIN_VALUE, Number.MIN_VALUE],
      [-Number.MAX_VALUE, Number.MAX_VALUE],
    ]) {
      const { labels, position } = voltageScale(low, high, formats);
      const ticks = labels.map(parse);
      assert.ok(ticks.length >= 2 && ticks.length <= 5);
      assert.ok(
        ticks.every(
          (v, i) => Number.isFinite(v) && (i === 0 || v > ticks[i - 1]),
        ),
      );
      assert.equal(position(low), 0);
      assert.equal(position(high), 1);
    }
  });
}

test("a one-step voltage change retains its population deviation after paging and rebuilding", (t) => {
  for (const sign of [1, -1]) {
    const low = 0.9999999999999991;
    const readings = Array.from({ length: 128 }, (_, index) =>
      point(index + 1, sign * (index === 127 ? 1 : low)),
    );
    const paged = fixture(t);
    for (let offset = 0; offset < readings.length; offset += 32)
      paged.append(readings.slice(offset, offset + 32));
    const rebuilt = fixture(t);
    rebuilt.append(readings);
    const result = paged.summary();
    assert.deepEqual(result, rebuilt.summary());
    // 127 个相同读数加一个阶跃，标准差为阶跃幅度 × sqrt(127) / 128。
    assert.equal(result.metrics.deviation, ((1 - low) * Math.sqrt(127)) / 128);
    assert.equal(result.metrics.average, sign * low);
    assert.equal(result.missingCount, 0n);
  }
});

test("adjacent voltage readings retain half their difference as population deviation", (t) => {
  const { append, summary } = fixture(t);
  const low = 1 - Number.EPSILON / 2;
  append([point(1, low)]);
  assert.equal(summary().metrics.deviation, 0);
  append([point(2, 1)]);
  assert.equal(summary().metrics.deviation, (1 - low) / 2);
});

test("a small DC offset survives cancellation across voltage pages and gaps", (t) => {
  const batch = fixture(t);
  const paged = fixture(t);
  const samples = [
    point(1, -1_000_000),
    point(3, 1e-12),
    point(4, "invalid"),
    point(5, 1_000_000),
  ];
  batch.append(samples);
  for (const sample of samples) paged.append([sample]);
  const result = paged.summary();
  assert.deepEqual(result, batch.summary());
  assert.equal(result.metrics.average, 1e-12 / 3);
  assert.equal(result.missingCount, 2n);
  assert.equal(result.validCount, 3);
});

test("voltage means retain either sign even when intermediate sums would overflow", (t) => {
  const max = Number.MAX_VALUE;
  for (const [values, expected] of [
    [[max, max, 1, -max, -max], 0.2],
    [[-max, -max, -1, max, max], -0.2],
    [[max, max, -max], max / 3],
    [[max, max], max],
    [[1e-200, -1e300, 1e300], 1e-200 / 3],
    [[-max, max], 0],
  ]) {
    const { append, summary } = fixture(t);
    append(values.map((value, i) => point(i + 1, value)));
    assert.equal(summary().metrics.average, expected);
  }
});

test("derived chart keeps expired and invalid positions in its statistics across pages", (t) => {
  const { table, trace, append, summary } = fixture(t);
  append([point(3, 1.25)]);
  append([point(5, -2)]);
  assert.equal(append([point(6, "invalid")]).length, 0);
  assert.deepEqual(summary(), sampleStatistics([1.25, -2], 6n));
  const retained = table.rows[1];
  const page = Array.from({ length: 127 }, (_, i) => point(7 + i, i));
  append(page.slice(0, 64));
  assert.equal(trace.firstPosition, 1n);
  assert.equal(append(page.slice(64)).length, 63);
  assert.equal(table.rows[0], retained);
  assert.equal(trace.firstPosition, 5n);
  const expected = sampleStatistics([-2, ...page.map((p) => p.value)], 129n);
  expected.metrics.average = ((126 * 127) / 2 - 2) / 128;
  assert.deepEqual(summary(), expected);
});

test("derived chart builds only the last 128 valid voltage rows of a large page", (t) => {
  const { trace, append, summary } = fixture(t);
  const first = 9_007_199_254_740_993n;
  const page = Array.from({ length: 1024 }, (_, index) =>
    point(first + BigInt(index), index, index % 2 ? "A" : "V"),
  );
  assert.equal(append(page).length, 128);
  assert.equal(trace.firstPosition, first + 768n);
  const values = Array.from({ length: 128 }, (_, index) => 768 + 2 * index);
  const before = summary();
  assert.deepEqual(before, sampleStatistics(values, 256n));
  const invalid = [NaN, Infinity, "10", null].map((value, index) =>
    point(first + 1024n + BigInt(index), value),
  );
  assert.equal(append(invalid).length, 0);
  const after = summary();
  assert.deepEqual(after, sampleStatistics(values, 260n));
  assert.equal(after.metrics, before.metrics);
  assert.equal(before.expectedCount, 256n);
  assert.equal(append([point(first + 1028n, 1028)]).length, 1);
  const next = summary();
  assert.notEqual(next.metrics, after.metrics);
  assert.deepEqual(next, sampleStatistics([...values.slice(1), 1028], 259n));
});

test("exactly 128 valid samples keep the initial gap until the next valid sample", (t) => {
  const { trace, append, summary } = fixture(t);
  append([point(1, null), point(2, -Infinity)]);
  assert.deepEqual(summary(), sampleStatistics([], 2n));
  append(Array.from({ length: 128 }, (_, i) => point(i + 3, i)));
  assert.equal(trace.firstPosition, 1n);
  assert.equal(summary().missingCount, 2n);
  assert.equal(append([point(131, -1)]).length, 1);
  assert.equal(trace.firstPosition, 4n);
  assert.equal(summary().missingCount, 0n);
  assert.equal(
    append(Array.from({ length: 200 }, (_, i) => point(i + 132, i))).length,
    128,
  );
  assert.equal(trace.firstPosition, 204n);
  assert.equal(trace.samples.at(-1).position, "331");
});

test("interleaved windows retain phase across 64-bit gaps and partial cycles", () => {
  for (const count of [2, 3, 4]) {
    const width = BigInt(count);
    const origin = 9007199254740993n * width;
    const positions = [
      origin + 2n,
      origin + width + 1n,
      origin + width * 3n + 1n,
    ];
    const cycles = voltageCycles(
      positions.map((position, index) => ({
        position: String(position),
        voltage: index + 1,
      })),
      count,
    );
    assert.deepEqual(
      cycles.map((c) => c.position),
      [9007199254740994n, 9007199254740995n, 9007199254740997n],
    );
    assert.equal(cycles[0].readings[0], undefined);
    assert.equal(cycles[0].readings[1].voltage, 1);
    const stats = (i) =>
      channelStatistics(cycles, count, i, positions[0], positions[2]);
    assert.equal(stats(0).metrics.average, 2.5);
    assert.equal(stats(0).missingCount, 1n);
    assert.equal(stats(1).missingCount, 2n);
    if (count > 2) assert.equal(stats(2).validCount, 0);
  }
});
