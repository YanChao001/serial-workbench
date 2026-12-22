import assert from "node:assert/strict";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

function checkPaths(paths, platform) {
  const pattern =
    platform === "linux"
      ? /^\/dev\/pts\/(0|[1-9]\d*)$/
      : platform === "darwin" && /^\/dev\/ttys\d{3}$/;
  assert.ok(
    pattern && Array.isArray(paths) && paths.length === 2,
    "Expected a Unix PTY pair",
  );
  for (const path of paths)
    assert.ok(
      typeof path === "string" && pattern.test(path),
      "Invalid PTY path",
    );
  assert.notEqual(paths[0], paths[1], "Repeated PTY path");
}

// Only the two paths from the just-created pair are eligible. The Host sets raw mode.
export function openPtyPeer(
  paths,
  { platform = process.platform, uid = process.getuid?.(), io = fs } = {},
) {
  checkPaths(paths, platform);
  const [first, second] = paths.map((path) => {
    const stat = io.lstatSync(path);
    assert.ok(stat.isCharacterDevice(), "Expected a PTY character device");
    assert.equal(stat.uid, uid, "Unexpected PTY owner");
    assert.equal(stat.mode & 0o777, 0o600, "Unexpected PTY permissions");
    return stat;
  });
  assert.notEqual(first.rdev, second.rdev, "Repeated PTY device");
  const { O_RDWR, O_NOCTTY, O_NOFOLLOW, O_NONBLOCK } = io.constants;
  let fd = io.openSync(paths[0], O_RDWR | O_NOCTTY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const opened = io.fstatSync(fd);
    for (const field of ["dev", "ino", "rdev", "uid", "mode"])
      assert.equal(
        opened[field],
        first[field],
        "PTY changed while opening: " + field,
      );
  } catch (error) {
    io.closeSync(fd);
    throw error;
  }

  async function transfer(operation, bytes) {
    const deadline = performance.now() + 5000;
    for (let offset = 0; offset < bytes.length;) {
      assert.notEqual(fd, undefined, "PTY peer closed");
      if (performance.now() >= deadline)
        throw new Error("PTY " + operation + " timed out at byte " + offset);
      try {
        const count = io[operation](
          fd,
          bytes,
          offset,
          bytes.length - offset,
          null,
        );
        if (count > 0) {
          offset += count;
          continue;
        }
      } catch (error) {
        if (error.code !== "EAGAIN" && error.code !== "EINTR") throw error;
      }
      await delay(10);
    }
  }

  return {
    async exchange(request, reply) {
      const received = Buffer.alloc(request.length);
      await transfer("readSync", received);
      assert.deepEqual(received, request, "Unexpected bytes from workbench");
      await transfer("writeSync", reply);
    },
    close() {
      if (fd === undefined) return;
      const owned = fd;
      fd = undefined;
      io.closeSync(owned);
    },
  };
}

export async function assertPtyReleased(
  paths,
  { platform = process.platform, io = fs } = {},
) {
  checkPaths(paths, platform);
  const deadline = performance.now() + 5000;
  for (const path of paths) {
    while (io.lstatSync(path, { throwIfNoEntry: false })) {
      if (performance.now() >= deadline)
        throw new Error("PTY still present: " + path);
      await delay(20);
    }
  }
}
