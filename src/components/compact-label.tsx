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
  const head = name.slice(0, split);
  const tail = name.slice(split);
  // 两个独立的省略框会折叠分界处的空白，保留词间距。
  const space = /\s$/.test(head) || /^\s/.test(tail);
  return (
    <span className={space ? "flex min-w-0 gap-1" : "flex min-w-0"}>
      <span className="truncate">{head}</span>
      {/* 尾段本身也放不下时从左侧省略，保留编号。bdi 维持名称自身的阅读方向。 */}
      <span className="max-w-full shrink-0 truncate text-left" dir="rtl">
        <bdi>{tail}</bdi>
      </span>
    </span>
  );
}
