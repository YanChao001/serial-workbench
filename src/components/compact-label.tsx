// 收起时也保留名称末尾的工位号或同名编号，分界不切开组合字符。
const characters = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});
export function CompactLabel({ name }: { name: string }) {
  if (name.length <= 12) return name;
  const split =
    characters.segment(name).containing(name.length - 10)?.index ?? name.length;
  return (
    <span className="flex min-w-0">
      <span className="truncate">{name.slice(0, split)}</span>
      <span className="truncate shrink-0">{name.slice(split)}</span>
    </span>
  );
}
