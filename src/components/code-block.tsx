import { lazy, memo, Suspense, useMemo, type ComponentType } from "react";
import { CodeFrame, type CodeFrameProps } from "./code-frame";
import { reportClientError } from "@/lib/report-error";
import { tokenizeRust } from "@/lib/rust-highlight";
import { tokenizeJson } from "@/lib/json-highlight";
import { CodeTokens } from "./code-tokens";

function PlainCode({ code }: { code: string }) {
  return code;
}

const TypeScriptCode = lazy<ComponentType<{ code: string }>>(() =>
  import("./typescript-code")
    .then((module) => ({ default: module.TypeScriptCode }))
    .catch((error: unknown) => {
      reportClientError(error);
      return { default: PlainCode };
    }),
);

type CodeBlockProps = CodeFrameProps & { code: string };

/** 保留原始文本及其可选中性；新增语言时可扩展对应的词法分析器 */
export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  ...props
}: CodeBlockProps) {
  const tokens = useMemo(
    () =>
      language === "json"
        ? tokenizeJson(code)
        : language === "rust"
          ? tokenizeRust(code)
          : [{ kind: "plain" as const, text: code }],
    [code, language],
  );
  return (
    <CodeFrame language={language} {...props}>
      {language === "typescript" ? (
        <Suspense fallback={code}>
          <TypeScriptCode code={code} />
        </Suspense>
      ) : (
        <CodeTokens tokens={tokens} />
      )}
    </CodeFrame>
  );
});
