import { readFile, readdir } from "node:fs/promises";

export async function licenses(inputs) {
  const roots = new Set();
  for (const file of Object.keys(inputs)) {
    const parts = file.split("/");
    const start = parts.lastIndexOf("node_modules") + 1;
    if (start)
      roots.add(
        parts
          .slice(0, start + (parts[start].startsWith("@") ? 2 : 1))
          .join("/"),
      );
  }
  const notices = [];
  for (const root of [...roots].sort()) {
    const { name, version, license } = JSON.parse(
      await readFile(root + "/package.json", "utf8"),
    );
    const files = (await readdir(root)).filter((f) =>
      /^(licen[cs]e|notice|copying)(\..*)?$/i.test(f),
    );
    if (!files.length)
      throw Error("Missing license: " + name + " " + version + " " + license);
    notices.push(name + " " + version);
    for (const file of files.sort())
      notices.push(await readFile(root + "/" + file, "utf8"));
  }
  return (
    notices
      .join("\n")
      .split(/\r?\n/)
      .map((line) => "// " + line)
      .join("\n") + "\n"
  );
}
