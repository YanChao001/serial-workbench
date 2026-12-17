import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-rule-sqlite/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-rule-sqlite/main.ts";
import {
  sqliteAppendAction,
  sqliteRuleAction,
} from "../packages/plugin-sdk/examples/reference-rule-sqlite/actions.ts";

function fixture(t, configured = true) {
  const dir = mkdtempSync(join(tmpdir(), "swb-journal-"));
  const file = join(dir, "rule-events.sqlite");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const actions = new Map();
  const key = "SWB_RULE_SQLITE_DIR";
  const saved = process.env[key];
  try {
    process.env[key] = configured ? dir : "relative";
    register({
      actions: { register: (id, handler) => actions.set(id, handler) },
    });
  } finally {
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
  const target = {
    hostId: "host",
    kind: "session",
    sessionId: "port",
    id: "port",
    sessionEpoch: "2",
  };
  const call = {
    hostId: "host",
    instanceEpoch: "3",
    actorId: "user",
    requestId: "req",
    target,
    params: { label: "TEMP", value: 42 },
  };
  const task = { signal: new AbortController().signal };
  return {
    actions,
    file,
    call,
    task,
    append: actions.get(sqliteAppendAction),
    watch: actions.get(sqliteRuleAction),
  };
}

test("journal scopes separate read-only observation from the write action", (t) => {
  const { actions } = fixture(t);
  assert.ok(validateNodePackageManifest(manifest));
  assert.deepEqual(
    [...actions.keys()],
    manifest.contributes.actions.map((a) => a.actionId),
  );
  const [watch, append] = manifest.contributes.actions;
  assert.deepEqual(watch.permissions, ["metadata.read", "content.read"]);
  assert.deepEqual(append.permissions, ["workspace.modify"]);
  assert.ok(
    manifest.contributes.actions.every(
      (a) => a.targetKinds.join() === "session",
    ),
  );
});

test("same request is idempotent, a later generation may record the same event", (t) => {
  const { file, call, task, append } = fixture(t);
  assert.deepEqual(append(call, task), { inserted: true });
  assert.deepEqual(append(call, task), { inserted: false });
  const later = {
    ...call,
    target: { ...call.target, sessionEpoch: "9007199254740993" },
  };
  assert.deepEqual(append(later, task), { inserted: true });
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(
      db
        .prepare("SELECT session_epoch FROM rule_events ORDER BY rowid")
        .all()
        .map((r) => r.session_epoch),
      ["2", "9007199254740993"],
    );
  } finally {
    db.close();
  }
});

test("invalid scope, unapproved destination and cancellation leave no database", (t) => {
  const { file, call, task, append, watch } = fixture(t);
  assert.throws(() => fixture(t, false).append(call, task), /absolute/);
  assert.throws(
    () => append({ ...call, target: { ...call.target, id: "other" } }, task),
    /exact session/,
  );
  assert.throws(() => append(call, { signal: AbortSignal.abort() }), {
    name: "AbortError",
  });
  for (const params of [
    { ...call.params, path: file },
    { label: " ", value: 1 },
    { label: "x", value: Infinity },
  ])
    assert.throws(() => append({ ...call, params }, task), /label/);
  for (const actionId of ["session.tx", sqliteRuleAction]) {
    const definition = JSON.stringify({
      effect: { kind: "action", actionId, params: call.params },
    });
    assert.throws(
      () => watch({ ...call, params: { definition } }, task),
      /Only the journal/,
    );
  }
  assert.equal(existsSync(file), false);
});
