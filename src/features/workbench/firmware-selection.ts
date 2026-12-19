import type {
  Operation,
  OpenOcdFlashParams,
  SerialToolRecipeParams,
  Target,
  ToolHandoffParams,
  UsbDfuFlashParams,
  UsbDfuTargetsParams,
} from "@serial-workbench/contracts";

export type FirmwareInput =
  | { kind: "serial"; params: ToolHandoffParams }
  | { kind: "dfu"; params: UsbDfuFlashParams }
  | { kind: "openocd"; params: OpenOcdFlashParams };

export type SerialFirmwareSelection = Pick<
  SerialToolRecipeParams,
  "recipeId" | "offset"
> &
  Pick<ToolHandoffParams, "packageId">;
export type FirmwareProfileSelection = Pick<
  UsbDfuTargetsParams,
  "packageId" | "probeId"
>;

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
  const result = job.operation?.result;
  const reopened = result?.kind === "tool_handoff" && result.value.reopened;
  if (
    reopened &&
    reopened.sessionId === target.id &&
    reopened.sessionEpoch === target.sessionEpoch
  )
    return job.selection;
}
