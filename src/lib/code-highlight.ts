export type HighlightToken<Kind extends string = string> = {
  kind: Kind | "plain";
  text: string;
};

const maxHighlightLength = 100_000;

/** 语法分析只读取有界前缀，尾部继续作为可选择和复制的原文。 */
export function highlightWithinBudget<Kind extends string>(
  code: string,
  tokenize: (prefix: string) => HighlightToken<Kind>[],
): HighlightToken<Kind>[] {
  if (code.length <= maxHighlightLength) return tokenize(code);
  const splitsCharacter = /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(
    code.slice(maxHighlightLength - 1, maxHighlightLength + 1),
  );
  const end = splitsCharacter ? maxHighlightLength - 1 : maxHighlightLength;
  const tokens = tokenize(code.slice(0, end));
  const tail = code.slice(end);
  const last = tokens.at(-1);
  if (last?.kind === "plain") last.text += tail;
  else tokens.push({ kind: "plain", text: tail });
  return tokens;
}
