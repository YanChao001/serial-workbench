import type { RawEvent } from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";
import { distinctLabels } from "@/lib/distinct-labels";

const qualifiers = ["hostId", "instanceEpoch", "sessionEpoch"] as const;
type Qualifier = (typeof qualifiers)[number];
type Source = Pick<RawEvent, "sessionId" | Qualifier>;

export function sourceIdentity(
  t: Translate,
  source: Source,
  show?: Set<Qualifier>,
) {
  const parts = [source.sessionId];
  if (!show || show.has("hostId")) parts.push(source.hostId);
  if (!show || show.has("instanceEpoch"))
    parts.push(
      t("workbench.fieldChart.sourceInstance", { value: source.instanceEpoch }),
    );
  if (!show || show.has("sessionEpoch"))
    parts.push(
      t("workbench.fieldChart.sourceEpoch", { value: source.sessionEpoch }),
    );
  return parts.join(" · ");
}

// 同名时只补充有差异的字段。选择值始终使用完整来源键。
export function replaySourceOptions(
  t: Translate,
  sources: ReadonlyMap<string, Source>,
) {
  const groups = new Map<
    string,
    { first: Source; different: Set<Qualifier> }
  >();
  for (const source of sources.values()) {
    const group = groups.get(source.sessionId);
    if (!group) {
      groups.set(source.sessionId, { first: source, different: new Set() });
      continue;
    }
    for (const key of qualifiers)
      if (group.first[key] !== source[key]) group.different.add(key);
  }
  return distinctLabels(
    Array.from(sources, ([value, source]) => ({
      value,
      label: sourceIdentity(t, source, groups.get(source.sessionId)!.different),
    })),
  );
}
