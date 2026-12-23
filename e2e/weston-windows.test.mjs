import assert from "node:assert/strict";
import test from "node:test";
import { westonWindows } from "./weston-windows.mjs";

const surface = (role, pid, position) => `
  View 0 (role ${role}, PID ${pid}, surface ID 25, example):
    position: ${position}
    outputs: 0 (screen) (primary)
`;
const main = surface("xdg_toplevel", 41, "(-10, 5) -> (1110, 745)");
const popup = surface("xdg_popup", 41, "(170, 510) -> (420, 555)");

test("Weston matches the workbench and its visible candidate in output coordinates", () => {
  const scene = main + surface("xdg_popup", 42, "(20, 30) -> (50, 40)");
  assert.deepEqual(westonWindows(scene + popup, "41"), {
    origin: { x: -10, y: 5, width: 1120, height: 740 },
    panel: { x: 170, y: 510, width: 250, height: 45 },
  });
  for (const absent of ["", "[view is not mapped!]", "[no outputs]"])
    assert.equal(
      westonWindows(scene + (absent ? popup + absent : ""), "41").panel,
      undefined,
    );
  assert.throws(() => westonWindows(popup, "41"), /Missing Weston/);
  assert.throws(() => westonWindows(main + popup + popup, "41"), /Ambiguous/);
});
