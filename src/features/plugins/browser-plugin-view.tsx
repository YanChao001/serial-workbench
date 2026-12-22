import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { XIcon } from "lucide-react";
import { watchDisplayScale } from "@/lib/display-scale";
import type { NodeViewPresentation } from "@/lib/generated/bindings";
import type { HostConnection } from "@/lib/host-client";
import { LanguageSwitch } from "@/components/language-switch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { getLocale } from "@/i18n/registry";
import { useI18n } from "@/providers/i18n";
import {
  prepareBrowserView,
  type BrowserViewRequest,
} from "./browser-view-assets";
import { readBrowserViewDerived } from "./browser-view-derived";
import { readBrowserViewRaw } from "./browser-view-raw";
import { SurfaceState } from "@/components/native-page";
import { PluginError } from "./plugin-error";

export type BrowserViewOpen = BrowserViewRequest &
  Pick<NodeViewPresentation, "titles" | "dark"> & {
    opener?: HTMLElement;
    forgetFeed?: () => void;
  };

// 仅随包图表 0.1.3 需要父页触发 ResizeObserver。新版自行处理像素比变化。
function watchChartScale(frame: HTMLIFrameElement, signal: AbortSignal) {
  let scale = devicePixelRatio;
  let layoutFrame = 0;
  function restoreWidth() {
    cancelAnimationFrame(layoutFrame);
    frame.style.maxWidth = "";
  }
  function check() {
    if (scale === devicePixelRatio) return;
    restoreWidth();
    layoutFrame = requestAnimationFrame(() => {
      if (frame.clientWidth < 2) return;
      scale = devicePixelRatio;
      frame.style.maxWidth = `${frame.clientWidth - 1}px`;
      layoutFrame = requestAnimationFrame(restoreWidth);
    });
  }
  const stopWatching = watchDisplayScale(check);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) restoreWidth();
      else check();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      stopWatching();
      restoreWidth();
    },
    { once: true },
  );
}

export function BrowserPluginView({
  connection,
  view,
  onClose,
}: {
  connection: HostConnection;
  view: BrowserViewOpen;
  onClose: () => void;
}) {
  const { language, t } = useI18n();
  const closeView = useEffectEvent(onClose);
  const locale = getLocale(language).documentLang;
  const title = view.titles[language];
  const currentPresentation = useEffectEvent(() => ({ locale, title }));
  const localePort = useRef<MessagePort | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const frame = container?.querySelector("iframe");
    if (frame) frame.title = title;
    localePort.current?.postMessage({ kind: "viewLocale", locale });
  }, [container, locale, title]);

  useEffect(() => {
    const browser = connection.browser;
    if (!container || !browser) return;
    const owner = new AbortController();
    const signal = AbortSignal.any([owner.signal, browser.closed]);
    // 主动停止只结束读取，保留的表格仍受授权、导航和主连接约束。
    const reader = new AbortController();
    const readingSignal = AbortSignal.any([signal, reader.signal]);
    let port: MessagePort | undefined;
    let snapshotSent = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (reason: unknown) => {
      if (signal.aborted) return;
      if (
        reason instanceof HostRequestError &&
        (reason.code === "NOT_FOUND" ||
          reason.code === "CATALOG_CHANGED" ||
          reason.code === "UNSUPPORTED_CAPABILITY")
      )
        view.forgetFeed?.();
      setError(reason);
      owner.abort();
    };

    const failReading = (reason: unknown) => {
      if (!readingSignal.aborted) fail(reason);
    };
    void (async () => {
      const viewConnection = await browser.openViewConnection(readingSignal);
      signal.throwIfAborted();
      const viewClosed = viewConnection.browser?.closed;
      if (!viewClosed)
        throw new ContractValidationError("Plugin view connection changed");
      viewClosed.throwIfAborted();
      viewClosed.addEventListener(
        "abort",
        () => failReading(viewClosed.reason),
        {
          signal: readingSignal,
          once: true,
        },
      );
      const [prepared, snapshot] = await Promise.all([
        prepareBrowserView(connection, view, signal),
        connection.client.query(
          connection.buildQuery("session.get", view.target),
          signal,
        ),
      ]);
      if (
        snapshot.kind !== "session" ||
        snapshot.value.sessionId !== view.target.sessionId ||
        snapshot.value.sessionEpoch !== view.target.sessionEpoch
      )
        throw new ContractValidationError("Plugin session changed");

      signal.throwIfAborted();
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.referrerPolicy = "no-referrer";
      frame.className =
        "block h-[min(28rem,60dvh)] w-full rounded-md bg-background";
      const frameId = btoa(
        String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
      )
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
      let loaded = false;
      let transferred = false;
      function onLoad() {
        if (loaded) {
          fail(new ContractValidationError("Plugin frame changed"));
          return;
        }
        loaded = true;
        void prepared
          .authorize()
          .then(() => {
            signal.throwIfAborted();
            // opaque origin 不能作为 targetOrigin。浏览器父页仅向本次创建的 frame 发送验证后资源。
            transferred = true;
            const { payload } = prepared;
            frame.contentWindow?.postMessage(
              payload,
              "*",
              [...payload.scripts, ...payload.styles].map(
                ({ buffer }) => buffer,
              ),
            );
          })
          .catch(fail);
      }
      frame.addEventListener("load", onLoad, { signal });
      window.addEventListener(
        "message",
        (event: MessageEvent<unknown>) => {
          const [opened] = event.ports;
          const data = event.data;
          if (event.source !== frame.contentWindow || event.origin !== "null")
            return;
          const identified =
            data &&
            typeof data === "object" &&
            "frameId" in data &&
            data.frameId === frameId;
          if (identified && "kind" in data && data.kind === "viewEscape") {
            if (snapshotSent && document.activeElement === frame) closeView();
            return;
          }
          if (
            port &&
            identified &&
            "kind" in data &&
            data.kind === "viewStopped"
          ) {
            if (snapshotSent) reader.abort();
            else
              fail(
                new ContractValidationError("Plugin stopped before snapshot"),
              );
            return;
          }
          const localeUpdates = Boolean(
            identified &&
            "localeUpdates" in data &&
            data.localeUpdates === true,
          );
          if (
            !opened ||
            port ||
            !transferred ||
            (data !== frameId && !localeUpdates) ||
            event.ports.length !== 1
          )
            return;
          clearTimeout(timer);
          port = opened;
          readingSignal.addEventListener(
            "abort",
            () => {
              if (localePort.current === opened) localePort.current = null;
              opened.close();
            },
            { once: true },
          );
          opened.onmessageerror = () =>
            failReading(new ContractValidationError("Plugin port closed"));
          void (async () => {
            await prepared.authorize();
            readingSignal.throwIfAborted();
            // 与桌面视图壳一致，旧版签名视图不接受新增的驱动配置字段。
            const value = { ...snapshot.value };
            if (value.capabilities?.driverRs485) {
              value.capabilities = { ...value.capabilities };
              delete value.capabilities.driverRs485;
            }
            opened.postMessage({ ok: true, result: { ...snapshot, value } });
            if (localeUpdates) {
              localePort.current = opened;
              opened.postMessage({
                kind: "viewLocale",
                locale: currentPresentation().locale,
              });
            }
            snapshotSent = true;
            setReading(true);
            if (prepared.feed === "derived") {
              await readBrowserViewDerived(
                viewConnection,
                view,
                opened,
                prepared.authorize,
                failReading,
                readingSignal,
              );
            } else {
              await readBrowserViewRaw(
                viewConnection,
                view.target,
                opened,
                prepared.authorize,
                failReading,
                readingSignal,
              );
            }
          })().catch(failReading);
        },
        { signal },
      );
      await connection
        .onCatalogChanged(() => void prepared.authorize().catch(fail))
        .then((unsubscribe) => {
          if (signal.aborted) unsubscribe();
          else signal.addEventListener("abort", unsubscribe, { once: true });
        });
      signal.throwIfAborted();
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          frame.remove();
        },
        { once: true },
      );
      timer = setTimeout(
        () => fail(new ContractValidationError("Plugin frame unavailable")),
        10000,
      );
      // 订阅目录期间语言可能改变，挂载前再读取标题和初始语言。
      const presentation = currentPresentation();
      frame.title = presentation.title;
      const url = new URL("/browser-plugin-frame", location.origin);
      url.hash = [
        frameId,
        presentation.locale,
        view.dark ? "dark" : "light",
        "locale",
      ].join(".");
      frame.src = url.href;
      container.append(frame);
      if (
        view.packageId === "swb.builtin.chart" &&
        prepared.version === "0.1.3"
      )
        watchChartScale(frame, signal);
    })().catch(fail);

    return () => owner.abort();
  }, [connection, container, view]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="grid-cols-[minmax(0,1fr)] gap-3 sm:max-w-3xl"
        aria-describedby={undefined}
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (!view.opener?.isConnected) return;
          event.preventDefault();
          view.opener.focus();
        }}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
          <DialogTitle className="col-span-3 leading-snug wrap-anywhere sm:col-span-1">
            {title}
          </DialogTitle>
          <LanguageSwitch className="col-start-2 w-fit" />
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("common.close")}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
        <PluginError error={error} message="plugins.viewError" />
        {!reading && !error ? (
          <SurfaceState>{t("common.loading")}</SurfaceState>
        ) : null}
        <div ref={setContainer} hidden={!reading || Boolean(error)} />
      </DialogContent>
    </Dialog>
  );
}
