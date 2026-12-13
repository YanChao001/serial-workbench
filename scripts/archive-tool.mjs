import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export function runBuildTool(command, args, options = {}) {
  const { logBase, ...spawnOptions } = options;
  const result = spawnSync(command, args, {
    windowsHide: true,
    timeout: 60_000,
    killSignal: "SIGKILL",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    ...spawnOptions,
  });
  if (logBase) {
    writeFileSync(logBase + ".stdout", result.stdout ?? Buffer.alloc(0), {
      flag: "wx",
    });
    writeFileSync(logBase + ".stderr", result.stderr ?? Buffer.alloc(0), {
      flag: "wx",
    });
    if (result.error)
      writeFileSync(logBase + ".error", result.error.message, { flag: "wx" });
  }
  if (result.error || result.status !== 0)
    throw new Error(
      `Build tool failed: ${command}: ${result.error?.message ?? result.stderr?.toString("utf8") ?? result.status}`,
    );
  return { stdout: result.stdout, stderr: result.stderr };
}

export function runTar(args, options) {
  if (process.platform !== "win32") return runBuildTool("tar", args, options);
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !isAbsolute(systemRoot))
    throw new Error(
      "SystemRoot must identify the Windows directory for archive preparation",
    );
  // Git Bash can put GNU tar first in PATH. The Windows bsdtar reads ZIP and .deb archives.
  return runBuildTool(join(systemRoot, "System32", "tar.exe"), args, options);
}
