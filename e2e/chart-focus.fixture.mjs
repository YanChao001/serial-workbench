export function chartFixture({ pid, handle, slider, device }) {
  const secondary = {
    pid,
    handle: handle + 1,
    name: "Choose device",
    role: device,
    hasFocus: true,
  };
  const rx = [41, 53, 71, 82, 95, 106];
  const move = (action, index) => ({
    pid,
    handle,
    role: slider,
    name: "Frame cursor",
    hasFocus: true,
    action,
    index,
    text: `Frame ${index + 1} · sample ${rx[index]} V`,
  });
  return {
    rx,
    writes: 0,
    peerBytes: 0,
    background: { before: secondary, after: { ...secondary }, rx: [106] },
    moves: [
      move("focus", 2),
      move("rx4", 2),
      move("rx5", 2),
      ...Array.from({ length: 3 }, () => [
        move("Home", 0),
        move("ArrowRight", 1),
        move("End", 4),
        move("ArrowLeft", 3),
      ]).flat(),
      move("return", 3),
      move("End", 5),
    ],
  };
}
