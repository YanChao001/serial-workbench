import { HostRequestError } from "@serial-workbench/host-client";
import { useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { TitleBar } from "@/components/title-bar";
import { AppSidebar } from "@/components/app-sidebar";
import { APP_ROUTES } from "@/routes";
import { useAppChrome } from "@/hooks/use-app-chrome";
import { CommandsProvider } from "@/providers/commands";
import { TooltipProvider } from "@/components/ui/tooltip";
import { defaults } from "@serial-workbench/contracts";
import {
  BrowserPluginView,
  type BrowserViewOpen,
} from "@/features/plugins/browser-plugin-view";
import { I18nProvider } from "@/providers/i18n";
import { SettingsProvider } from "@/providers/settings";
import { SIDEBAR_DEFAULT_WIDTH, STORAGE_KEY } from "@/lib/settings-model";
import { sha256Hex } from "@/lib/sha256";
import type { HostConnection } from "@/lib/host-client";

const language = location.hash === "#zh" ? "zh" : "en";
document.documentElement.classList.toggle("dark", language === "zh");
localStorage.setItem(
  STORAGE_KEY,
  JSON.stringify({
    formatVersion: "0.1",
    value: {
      ...defaults.settings,
      language,
      theme: language === "zh" ? "dark" : "light",
    },
  }),
);
const view: BrowserViewOpen = {
  target: {
    kind: "session",
    hostId: "host",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  },
  packageId: "bench.monitor",
  viewId: "bench.monitor.rx",
  operationId: "op",
  archiveSha256: "a".repeat(64),
  titles:
    location.search === "?long"
      ? {
          en: "Differential pressure, coolant temperature and sample clock · Channel 17 / RS-485 industrial controller calibration and diagnostics / Bench 12",
          zh: "十七号通道差压与冷却液温度采样时钟同步监测和多段串口报文分析 · 工业控制器多通道数据采集校准、长时间运行诊断与通信质量记录测试台 12",
        }
      : { en: "Serial measurement · Bench 12", zh: "串口测量 · 12 号测试台" },
  dark: language === "zh",
};

// 只替换 Host。真实视图壳仍负责校验资源、握手、切换语言和关闭端口。
const entry = "index.html";
const html = '<pre tabindex="0"></pre><script src="monitor.js"></script>';
const script = `
const channel=new MessageChannel();
channel.port1.onmessage=({data})=>{
 if(data.ok) document.querySelector("pre").textContent="RX · "+data.result.value.sessionId;
};
parent.postMessage(location.hash.slice(1).split(".")[0],location.origin,[channel.port2]);`;
let activationId = "active";
const main = new AbortController();
let reader = new AbortController();
window.addEventListener("drop-reader", () =>
  reader.abort(
    new HostRequestError({
      code: "BROWSER_CONNECTION_CLOSED",
      message: "private detail",
      retryable: false,
    }),
  ),
);
window.addEventListener("drop-main", () => main.abort());
let attachments = 0;
const connection = {
  browser: {
    closed: main.signal,
    openViewConnection: async (signal: AbortSignal) => {
      document.body.dataset.attachments = String(++attachments);
      reader = new AbortController();
      const active = reader;
      signal.addEventListener("abort", () => active.abort(), { once: true });
      return {
        browser: { closed: reader.signal },
        buildQuery: () => ({}),
        transport: { rawRequest: () => new Promise(() => {}) },
      };
    },
  },
  buildQuery: (action: string, target: { id: string }, params?: unknown) => {
    if (
      target.id !==
      (action === "session.get" ? view.target.id : view.operationId)
    )
      throw new Error("View target changed");
    return { action, params };
  },
  client: {
    query: async ({
      action,
      params,
    }: {
      action: string;
      params: { path?: string; offset: string };
    }) => {
      if (action === "session.get")
        return { kind: "session", value: view.target };
      if (action !== "node.views.assetRead") throw new Error(action);
      const path = params.path ?? entry;
      const content = path === entry ? html : script;
      const bytes = new TextEncoder().encode(content);
      return {
        kind: "node_view_asset",
        value: {
          ...view,
          entry,
          path,
          view: { id: view.viewId, actionId: "bench.monitor.read" },
          activationId,
          version: "1.0.0",
          totalBytes: String(bytes.length),
          sha256: await sha256Hex(bytes),
          offset: params.offset,
          bytesBase64: btoa(
            String.fromCharCode(...bytes.slice(Number(params.offset))),
          ),
        },
      };
    },
  },
  onCatalogChanged: async (notify: () => void) => {
    function restart() {
      activationId = "restarted";
      notify();
    }
    window.addEventListener("restart-plugin", restart);
    return () => window.removeEventListener("restart-plugin", restart);
  },
} as unknown as HostConnection;

function Fixture() {
  const chrome = useAppChrome();
  const [opener, open] = useState<HTMLButtonElement | null>(null);
  return (
    <div
      className="app-shell app-shell-browser"
      style={
        { "--app-sidebar-width": SIDEBAR_DEFAULT_WIDTH + "px" } as CSSProperties
      }
    >
      <div className="app-chrome" ref={chrome}>
        <TitleBar />
      </div>
      <AppSidebar routes={APP_ROUTES.filter((item) => !item.hidden)} />
      <main className="app-main" tabIndex={-1}>
        <button onClick={(e) => open(e.currentTarget)}>Open</button>
        {opener && (
          <BrowserPluginView
            connection={connection}
            view={{ ...view, opener: { current: opener } }}
            onClose={() => open(null)}
          />
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <SettingsProvider>
    <I18nProvider>
      <MemoryRouter initialEntries={["/plugins"]}>
        <TooltipProvider>
          <CommandsProvider>
            <Fixture />
          </CommandsProvider>
        </TooltipProvider>
      </MemoryRouter>
    </I18nProvider>
  </SettingsProvider>,
);
