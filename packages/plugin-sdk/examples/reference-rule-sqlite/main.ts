import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";
import { createRuleTrigger } from "../reference-automation/rule-trigger.ts";
import { sqliteAppendAction, sqliteRuleAction } from "./actions.ts";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function row(params: unknown) {
  if (
    !record(params) ||
    Object.keys(params).length !== 2 ||
    typeof params.label !== "string" ||
    !params.label.trim() ||
    params.label.includes("\0") ||
    Array.from(params.label).length > 128 ||
    typeof params.value !== "number" ||
    !Number.isFinite(params.value)
  )
    throw new Error("Expected a label and a finite numeric value");
  return { label: params.label, value: params.value };
}

export const register: NodeRegister = (context) => {
  const directory = process.env.SWB_RULE_SQLITE_DIR;
  function destination() {
    if (!directory || !isAbsolute(directory))
      throw new Error(
        "Set an absolute SQLite rule journal directory on the Host",
      );
    return join(directory, "rule-events.sqlite");
  }

  const observe = createRuleTrigger();
  context.actions.register(sqliteRuleAction, (call, task) => {
    task.signal.throwIfAborted();
    destination();
    const { definition } = call.params;
    if (typeof definition !== "string" || definition.length > 32768)
      throw new Error("Expected a bounded rule definition");
    const plan: unknown = JSON.parse(definition);
    if (
      !record(plan) ||
      !record(plan.effect) ||
      plan.effect.kind !== "action" ||
      plan.effect.actionId !== sqliteAppendAction
    )
      throw new Error("Only the journal append action is available");
    row(plan.effect.params);
    return observe(call, task);
  });

  context.actions.register(sqliteAppendAction, (call, task) => {
    const { target, hostId, instanceEpoch, actorId, requestId } = call;
    if (
      target.hostId !== hostId ||
      target.kind !== "session" ||
      !target.sessionId ||
      target.id !== target.sessionId ||
      !target.sessionEpoch
    )
      throw new Error("Expected an exact session");
    const { label, value } = row(call.params);
    task.signal.throwIfAborted();
    const db = new DatabaseSync(destination());
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS rule_events (
        host_id TEXT NOT NULL, instance_epoch TEXT NOT NULL,
        session_id TEXT NOT NULL, session_epoch TEXT NOT NULL,
        actor_id TEXT NOT NULL, request_id TEXT NOT NULL,
        recorded_at TEXT NOT NULL, label TEXT NOT NULL, value REAL NOT NULL,
        PRIMARY KEY (host_id, instance_epoch, session_id, session_epoch, actor_id, request_id)
      ) STRICT`);
      const insert = db.prepare(`INSERT INTO rule_events
        (host_id, instance_epoch, session_id, session_epoch, actor_id, request_id, recorded_at, label, value)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(host_id, instance_epoch, session_id, session_epoch, actor_id, request_id) DO NOTHING`);
      task.signal.throwIfAborted();
      const result = insert.run(
        hostId,
        instanceEpoch,
        target.sessionId,
        target.sessionEpoch,
        actorId,
        requestId,
        new Date().toISOString(),
        label,
        value,
      );
      return { inserted: result.changes === 1 };
    } finally {
      db.close();
    }
  });
  return () => {};
};
