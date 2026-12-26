import { expect, it } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import { operation } from "./test-fixtures";
import {
  captureFirmwareSelection,
  duplicateToolLabels,
  toolIdentity,
  refreshedToolKey,
  profileKey,
  firmwareSelectionForTarget,
  type FirmwareInput,
} from "./firmware-selection";

const sourceRef = { hostId: "host", kind: "file" as const, id: "firmware" };
const probe = {
  packageId: "signed.flash",
  expectedInstallRevision: "9",
  archiveSha256: "a".repeat(64),
  toolId: "flash",
  probeId: "flash.profile",
};
it("keeps the initial profile through reorder and requires a choice after removal", () => {
  const a = profileKey(probe);
  const b = profileKey({ ...probe, packageId: "other" });
  const revision = { ...probe, expectedInstallRevision: "10" };
  expect(profileKey(revision)).toBe(a);
  expect(refreshedToolKey(a, [profileKey({ ...probe, toolId: "other" })])).toBe(
    "",
  );
  expect(
    refreshedToolKey(a, [
      profileKey({ ...probe, archiveSha256: "c".repeat(64) }),
    ]),
  ).toBe("");
  expect(refreshedToolKey(undefined, [])).toBeUndefined();
  expect(refreshedToolKey(undefined, [a, b])).toBe(a);
  expect(refreshedToolKey(a, [b, a])).toBe(a);
  const missing = refreshedToolKey(a, [b]);
  expect(missing).toBe("");
  expect(refreshedToolKey(missing, [a, b])).toBe("");
  expect(refreshedToolKey(b, [a, b])).toBe(b);
});

it("qualifies only duplicate tool labels and keeps IDs outside a package prefix", () => {
  const tool = { displayName: "Flash", toolVersion: "1" };
  expect(
    duplicateToolLabels([tool, { ...tool, toolVersion: "2" }, tool]),
  ).toEqual(new Set(["Flash 1"]));
  expect(toolIdentity("swb.abc", "swb.abc.profile")).toBe("swb.abc / profile");
  expect(toolIdentity("swb.abc", "swb.abcd.profile")).toBe(
    "swb.abc / swb.abcd.profile",
  );
});

const target: Target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "4",
};
const serial: FirmwareInput = {
  kind: "serial",
  params: {
    ...probe,
    timeoutMs: "1000",
    recipe: {
      recipeId: "signed.flash.recipe",
      offset: 256,
      sourceRef,
      confirmedEraseStart: 256,
      confirmedEraseEnd: 512,
    },
  },
};

it("remembers only the serial package, archive, recipe and offset, without retaining file authority", () => {
  expect(captureFirmwareSelection(serial)).toEqual({
    kind: "serial",
    packageId: "signed.flash",
    archiveSha256: probe.archiveSha256,
    recipeId: "signed.flash.recipe",
    offset: 256,
  });
  expect(
    captureFirmwareSelection({
      kind: "serial",
      params: { ...serial.params, recipe: undefined },
    }),
  ).toBeUndefined();
});

it("remembers a USB profile without restoring device identity or installation authority", () => {
  const inputs: FirmwareInput[] = [
    {
      kind: "dfu",
      params: {
        sourceRef,
        selection: {
          probe,
          target: {
            vendorId: 1155,
            productId: 57105,
            deviceRelease: 8704,
            deviceAddress: 15,
            configuration: 1,
            interface: 0,
            path: "1-3.6",
            alternateSetting: 0,
            alternateName: "Internal Flash",
            serialNumber: "306E2D5E3137",
          },
          address: 0x08000000,
          confirmedByteLength: 256,
          confirmedEraseEnd: 0x08004000,
          timeoutMs: "1000",
        },
      },
    },
    {
      kind: "openocd",
      params: {
        sourceRef,
        selection: {
          target: {
            probe,
            adapter: {
              vendorId: 1155,
              productId: 14155,
              instanceId: "device-instance",
              serialNumber: "306E2D5E3137",
              locationPaths: ["location"],
            },
          },
          deviceIdCode: 0x10016413,
          siliconUid: "abc1234567890abc78aa0099",
          address: 0x08000000,
          confirmedByteLength: 256,
          confirmedEraseEnd: 0x08004000,
          timeoutMs: "1000",
        },
      },
    },
  ];
  for (const input of inputs)
    expect(captureFirmwareSelection(input)).toEqual({
      kind: input.kind,
      packageId: probe.packageId,
      probeId: probe.probeId,
      toolId: probe.toolId,
      archiveSha256: probe.archiveSha256,
    });
});

it("carries the selection only to the original session or its exact returned epoch", () => {
  const selection = captureFirmwareSelection(serial);
  const job = { generation: "1", target, selection };
  expect(firmwareSelectionForTarget(job, "1", target)).toBe(selection);
  const returned = { ...target, sessionEpoch: "5" };
  expect(firmwareSelectionForTarget(job, "1", returned)).toBeUndefined();
  const receipt: Operation = {
    ...operation(),
    state: "succeeded",
    result: {
      kind: "tool_handoff",
      value: {
        ownershipUnconfirmed: false,
        reopened: {
          sessionId: target.id,
          sessionEpoch: "5",
          revision: "9",
          reused: false,
        },
      },
    },
  };
  const finished = { ...job, operation: receipt };
  expect(
    firmwareSelectionForTarget(
      { ...job, operation: { ...receipt, state: "unknown" } },
      "1",
      returned,
    ),
  ).toBeUndefined();
  if (receipt.result?.kind !== "tool_handoff")
    throw new Error("Expected handoff");
  const reserved: Operation = {
    ...receipt,
    result: {
      kind: "tool_handoff",
      value: { ...receipt.result.value, ownershipUnconfirmed: true },
    },
  };
  expect(
    firmwareSelectionForTarget({ ...job, operation: reserved }, "1", returned),
  ).toBeUndefined();
  expect(firmwareSelectionForTarget(finished, "1", returned)).toBe(selection);
  for (const changed of [
    { ...returned, hostId: "other-host" },
    { ...returned, id: "other-session" },
    { ...returned, sessionEpoch: "6" },
    { hostId: "host", kind: "host" as const, id: "host" },
  ])
    expect(firmwareSelectionForTarget(finished, "1", changed)).toBeUndefined();
  expect(firmwareSelectionForTarget(finished, "2", returned)).toBeUndefined();
});

it("keeps host profiles within the same host connection", () => {
  const host: Target = { hostId: "host", kind: "host", id: "host" };
  const job = {
    generation: "1",
    target: host,
    selection: {
      kind: "dfu" as const,
      packageId: "package",
      probeId: "probe",
      toolId: probe.toolId,
      archiveSha256: probe.archiveSha256,
    },
  };
  expect(firmwareSelectionForTarget(job, "1", host)).toBe(job.selection);
  expect(firmwareSelectionForTarget(job, "2", host)).toBeUndefined();
  expect(firmwareSelectionForTarget(job, "1", target)).toBeUndefined();
  expect(firmwareSelectionForTarget(job, "1", undefined)).toBeUndefined();
  expect(firmwareSelectionForTarget(undefined, "1", host)).toBeUndefined();
});
