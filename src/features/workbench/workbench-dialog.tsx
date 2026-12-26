import type { ComponentProps } from "react";
import type {
  Target,
  Operation,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import type { HostContextValue, HostState } from "@/providers/host-context";
import { isImeKey } from "@/commands/shortcuts";
import type { WorkbenchLabels } from "./labels";
import { CapturePanel } from "./capture-panel";
import type { MetricsReader } from "./metrics-panel";
import type { ReceiptReader } from "./transfer-receipts";

import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";
import { UnsavedWorkScope, useRequestLeave } from "@/providers/unsaved-work";
import {
  dismissWorkbenchPopup,
  WorkbenchDialogExit,
  WorkbenchBeforeLeave,
} from "./workbench-dialog-exit";
import { operationDeviceLabel } from "./device-names";

const OperationPanel = lazy(async () => ({
  default: (await import("./operation-panel")).OperationPanel,
}));

const MetricsPanel = lazy(async () => ({
  default: (await import("./metrics-panel")).MetricsPanel,
}));

function hasFocusBox(candidate: HTMLElement) {
  if (typeof candidate.checkVisibility === "function")
    return candidate.checkVisibility();
  for (
    let ancestor: HTMLElement | null = candidate;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (getComputedStyle(ancestor).display === "none") return false;
  }
  return true;
}

function focusToolContent(content: HTMLElement) {
  const preferred = content.querySelector<HTMLElement>(
    ".workbench-dialog-body [data-workbench-initial-focus]",
  );
  if (preferred && hasFocusBox(preferred)) {
    preferred.focus();
    if (preferred.ownerDocument.activeElement === preferred) return;
  }
  const candidates = content.querySelectorAll<HTMLElement>(
    ".workbench-dialog-body :is(button, input, select, textarea, a[href], [tabindex], [contenteditable])",
  );
  for (const candidate of candidates) {
    if (
      candidate.tabIndex < 0 ||
      candidate.matches(
        ":disabled, input[type=hidden], .workbench-icon-button",
      ) ||
      candidate.closest("[hidden], [inert], [data-workbench-related]") ||
      getComputedStyle(candidate).visibility !== "visible" ||
      !hasFocusBox(candidate)
    )
      continue;
    candidate.focus({ preventScroll: true });
    if (document.activeElement === candidate) {
      if (candidate instanceof HTMLInputElement) candidate.select();
      return;
    }
  }
  // 只读工具聚焦滚动区域；辅助图标仍留给主动 Tab，避免提示先消费 Esc。
  const body = content.querySelector<HTMLElement>(".workbench-dialog-body");
  (body ?? content).focus({ preventScroll: true });
}

function ToolLoading() {
  const { t } = useI18n();
  return <p role="status">{t("common.loading")}</p>;
}

function ToolReady({ content }: { content: RefObject<HTMLDivElement | null> }) {
  useLayoutEffect(() => {
    const dialog = content.current;
    // 加载时暂时聚焦正文。已移到关闭按钮或其他控件时，尊重用户的选择。
    if (
      dialog?.dataset.state === "open" &&
      (dialog.querySelector(".workbench-dialog-body") ===
        dialog.ownerDocument.activeElement ||
        dialog.ownerDocument.activeElement === dialog.ownerDocument.body)
    )
      focusToolContent(dialog);
  }, [content]);
  return null;
}

export type WorkbenchDialogSize =
  "compact" | "standard" | "workspace" | "large" | "comparison";

/** Tool dismissal uses the same registered work and negotiation as leaving the page. */
export function WorkbenchDialog({
  open,
  title,
  scopeKey,
  size = "standard",
  closeLabel,
  returnFocus,
  onRequestClose,
  children,
}: {
  open: boolean;
  title: string;
  scopeKey: string;
  size?: WorkbenchDialogSize;
  closeLabel: string;
  returnFocus: RefObject<HTMLElement | null>;
  onRequestClose: () => void;
  children: ReactNode | ((requestReplace: () => Promise<boolean>) => ReactNode);
}) {
  const id = useId();
  const retained = useRef({ title, scopeKey, size, children });
  if (open) retained.current = { title, scopeKey, size, children };
  const shown = retained.current;
  const scope = `${id}:${shown.scopeKey}`;
  const requestLeave = useRequestLeave();
  const [beforeLeave] = useState(() => new Set<() => void>());
  const content = useRef<HTMLDivElement | null>(null);
  const pending = useRef<AbortController | null>(null);
  const latest = useRef({ scope, open, onRequestClose });
  latest.current = { scope, open, onRequestClose };
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [scope, open],
  );
  async function negotiate() {
    if (pending.current) return false;
    for (const stop of beforeLeave) stop();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const allowed = await requestLeave(scope, controller.signal);
      return (
        allowed &&
        !controller.signal.aborted &&
        latest.current.scope === scope &&
        latest.current.open
      );
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  async function close() {
    if (!(await negotiate())) return false;
    latest.current.onRequestClose();
    return true;
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) void close();
      }}
    >
      <DialogContent
        ref={content}
        tabIndex={-1}
        className="workbench-dialog"
        data-workbench-size={shown.size}
        aria-describedby={undefined}
        closeLabel={closeLabel}
        onEscapeKeyDown={(event) => {
          // 嵌套弹窗已经接管按键时，外层的捕获监听可能还在。
          const owner =
            event.target instanceof Element
              ? event.target.closest('[role="dialog"],[role="alertdialog"]')
              : null;
          if (owner && owner !== content.current) {
            event.preventDefault();
            return;
          }
          const focused = content.current?.ownerDocument.activeElement;
          if (
            focused &&
            content.current?.contains(focused) &&
            (event.repeat ||
              isImeKey(event) ||
              !focused.dispatchEvent(
                new Event(dismissWorkbenchPopup, { cancelable: true }),
              ))
          )
            event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          if (!content.current) return;
          event.preventDefault();
          focusToolContent(content.current);
        }}
        returnFocusRef={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>{shown.title}</DialogTitle>
        </DialogHeader>
        <div className="workbench-dialog-body" tabIndex={0}>
          <UnsavedWorkScope scope={scope}>
            <WorkbenchBeforeLeave.Provider value={beforeLeave}>
              <WorkbenchDialogExit.Provider value={close}>
                <Suspense fallback={<ToolLoading />}>
                  <ToolReady key={shown.title} content={content} />
                  {typeof shown.children === "function"
                    ? shown.children(negotiate)
                    : shown.children}
                </Suspense>
              </WorkbenchDialogExit.Provider>
            </WorkbenchBeforeLeave.Provider>
          </UnsavedWorkScope>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function WorkbenchPanels({
  kind,
  state,
  labels,
  disabled,
  capture,
  readMetrics,
  readSessionMetrics,
  metricsTarget,
  metricsSession,
  frameInspector,
  observationKey,
  readFileReceipts,
  readTransferProgress,
  watchActions,
  onCancelOperation,
}: {
  kind: string | null;
  state: HostState;
  labels: WorkbenchLabels;
  disabled: boolean;
  capture: Omit<
    ComponentProps<typeof CapturePanel>,
    "operations" | "summaries" | "labels" | "disabled"
  >;
  readMetrics?: MetricsReader;
  readSessionMetrics?: HostContextValue["sessionMetrics"];
  metricsTarget?: Target;
  metricsSession?: SessionSnapshot;
  frameInspector?: ReactNode;
  observationKey?: string;
  readFileReceipts?: ReceiptReader;
  readTransferProgress?: HostContextValue["readTransferProgress"];
  watchActions?: HostContextValue["watchActions"];
  onCancelOperation?: (
    operation: Operation,
    signal?: AbortSignal,
  ) => Promise<unknown>;
}) {
  if (kind === "capture")
    return (
      <CapturePanel
        {...capture}
        operations={state.operations}
        summaries={state.operationSummaries}
        labels={labels}
        disabled={disabled}
      />
    );
  if (kind === "tasks")
    return (
      <OperationPanel
        sessions={state.sessions}
        devices={state.devices}
        operations={state.operations}
        labels={labels}
        readFileReceipts={readFileReceipts}
        readTransferProgress={readTransferProgress}
        watchActions={watchActions}
        onCancelOperation={onCancelOperation}
        disabled={disabled}
      />
    );
  if (kind === "metrics" && readMetrics && state.status === "ready")
    return (
      <MetricsPanel
        read={readMetrics}
        readSession={readSessionMetrics}
        target={metricsTarget}
        device={
          metricsTarget
            ? operationDeviceLabel(state.devices, state.sessions)(metricsTarget)
            : undefined
        }
        session={metricsSession}
        frameInspector={frameInspector}
        contextKey={observationKey}
        labels={labels}
      />
    );
  return null;
}
