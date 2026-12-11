import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { removeProjectPath } from "../scripts/fs-utils.mjs";
import {
  readFirmwarePeerReady,
  readFirmwarePeerStopped,
  readFirmwarePeerEvent,
  readFirmwareOperationRequest,
  requestFirmwarePeer,
} from "./firmware-peer.mjs";

function fixture(t) {
  const root = resolve(import.meta.dirname, "..");
  const parent = join(root, ".cache/script-tests");
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, "firmware-peer-"));
  t.after(() => {
    if (t.passed) removeProjectPath(root, relative(root, directory));
  });
  return {
    directory,
    publish(name, value) {
      writeFileSync(join(directory, name + ".json"), JSON.stringify(value));
    },
  };
}

test("private request observation preserves the database and rejects another profile or session epoch", (t) => {
  const { directory } = fixture(t);
  const workspace = join(directory, "workspace");
  const profile = join(workspace, "host-profile");
  mkdirSync(join(profile, "host-v0"), { recursive: true });
  const path = join(profile, "host-v0/state.sqlite3");
  const target = {
    hostId: "host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  const database = new DatabaseSync(path);
  try {
    database.exec(
      "CREATE TABLE operations(operation_id TEXT PRIMARY KEY, operation_json TEXT NOT NULL)",
    );
    database.prepare("INSERT INTO operations VALUES (?, ?)").run(
      "flash",
      JSON.stringify({
        requestId: "original-flash-request",
        actionId: "session.toolHandoff",
        target,
        result: { private: "not an observation result" },
      }),
    );
  } finally {
    database.close();
  }
  const before = readFileSync(path);
  assert.equal(
    readFirmwareOperationRequest(workspace, profile, "flash", target),
    "original-flash-request",
  );
  assert.deepEqual(readFileSync(path), before);
  assert.throws(
    () =>
      readFirmwareOperationRequest(workspace, profile, "flash", {
        ...target,
        sessionEpoch: "2",
      }),
    /another firmware operation/,
  );
  assert.throws(
    () => readFirmwareOperationRequest(workspace, directory, "flash", target),
    /owned fixture profile/,
  );
});

test("PTY readiness and shutdown evidence must belong to the owned process and two distinct slaves", (t) => {
  const { directory, publish } = fixture(t);
  assert.equal(readFirmwarePeerReady(directory, 123), undefined);
  const ready = {
    event: "ready",
    pid: 123,
    primary: "/dev/ttys001",
    unrelated: "/dev/ttys002",
    roster: "arduino-due:/dev/ttys001,/dev/ttys002",
  };
  publish("ready", ready);
  assert.deepEqual(readFirmwarePeerReady(directory, 123), ready);
  assert.throws(
    () => readFirmwarePeerReady(directory, 124),
    /another owned process/,
  );
  publish("ready", { ...ready, unrelated: ready.primary });
  assert.throws(
    () => readFirmwarePeerReady(directory, 123),
    /another owned process/,
  );
  assert.throws(
    () => readFirmwarePeerStopped(directory, 123),
    /control-pipe shutdown/,
  );
  publish("stopped", { event: "stopped", pid: 123, controlClosed: true });
  assert.equal(readFirmwarePeerStopped(directory, 123).pid, 123);
});

test("case admission is exclusive and rejects foreign job or payload without replacing the original request", (t) => {
  const { directory } = fixture(t);
  const payload = "FW-HANDOFF-macos-bossac-cancel";
  requestFirmwarePeer(directory, "bossac-cancel", "request", payload);
  const path = join(directory, "bossac-cancel-request.json");
  const original = readFileSync(path, "utf8");
  assert.deepEqual(JSON.parse(original), { job: "bossac-cancel", payload });
  assert.throws(
    () => requestFirmwarePeer(directory, "bossac-cancel", "request", payload),
    { code: "EEXIST" },
  );
  assert.equal(readFileSync(path, "utf8"), original);
  assert.equal(
    existsSync(join(directory, ".bossac-cancel-request.pending")),
    false,
  );
  assert.throws(
    () => requestFirmwarePeer(directory, "avrdude-cancel", "request", payload),
    /another case/,
  );
  assert.throws(
    () =>
      requestFirmwarePeer(directory, "../bossac-cancel", "request", payload),
    /Unknown/,
  );
});

test("Flash and resumed-byte receipts reject a stale case, wrong geometry and mismatched payload", (t) => {
  const { directory, publish } = fixture(t);
  assert.equal(
    readFirmwarePeerEvent(directory, "bossac-success", "written"),
    undefined,
  );
  const written = {
    event: "written",
    job: "bossac-success",
    hex: "0001ff",
    eraseEnd: 524288,
  };
  publish("bossac-success-written", { ...written, job: "avrdude-success" });
  assert.throws(
    () => readFirmwarePeerEvent(directory, "bossac-success", "written"),
    /another case/,
  );
  publish("bossac-success-written", { ...written, eraseEnd: 256 });
  assert.throws(
    () => readFirmwarePeerEvent(directory, "bossac-success", "written"),
    /another case/,
  );
  publish("bossac-success-written", written);
  assert.deepEqual(
    readFirmwarePeerEvent(directory, "bossac-success", "written"),
    written,
  );
  publish("bossac-success-returned", {
    event: "returned",
    job: "bossac-success",
    payload: "other",
  });
  assert.throws(
    () => readFirmwarePeerEvent(directory, "bossac-success", "returned"),
    /another case/,
  );
  publish("error", {
    event: "error",
    message: "The independent Flash proof failed",
  });
  assert.throws(
    () => readFirmwarePeerEvent(directory, "bossac-success", "written"),
    /Flash proof failed/,
  );
});
