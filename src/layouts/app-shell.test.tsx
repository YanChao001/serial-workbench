import { lazy, useEffect, useRef, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppRoute } from "@/routes";
import { AppShell } from "./app-shell";

const shellSettings = vi.hoisted(() => ({
  sidebarWidth: 224,
  sidebarCollapsed: false,
}));

vi.mock("@/providers/commands", () => ({
  useCommands: () => ({ fullscreen: false, execute: vi.fn() }),
}));
vi.mock("@/providers/settings", () => ({
  useSettings: () => ({
    settings: shellSettings,
  }),
}));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/title-bar", () => ({ TitleBar: () => null }));
vi.mock("@/components/window-background", () => ({
  WindowBackground: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("@/components/app-sidebar", () => ({
  AppSidebar: ({ routes }: { routes: readonly AppRoute[] }) => (
    <nav aria-label="Test sidebar">
      {routes.map(({ path }) => (
        <Link key={path} to={path}>
          {path}
        </Link>
      ))}
    </nav>
  ),
}));

function Page() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (search === "?focus=language") {
      input.current?.focus({ preventScroll: true });
    }
  }, [search]);
  return (
    <section>
      <h1>Page content</h1>
      <input ref={input} aria-label="Page input" />
      <button
        onClick={() => {
          navigate("/settings?focus=language");
        }}
      >
        Focus setting
      </button>
    </section>
  );
}

function renderShell(initial = "/") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Page />} />
          <Route path="settings/*" element={<Page />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("应用内容导航", () => {
  let resizeHeader: () => void;
  const disconnect = vi.fn();
  beforeEach(() => {
    shellSettings.sidebarCollapsed = false;
    disconnect.mockClear();
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resizeHeader = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("工作台切页保留组件、DOM 和收数订阅，不在返回时重开读者", () => {
    const mounted = vi.fn();
    const subscribed = vi.fn();
    const stopped = vi.fn();
    function ConnectedPage() {
      const [draft, setDraft] = useState(() => {
        mounted();
        return "";
      });
      useEffect(() => {
        subscribed();
        return stopped;
      }, []);
      return (
        <input
          aria-label="Connected draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      );
    }
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<ConnectedPage />} />
            <Route path="settings" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const draft = screen.getByRole("textbox", { name: "Connected draft" });
    fireEvent.change(draft, { target: { value: "unsaved connected draft" } });
    fireEvent.click(screen.getByRole("link", { name: "/settings" }));
    expect(stopped).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "/" }));
    expect(screen.getByRole("textbox", { name: "Connected draft" })).toBe(
      draft,
    );
    expect(draft).toHaveValue("unsaved connected draft");
    expect(mounted).toHaveBeenCalledOnce();
    expect(subscribed).toHaveBeenCalledOnce();
  });

  it("按当前路由切换工作台和文档布局，设置子页使用文档默认值", () => {
    renderShell("/settings/appearance");
    const main = screen.getByRole("main");
    const pageContent = main.querySelector(".app-page-content");
    expect(main).toHaveAttribute("data-content-layout", "document");
    expect(pageContent).toHaveAttribute("data-content-layout", "document");

    fireEvent.click(screen.getByRole("link", { name: "/" }));
    expect(main).toHaveAttribute("data-content-layout", "workspace");
    expect(pageContent).toHaveAttribute("data-content-layout", "workspace");

    fireEvent.click(screen.getByRole("link", { name: "/settings" }));
    expect(main).toHaveAttribute("data-content-layout", "document");
    expect(pageContent).toHaveAttribute("data-content-layout", "document");
  });

  it("窄窗为工作台与文档分别保留操作空间，放宽后还原偏好", () => {
    vi.stubGlobal("innerWidth", 420);
    const { container } = renderShell();
    const shell = container.querySelector<HTMLElement>(".app-shell")!;
    const width = () => shell.style.getPropertyValue("--app-sidebar-width");
    expect(width()).toContain("144px");
    fireEvent.click(screen.getByRole("link", { name: "/settings" }));
    expect(width()).toContain("180px");
    expect(shellSettings.sidebarWidth).toBe(224);
    fireEvent.click(screen.getByRole("link", { name: "/" }));
    expect(width()).toContain("144px");
    vi.stubGlobal("innerWidth", 390);
    fireEvent(window, new Event("resize"));
    expect(width()).toContain("120px");
    vi.stubGlobal("innerWidth", 1060);
    fireEvent(window, new Event("resize"));
    expect(width()).toContain("224px");
    expect(shellSettings.sidebarWidth).toBe(224);
  });

  it("切换页面时只重置内容区滚动并保留导航焦点", () => {
    renderShell();
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("tabindex", "0");
    main.scrollTop = 500;
    main.scrollLeft = 40;
    vi.mocked(window.scrollTo).mockClear();
    const settings = screen.getByRole("link", { name: "/settings" });
    settings.focus();
    fireEvent.click(settings);
    expect(main.scrollTop).toBe(0);
    expect(main.scrollLeft).toBe(0);
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(settings).toHaveFocus();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.queryByRole("navigation", { name: "navContext.location" }),
    ).not.toBeInTheDocument();
  });

  it("同页查询参数变化时保留设置定位和滚动", () => {
    renderShell("/settings");
    const main = screen.getByRole("main");
    main.scrollTop = 240;
    vi.mocked(window.scrollTo).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Focus setting" }));
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(main.scrollTop).toBe(240);
    expect(screen.getByRole("textbox", { name: "Page input" })).toHaveFocus();
  });

  it("工作台渲染失败时保留恢复入口，并可导航到文档页面", () => {
    function BrokenPage(): never {
      throw new Error("Workspace render failure");
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<BrokenPage />} />
            <Route path="settings" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Workspace render failure",
    );
    expect(screen.getByRole("button", { name: "common.retry" })).toBeVisible();
    expect(screen.getByRole("main")).toHaveAttribute(
      "data-content-layout",
      "workspace",
    );

    fireEvent.click(screen.getByRole("link", { name: "/settings" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Page content" })).toBeVisible();
    expect(screen.getByRole("main")).toHaveAttribute(
      "data-content-layout",
      "document",
    );
  });

  it("目标页模块未就绪时显示预布局骨架，加载后立即切换", async () => {
    let finish!: (value: { default: typeof Page }) => void;
    const load = vi.fn(
      () =>
        new Promise<{ default: typeof Page }>((resolve) => {
          finish = resolve;
        }),
    );
    const PendingPage = lazy(load);
    render(
      <MemoryRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Page />} />
            <Route path="settings" element={<PendingPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "/settings" }));
    });
    expect(load).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("heading", { name: "Page content" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "common.loading" }),
    ).toBeVisible();
    await act(async () => {
      finish({ default: Page });
    });
    expect(
      screen.queryByRole("status", { name: "common.loading" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Page content" })).toBeVisible();
  });

  it("顶部说明栏换行后更新布局空间，卸载时清理观察器", () => {
    const view = renderShell();
    const header = view.container.querySelector(".app-chrome")!;
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
      height: 132,
    } as DOMRect);
    resizeHeader();
    expect(
      document.documentElement.style.getPropertyValue("--app-chrome-height"),
    ).toBe("132px");
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(
      document.documentElement.style.getPropertyValue("--app-chrome-height"),
    ).toBe("");
  });
});
