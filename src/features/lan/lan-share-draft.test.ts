import { expect, it } from "vitest";
import type { LanShare } from "@serial-workbench/contracts";
import { shareKey, sharingDraft } from "./lan-share-draft";

const hostId = "owner";
const saved: LanShare[] = [
  {
    target: { hostId, kind: "device", id: "other-device" },
    access: "readOnly",
  },
  {
    target: { hostId, kind: "capture", id: "trace" },
    access: "readOnly",
    captureRevision: "2",
  },
];

it("edits one live session without replacing a device grant or advancing a pinned recording", () => {
  const target = {
    hostId,
    kind: "session",
    id: "port",
    sessionId: "port",
    sessionEpoch: "8",
  } as const;
  const key = shareKey(target);
  const draft = sharingDraft(
    hostId,
    saved,
    [{ target, key, label: "UART" }],
    new Map([["trace", "3"]]),
    new Map([[key, { access: "operate", recording: false }]]),
    new Map(),
  );
  expect(draft.archives).toEqual([
    { id: "trace", choice: "2", revisions: ["3", "2"], stale: false },
  ]);
  expect(draft.shares).toEqual([...saved, { target, access: "operate" }]);
});

it("keeps a disappeared draft recording reachable until explicitly discarded", () => {
  const select = (value: string) =>
    sharingDraft(
      hostId,
      saved,
      [],
      new Map(),
      new Map(),
      new Map([["detached", value]]),
    );
  const invalid = select("5");
  expect(invalid.shares).toBeUndefined();
  expect(invalid.archives).toContainEqual({
    id: "detached",
    choice: "5",
    revisions: [],
    stale: true,
  });
  const reverted = select("none");
  expect(reverted.changed).toBe(false);
  expect(reverted.archives.map((row) => row.id)).toEqual(["trace"]);
  expect(reverted.shares).toEqual(saved);
});
