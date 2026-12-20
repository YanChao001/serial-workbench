import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, RotateCw } from "lucide-react";
import {
  ContractValidationError,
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
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function VirtualSerialPairsPanel({
  generation,
  platform,
  onChoose,
  beforeChoose,
}: {
  generation: U64;
  onChoose?: (pair: VirtualSerialPair, side: number) => boolean;
  beforeChoose?: () => Promise<boolean>;
  platform?: NodeRuntimePlatform;
}) {
  const { t } = useI18n();
  const [directory, setDirectory] = useState<
    { snapshot: VirtualSerialPairs } | { error: unknown }
  >();
  const snapshot =
    directory && "snapshot" in directory ? directory.snapshot : undefined;
  const [notice, setNotice] = useState<
    | "created"
    | "released"
    | "pending"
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

  function change(intent: LocalVirtualPairChange) {
    void action.run(async (signal) => {
      setNotice(undefined);
      const operation = await hostChangeVirtualSerialPair(generation, intent);
      signal.throwIfAborted();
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
        setNotice(intent.kind === "create" ? "created" : "released");
      } else if (isOperationActive(operation.state)) {
        setNotice("pending");
      } else {
        throw new HostRequestError({
          code: "INTERNAL",
          message: "The virtual serial pair operation did not complete",
          retryable: false,
        });
      }
      if (!(await load(signal))) returnFocus.current = "refresh";
    });
  }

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
                        disabled={!pair.active}
                        aria-disabled={action.busy || undefined}
                        onClick={() => reviewPair(pair, { side })}
                      >
                        {t("virtualPairs.choose")}
                      </Button>
                    )}
                    <WorkbenchIconButton
                      label={t("virtualPairs.copyEndpoint", { port })}
                      disabled={!pair.active}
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
                  disabled={!pair.active}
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
