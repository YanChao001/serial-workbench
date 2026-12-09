import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

const [script, logFile] = process.argv.slice(2);
const account = userInfo();
if (
  process.platform !== "darwin" ||
  process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
  !process.env.RUNNER_TEMP ||
  account.uid <= 0 ||
  !/^[a-zA-Z0-9_-]+$/.test(account.username) ||
  !script ||
  !logFile
)
  throw new Error("Expected a GitHub-hosted macOS test account and fixture");

const exec = promisify(execFile);
const folder = await mkdtemp(join(process.env.RUNNER_TEMP, "swb-local-ssh-"));
const path = (name) => join(folder, name);
const label = "io.github.yanchao001.swb-ci-ssh-" + randomUUID();
const service = "system/" + label;
const xml = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const string = (s) => "<string>" + xml(s) + "</string>";
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const sshOptions = {
  maxBuffer: 8 * 1024 * 1024,
};
const allowed = [
  "PATH",
  "TMPDIR",
  "CARGO_HOME",
  "RUSTUP_HOME",
  "CARGO_PROFILE_DEV_DEBUG",
  "CARGO_PROFILE_TEST_DEBUG",
  "CARGO_INCREMENTAL",
  "MACOSX_DEPLOYMENT_TARGET",
  "SWB_NODE_RUNTIME_BUILD_IMAGE",
  "SWB_NODE_RUNTIME_TEST_ROOT",
  "SWB_UDP_TEST_INTERFACE",
  "RUNNER_ENVIRONMENT",
];
const remote = [
  "/usr/bin/env",
  ...allowed.flatMap((key) =>
    process.env[key] ? [key + "=" + process.env[key]] : [],
  ),
  "/bin/bash",
  "-c",
  'cd "$1" && exec /bin/bash "$2"',
  "swb-fixture",
  process.cwd(),
  resolve(script),
]
  .map(quote)
  .join(" ");

const reservation = createServer();
const listening = once(reservation, "listening");
reservation.listen(0, "127.0.0.1");
await listening;
const port = reservation.address().port;
await new Promise((done) => reservation.close(done));

async function ssh(args, options) {
  return exec(
    "/usr/bin/ssh",
    [
      "-T",
      "-n",
      "-F",
      "/dev/null",
      "-o",
      "BatchMode=yes",
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ConnectTimeout=3",
      "-o",
      "UserKnownHostsFile=" + path("known_hosts"),
      "-i",
      path("client"),
      "-p",
      String(port),
      account.username + "@127.0.0.1",
      ...args,
    ],
    options,
  );
}

async function ready() {
  for (let retry = 0; retry < 15; retry++) {
    try {
      const { stdout } = await ssh(["/usr/bin/id -u"], { timeout: 4_000 });
      if (Number(stdout.trim()) !== account.uid)
        throw new Error("Incorrect SSH user");
      return;
    } catch (error) {
      if (error.code !== 255 || retry === 14) throw error;
      await setTimeout(400);
    }
  }
}

async function saveServerLog() {
  let log;
  try {
    log = await readFile(path("server.log"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  await mkdir(dirname(resolve(logFile)), { recursive: true });
  await writeFile(resolve(logFile), log);
}

let loaded = false;
try {
  for (const key of ["client", "host"]) {
    await exec("/usr/bin/ssh-keygen", [
      "-q",
      "-t",
      "ed25519",
      "-N",
      "",
      "-f",
      path(key),
    ]);
  }
  await writeFile(
    path("authorized_keys"),
    "restrict " + (await readFile(path("client.pub"), "utf8")),
    { mode: 0o600 },
  );
  await writeFile(
    path("known_hosts"),
    "[127.0.0.1]:" + port + " " + (await readFile(path("host.pub"), "utf8")),
  );
  const config =
    [
      "AddressFamily inet",
      "ListenAddress 127.0.0.1",
      "Port " + port,
      "PermitRootLogin no",
      "AllowUsers " + account.username,
      "AuthenticationMethods publickey",
      "PasswordAuthentication no",
      "KbdInteractiveAuthentication no",
      "UsePAM yes",
      "DisableForwarding yes",
      "HostKey " + path("host"),
      "AuthorizedKeysFile " + path("authorized_keys"),
      "PidFile " + path("pid"),
      "LogLevel ERROR",
    ].join("\n") + "\n";
  await writeFile(path("sshd_config"), config);
  const args = ["/usr/sbin/sshd", "-D", "-e", "-f", path("sshd_config")];
  await writeFile(
    path("uninstalled.plist"),
    '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>' +
      "<key>Label</key>" +
      string(label) +
      "<key>ProgramArguments</key><array>" +
      args.map(string).join("") +
      "</array>" +
      "<key>RunAtLoad</key><true/>" +
      "<key>StandardErrorPath</key>" +
      string(path("server.log")) +
      "</dict></plist>\n",
  );
  await exec("/usr/bin/sudo", [
    "-n",
    "/usr/bin/install",
    "-m",
    "644",
    "-o",
    "root",
    "-g",
    "wheel",
    path("uninstalled.plist"),
    path("service.plist"),
  ]);
  await exec("/usr/bin/sudo", [
    "-n",
    "/bin/launchctl",
    "bootstrap",
    "system",
    path("service.plist"),
  ]);
  loaded = true;
  await ready();
  console.log(`Local SSH test session verified for UID ${account.uid}`);
  const { stdout, stderr } = await ssh([remote], {
    ...sshOptions,
    timeout: 17 * 60_000,
  });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout);
  if (error.stderr) process.stderr.write(error.stderr);
  throw error;
} finally {
  try {
    if (loaded) {
      await exec("/usr/bin/sudo", ["-n", "/bin/launchctl", "bootout", service]);
      loaded = false;
    }
  } finally {
    try {
      await saveServerLog();
    } finally {
      if (!loaded) await rm(folder, { recursive: true, force: true });
    }
  }
}
