import { readFileSync } from "node:fs";

export function signMacosTool(executable, arch, identifier, run) {
  run("/usr/bin/codesign", [
    "--force",
    "--sign",
    "-",
    "--digest-algorithm=sha256",
    "--timestamp=none",
    "--identifier",
    identifier,
    "--options",
    "runtime,hard,kill",
    executable,
  ]);
  run("/usr/bin/codesign", ["--verify", "--strict", executable]);
  const image = readFileSync(executable);
  const cpu = arch === "arm64" ? 0x0100000c : 0x01000007;
  if (
    !["arm64", "x86_64"].includes(arch) ||
    image.length < 32 ||
    image.readUInt32LE(0) !== 0xfeedfacf ||
    image.readUInt32LE(4) !== cpu ||
    image.readUInt32LE(12) !== 2
  ) {
    throw new Error(
      "The tool must be a thin executable for the selected macOS architecture",
    );
  }
  const dependencies = run("/usr/bin/otool", ["-L", executable]);
  for (const library of dependencies.trimEnd().split("\n").slice(1)) {
    if (!/^\s+\/(usr\/lib|System\/Library\/Frameworks)\//.test(library)) {
      throw new Error(
        `The macOS tool has a non-system dynamic dependency: ${library}`,
      );
    }
  }
  const commands = run("/usr/bin/otool", ["-l", executable]);
  if (/\bcmd LC_RPATH\b/.test(commands)) {
    throw new Error("The macOS tool must not use rpath");
  }
  const signature = run("/usr/bin/codesign", [
    "--display",
    "--verbose=6",
    executable,
  ]);
  return { dependencies, commands, signature };
}
