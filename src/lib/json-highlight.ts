import { highlightWithinBudget, type HighlightToken } from "./code-highlight";

type JsonToken = HighlightToken<
  "property" | "string" | "number" | "boolean" | "null" | "punctuation"
>;

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERAL = /(true|false|null)\b/y;

/** 仅对文本进行词法分析，不解析或插入诊断内容中的标记 */
export function tokenizeJson(code: string): JsonToken[] {
  return highlightWithinBudget(code, tokenizeJsonPrefix);
}

function tokenizeJsonPrefix(code: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  const add = (kind: JsonToken["kind"], text: string) => {
    const previous = tokens.at(-1);
    if (kind === "plain" && previous?.kind === "plain") previous.text += text;
    else tokens.push({ kind, text });
  };
  let index = 0;
  while (index < code.length) {
    const character = code[index]!;
    if (character === '"') {
      const start = index++;
      let closed = false;
      while (index < code.length) {
        if (code[index] === "\\") {
          index += Math.min(2, code.length - index);
          continue;
        }
        if (code[index++] === '"') {
          closed = true;
          break;
        }
      }
      let next = index;
      while (next < code.length && /\s/.test(code[next]!)) next++;
      add(
        closed ? (code[next] === ":" ? "property" : "string") : "plain",
        code.slice(start, index),
      );
    } else if ("{}[],:".includes(character)) {
      add("punctuation", character);
      index++;
    } else if (character === "-" || /\d/.test(character)) {
      NUMBER.lastIndex = index;
      const number = NUMBER.exec(code)?.[0];
      add(number ? "number" : "plain", number ?? character);
      index += number?.length ?? 1;
    } else {
      LITERAL.lastIndex = index;
      const literal = "tfn".includes(character)
        ? LITERAL.exec(code)?.[0]
        : undefined;
      if (literal) {
        add(literal === "null" ? "null" : "boolean", literal);
        index += literal.length;
      } else {
        add("plain", character);
        index++;
      }
    }
  }
  return tokens;
}
