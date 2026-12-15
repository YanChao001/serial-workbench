import type { SessionHooks } from "@serial-workbench/plugin-sdk/node";
import { parseU64 } from "../../lib/u64.ts";

export type HookSelection = Record<
  Exclude<keyof SessionHooks, "onError">,
  boolean
>;

export const allSessionHooks: HookSelection = {
  onConnect: true,
  onReceive: true,
  onSend: true,
  onDisconnect: true,
};

export function sessionHooksSource(
  language: "js" | "ts",
  startEventSeq: string,
  selected = allSessionHooks,
) {
  if (!parseU64(startEventSeq)) return;
  const typed = language === "ts";
  const handlers = [
    selected.onConnect &&
      `    onConnect(event, { stop }) {
      record("OPEN #" + event.eventSeq + " epoch " + event.sessionEpoch);
      if (++events >= 32) stop();
    },`,
    selected.onReceive &&
      `    onReceive(event, { stop }) {
      const { byteStart, byteEnd } = event.payload;
      record("RX #" + event.eventSeq + " bytes [" + byteStart + ", " + byteEnd + ")");
      if (++events >= 32) stop();
    },`,
    selected.onSend &&
      `    onSend(event, { stop }) {
      record("TX #" + event.eventSeq + " " + event.payload.outcome);
      if (++events >= 32) stop();
    },`,
    selected.onDisconnect &&
      `    onDisconnect(end) {
      record("END #" + end.after.position + " " + end.reason.kind);
    },`,
    `    onError(error) {
      errors++;
      const position = error.kind === "source_gap" ? error.event.eventSeq
        : error.kind === "cursor_expired" ? error.oldestCursor.position
        : error.end.after.position;
      record("ERROR " + error.kind + " #" + position);
    },`,
  ]
    .filter(Boolean)
    .join("\n");
  return `${typed ? 'import type { TrustedScriptApi } from "@serial-workbench/plugin-sdk/node";\n\n' : ""}export default async function run({ serial, log }${typed ? ": TrustedScriptApi" : ""}) {
  let events = 0;
  let errors = 0;
  let records = 0;
  function record(text${typed ? ": string" : ""}) {
    if (++records <= 32) log(text);
  }

  await serial.followSession("${startEventSeq}", {
${handlers}
  });
  return { events, errors, omitted: Math.max(0, records - 32) };
}
`;
}
