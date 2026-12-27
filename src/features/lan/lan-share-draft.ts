import type {
  LanShare,
  LanShareAccess,
  Target,
} from "@serial-workbench/contracts";

export type SessionChoice = {
  access: LanShareAccess | "none";
  recording: boolean;
};

export function shareKey(target: Target) {
  return JSON.stringify([
    target.hostId,
    target.kind,
    target.id,
    target.sessionEpoch,
  ]);
}

// 对端已有的授权可能涉及当前列表以外的目标。只替换本次确实改过的行。
export function sharingDraft(
  hostId: string,
  saved: readonly LanShare[],
  sessions: readonly { key: string; label: string; target: Target }[],
  recordings: ReadonlyMap<string, string>,
  choices: ReadonlyMap<string, SessionChoice>,
  recordingChoices: ReadonlyMap<string, string>,
) {
  const shares = new Map(saved.map((share) => [shareKey(share.target), share]));
  const ids = new Set(recordings.keys());
  for (const { target } of saved)
    if (target.kind === "capture") ids.add(target.id);
  for (const [id, value] of recordingChoices) if (value !== "none") ids.add(id);

  let changed = false;
  const ports = sessions.map(({ key, label, target }) => {
    const existing = shares.get(key);
    const current = existing?.access ?? "none";
    const allowed = existing?.recording ?? false;
    const choice = choices.get(key);
    const access = choice?.access ?? current;
    const recording = access !== "none" && (choice?.recording ?? allowed);
    if (access !== current || recording !== allowed) {
      changed = true;
      if (access === "none") shares.delete(key);
      else
        shares.set(key, {
          target,
          access,
          ...(recording ? { recording: true } : {}),
        });
    }
    return { key, label, access, recording };
  });

  const archives = Array.from(ids, (id) => {
    const target: Target = { hostId, kind: "capture", id };
    const key = shareKey(target);
    const current = shares.get(key)?.captureRevision;
    const latest = recordings.get(id);
    const revisions = [...new Set([latest, current])].filter(
      (value) => value !== undefined,
    );
    const choice = recordingChoices.get(id) ?? current ?? "none";
    const stale = choice !== "none" && !revisions.includes(choice);
    if (choice !== (current ?? "none")) {
      changed = true;
      if (choice === "none") shares.delete(key);
      else if (!stale)
        shares.set(key, {
          target,
          access: "readOnly",
          captureRevision: choice,
        });
    }
    return { id, choice, revisions, stale };
  });
  return {
    ports,
    archives,
    changed,
    shares: archives.some((row) => row.stale)
      ? undefined
      : [...shares.values()],
  };
}
