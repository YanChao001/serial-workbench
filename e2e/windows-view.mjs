import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { browser } from "@wdio/globals";

const execute = promisify(execFile);
export function windowsZoomProbe(log) {
  function windowsZoomEvents(window) {
    return Array.from(
      readFileSync(log, "utf8").matchAll(
        /e2e_webview_zoom window=([\w-]+) handle=(\d+) factor=(\d+(?:\.\d+)?)/g,
      ),
      ([, label, handle, factor]) => ({
        label,
        handle,
        factor: Number(factor),
      }),
    ).filter((event) => event.label === window);
  }

  async function currentWindowsZoom(window) {
    let baseline;
    await browser.waitUntil(
      () => Boolean((baseline = windowsZoomEvents(window).at(-1))),
      {
        timeoutMsg: `No initial WebView2 zoom was recorded for ${window}`,
      },
    );
    return baseline;
  }

  return { windowsZoomEvents, currentWindowsZoom };
}
export function driveWindowsView(action, handle, ...args) {
  return execute(
    process.env.SWB_E2E_WINDOWS_PICKER_BIN,
    [process.env.STARTER_E2E_APP_PID, action, handle, ...args],
    { windowsHide: true, timeout: 15000 },
  );
}
