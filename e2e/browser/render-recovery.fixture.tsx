import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { ErrorBoundary } from "@/components/error-boundary";
import { RouteErrorBoundary } from "@/components/route-error-boundary";
import { SettingsProvider } from "@/providers/settings";
import { I18nProvider } from "@/providers/i18n";
import { UnsavedWorkProvider, useUnsavedWork } from "@/providers/unsaved-work";
import { defaults } from "@serial-workbench/contracts";
import { STORAGE_KEY } from "@/lib/settings-model";

const language = location.hash === "#zh" ? "zh" : "en";
document.documentElement.dataset.language = language;
document.documentElement.classList.toggle("dark", language === "zh");
localStorage.setItem(
  STORAGE_KEY,
  JSON.stringify({
    formatVersion: "0.1",
    value: { ...defaults.settings, language },
  }),
);
let failed = true;
window.addEventListener("repair-page", () => {
  failed = false;
});
function Report() {
  if (failed)
    throw new Error(
      "Failed to read https://example.invalid/report?token=fixture-hidden\n" +
        "Device snapshot " +
        "0123456789ABCDEF".repeat(160) +
        "\nEnd of report",
    );
  return <p>Restored</p>;
}
function Draft() {
  useUnsavedWork({
    id: "draft",
    label: "Draft",
    dirty: true,
    discard: () => {
      throw new Error("Unexpected discard");
    },
  });
  return <input aria-label="Draft" defaultValue="Keep this draft" />;
}
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    {location.search === "?root" ? (
      <Report />
    ) : (
      <SettingsProvider>
        <I18nProvider>
          <UnsavedWorkProvider>
            <MemoryRouter initialEntries={["/failed"]}>
              <Draft />
              <main
                className="app-main"
                style={{ height: "calc(100dvh - 40px)" }}
                data-content-layout="workspace"
              >
                <div
                  className="app-page-content"
                  data-content-layout="workspace"
                >
                  <RouteErrorBoundary>
                    <Routes>
                      <Route path="/failed" element={<Report />} />
                      <Route path="/" element={<p>Home</p>} />
                    </Routes>
                  </RouteErrorBoundary>
                </div>
              </main>
            </MemoryRouter>
          </UnsavedWorkProvider>
        </I18nProvider>
      </SettingsProvider>
    )}
  </ErrorBoundary>,
);
