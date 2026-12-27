// 收起时也保留名称末尾的工位号或同名编号，分界不切开组合字符。
const characters = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});
export function needsCompactLabel(name: string) {
  return name.length > 12;
}
export function CompactLabel({ name }: { name: string }) {
  if (!needsCompactLabel(name)) return name;
  const split =
    characters.segment(name).containing(name.length - 10)?.index ?? name.length;
  return (
    <span className="flex min-w-0">
      <span className="truncate">{name.slice(0, split)}</span>
      {/* 尾段本身也放不下时从左侧省略，保留编号。bdi 维持名称自身的阅读方向。 */}
      <span className="max-w-full shrink-0 truncate text-left" dir="rtl">
        <bdi>{name.slice(split)}</bdi>
      </span>
    </span>
  );
}
