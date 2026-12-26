import { createHash } from "node:crypto";
import { frameCodecSource } from "../src/features/workbench/script-frame-codec.ts";

export const frameHex = "A5 01 02 00 A6";
export const codecSource = frameCodecSource("js").replace(
  "encode(2, -300)",
  "Uint8Array.of(0xa5, 0x01, 0x02, 0x00, 0xa6)",
);
export const codecDigest = createHash("sha256")
  .update("serial-workbench-script-v1\0js\0" + codecSource)
  .digest("hex");

const dialog = "//*[@role='dialog']";
export const codecLocators = {
  length: `${dialog}//input[@id=${dialog}//label[normalize-space()='Frame length (bytes)']/@for] | ${dialog}//label[normalize-space()='Frame length (bytes)']//input`,
  frame: `${dialog}//li[./code[normalize-space()='${frameHex}']]`,
  confirm: `${dialog}[.//*[normalize-space()='Confirm script execution']]`,
  output: `${dialog}//section[@aria-labelledby=.//h3[normalize-space()='Script output']/@id]`,
} as const;
