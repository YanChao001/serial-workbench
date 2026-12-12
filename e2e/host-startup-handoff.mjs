import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  constants,
  createReadStream,
  openSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const PREFIX_BYTES = 4;
const MAX_PAYLOAD_BYTES = 2048;

/** Host 只通过继承的匿名管道或 FIFO 交接本机凭据。 */
export async function spawnHostWithHandoff(
  executable,
  args,
  privateDirectory,
  launch = spawn,
) {
  const start = (output, reader) => {
    const host = launch(executable, args, {
      windowsHide: true,
      stdio: ["ignore", output, "pipe"],
    });
    const completed = once(host, "exit");
    void completed.catch(() => {});
    return { host, stdout: reader ?? host.stdout, completed };
  };
  if (process.platform === "win32") return start("pipe");

  // Node's POSIX child stdout uses a socketpair. The Host requires a real pipe.
  const path = join(privateDirectory, `host-handoff-${randomUUID()}.fifo`);
  await promisify(execFile)("mkfifo", ["-m", "600", path], { timeout: 5_000 });
  let linked = true;
  let anchor;
  let writer;
  let reader;
  try {
    // The anchor opens without a writer. It lets the real writer and then a
    // blocking reader open without either end waiting for a child process.
    anchor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    writer = openSync(path, constants.O_WRONLY);
    reader = openSync(path, constants.O_RDONLY);
    unlinkSync(path);
    linked = false;
    const stdout = createReadStream(path, { fd: reader });
    reader = undefined;
    try {
      return start(writer, stdout);
    } catch (error) {
      stdout.destroy();
      throw error;
    }
  } finally {
    // The parent must release its writer so a child exit produces EOF.
    for (const descriptor of [writer, anchor, reader]) {
      if (descriptor !== undefined) closeSync(descriptor);
    }
    if (linked) unlinkSync(path);
  }
}

/** Host 写入并刷新一次长度前缀帧，随后继续服务，不能等待 stdout 结束。 */
export async function readHostStartupHandoff(stdout, description) {
  const frame = Buffer.alloc(PREFIX_BYTES + MAX_PAYLOAD_BYTES);
  let received = 0;
  for await (const chunk of stdout) {
    if (chunk.length > frame.length - received)
      throw new Error(`${description} exceeded its size limit`);
    frame.set(chunk, received);
    received += chunk.length;
    if (received < PREFIX_BYTES) continue;

    const length = frame.readUInt32BE();
    if (length === 0 || length > MAX_PAYLOAD_BYTES)
      throw new Error(`Invalid ${description} size`);
    const end = PREFIX_BYTES + length;
    if (received > end)
      throw new Error(`Unexpected trailing ${description} data`);
    if (received < end) continue;

    try {
      return JSON.parse(frame.toString("utf8", PREFIX_BYTES, end));
    } catch {
      // 解析错误不得把凭据原文带进验收日志。
      throw new Error(`Invalid ${description} JSON`);
    }
  }
  throw new Error(`Host exited before returning its ${description}`);
}
