import { readFile } from "node:fs/promises";

export const summaryKeys = "resources/plugin-summary.js";

export async function pairedFrameScript() {
  const files = [summaryKeys, "crates/host/src/ipc/browser/plugin_frame.js"];
  return (await Promise.all(files.map((file) => readFile(file, "utf8")))).join(
    "\n",
  );
}
