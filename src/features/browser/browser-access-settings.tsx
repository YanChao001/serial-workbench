import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  BrowserAccessMode,
  BrowserAccessState,
} from "@serial-workbench/contracts";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { SettingRow } from "@/components/setting-row";
import { ExternalLink } from "@/components/external-link";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { copyText } from "@/lib/clipboard";
import { useOpenExternal } from "@/hooks/use-external-links";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { hostBrowserAccess, type LocalBrowserAccess } from "@/lib/tauri";
import { HostContext } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";

// 与 Host browser.rs 的 300 秒一致。从发起配对起保守计时，休眠或回拨时不延长展示。
function pairingTimeLeft() {
  const start = performance.now();
  const wall = Date.now();
  return () => 300_000 - Math.max(performance.now() - start, Date.now() - wall);
}

type DisplayAccess = BrowserAccessState & {
  timeLeft?: () => number;
  expired?: boolean;
};

function withoutCode(access: BrowserAccessState): BrowserAccessState {
  return access.kind === "pairing"
    ? {
        kind: "enabled",
        revision: access.revision,
        mode: access.mode,
        url: access.entry.url,
      }
    : access;
}

export function BrowserAccessSettings() {
  const generation = useContext(HostContext)?.connection?.generation;
  return <BrowserAccessRow key={generation} generation={generation} />;
}

function BrowserAccessRow({ generation }: { generation: string | undefined }) {
  const { t } = useI18n();
  const id = useId();
  const openExternal = useOpenExternal();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<BrowserAccessMode>("readOnly");
  const [access, setAccess] = useState<DisplayAccess>();
  const [pending, setPending] = useState<LocalBrowserAccess["kind"]>();
  const [retryRevoke, setRetryRevoke] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [copyState, setCopyState] = useState<"ready" | "copying" | "copied">(
    "ready",
  );
  const copying = copyState === "copying";
  const copyStatus = copying
    ? t("workbench.copyWorking")
    : copyState === "copied"
      ? t("browserAccess.copied")
      : null;
  const running = useRef(false);
  const mounted = useRef(false);
  const visit = useRef<symbol | undefined>(undefined);
  const accessRequest = useRef(0);
  const afterAction = useRef<"code" | "mode" | "refresh" | undefined>(
    undefined,
  );
  const focusBeforeRefresh = useRef<Element | null>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const modeField = useRef<HTMLButtonElement>(null);

  const resetVisit = useCallback((next: boolean) => {
    visit.current = next ? Symbol() : undefined;
    accessRequest.current++;
    afterAction.current = undefined;
    focusBeforeRefresh.current = null;
    setOpen(next);
    setCopyState("ready");
    setError(null);
    setAccess((previous) =>
      !next && previous ? withoutCode(previous) : undefined,
    );
  }, []);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // 缓存页隐藏等同于关闭弹窗。退回时重新确认当前访问，不沿用旧码或复制回执。
      if (visit.current) resetVisit(false);
    };
  }, [resetVisit]);

  useLayoutEffect(() => {
    const previous = focusBeforeRefresh.current;
    focusBeforeRefresh.current = null;
    if (!open || pending) return;
    // 跨窗口更新可能移除正在操作的控件。保留仍然有效的焦点，包括关闭按钮。
    if (
      previous &&
      !previous.isConnected &&
      document.activeElement === document.body
    ) {
      (access ? modeField : refreshButton).current?.focus();
    }
    if (!afterAction.current) return;
    const target = { code: codeField, mode: modeField, refresh: refreshButton }[
      afterAction.current
    ];
    afterAction.current = undefined;
    target.current?.focus();
  }, [access, open, pending]);

  function modeLabel(mode: BrowserAccessMode) {
    return t(
      mode === "readOnly" ? "browserAccess.readOnly" : "browserAccess.operate",
    );
  }

  const recordAccess = useCallback(
    (next: BrowserAccessState, timeLeft?: () => number) => {
      const show = next.kind === "pairing" && timeLeft !== undefined;
      const expired = show && timeLeft() <= 0;
      const display =
        show && !expired
          ? { ...next, timeLeft }
          : { ...withoutCode(next), expired };
      setAccess(display);
      setMode(next.kind === "disabled" ? "readOnly" : next.mode);
      return display.kind;
    },
    [],
  );

  // 配对码只属于生成它的监听。相同权限、地址甚至客户端 ID 都可能被新监听复用。
  const checkCurrent = useCallback(async () => {
    if (!generation || !access || running.current || !visit.current)
      return false;
    // 即使状态查询尚未返回也要先撤下旧码，并使在途复制的回执失效。
    function retireIfExpired() {
      if (!access?.timeLeft || access.timeLeft() > 0) return false;
      focusBeforeRefresh.current = document.activeElement;
      accessRequest.current++;
      setAccess({ ...withoutCode(access), expired: true });
      setCopyState("ready");
      setError(null);
      return true;
    }
    const expired = retireIfExpired();
    const request = accessRequest.current;
    try {
      const actual = await hostBrowserAccess(generation, { kind: "status" });
      if (!mounted.current || request !== accessRequest.current) return false;
      if (actual.revision === access.revision)
        return !expired && !retireIfExpired();
      recordAccess(actual);
      setRetryRevoke(false);
      setError({ code: "BROWSER_ACCESS_CHANGED" });
    } catch (reason) {
      if (!mounted.current || request !== accessRequest.current) return false;
      setAccess(undefined);
      setError(reason);
    }
    focusBeforeRefresh.current = document.activeElement;
    accessRequest.current++;
    setCopyState("ready");
    return false;
  }, [access, generation, recordAccess]);

  useEffect(() => {
    if (!open || !access) return;
    const refresh = () => {
      void checkCurrent();
    };
    let timer: number | undefined;
    function scheduleExpiry() {
      if (!access?.timeLeft) return;
      const left = access.timeLeft();
      if (left <= 0) refresh();
      else timer = window.setTimeout(scheduleExpiry, Math.ceil(left));
    }
    scheduleExpiry();
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [open, access, checkCurrent]);

  async function apply(intent: LocalBrowserAccess, origin?: HTMLButtonElement) {
    if (!generation || running.current) return;
    const timeLeft = intent.kind === "pair" ? pairingTimeLeft() : undefined;
    const owner = visit.current;
    running.current = true;
    accessRequest.current++;
    setPending(intent.kind);
    if (intent.kind === "revoke") setAccess(undefined);
    setError(null);
    setCopyState("ready");
    let refreshForNewVisit = false;
    try {
      const next = await hostBrowserAccess(generation, intent);
      if (!mounted.current) return;
      if (next.kind === "pairing" && visit.current) {
        const current = await hostBrowserAccess(generation, { kind: "status" });
        if (!mounted.current) return;
        if (current.revision !== next.revision) {
          recordAccess(current);
          setRetryRevoke(false);
          setError({ code: "BROWSER_ACCESS_CHANGED" });
          return;
        }
      }
      if (intent.kind !== "status") setRetryRevoke(false);
      const sameVisit = visit.current === owner;
      const kind = recordAccess(next, sameVisit ? timeLeft : undefined);
      if (sameVisit && origin && document.activeElement === origin)
        afterAction.current = kind === "pairing" ? "code" : "mode";
    } catch (reason) {
      if (!mounted.current) return;
      const conflict = nativeErrorCode(reason) === "BROWSER_ACCESS_CHANGED";
      if (conflict) setRetryRevoke(false);
      else if (intent.kind === "revoke") setRetryRevoke(true);
      const actual =
        intent.kind === "status"
          ? undefined
          : await hostBrowserAccess(generation, { kind: "status" }).catch(
              () => undefined,
            );
      if (!mounted.current) return;
      if (actual) recordAccess(actual);
      else {
        // 回执和复查都丢失时，不能继续展示旧的授权状态或配对入口。
        setAccess(undefined);
        refreshForNewVisit = Boolean(visit.current && visit.current !== owner);
      }
      if (visit.current === owner) {
        setError(reason);
        if (conflict && actual) afterAction.current = "mode";
        if (
          !actual &&
          intent.kind === "pair" &&
          origin === document.activeElement
        )
          afterAction.current = "refresh";
      }
    } finally {
      running.current = false;
      if (mounted.current) {
        setPending(undefined);
        if (refreshForNewVisit) void apply({ kind: "status" });
      }
    }
  }

  function changeOpen(next: boolean) {
    resetVisit(next);
    if (next && !running.current) void apply({ kind: "status" });
  }

  async function copyCode(code: string) {
    if (running.current || copying) return;
    const request = ++accessRequest.current;
    setCopyState("copying");
    setError(null);
    try {
      if (!(await checkCurrent())) return;
      await copyText(code);
      if (mounted.current && accessRequest.current === request)
        setCopyState("copied");
    } catch (reason) {
      if (mounted.current && accessRequest.current === request) {
        setCopyState("ready");
        setError(reason);
      }
    }
  }

  function openEntry(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!entry || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    void checkCurrent().then((valid) => {
      if (valid) openExternal(entry.url);
    });
  }

  function statusText() {
    if (pending === "revoke") return t("browserAccess.revoking");
    if (pending === "status") return t("browserAccess.loading");
    if (!access) return t("browserAccess.unknown");
    if (access.kind === "disabled") return t("browserAccess.disabled");
    return t("browserAccess.activeMode", { mode: modeLabel(access.mode) });
  }

  const enabled = access && access.kind !== "disabled";
  const canRevoke = enabled || retryRevoke || (!access && pending !== "status");
  const entry = access?.kind === "pairing" ? access.entry : undefined;
  return (
    <SettingRow
      id="settings-browser-access"
      icon={SETTINGS_ICONS.browserAccess}
      label={t("browserAccess.title")}
    >
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger asChild>
          <Button
            variant="outline"
            disabled={!generation}
            aria-label={t("browserAccess.manage")}
          >
            {t("browserAccess.configure")}
          </Button>
        </DialogTrigger>
        <DialogContent className="@container grid-rows-[auto_minmax(0,1fr)_auto] gap-2 overflow-y-hidden sm:max-w-lg">
          <DialogHeader className="text-left">
            <DialogTitle>{t("browserAccess.title")}</DialogTitle>
            <DialogDescription
              className={enabled || error != null ? "sr-only" : undefined}
            >
              {t("browserAccess.description")}
            </DialogDescription>
            <p role="status" className="text-sm wrap-anywhere">
              {statusText()}
            </p>
          </DialogHeader>
          <section
            aria-label={t("browserAccess.details")}
            className="grid min-h-0 content-start gap-1.5 overflow-y-auto p-0.5"
            tabIndex={0}
          >
            {error != null && (
              <p
                role="alert"
                className="text-sm text-destructive wrap-anywhere"
              >
                {nativeErrorText(error, t)}
              </p>
            )}
            {access &&
              (entry ? (
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor={id + "-code"}>
                    {t("browserPairing.code")}
                  </Label>
                  <div className="grid min-w-0 gap-2 @min-[27rem]:grid-cols-[minmax(0,1fr)_auto]">
                    <Input
                      id={id + "-code"}
                      ref={codeField}
                      value={entry.pairingCode}
                      className="min-w-0 font-mono text-xs"
                      readOnly
                    />
                    <Button
                      variant="outline"
                      className="min-w-24 justify-self-end aria-busy:cursor-wait"
                      aria-label={t("browserAccess.copy")}
                      disabled={Boolean(pending)}
                      aria-busy={copying}
                      aria-disabled={copying || Boolean(pending)}
                      onKeyDownCapture={guardControlActivation}
                      onClick={() => void copyCode(entry.pairingCode)}
                    >
                      {copyStatus ?? t("browserAccess.copy")}
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t("browserAccess.paste")}
                  </p>
                  <p role="status" className="sr-only">
                    {copyStatus}
                  </p>
                </div>
              ) : (
                <div className="grid gap-1.5">
                  {access.expired && (
                    <p role="status" className="text-sm wrap-anywhere">
                      {t("browserAccess.expired")}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Label htmlFor={id + "-mode"}>
                      {t("browserAccess.mode")}
                    </Label>
                    <Select
                      value={mode}
                      onValueChange={(value) => {
                        if (value === "readOnly" || value === "operate")
                          setMode(value);
                      }}
                      disabled={Boolean(pending)}
                    >
                      <SelectTrigger
                        id={id + "-mode"}
                        ref={modeField}
                        className="min-w-0 flex-1 basis-40"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="readOnly">
                          {modeLabel("readOnly")}
                        </SelectItem>
                        <SelectItem value="operate">
                          {modeLabel("operate")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t(
                      mode === "readOnly"
                        ? "browserAccess.readOnlyDescription"
                        : "browserAccess.operateDescription",
                    )}
                  </p>
                  {enabled && (
                    <p className="text-sm text-muted-foreground">
                      {t("browserAccess.replace")}
                    </p>
                  )}
                </div>
              ))}
          </section>
          <div
            className="grid min-w-0 gap-2 border-t pt-3 @min-[20rem]:flex @min-[20rem]:flex-wrap @min-[20rem]:justify-end"
            onKeyDown={guardActionEnter}
          >
            {canRevoke && (
              <Button
                variant="outline"
                aria-disabled={Boolean(pending)}
                className="aria-disabled:opacity-50"
                onClick={(event) =>
                  void apply(
                    {
                      kind: "revoke",
                      expectedRevision: access?.revision ?? null,
                    },
                    event.currentTarget,
                  )
                }
              >
                {t(
                  pending === "revoke"
                    ? "browserAccess.revoking"
                    : "browserAccess.revoke",
                )}
              </Button>
            )}
            {entry ? (
              <ExternalLink
                href={entry.url}
                onClick={openEntry}
                onAuxClick={openEntry}
                className={buttonVariants()}
              >
                {t("browserAccess.open")}
              </ExternalLink>
            ) : access ? (
              <Button
                aria-disabled={Boolean(pending)}
                className="aria-disabled:opacity-50"
                onClick={(event) =>
                  void apply(
                    { kind: "pair", mode, expectedRevision: access.revision },
                    event.currentTarget,
                  )
                }
              >
                {t(
                  pending === "pair"
                    ? "browserAccess.pairing"
                    : enabled
                      ? "browserAccess.pairAgain"
                      : "browserAccess.pair",
                )}
              </Button>
            ) : (
              <Button
                ref={refreshButton}
                aria-disabled={Boolean(pending)}
                className="aria-disabled:opacity-50"
                onClick={(event) =>
                  void apply({ kind: "status" }, event.currentTarget)
                }
              >
                {t("browserAccess.refresh")}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </SettingRow>
  );
}
