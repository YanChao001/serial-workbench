import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { validateNodePackageId } from "../packages/contracts/src/generated/validators.mjs";
import { checkManifest, checkPaths } from "./pack-local-plugin.mjs";

const kit = resolve(import.meta.dirname, "..");
const { templates } = JSON.parse(readFileSync(join(kit, "kit.json"), "utf8"));
const [name, id, displayName = id] = process.argv.slice(2);
if (!Object.hasOwn(templates, name) || !id || process.argv.length > 5)
  throw new Error(
    "Usage: node scripts/create-sdk-plugin.mjs <" +
      Object.keys(templates).join("|") +
      "> <plugin-id> [display-name]",
  );
if (!validateNodePackageId(id) || !displayName.trim())
  throw new Error("Expected a dotted plugin ID and a non-empty display name");
if (Object.values(templates).some((entry) => entry.id === id))
  throw new Error("Choose a plugin ID distinct from the SDK examples");

const template = templates[name];
const source = join(kit, "examples", "reference-" + name);
const project = join(kit, "examples", id);
checkPaths([id]);
checkPaths(template.files);
const rewrite = (path) =>
  readFileSync(join(source, path), "utf8").replaceAll(template.id, id);
const manifest = JSON.parse(rewrite("manifest.json"));
if (manifest.id !== id) throw new Error("Template manifest ID has changed");
manifest.displayName = displayName.trim();
manifest.version = "0.1.0";
// Desktop file export is restricted to the original chart package IDs.
if (name === "chart")
  manifest.description =
    "Plot voltage samples, inspect source byte ranges and view sample statistics.";
checkManifest(manifest);

// Create exclusively. Only copy the source and assets exported with this template.
mkdirSync(project);
try {
  writeFileSync(
    join(project, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  for (const path of template.files) {
    const file = join(project, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      path.endsWith(".ts") ? rewrite(path) : readFileSync(join(source, path)),
    );
  }
} catch (error) {
  rmSync(project, { recursive: true });
  throw error;
}
console.log("Created examples/" + id);
console.log(
  "node scripts/build-sdk-plugin.mjs examples/" + id + " " + id + ".zip",
);
