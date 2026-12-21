// Inspect the installed tree without registry queries or a Cargo cache.
import { resolve } from "node:path";
import { builtWorkbench, verifyWorkbench } from "./installed-workbench.mjs";
import { installedPrograms, programDigests } from "./installed-pairing.mjs";
import { fileSha256 } from "./artifact-lib.mjs";
import { installedNotices } from "./license-inventory.mjs";

const [resources, installer, layout] = process.argv.slice(2);
const { GITHUB_SHA: source, RUNTIME_TARGET: target } = process.env;
if (
  !source ||
  !target ||
  !resources ||
  !installer ||
  !["deb-installed", "dmg-copied", "nsis-staged"].includes(layout)
)
  throw new Error("Missing candidate identity or installation layout");

const files = installedNotices(
  resolve(import.meta.dirname, ".."),
  resources,
  target,
);
const workbench = verifyWorkbench(
  resources,
  builtWorkbench(resolve(import.meta.dirname, "../dist")),
);
const issues = files.filter((row) => row.issue);
console.log(
  JSON.stringify(
    {
      source,
      target,
      layout,
      installerSha256: fileSha256(installer),
      files,
      workbench,
      pairedPrograms: programDigests(
        installedPrograms(resources, target, layout),
      ),
    },
    null,
    2,
  ),
);
console.error(
  `Workbench: ${workbench.length} files. Desktop notices: ${files.length} checked, ${issues.length} issues`,
);
for (const { path, issue } of issues) console.error(path, issue);
if (issues.length) process.exitCode = 1;
