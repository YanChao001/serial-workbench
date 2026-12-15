import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { DashboardPage } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { DashboardSummary } from "./workspace-configuration-summary";

afterEach(cleanup);

it("previews dashboard pages in order and widgets by cell without changing the imported document", () => {
  const pages: DashboardPage[] = [
    {
      name: "Motor",
      widgets: [
        { kind: "trend", field: "current", slot: 15 },
        { kind: "value", field: "voltage", slot: 0 },
      ],
    },
    { name: "Motor", widgets: [] },
  ];
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <DashboardSummary label="Import candidate" pages={pages} />
    </I18nContext.Provider>,
  );
  fireEvent.click(screen.getByText("Import candidate · Dashboard · 2"));
  expect(screen.getByText("Dashboard · 1 · Motor")).toBeVisible();
  expect(screen.getByText("Dashboard · 2 · Motor")).toBeVisible();
  expect(
    screen.getAllByRole("listitem").map(({ textContent }) => textContent),
  ).toEqual(["Cell 1 · Value · voltage", "Cell 16 · Trend · current"]);
  expect(screen.getByText("No widgets on this page")).toBeVisible();
  expect(pages[0]?.widgets[0]?.slot).toBe(15);
});
