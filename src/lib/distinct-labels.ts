/** 只消歧显示标签，已有用户名称作为数据保留。 */
export function distinctLabels<T>(
  entries: readonly { value: T; label: string }[],
) {
  const counts = new Map<string, number>();
  for (const item of entries)
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  const used = new Set(entries.map((item) => item.label));
  return entries.map((item) => {
    if (counts.get(item.label) === 1) return item;
    let label = item.label;
    for (let index = 1; used.has(label); index++)
      label = `${item.label} (${index})`;
    used.add(label);
    return { ...item, label };
  });
}
