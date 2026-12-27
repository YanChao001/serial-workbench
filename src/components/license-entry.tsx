import type { ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { guardActionEnter } from "@/commands/guard-action-enter";

export function LicenseEntry({
  name,
  version,
  status,
  children,
}: {
  name: string;
  version?: string;
  status: ReactNode;
  children: ReactNode;
}) {
  return (
    <details
      className="group min-w-0 rounded-none border-0"
      onToggle={({ currentTarget }) => {
        // 翻页后焦点常落在列表底边。展开时一并露出原文，保持摘要可操作。
        if (currentTarget.open && currentTarget.clientHeight)
          currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
      }}
    >
      <summary
        onKeyDown={guardActionEnter}
        className="flex list-none items-start gap-2 rounded-none px-2 py-2 text-xs wrap-anywhere hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className="size-4 shrink-0 group-open:rotate-90"
        />
        <span className="min-w-0 flex-1">
          <strong className="font-medium">{name}</strong>
          {version && (
            <>
              {" "}
              <span className="text-muted-foreground">{version}</span>
            </>
          )}
        </span>
        <span className="max-w-[45%] text-right text-muted-foreground">
          {status}
        </span>
      </summary>
      {children}
    </details>
  );
}
