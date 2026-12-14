import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { CodeLanguage } from "@/lib/code-language";

export type CodeFrameProps = Omit<
  ComponentProps<"pre">,
  "children" | "dangerouslySetInnerHTML"
> & { language: CodeLanguage };

export function CodeFrame({
  language,
  className,
  tabIndex = 0,
  children,
  ...props
}: CodeFrameProps & { children: ReactNode }) {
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
      <code data-language={language}>{children}</code>
    </pre>
  );
}
