import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileSha256 } from "../scripts/artifact-lib.mjs";

export function archiveDigests(recording) {
  return Object.fromEntries(
    readdirSync(recording)
      .sort()
      .map((name) => [name, fileSha256(join(recording, name))]),
  );
}
