import {
  ContractValidationError,
  type NodePackageManifest,
} from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";
import { loadInstalledPlugins, loadNodeInstallation } from "./node-management";

export function pluginLicense(
  { id, version, license, notices, dependencies }: NodePackageManifest,
  archiveSha256: string,
) {
  return {
    id,
    version,
    archiveSha256,
    license,
    notices,
    dependencies: dependencies.map(({ name, version, path, license }) => ({
      name,
      version,
      path,
      license,
    })),
  };
}

export async function installedLicenseInventory(
  connection: HostConnection,
  signal: AbortSignal,
) {
  const { revision, packages } = await loadInstalledPlugins(connection, signal);
  // 逐包读取同一修订的详情，不保留执行权限或工具配置。与桌面文本导出共用 8 MiB 上限。
  const encoder = new TextEncoder();
  const inventory = {
    schemaVersion: 1,
    kind: "installed-plugin-licenses",
    revision,
    packages: [] as ReturnType<typeof pluginLicense>[],
  };
  let bytes = encoder.encode(JSON.stringify(inventory)).length + 1;
  for (const { id, archiveSha256, version } of packages) {
    signal.throwIfAborted();
    const { manifest } = await loadNodeInstallation(
      connection,
      { id, archiveSha256, expectedRevision: revision },
      signal,
    );
    if (version !== undefined && version !== manifest.version)
      throw new ContractValidationError();
    const row = pluginLicense(manifest, archiveSha256);
    bytes +=
      encoder.encode(JSON.stringify(row)).length +
      (inventory.packages.length ? 1 : 0);
    if (bytes > 8 * 1024 * 1024)
      throw new RangeError(
        "Plugin license inventory exceeds text export limit",
      );
    inventory.packages.push(row);
  }
  signal.throwIfAborted();
  return JSON.stringify(inventory) + "\n";
}
