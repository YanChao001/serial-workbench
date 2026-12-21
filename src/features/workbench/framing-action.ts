import { useMemo, useState } from "react";
import manifest from "../../../packages/plugin-sdk/examples/reference-framing/manifest.json";
import { sameJsonValue } from "./workspace-model";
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

// 只复用 SDK 分帧模板的界面。目录负责授权，动作名后缀本身不能证明参数兼容。
export function framingActionsFor(catalog: readonly ActionSpec[]) {
  const template = manifest.contributes.parsers[0]!;
  return catalog
    .filter((spec) => {
      if (spec.actionId === framingAction)
        return spec.targetKinds.includes("session");
      return (
        spec.actionId.endsWith(".scan") &&
        spec.kind === template.kind &&
        spec.executionLocation === template.executionLocation &&
        sameJsonValue(spec.targetKinds, template.targetKinds) &&
        sameJsonValue(spec.permissions, template.permissions) &&
        sameJsonValue(spec.inputSchema, template.inputSchema) &&
        sameJsonValue(spec.outputSchema, template.outputSchema)
      );
    })
    .map(({ actionId }) => actionId);
}

export function useFramingScanner(
  catalog: readonly ActionSpec[],
  owner: string | undefined,
) {
  const ids = useMemo(() => framingActionsFor(catalog), [catalog]);
  const initial = ids.includes(framingAction) ? framingAction : "";
  const [choice, setChoice] = useState<{
    owner: string | undefined;
    id?: string;
  }>(() => ({ owner }));
  // 当前选择被撤下后必须重选，避免把下一次扫描静默转交给其他插件。
  if (choice.owner !== owner) setChoice({ owner });
  else if (choice.id && !ids.includes(choice.id)) setChoice({ owner, id: "" });
  return {
    ids,
    id: choice.id ?? initial,
    select: (next: string) => {
      if (ids.includes(next)) setChoice({ owner, id: next });
    },
  };
}

export function protocolLearningActionFor(catalog: readonly ActionSpec[]) {
  return [
    marketProtocolLearningAction,
    builtinProtocolLearningAction,
    protocolLearningAction,
  ].find((id) => supportsSessionAction(catalog, id));
}
