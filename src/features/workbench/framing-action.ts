import type { ActionSpec } from "@serial-workbench/contracts";
import {
  builtinProtocolLearningAction,
  marketProtocolLearningAction,
  protocolLearningAction,
} from "../../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import { modbusSlavePackage } from "./session-templates";

export const modbusSlaveAction = `${modbusSlavePackage}.serve`;

export function supportsModbusSlave(catalog: readonly ActionSpec[]) {
  return supportsSessionAction(catalog, modbusSlaveAction);
}

export const frameCodecs = [
  { language: "Lua", packageId: "swb.market.lua-codec" },
  { language: "Python", packageId: "swb.market.python-codec" },
] as const;
export type FrameCodecSpec = (typeof frameCodecs)[number];

export function frameCodecsFor(catalog: readonly ActionSpec[]) {
  return frameCodecs.filter(({ packageId }) =>
    catalog.some(
      (spec) =>
        spec.actionId === packageId + ".convert" &&
        spec.targetKinds.includes("host"),
    ),
  );
}

export const framingAction = "swb.reference.framing.scan";

function supportsSessionAction(catalog: readonly ActionSpec[], id: string) {
  return catalog.some(
    (spec) => spec.actionId === id && spec.targetKinds.includes("session"),
  );
}

export function supportsFraming(catalog: readonly ActionSpec[]) {
  return supportsSessionAction(catalog, framingAction);
}

export function protocolLearningActionFor(catalog: readonly ActionSpec[]) {
  return [
    marketProtocolLearningAction,
    builtinProtocolLearningAction,
    protocolLearningAction,
  ].find((id) => supportsSessionAction(catalog, id));
}
