import assert from "node:assert/strict";
import test from "node:test";
import { assertPtyReleased, openPtyPeer } from "./unix-pty-peer.mjs";

const linux = ["/dev/pts/0", "/dev/pts/13"];
const mac = ["/dev/ttys002", "/dev/ttys017"];

function fixture(paths) {
  const stats = paths.map((_, i) => ({
    isCharacterDevice: () => true,
    uid: 501,
    mode: 0o20600,
    dev: 1,
    ino: 40 + i,
    rdev: 60 + i,
  }));
  const opened = [],
    closed = [];
  const io = {
    constants: { O_RDWR: 2, O_NOCTTY: 4, O_NOFOLLOW: 8, O_NONBLOCK: 16 },
    lstatSync: (path) => stats[paths.indexOf(path)],
    fstatSync: () => stats[0],
    openSync(path, flags) {
      opened.push(path);
      assert.equal(flags, 30);
      return 7;
    },
    closeSync: (fd) => closed.push(fd),
  };
  return {
    platform: paths === linux ? "linux" : "darwin",
    uid: 501,
    io,
    stats,
    opened,
    closed,
  };
}

for (const paths of [linux, mac]) {
  test(
    "exchange only through the first end of " +
      paths[0] +
      " and wait for both removals",
    async () => {
      const mock = fixture(paths);
      const input = Buffer.from([0, 255, 13, 10]),
        output = [];
      let blocked = true;
      mock.io.readSync = (_, bytes, offset) => {
        if (blocked) {
          blocked = false;
          throw Object.assign(new Error("not ready"), { code: "EAGAIN" });
        }
        return input.copy(bytes, offset, offset, offset + 2);
      };
      mock.io.writeSync = (_, bytes, offset) => {
        output.push(bytes[offset]);
        return 1;
      };
      const peer = openPtyPeer(paths, mock);
      await peer.exchange(input, Buffer.from([255, 1]));
      peer.close();
      peer.close();
      assert.deepEqual(mock.opened, [paths[0]]);
      assert.deepEqual(output, [255, 1]);
      assert.deepEqual(mock.closed, [7]);
      let polls = 0;
      mock.io.lstatSync = (path, options) => {
        assert.equal(options.throwIfNoEntry, false);
        if (path === paths[1] && ++polls === 1) return mock.stats[1];
      };
      await assertPtyReleased(paths, mock);
      assert.equal(polls, 2);
    },
  );
}

test("reject unrelated paths, aliases, non-devices and unsafe ownership before opening", () => {
  const mock = fixture(linux);
  for (const paths of [
    [],
    mac,
    [linux[0], linux[0]],
    [linux[0], "/dev/ttyUSB0"],
    [linux[0], "/dev/pts/../tty"],
  ])
    assert.throws(() => openPtyPeer(paths, mock), /PTY/);
  for (const patch of [
    { isCharacterDevice: () => false },
    { uid: 0 },
    { mode: 0o620 },
    { rdev: 60 },
  ]) {
    const invalid = fixture(linux);
    Object.assign(invalid.stats[1], patch);
    assert.throws(() => openPtyPeer(linux, invalid), /PTY/);
    assert.deepEqual(invalid.opened, []);
  }
  assert.deepEqual(mock.opened, []);
});

test("close the replaced descriptor and never reply to unexpected bytes", async () => {
  const mock = fixture(mac);
  mock.io.fstatSync = () => mock.stats[1];
  assert.throws(() => openPtyPeer(mac, mock), /changed while opening/);
  assert.deepEqual(mock.closed, [7]);

  const wrong = fixture(linux);
  wrong.io.readSync = () => 1;
  const peer = openPtyPeer(linux, wrong);
  await assert.rejects(
    peer.exchange(Buffer.of(1), Buffer.of(2)),
    /Unexpected bytes/,
  );
  peer.close();
});
