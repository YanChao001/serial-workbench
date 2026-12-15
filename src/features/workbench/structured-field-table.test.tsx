import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { FieldColumnsContext } from "./field-columns";
import { StructuredFieldTable } from "./structured-field-table";

afterEach(cleanup);

const language = { language: "en", t: createTranslator(en) } as const;
const rows = [
  {
    id: "1",
    name: "Sensor",
    value: "10",
    unit: "V",
    quality: "Previous",
    details: "0x000a",
    action: <button type="button">Write</button>,
  },
];

function headers() {
  return screen.getAllByRole("columnheader").map((cell) => cell.textContent);
}

it("keeps the default live table flexible and ignores inapplicable columns", () => {
  render(
    <I18nContext.Provider value={language}>
      <StructuredFieldTable caption="Live" rows={rows} />
    </I18nContext.Provider>,
  );
  expect(headers()).toEqual(["Field", "Value", "Unit", "Quality"]);
  expect(screen.getByRole("table").style.width).toBe("");
  expect(screen.getByRole("rowheader")).toHaveTextContent("Sensor");
  expect(screen.getByRole("cell", { name: "V" })).toBeVisible();
  expect(screen.queryByText("0x000a")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("updates visible cells and headers together without hiding quality or actions", () => {
  const table = (
    <StructuredFieldTable
      caption="Registers"
      nameLabel="Address"
      detailsLabel="Words"
      actions
      rows={rows}
    />
  );
  const view = (hidden: boolean) => (
    <I18nContext.Provider value={language}>
      <FieldColumnsContext.Provider
        value={{
          unitWidth: 64,
          detailsWidth: 640,
          hideUnit: hidden,
          hideDetails: hidden,
        }}
      >
        {table}
      </FieldColumnsContext.Provider>
    </I18nContext.Provider>
  );
  const { rerender } = render(view(false));
  expect(headers()).toEqual([
    "Address",
    "Value",
    "Unit",
    "Quality",
    "Words",
    "Actions",
  ]);
  expect(screen.getByRole("columnheader", { name: "Unit" })).toHaveStyle({
    width: "64px",
  });
  expect(screen.getByRole("columnheader", { name: "Words" })).toHaveStyle({
    width: "640px",
  });
  expect(screen.getByRole("cell", { name: "0x000a" })).toHaveClass(
    "wrap-anywhere",
  );
  expect(screen.getByRole("columnheader", { name: "Value" }).style.width).toBe(
    "",
  );
  rerender(view(true));
  expect(headers()).toEqual(["Address", "Value", "Quality", "Actions"]);
  expect(screen.queryByText("V")).toBeNull();
  expect(screen.queryByText("0x000a")).toBeNull();
  expect(screen.getByRole("cell", { name: "Previous" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Write" })).toBeEnabled();
});

it("sizes the scrollable table from only its visible fixed columns", () => {
  render(
    <I18nContext.Provider value={language}>
      <FieldColumnsContext.Provider
        value={{
          nameWidth: 120,
          valueWidth: 180,
          unitWidth: 80,
          qualityWidth: 100,
          detailsWidth: 200,
          hideUnit: true,
        }}
      >
        <StructuredFieldTable caption="Live" rows={rows} />
      </FieldColumnsContext.Provider>
    </I18nContext.Provider>,
  );
  expect(screen.getByRole("region", { name: "Live" })).toHaveAttribute(
    "tabindex",
    "0",
  );
  expect(screen.getByRole("table")).toHaveStyle({
    width: "400px",
    tableLayout: "fixed",
  });
  expect(
    screen.getAllByRole("columnheader").map((el) => el.style.width),
  ).toEqual(["120px", "180px", "100px"]);
});
