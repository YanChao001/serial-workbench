import type { HighlightToken } from "@/lib/code-highlight";

export function CodeTokens({ tokens }: { tokens: readonly HighlightToken[] }) {
  return tokens.map((token, index) =>
    token.kind === "plain" ? (
      token.text
    ) : (
      <span
        key={index}
        className={`code-token code-token--${token.kind}`}
        data-token={token.kind}
      >
        {token.text}
      </span>
    ),
  );
}
