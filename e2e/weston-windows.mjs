// 只读取本次工作台已映射到输出的窗口。坐标来自 Weston 的 scene-graph。
export function westonWindows(scene, app) {
  const windows = {};
  for (const view of scene.split(/\n\s*View \d+ \(/)) {
    const header = /^role (xdg_toplevel|xdg_popup), PID (\d+),/.exec(view);
    if (!header || header[2] !== app || /not mapped|no outputs/.test(view))
      continue;
    const bounds =
      /position: \((-?\d+), (-?\d+)\) -> \((-?\d+), (-?\d+)\)/.exec(view);
    if (!bounds) throw new Error("Missing Weston window bounds");
    const [x, y, right, bottom] = bounds.slice(1).map(Number);
    const key = header[1] === "xdg_toplevel" ? "origin" : "panel";
    if (windows[key]) throw new Error("Ambiguous Weston " + key);
    windows[key] = { x, y, width: right - x, height: bottom - y };
  }
  if (!windows.origin) throw new Error("Missing Weston workbench window");
  return windows;
}
