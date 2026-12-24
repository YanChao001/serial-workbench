import { parseHex } from "@serial-workbench/host-client";
import { repeatSendFrameBytes } from "../../../packages/plugin-sdk/examples/reference-automation/repeat-send-settings";

export const automationHexCharacters = repeatSendFrameBytes * 4;
export type AutomationHexError = "characters" | "bytes" | "invalid";

type Frame =
  | { bytes: Uint8Array; error?: never }
  | { error: AutomationHexError; bytes?: never };

export function parseAutomationHex(text: string, optional = false): Frame {
  // Reject the whole frame before decoding. A valid prefix may address another device.
  if (text.length > automationHexCharacters) return { error: "characters" };
  try {
    const bytes = parseHex(text);
    if (bytes.length > repeatSendFrameBytes) return { error: "bytes" };
    if (!optional && !bytes.length) return { error: "invalid" };
    return { bytes };
  } catch {
    return { error: "invalid" };
  }
}
