import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

// 只加载本进程从仓库示例生成的 ZIP，检查完成后清理整个离线目录。
export async function withOfflinePlugin(template, id, displayName, check) {
  const dir = mkdtempSync(join(tmpdir(), "swb-sdk-example-"));
  const kit = join(dir, "offline kit");
  const archive = join(dir, "plugin.zip");
  const env = { ...process.env, NODE_PATH: "", ESBUILD_BINARY_PATH: "" };
  try {
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("../export-plugin-sdk.mjs", import.meta.url)),
        kit,
      ],
      { cwd: dir, env, windowsHide: true },
    );
    execFileSync(
      process.execPath,
      ["scripts/create-sdk-plugin.mjs", template, id, displayName],
      { cwd: kit, env, windowsHide: true },
    );
    execFileSync(
      process.execPath,
      ["scripts/build-sdk-plugin.mjs", "examples/" + id, archive],
      { cwd: kit, env, windowsHide: true },
    );
    const bytes = readFileSync(archive);
    const zip = await JSZip.loadAsync(bytes, {
      checkCRC32: true,
    });
    const asset = (name) => zip.file(name).async("string");
    const manifest = JSON.parse(await asset("manifest.json"));
    assert.equal(manifest.id, id);
    const code = await zip.file(manifest.main).async("base64");
    const { register } = await import("data:text/javascript;base64," + code);
    return await check({
      bytes,
      asset,
      manifest,
      register,
      project: join(kit, "examples", id),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function buildOfflineBle() {
  return withOfflinePlugin(
    "ble-simulator",
    "lab.demo.uart",
    "Lab UART",
    ({ project, manifest, register }) => ({
      manifest,
      id: manifest.id,
      provider: manifest.id + ".transport",
      draft: readFileSync(join(project, "uart-b.json"), "utf8"),
      register,
    }),
  );
}

export function buildOfflineFraming() {
  return withOfflinePlugin(
    "framing",
    "lab.demo.frames",
    "Lab Frames",
    ({ manifest, register }) => ({ manifest, register }),
  );
}
