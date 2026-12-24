import type { CommandDraft, CommandGroup } from "@serial-workbench/contracts";

// Match the UTF-8 storage limits in crates/core/src/command_library.rs.
export const commandNameMaxBytes = 192;
export const commandNoteMaxBytes = 1024;
export const COMMAND_BODY_MAX_BYTES = 65_536;
const encoder = new TextEncoder();

function exceedsBytes(text: string, limit: number) {
  // Reject large pastes before allocating an encoded copy.
  return text.length > limit || encoder.encode(text).length > limit;
}

export function commandFieldErrors(value: CommandDraft | CommandGroup) {
  const summary = "summary" in value ? value.summary : value;
  const name = exceedsBytes(summary.name, commandNameMaxBytes)
    ? "limit"
    : !summary.name.trim() || /\p{Cc}/u.test(summary.name)
      ? "invalid"
      : undefined;
  const note =
    "summary" in value && exceedsBytes(value.summary.note, commandNoteMaxBytes);
  const body =
    "summary" in value && exceedsBytes(value.body, COMMAND_BODY_MAX_BYTES);
  return { name, note, body };
}
