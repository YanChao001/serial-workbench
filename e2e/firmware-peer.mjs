import {
  linkSync,
  lstatSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

/** 私有夹具只观察原始请求身份，任务结果仍经现有受控命令读取。 */
export function readFirmwareOperationRequest(
  workspace,
  profile,
  operationId,
  target,
) {
  if (!isAbsolute(workspace) || profile !== join(workspace, "host-profile"))
    throw new Error("Firmware observation requires the owned fixture profile");
  const database = new DatabaseSync(join(profile, "host-v0", "state.sqlite3"), {
    readOnly: true,
  });
  try {
    database.exec("PRAGMA busy_timeout = 1000");
    const row = database
      .prepare(
        `SELECT json_extract(operation_json,'$.requestId') AS request_id,
      json_extract(operation_json,'$.actionId') AS action_id,
      json_extract(operation_json,'$.target') AS target FROM operations WHERE operation_id = ?`,
      )
      .get(operationId);
    if (
      !row ||
      row.action_id !== "session.toolHandoff" ||
      typeof row.request_id !== "string" ||
      !row.request_id ||
      !isDeepStrictEqual(JSON.parse(row.target), target)
    )
      throw new Error(
        "The stored request belongs to another firmware operation",
      );
    return row.request_id;
  } finally {
    database.close();
  }
}

function read(directory, name) {
  const path = join(directory, name + ".json");
  try {
    const metadata = lstatSync(path);
    // ESP32 的 4099 字节固件仅 HEX 正文就有 8198 字节，另留 JSON 字段空间。
    const limit = name === "esptool-success-written" ? 9 * 1024 : 8192;
    if (!metadata.isFile() || metadata.size > limit)
      throw new Error("Invalid firmware peer evidence: " + name);
    const value = JSON.parse(readFileSync(path, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Invalid firmware peer evidence: " + name);
    return value;
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function checkFailure(directory) {
  const failure = read(directory, "error");
  if (failure)
    throw new Error("Independent firmware peer failed: " + failure.message);
}

export function readFirmwarePeerReady(directory, expectedPid) {
  checkFailure(directory);
  const value = read(directory, "ready");
  if (!value) return undefined;
  if (
    value.event !== "ready" ||
    value.pid !== expectedPid ||
    !/^\/dev\/ttys\d{3}$/.test(value.primary) ||
    !/^\/dev\/ttys\d{3}$/.test(value.unrelated) ||
    value.primary === value.unrelated ||
    value.roster !== `arduino-due:${value.primary},${value.unrelated}`
  )
    throw new Error("The PTY evidence belongs to another owned process");
  return value;
}

export function readFirmwarePeerStopped(directory, expectedPid) {
  checkFailure(directory);
  const value = read(directory, "stopped");
  if (
    !value ||
    value.event !== "stopped" ||
    value.pid !== expectedPid ||
    value.controlClosed !== true
  )
    throw new Error(
      "The owned PTY holder did not confirm control-pipe shutdown",
    );
  return value;
}

function checkJob(job) {
  if (
    job !== "esptool-success" &&
    !/^(avrdude|bossac)-(success|failure|cancel)$/.test(job)
  )
    throw new Error("Unknown firmware peer case");
}

export function requestFirmwarePeer(directory, job, phase, payload) {
  checkJob(job);
  if (
    !["request", "resume-request"].includes(phase) ||
    payload !== `FW-HANDOFF-macos-${job}`
  )
    throw new Error("The firmware request belongs to another case");
  checkFailure(directory);
  const pending = join(directory, `.${job}-${phase}.pending`);
  const destination = join(directory, `${job}-${phase}.json`);
  writeFileSync(pending, JSON.stringify({ job, payload }), {
    flag: "wx",
    mode: 0o600,
  });
  try {
    linkSync(pending, destination);
  } finally {
    unlinkSync(pending);
  }
}

function validFlash(job, { hex, eraseStart, eraseEnd }) {
  if (typeof hex !== "string" || !/^(?:[0-9a-f]{2})+$/.test(hex)) return false;
  if (job === "esptool-success")
    return (
      hex.length === 4099 * 2 && eraseStart === 0x10000 && eraseEnd === 0x12000
    );
  return eraseEnd === (job.startsWith("bossac-") ? 524288 : 256);
}

export function readFirmwarePeerEvent(directory, job, event) {
  checkJob(job);
  if (!["ready", "written", "resumed", "returned"].includes(event))
    throw new Error("Unknown firmware peer event");
  checkFailure(directory);
  const value = read(directory, `${job}-${event}`);
  if (!value) return undefined;
  if (
    value.job !== job ||
    value.event !== event ||
    (event === "written" && !validFlash(job, value)) ||
    (event === "returned" &&
      (value.payload !== `FW-HANDOFF-macos-${job}` ||
        value.response !==
          (job === "esptool-success" ? `FW-RETURN-macos-${job}` : undefined)))
  )
    throw new Error("The firmware evidence belongs to another case");
  return value;
}
