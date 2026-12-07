import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function processMemory(cdp, start) {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const ids = [...new Set(processInfo.map(({ id }) => id))];
  assert.ok(
    ids.length > 0 && ids.every((id) => Number.isSafeInteger(id) && id > 0),
  );
  const args =
    process.platform === "win32"
      ? [
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `Get-Process -Id ${ids.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.WorkingSet64)" }`,
          ],
        ]
      : ["ps", ["-o", "pid=,rss=", "-p", ids.join(",")]];
  const { stdout } = await run(...args, { windowsHide: true, timeout: 10_000 });
  const scale = process.platform === "win32" ? 1 : 1024;
  const processes = stdout
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((row) => {
      const [pid, rss] = row.trim().split(/\s+/).map(Number);
      assert.ok(ids.includes(pid) && Number.isSafeInteger(rss) && rss > 0);
      return { pid, rssBytes: rss * scale };
    });
  assert.ok(processes.length > 0, "Expected Chromium process memory");
  return {
    elapsedMs: Math.round(performance.now() - start),
    totalRssBytes: processes.reduce((sum, { rssBytes }) => sum + rssBytes, 0),
    processes,
  };
}
