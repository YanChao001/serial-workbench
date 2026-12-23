import assert from "node:assert/strict";

export const values = [41, 53, 71, 82, 95, 106];
export const reading = (frame) =>
  `Frame ${frame} · sample ${values[frame - 1]} V`;

export function verifyChartFocus(chart, { pid, handle, slider, device }) {
  assert.ok(chart, "Missing chart focus observations");
  assert.deepEqual(chart.rx, values);
  assert.equal(chart.writes, 0);
  assert.equal(chart.peerBytes, 0);
  const { before, after, rx } = chart.background;
  assert.deepEqual(rx, [106]);
  assert.ok(Number.isSafeInteger(before.handle) && before.handle > 0);
  assert.notEqual(before.handle, handle);
  assert.deepEqual(before, {
    pid,
    handle: before.handle,
    role: device,
    name: "Choose device",
    hasFocus: true,
  });
  assert.deepEqual(after, before);
  const frames = [
    ["focus", 3],
    ["rx4", 3],
    ["rx5", 3],
    ...Array(3)
      .fill([
        ["Home", 1],
        ["ArrowRight", 2],
        ["End", 5],
        ["ArrowLeft", 4],
      ])
      .flat(),
    ["return", 4],
    ["End", 6],
  ];
  assert.equal(chart.moves.length, frames.length);
  for (const [i, [action, frame]] of frames.entries()) {
    assert.deepEqual(chart.moves[i], {
      action,
      pid,
      handle,
      role: slider,
      name: "Frame cursor",
      hasFocus: true,
      index: frame - 1,
      text: reading(frame),
    });
  }
}
