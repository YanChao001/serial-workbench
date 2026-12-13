import type { ActionSpec } from "@serial-workbench/contracts";

export const framingAction = "swb.reference.framing.scan";
export function supportsFraming(catalog: readonly ActionSpec[]) {
  return catalog.some(
    (spec) =>
      spec.actionId === framingAction && spec.targetKinds.includes("session"),
  );
}
