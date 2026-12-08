import {
  lazy,
  memo,
  Suspense,
  useMemo,
  type ComponentProps,
  type ComponentType,
} from "react";
import { cn } from "@/lib/utils";
import type { CodeLanguage } from "@/lib/code-language";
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

type CodeBlockProps = Omit<
  ComponentProps<"pre">,
  "children" | "dangerouslySetInnerHTML"
> & {
  code: string;
  language: CodeLanguage;
};

/** 保留原始文本及其可选中性；新增语言时可扩展对应的词法分析器 */
export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  className,
  tabIndex = 0,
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
    <pre
      data-surface="reading"
      {...props}
      tabIndex={tabIndex}
      className={cn(
        "code-block overflow-auto rounded-lg p-4 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <code data-language={language}>
        {language === "typescript" ? (
          <Suspense fallback={code}>
            <TypeScriptCode code={code} />
          </Suspense>
        ) : (
          <CodeTokens tokens={tokens} />
        )}
      </code>
    </pre>
  );
});
