import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { WorkspaceView } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import WorkspaceChartEditor from "./workspace-chart-editor";

afterEach(cleanup);

const definition = JSON.stringify({
  version: "1",
  byteLength: 6,
  fields: [
    ...Array.from({ length: 5 }, (_, byteOffset) => ({
      id: "v" + byteOffset,
      kind: "integer",
      width: 1,
      byteOffset,
      order: "little",
    })),
    { id: "tag", kind: "utf8", byteOffset: 5, width: 1 },
  ],
});
function Editor({ initial }: { initial?: WorkspaceView["chart"] }) {
  const [chart, setChart] = useState(initial);
  return (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <WorkspaceChartEditor
        chart={chart}
        disabled={false}
        onChange={setChart}
      />
    </I18nContext.Provider>
  );
}
function paste(value: string) {
  fireEvent.paste(screen.getByRole("textbox"), {
    clipboardData: {
      getData: (format: string) => (format === "text/plain" ? value : ""),
    },
  });
}
function field(name: string) {
  return screen.getByRole("checkbox", { name });
}

it("binds only numeric fields, enforces one to four channels, and removes the binding", () => {
  render(<Editor />);
  paste(definition);
  expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  expect(field("v0")).toBeChecked();
  expect(field("v1")).toBeChecked();
  fireEvent.click(field("v0"));
  expect(field("v1")).toBeDisabled();
  for (const name of ["v2", "v3", "v4"]) fireEvent.click(field(name));
  expect(field("v0")).toBeDisabled();
  paste(definition);
  expect(field("v0")).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Remove chart binding" }));
  expect(screen.getByRole("textbox")).toHaveValue("");
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("keeps the saved channels after invalid input and can replace them with YAML", () => {
  render(<Editor initial={{ definition, format: "json", fields: ["v4"] }} />);
  for (const input of [
    "{",
    JSON.stringify({
      version: "1",
      byteLength: 1,
      fields: [{ id: "tag", kind: "bytes", width: 1, byteOffset: 0 }],
    }),
  ]) {
    paste(input);
    expect(screen.getByRole("alert")).toHaveTextContent(
      en["workbench.chartEditor.invalid"],
    );
    expect(field("v4")).toBeChecked();
    expect(screen.getByRole("textbox")).toHaveValue(definition);
  }
  paste(
    'version: "1"\nbyteLength: 1\nfields:\n  - {id: temp, kind: integer, byteOffset: 0, width: 1, order: big}',
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field("temp")).toBeChecked();
  expect(screen.getByText(/^YAML/)).toBeVisible();
});

it("shows a stale imported binding without silently remapping it", () => {
  render(<Editor initial={{ definition, format: "json", fields: ["tag"] }} />);
  expect(screen.getByRole("alert")).toHaveTextContent(
    en["workbench.chartEditor.stale"],
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByRole("textbox")).toHaveValue(definition);
});
