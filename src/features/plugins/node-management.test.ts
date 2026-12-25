// @vitest-environment node
/// <reference types="node" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type {
  NodePackageDetailsReadParams,
  NodePackageDetailsReadResult,
} from "@serial-workbench/contracts";
import { validateNodePackageInstallation } from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";
import { installedLicenseInventory } from "./license-inventory";
import { expect, it } from "vitest";
import { permissionLabels, readNodeInstallation } from "./node-management";

it("names execution and management capabilities without hiding unfamiliar permissions", () => {
  expect(
    permissionLabels({
      hostApi: [
        {
          targetKinds: ["host"],
          permissions: ["code.execute", "plugins.manage"],
        },
        {
          targetKinds: ["session"],
          permissions: ["code.execute", "future.permission"],
        },
      ],
      executionPurposes: ["automation"],
      externalTools: ["esptool"],
    }),
  ).toEqual([
    "plugins.executeCode",
    "plugins.managePlugins",
    "plugins.otherPermissions",
    "plugins.useExternalTools",
  ]);
});

it("summarizes each declared target without implying content access for metadata", () => {
  expect(
    permissionLabels({
      executionPurposes: ["automation"],
      externalTools: [],
      hostApi: [
        { targetKinds: ["device", "session"], permissions: ["device.modify"] },
        {
          targetKinds: ["session", "device", "host", "file"],
          permissions: ["metadata.read"],
        },
      ],
    }),
  ).toEqual([
    "plugins.controlDevice",
    "plugins.controlSession",
    "plugins.readConnections",
    "plugins.readHostInfo",
    "plugins.readMetadata",
  ]);
});

it("keeps session, file and host reads distinct across scopes", () => {
  expect(
    permissionLabels({
      executionPurposes: ["automation"],
      externalTools: [],
      hostApi: [
        {
          targetKinds: ["file", "capture", "session", "host"],
          permissions: ["content.read"],
        },
        { targetKinds: ["session"], permissions: ["content.read"] },
      ],
    }),
  ).toEqual(["plugins.readFiles", "plugins.readSession", "plugins.readData"]);
});

const fixtures: { valid: { name: string; value: unknown }[] } = JSON.parse(
  readFileSync(
    new URL(
      "../../../packages/contracts/src/generated/fixtures.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const fixture = fixtures.valid.find(
  ({ name }) => name === "node-package-complete-details",
)?.value;
const identity = {
  id: "example.terminal",
  archiveSha256: "a".repeat(64),
  expectedRevision: "7",
};

it("checks the digest and assembles UTF-8 package details across byte boundaries", async () => {
  const bytes = Buffer.from(JSON.stringify(fixture), "utf8");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const read = async ({
    offset,
  }: NodePackageDetailsReadParams): Promise<NodePackageDetailsReadResult> => ({
    id: identity.id,
    archiveSha256: identity.archiveSha256,
    revision: identity.expectedRevision,
    jsonSha256: digest,
    totalBytes: String(bytes.length),
    offset,
    bytesBase64: bytes
      .subarray(
        Number(offset),
        offset === "0" ? bytes.indexOf(Buffer.from("参考")) + 1 : undefined,
      )
      .toString("base64"),
  });
  await expect(readNodeInstallation(identity, read)).resolves.toEqual(fixture);
  await expect(
    readNodeInstallation(identity, async (params) => {
      const page = await read(params);
      return params.offset === "0" ? page : { ...page, revision: "8" };
    }),
  ).rejects.toThrow("Plugin details snapshot changed");
  await expect(
    readNodeInstallation(identity, async (params) => ({
      ...(await read(params)),
      jsonSha256: "0".repeat(64),
    })),
  ).rejects.toThrow("Plugin details digest mismatch");
});

function inventoryConnection(fault?: "changed" | "cancel" | "mismatch") {
  if (!validateNodePackageInstallation(fixture))
    throw new Error("Missing fixture");
  const ids = ["example.terminal", "example.second"];
  const controller = new AbortController();
  const calls: string[] = [];
  const connection = {
    buildQuery: (
      actionId: string,
      _target: unknown,
      params: NodePackageDetailsReadParams,
    ) => ({ actionId, params }),
    client: {
      async query({
        actionId,
        params,
      }: {
        actionId: string;
        params: NodePackageDetailsReadParams & { after?: string };
      }) {
        calls.push(actionId);
        if (actionId === "node.packages.list") {
          const index = params.after ? 1 : 0;
          if (index) expect(params.expectedRevision).toBe("7");
          return {
            kind: "node_packages",
            value: {
              revision: "7",
              nextAfter: index ? undefined : ids[0],
              packages: [
                {
                  id: ids[index],
                  version:
                    fault === "mismatch" ? "9.0.0" : fixture.manifest.version,
                  archiveSha256: String(index + 1).repeat(64),
                },
              ],
            },
          };
        }
        expect(actionId).toBe("node.packages.detailsRead");
        const { id, archiveSha256, expectedRevision } = params;
        expect(expectedRevision).toBe("7");
        expect(archiveSha256).toBe(String(ids.indexOf(id) + 1).repeat(64));
        const bytes = Buffer.from(
          JSON.stringify({
            ...fixture,
            archiveSha256,
            manifest: { ...fixture.manifest, id },
          }),
        );
        if (fault === "cancel") controller.abort();
        return {
          kind: "node_package_details",
          value: {
            id,
            archiveSha256,
            offset: "0",
            revision: fault === "changed" && id === ids[1] ? "8" : "7",
            jsonSha256: createHash("sha256").update(bytes).digest("hex"),
            totalBytes: String(bytes.length),
            bytesBase64: bytes.toString("base64"),
          },
        };
      },
    },
  } as unknown as HostConnection;
  return {
    calls,
    read: () => installedLicenseInventory(connection, controller.signal),
  };
}

it("exports paged license declarations in revision order without execution settings", async () => {
  const { calls, read } = inventoryConnection();
  const report = JSON.parse(await read());
  expect(calls).toEqual([
    "node.packages.list",
    "node.packages.list",
    "node.packages.detailsRead",
    "node.packages.detailsRead",
  ]);
  expect(report.revision).toBe("7");
  expect(report.packages).toEqual(
    ["example.terminal", "example.second"].map((id, index) => ({
      id,
      archiveSha256: String(index + 1).repeat(64),
      version: expect.any(String),
      license: "MIT",
      notices: ["许可证/LICENSE.txt"],
      dependencies: [],
    })),
  );
});

it.each(["changed", "cancel", "mismatch"] as const)(
  "discards the whole inventory on %s",
  async (fault) => {
    const { calls, read } = inventoryConnection(fault);
    await expect(read()).rejects.toThrow();
    expect(calls).toHaveLength(fault === "changed" ? 4 : 3);
  },
);
