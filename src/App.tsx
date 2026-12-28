import { useEffect, useLayoutEffect, useState } from "react";
import { ThemeProvider } from "next-themes";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useExternalLinks } from "@/hooks/use-external-links";
import { useRevealWindow } from "@/hooks/use-reveal-window";
import { useDesktopContextMenu } from "@/hooks/use-desktop-context-menu";
import { SessionWindowProvider } from "@/features/workbench/session-window-provider";
import { AppShell } from "@/layouts/app-shell";
import { I18nProvider } from "@/providers/i18n";
import { SettingsProvider, useSettings } from "@/providers/settings";
import { HostProvider } from "@/providers/host";
import { XyCaptureProvider } from "@/providers/xy-capture-context";
import { ClientDraftsProvider } from "@/providers/client-drafts";
import { CommandsProvider } from "@/providers/commands";
import { CommandPalette } from "@/components/command-palette";
import { DesktopEffects } from "@/components/desktop-effects";
import { APP_ROUTES } from "@/routes";
import { UnsavedWorkProvider } from "@/providers/unsaved-work";
import { RecoveryGate } from "@/components/recovery-gate";
import { DEFAULT_SETTINGS, THEME_STORAGE_KEY } from "@/lib/settings-model";
import { ThemeEffects } from "@/components/theme-effects";
import { OperationFailureObserver } from "@/features/workbench/operation-failure-notices";
import { BrowserPairingScreen } from "@/features/browser/browser-pairing-screen";
import { BrowserTakeoverNotice } from "@/features/browser/browser-takeover-notice";
import { useBrowserPairing } from "@/features/browser/use-browser-pairing";
import { LanWorkbench, LanWorkbenchPage } from "@/features/lan/lan-workbench";
import { getLocalHostClient } from "@/lib/host-client";
import { TestSuiteSessionsContext } from "@/features/workbench/test-suite-sessions";
import { useHost } from "@/providers/host-context";
import {
  createRuleTaskObservations,
  RuleTaskObservationsContext,
} from "@/features/workbench/rule-task-observations";

import {
  CalendarTaskMemoryContext,
  type CalendarTaskMemory,
} from "@/features/workbench/calendar-task-memory";

function AppEffects({
  ruleTasks,
}: {
  ruleTasks: ReturnType<typeof createRuleTaskObservations>;
}) {
  const {
    settings: { runInBackground },
  } = useSettings();
  useLayoutEffect(() => {
    ruleTasks.setBackgroundEnabled(runInBackground);
  }, [ruleTasks, runInBackground]);
  const {
    connection,
    state: { sessions, status },
  } = useHost();
  useLayoutEffect(() => {
    // 面板切换保留观察器，会话代次或连接失效时立即清空该窗口的读数和提醒。
    for (const [key, monitor] of ruleTasks.monitors) {
      if (
        status === "ready" &&
        connection &&
        monitor.current(connection, sessions)
      )
        continue;
      ruleTasks.setMonitor(key);
    }
  }, [connection, sessions, status, ruleTasks]);
  useExternalLinks();
  useRevealWindow();
  useDesktopContextMenu();
  return null;
}
export default function App() {
  const browser = useBrowserPairing();
  const [ruleTasks] = useState(createRuleTaskObservations);
  const [calendarTasks] = useState<CalendarTaskMemory>(() => new Map());
  useEffect(() => () => ruleTasks.dispose(), [ruleTasks]);
  const [unresolvedSessions, setUnresolvedSessions] = useState<
    ReadonlySet<string>
  >(() => new Set());
  return (
    <HostProvider
      enabled={browser.clientId ? browser.paired : undefined}
      connect={browser.clientId ? browser.connect : getLocalHostClient}
    >
      <ClientDraftsProvider>
        <SettingsProvider>
          <I18nProvider>
            <UnsavedWorkProvider>
              <AppEffects ruleTasks={ruleTasks} />
              <ThemeProvider
                storageKey={THEME_STORAGE_KEY}
                attribute="class"
                defaultTheme={DEFAULT_SETTINGS.theme}
                enableSystem
                disableTransitionOnChange
                // main.tsx 在挂载前应用主题；当前客户端渲染不需要服务端主题脚本
                scriptProps={{ type: "text/plain" }}
              >
                <ThemeEffects />
                <OperationFailureObserver />
                <BrowserTakeoverNotice />
                <TooltipProvider>
                  {/* HashRouter 保留自定义协议和浏览器子路径的刷新入口。 */}
                  {browser.clientId && !browser.paired ? (
                    <BrowserPairingScreen pair={browser.pair} />
                  ) : (
                    <HashRouter>
                      <CommandsProvider>
                        <DesktopEffects />
                        <CommandPalette />
                        <LanWorkbench>
                          <Routes>
                            <Route
                              element={
                                <XyCaptureProvider>
                                  <RecoveryGate>
                                    <SessionWindowProvider
                                      ruleTasks={ruleTasks}
                                    >
                                      <AppShell />
                                    </SessionWindowProvider>
                                  </RecoveryGate>
                                </XyCaptureProvider>
                              }
                            >
                              {APP_ROUTES.map(
                                ({
                                  path,
                                  component: Page,
                                  index,
                                  workspacePage,
                                }) => (
                                  <Route
                                    key={path}
                                    index={index}
                                    path={index ? undefined : path}
                                    element={
                                      index || workspacePage ? (
                                        <TestSuiteSessionsContext.Provider
                                          value={{
                                            unresolvedSessions,
                                            onUnresolvedSessionsChange:
                                              setUnresolvedSessions,
                                          }}
                                        >
                                          <LanWorkbenchPage>
                                            <RuleTaskObservationsContext.Provider
                                              value={ruleTasks}
                                            >
                                              <CalendarTaskMemoryContext.Provider
                                                value={calendarTasks}
                                              >
                                                <Page />
                                              </CalendarTaskMemoryContext.Provider>
                                            </RuleTaskObservationsContext.Provider>
                                          </LanWorkbenchPage>
                                        </TestSuiteSessionsContext.Provider>
                                      ) : (
                                        <Page />
                                      )
                                    }
                                  />
                                ),
                              )}
                              <Route
                                path="*"
                                element={<Navigate to="/" replace />}
                              />
                            </Route>
                          </Routes>
                        </LanWorkbench>
                      </CommandsProvider>
                    </HashRouter>
                  )}
                  <Toaster
                    position="bottom-right"
                    offset={{ bottom: "var(--workbench-toast-bottom, 24px)" }}
                    mobileOffset={{
                      bottom: "var(--workbench-toast-bottom, 16px)",
                    }}
                  />
                </TooltipProvider>
              </ThemeProvider>
            </UnsavedWorkProvider>
          </I18nProvider>
        </SettingsProvider>
      </ClientDraftsProvider>
    </HostProvider>
  );
}
