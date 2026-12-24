import { lazy, Suspense, useLayoutEffect, useRef, type RefObject } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { useCommands } from "@/providers/commands";
import { cn } from "@/lib/utils";
import { useI18n } from "@/providers/i18n";

const CommandActions = lazy(() => import("./command-actions"));
const ShortcutReference = lazy(() => import("./shortcut-reference"));

function focusSearch(dialog: HTMLDivElement) {
  (dialog.querySelector("input") ?? dialog).focus({ preventScroll: true });
}

function PaletteReady({
  content,
}: {
  content: RefObject<HTMLDivElement | null>;
}) {
  useLayoutEffect(() => {
    const dialog = content.current;
    if (dialog?.dataset.state !== "open") return;
    // 切换模式时原输入框可能已经卸载。用户移到关闭按钮后不再接管焦点。
    const { activeElement, body } = dialog.ownerDocument;
    if (activeElement === dialog || activeElement === body) focusSearch(dialog);
  }, [content]);
  return null;
}

export function CommandPalette() {
  const { t } = useI18n();
  // 由常驻弹窗传递命令，按需面板不再依赖完整的命令注册模块。
  const context = useCommands();
  const { paletteOpen, shortcutHelp, setPaletteOpen } = context;
  const content = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
      <DialogContent
        ref={content}
        returnFocusRef={context.paletteReturnFocus}
        onCloseAutoFocus={() => {
          // 普通关闭沿用对话框的原位置。定位命令可以指向当前滚动区之外。
          context.paletteReturnFocus?.current?.scrollIntoView({
            block: "nearest",
            inline: "nearest",
          });
        }}
        tabIndex={-1}
        className={cn(
          "translate-y-0 gap-0 p-0 sm:max-w-xl",
          shortcutHelp
            ? "top-(--help-top) flex max-h-[calc(100dvh-var(--help-top)-0.5rem)] flex-col [--help-top:clamp(0.5rem,25dvh-5rem,8rem)]"
            : "top-[min(16dvh,12rem)] overflow-hidden",
        )}
        onKeyDownCapture={guardControlActivation}
        closeLabel={t("common.close")}
        onEscapeKeyDown={(event) => {
          if (!isInitialShortcutPress(event)) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          if (context.paletteReturnFocus)
            context.paletteReturnFocus.current = null;
          if (!content.current) return;
          event.preventDefault();
          focusSearch(content.current);
        }}
      >
        <DialogHeader
          className={shortcutHelp ? "shrink-0 px-3 pt-3 pr-12" : "sr-only"}
        >
          <DialogTitle>
            {t(shortcutHelp ? "commands.shortcuts" : "commands.title")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              shortcutHelp ? "commands.shortcutSearch" : "commands.description",
            )}
          </DialogDescription>
        </DialogHeader>
        {paletteOpen && (
          <Suspense
            key={shortcutHelp ? "shortcuts" : "actions"}
            fallback={
              <p role="status" className="p-4 pr-12 text-muted-foreground">
                {t("common.loading")}
              </p>
            }
          >
            {shortcutHelp ? (
              <ShortcutReference context={context} />
            ) : (
              <CommandActions context={context} />
            )}
            <PaletteReady content={content} />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
}
