import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, RotateCw } from "lucide-react";
import {
  ContractValidationError,
  type Operation,
  type U64,
  type VirtualSerialPair,
  type VirtualSerialPairs,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import type { NodeRuntimePlatform } from "@/lib/generated/bindings";
import { isOperationActive } from "@/lib/operation-state";
import {
  hostChangeVirtualSerialPair,
  hostListVirtualSerialPairs,
  writeSystemClipboard,
  type LocalVirtualPairChange,
} from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";
import { WorkbenchIconButton } from "./workbench-icon-button";

type Refresh = HostContextValue["refreshOperation"];
type PairChange = {
  generation: U64;
  intent: LocalVirtualPairChange;
  receipt: Promise<Operation>;
};

// 控制器随 Host 附着更换，关闭工具不会撤销已交给 Host 的操作。
const changes = new WeakMap<Refresh, PairChange>();

export function VirtualSerialPairsPanel({
  generation,
  refreshOperation,
  refreshDevices,
  platform,
  onChoose,
  beforeChoose,
}: {
  generation: U64;
  refreshOperation: Refresh;
  refreshDevices: () => Promise<void>;
  onChoose?: (pair: VirtualSerialPair, side: number) => boolean;
  beforeChoose?: () => Promise<boolean>;
  platform?: NodeRuntimePlatform;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState(() => {
    const previous = changes.get(refreshOperation);
    return previous?.generation === generation ? previous : undefined;
  });
  const [directory, setDirectory] = useState<
    { snapshot: VirtualSerialPairs } | { error: unknown }
  >();
  const snapshot =
    directory && "snapshot" in directory ? directory.snapshot : undefined;
  const [notice, setNotice] = useState<
    | "created"
    | "released"
    | "copied"
    | "changed"
    | "unavailableEndpoint"
    | { port: string }
  >();
  const createButton = useRef<HTMLButtonElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<"create" | "refresh" | null>(null);
  const action = useToolAction((error) =>
    nativeErrorCode(error) === "DEVICE_BUSY"
      ? t("virtualPairs.portBusy")
      : nativeErrorText(error, t),
  );
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const next = await hostListVirtualSerialPairs(generation);
        if (signal.aborted) return false;
        setDirectory({ snapshot: next });
        return next;
      } catch (error) {
        // 操作回执仍然有效，但旧路径可能已释放或被其他端口复用。
        if (!signal.aborted) setDirectory({ error });
        return false;
      }
    },
    [generation],
  );
  useEffect(() => {
    const read = new AbortController();
    void load(read.signal);
    return () => read.abort();
  }, [load]);
  useEffect(() => {
    if (action.busy || !returnFocus.current) return;
    const button =
      returnFocus.current === "create"
        ? createButton.current
        : refreshButton.current;
    returnFocus.current = null;
    (button ?? refreshButton.current)?.focus();
  }, [action.busy, directory]);

  function reviewPair(
    pair: VirtualSerialPair,
    intent: { copy?: string } | { side: number },
  ) {
    void action.run(async (signal) => {
      setNotice(undefined);
      if ("side" in intent && beforeChoose && !(await beforeChoose())) return;
      signal.throwIfAborted();
      const latest = await load(signal);
      if (signal.aborted) return;
      if (!latest) {
        returnFocus.current = "refresh";
        return;
      }
      // 其他窗口可能已释放这对 PTY，甚至已用同名路径创建了另一对。
      const current = latest.pairs.find((item) => item.pairId === pair.pairId);
      if (
        !current?.active ||
        current.endpoints[0] !== pair.endpoints[0] ||
        current.endpoints[1] !== pair.endpoints[1]
      ) {
        returnFocus.current = "refresh";
        setNotice("changed");
        return;
      }
      if ("side" in intent) {
        if (!onChoose?.(current, intent.side)) {
          setNotice("unavailableEndpoint");
        }
        return;
      }
      const port = intent.copy;
      await writeSystemClipboard(port ?? current.endpoints.join("\n"));
      signal.throwIfAborted();
      setNotice(port === undefined ? "copied" : { port });
    });
  }

  async function readChange(
    change: PairChange,
    signal: AbortSignal,
    refresh: boolean,
  ) {
    const { intent } = change;
    let operation: Operation;
    try {
      operation = await change.receipt;
    } catch (error) {
      if (!signal.aborted) {
        changes.delete(refreshOperation);
        setPending(undefined);
      }
      throw error;
    }
    signal.throwIfAborted();
    if (refresh && isOperationActive(operation.state)) {
      // 查询失败仍保留原回执，下一次刷新只重读同一个操作。
      operation = await refreshOperation(operation, signal);
      signal.throwIfAborted();
    }
    if (isOperationActive(operation.state)) {
      const updated = { ...change, receipt: Promise.resolve(operation) };
      changes.set(refreshOperation, updated);
      setPending(updated);
      returnFocus.current = "refresh";
      return;
    }
    changes.delete(refreshOperation);
    setPending(undefined);
    if (operation.error) throw new HostRequestError(operation.error);
    if (operation.state === "succeeded") {
      const result = operation.result;
      if (
        result?.kind !== "virtual_serial_pair" ||
        result.value.active !== (intent.kind === "create") ||
        (intent.kind === "release" && result.value.pairId !== intent.pairId)
      ) {
        throw new ContractValidationError();
      }
      if (intent.kind === "release") returnFocus.current = "create";
    } else {
      throw new HostRequestError({
        code: "INTERNAL",
        message: "The virtual serial pair operation did not complete",
        retryable: false,
      });
    }
    // Host 已完成操作时，设备目录可能还没更新。枚举错误由 Host 展示，
    // 不覆盖已确认的操作结果，也不保留已释放的路径。
    const [updated] = await Promise.all([
      load(signal),
      refreshDevices().catch(() => undefined),
    ]);
    signal.throwIfAborted();
    if (!updated) returnFocus.current = "refresh";
    setNotice(intent.kind === "create" ? "created" : "released");
  }

  function change(intent: LocalVirtualPairChange) {
    if (pending) return;
    void action.run(async (signal) => {
      setNotice(undefined);
      const item = {
        generation,
        intent,
        receipt: hostChangeVirtualSerialPair(generation, intent),
      };
      changes.set(refreshOperation, item);
      await readChange(item, signal, false);
    });
  }

  const releasing =
    pending?.intent.kind === "release" ? pending.intent.pairId : undefined;
  const loading = !directory;
  const problem =
    action.error ??
    (directory && "error" in directory
      ? t("virtualPairs.readFailed", {
          reason: nativeErrorText(directory.error, t),
        })
      : undefined);
  return (
    <section
      aria-label={t("virtualPairs.title")}
      aria-busy={loading || action.busy}
      onKeyDown={(event) => {
        // 刷新或释放后可能聚焦创建，不能把同一次长按当成新的操作。
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      }}
      className="grid min-w-0 gap-2"
    >
      <div className="workbench-toolbar flex-wrap">
        {snapshot?.canCreatePty && (
          <Button
            ref={createButton}
            disabled={!!pending}
            size="sm"
            aria-disabled={action.busy || undefined}
            onClick={() => change({ kind: "create" })}
          >
            {t("virtualPairs.create")}
          </Button>
        )}
        <WorkbenchIconButton
          ref={refreshButton}
          disabled={loading}
          aria-disabled={action.busy || undefined}
          label={t("virtualPairs.refresh")}
          onClick={() =>
            void action.run(async (signal) => {
              if (pending) {
                setNotice(undefined);
                return readChange(pending, signal, true);
              }
              const updated = await load(signal);
              returnFocus.current =
                updated && notice === "released" ? "create" : "refresh";
              if (updated) setNotice(undefined);
            })
          }
        >
          <RotateCw aria-hidden="true" />
        </WorkbenchIconButton>
      </div>
      {loading && <p role="status">{t("common.loading")}</p>}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      {pending && (
        <p role="status" className="text-muted-foreground">
          {t("virtualPairs.pending")}
        </p>
      )}
      {notice && (
        <p role="status" className="text-muted-foreground">
          {typeof notice === "string"
            ? t(`virtualPairs.${notice}`)
            : t("virtualPairs.endpointCopied", { port: notice.port })}
        </p>
      )}
      {snapshot && !snapshot.canCreatePty && (
        <p className="text-muted-foreground">
          {t(
            platform === "win32"
              ? "virtualPairs.windowsHelp"
              : "virtualPairs.unavailable",
          )}
        </p>
      )}
      {snapshot?.canCreatePty && snapshot.pairs.length === 0 && (
        <p className="text-muted-foreground">{t("virtualPairs.empty")}</p>
      )}
      {!!snapshot?.pairs.length && (
        <ul className="grid min-w-0 gap-2">
          {snapshot.pairs.map((pair) => (
            <li
              key={pair.pairId}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1.5"
            >
              <div className="grid min-w-0 gap-1">
                {pair.endpoints.map((port, side) => (
                  <div
                    key={port}
                    className="flex min-w-0 items-center justify-between gap-2"
                  >
                    <code className="min-w-0 flex-1 select-text wrap-anywhere">
                      {port}
                    </code>
                    {onChoose && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={t("virtualPairs.chooseEndpoint", { port })}
                        disabled={!pair.active || releasing === pair.pairId}
                        aria-disabled={action.busy || undefined}
                        onClick={() => reviewPair(pair, { side })}
                      >
                        {t("virtualPairs.choose")}
                      </Button>
                    )}
                    <WorkbenchIconButton
                      label={t("virtualPairs.copyEndpoint", { port })}
                      disabled={!pair.active || releasing === pair.pairId}
                      aria-disabled={action.busy || undefined}
                      onClick={() => reviewPair(pair, { copy: port })}
                    >
                      <Copy aria-hidden="true" />
                    </WorkbenchIconButton>
                  </div>
                ))}
                {!pair.active && (
                  <span className="text-muted-foreground">
                    {t("virtualPairs.stopped")}
                  </span>
                )}
              </div>
              <div className="workbench-toolbar">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!pair.active || releasing === pair.pairId}
                  aria-disabled={action.busy || undefined}
                  aria-label={t("virtualPairs.copy", {
                    port: pair.endpoints[0],
                  })}
                  onClick={() => reviewPair(pair, {})}
                >
                  {t("virtualPairs.copyBoth")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!pending}
                  aria-label={t("virtualPairs.releaseNamed", {
                    port: pair.endpoints[0],
                  })}
                  aria-disabled={action.busy || undefined}
                  onClick={() =>
                    change({ kind: "release", pairId: pair.pairId })
                  }
                >
                  {t("virtualPairs.release")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
