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

export const frameCodecPackage = "swb.market.lua-codec";
export const frameCodecAction = frameCodecPackage + ".convert";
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
