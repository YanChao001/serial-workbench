import type {
  Operation,
  OpenOcdFlashParams,
  SerialToolRecipeParams,
  Target,
  ToolHandoffParams,
  UsbDfuFlashParams,
  UsbDfuTarget,
  UsbDfuTargetsParams,
} from "@serial-workbench/contracts";
import { firmwarePortReturn } from "./firmware-outcome";

export type FirmwareInput =
  | { kind: "serial"; params: ToolHandoffParams }
  | { kind: "dfu"; params: UsbDfuFlashParams }
  | { kind: "openocd"; params: OpenOcdFlashParams };

export type SerialFirmwareSelection = Pick<
  SerialToolRecipeParams,
  "recipeId" | "offset"
> &
  Pick<ToolHandoffParams, "packageId" | "archiveSha256">;
export type FirmwareProfileSelection = Pick<
  UsbDfuTargetsParams,
  "packageId" | "probeId" | "toolId" | "archiveSha256"
>;

type ToolSummary = { displayName: string; toolVersion: string };

export function dfuTargetLabel(target: UsbDfuTarget) {
  const part = (value: number) =>
    value.toString(16).toUpperCase().padStart(4, "0");
  return (
    part(target.vendorId) +
    ":" +
    part(target.productId) +
    " · " +
    target.path +
    " · " +
    target.serialNumber
  );
}

export function toolLabel(tool: ToolSummary) {
  return tool.displayName + " " + tool.toolVersion;
}

export function toolIdentity(packageId: string, id: string) {
  const local = id.startsWith(packageId + ".")
    ? id.slice(packageId.length + 1)
    : id;
  return packageId + " / " + local;
}

export function duplicateToolLabels(tools: readonly ToolSummary[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const tool of tools) {
    const label = toolLabel(tool);
    if (seen.has(label)) duplicates.add(label);
    seen.add(label);
  }
  return duplicates;
}

export function profileKey(probe: FirmwareProfileSelection) {
  // 安装修订会因其他包更新而变化。仅在同一归档、工具和配置仍可用时保留选择。
  return JSON.stringify([
    probe.packageId,
    probe.probeId,
    probe.toolId,
    probe.archiveSha256,
  ]);
}

// undefined 是首次加载，空值表示工具已移除，必须由操作者重新选择。
export function refreshedToolKey(
  previous: string | undefined,
  keys: readonly string[],
) {
  if (previous === undefined) return keys[0];
  return keys.includes(previous) ? previous : "";
}

type FirmwareSelection =
  | ({ kind: "serial" } & SerialFirmwareSelection)
  | ({ kind: "dfu" | "openocd" } & FirmwareProfileSelection);

export function captureFirmwareSelection(
  input: FirmwareInput,
): FirmwareSelection | undefined {
  if (input.kind === "serial") {
    const recipe = input.params.recipe;
    return recipe
      ? {
          kind: input.kind,
          packageId: input.params.packageId,
          archiveSha256: input.params.archiveSha256,
          recipeId: recipe.recipeId,
          offset: recipe.offset,
        }
      : undefined;
  }
  const probe =
    input.kind === "dfu"
      ? input.params.selection.probe
      : input.params.selection.target.probe;
  return {
    kind: input.kind,
    packageId: probe.packageId,
    probeId: probe.probeId,
    toolId: probe.toolId,
    archiveSha256: probe.archiveSha256,
  };
}

export function firmwareSelectionForTarget(
  job:
    | {
        generation: string;
        target: Target;
        operation?: Operation;
        selection?: FirmwareSelection;
      }
    | undefined,
  generation: string,
  target: Target | undefined,
) {
  if (
    !job ||
    !target ||
    job.generation !== generation ||
    job.target.hostId !== target.hostId ||
    job.target.kind !== target.kind ||
    job.target.id !== target.id
  )
    return;
  if (target.kind === "host") return job.selection;
  if (job.target.sessionEpoch === target.sessionEpoch) return job.selection;
  const reopened = firmwarePortReturn(job.operation)?.reopened;
  if (
    reopened &&
    reopened.sessionId === target.id &&
    reopened.sessionEpoch === target.sessionEpoch
  )
    return job.selection;
}
