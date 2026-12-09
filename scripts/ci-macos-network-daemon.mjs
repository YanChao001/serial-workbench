import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

const [logPath, program, ...args] = process.argv.slice(2);
const user = userInfo();
if (
  process.platform !== "darwin" ||
  process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
  !process.env.RUNNER_TEMP ||
  user.uid <= 0 ||
  !logPath ||
  !program
) {
  throw new Error(
    "Expected an unprivileged macOS hosted runner and test program",
  );
}

const environment = {};
for (const key of [
  "HOME",
  "PATH",
  "TMPDIR",
  "SWB_NODE_RUNTIME_TEST_ROOT",
  "SWB_TEST_LINK_LOCAL_IPV6",
  "SWB_UDP_INTERFACE_FIXTURE",
]) {
  const value = process.env[key];
  if (value) environment[key] = value;
}
const run = promisify(execFile);
const label = "io.github.yanchao001.swb-ci-network-" + randomUUID();
const service = "system/" + label;
const folder = await mkdtemp(join(process.env.RUNNER_TEMP, "swb-network-"));
const output = join(folder, "daemon.log");
const source = join(folder, "service.plist.in");
const plist = join(folder, "service.plist");
const escape = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const string = (value) => "<string>" + escape(value) + "</string>";
const pair = (name, value) => "<key>" + name + "</key>" + value;
const dict = (entries) => "<dict>" + entries.join("\n") + "</dict>";
await writeFile(
  source,
  '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">' +
    dict([
      pair("Label", string(label)),
      pair("UserName", string(user.username)),
      pair("WorkingDirectory", string(process.cwd())),
      pair("RunAtLoad", "<true/>"),
      pair(
        "ProgramArguments",
        "<array>" +
          [resolve(program), ...args].map(string).join("") +
          "</array>",
      ),
      pair("StandardOutPath", string(output)),
      pair("StandardErrorPath", string(output)),
      pair(
        "EnvironmentVariables",
        dict(
          Object.entries(environment).map(([key, value]) =>
            pair(key, string(value)),
          ),
        ),
      ),
    ]) +
    "</plist>\n",
  { flag: "wx" },
);

async function saveLog() {
  let log;
  try {
    log = await readFile(output, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const destination = resolve(logPath);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, log);
  process.stdout.write(log);
}

let loaded = false;
try {
  await run("/usr/bin/sudo", [
    "-n",
    "/usr/bin/install",
    "-m",
    "644",
    "-o",
    "root",
    "-g",
    "wheel",
    source,
    plist,
  ]);
  await run("/usr/bin/sudo", [
    "-n",
    "/bin/launchctl",
    "bootstrap",
    "system",
    plist,
  ]);
  loaded = true;
  const deadline = AbortSignal.timeout(17 * 60_000);
  console.log(`Direct local-network fixture configured for UID ${user.uid}`);
  for (;;) {
    const { stdout } = await run(
      "/usr/bin/sudo",
      ["-n", "/bin/launchctl", "print", service],
      { signal: deadline },
    );
    const completed = /^\s*last exit code = (\d+)\s*$/m.exec(stdout);
    if (completed && !/^\s*pid = \d+\s*$/m.test(stdout)) {
      process.exitCode = Number(completed[1]);
      console.log(`Direct local-network fixture exit ${process.exitCode}`);
      break;
    }
    if (/^\s*last terminating signal = /m.test(stdout))
      throw new Error("The macOS test daemon terminated by signal");
    await setTimeout(1_000, undefined, { signal: deadline });
  }
} finally {
  try {
    if (loaded) {
      await run("/usr/bin/sudo", ["-n", "/bin/launchctl", "bootout", service]);
      loaded = false;
    }
  } finally {
    try {
      await saveLog();
    } finally {
      if (!loaded) await rm(folder, { recursive: true, force: true });
    }
  }
}
