import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import type { HostConnection } from "@/lib/host-client";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import ProtocolFieldPreview from "./protocol-field-preview";

afterEach(cleanup);

const definition = JSON.stringify({
  version: "1",
  byteLength: 2,
  fields: [
    {
      id: "reading",
      kind: "integer",
      byteOffset: 0,
      width: 2,
      order: "big",
      signed: false,
    },
  ],
});
const frames = [
  {
    eventStart: "1",
    eventEnd: "2",
    byteStart: "100",
    byteEnd: "102",
    hex: "00 2A",
  },
  {
    eventStart: "2",
    eventEnd: "3",
    byteStart: "102",
    byteEnd: "104",
    hex: "00 2B",
  },
];

it("restores only selected workspace fields on request, without starting acquisition", () => {
  const source = JSON.stringify({
    version: "1",
    byteLength: 2,
    fields: ["voltage", "current"].map((id, byteOffset) => ({
      id,
      byteOffset,
      kind: "integer",
      width: 1,
      order: "big",
    })),
  });
  const view = (field: string) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <ProtocolFieldPreview
        frames={frames}
        workspaceChart={{
          definition: source,
          format: "json",
          fields: [field],
          pages: [
            { name: "Bench", widgets: [{ field, kind: "value", slot: 0 }] },
          ],
        }}
        liveFields={{
          subscription: "stream",
          connection: {} as HostConnection,
          anchor: { frame: frames[0]!, framing: { width: 2 } },
          items: [],
          target: {
            kind: "session",
            hostId: "host",
            id: "serial",
            sessionId: "serial",
            sessionEpoch: "1",
          },
        }}
      />
    </I18nContext.Provider>
  );
  const { rerender } = render(view("missing"));
  const input = screen.getByLabelText(en["workbench.fields.definition"]);
  const load = screen.getByRole("button", {
    name: en["workbench.chartEditor.restore"],
  });
  expect(input).toHaveValue("");
  fireEvent.click(load);
  expect(
    screen.getByText(en["workbench.chartEditor.unavailable"]),
  ).toBeVisible();
  expect(input).toHaveValue("");
  rerender(view("current"));
  expect(screen.queryByText("Bench")).not.toBeInTheDocument();
  fireEvent.click(load);
  expect(input).toHaveValue(source);
  fireEvent.click(screen.getByText(en["workbench.fieldChart.liveTitle"]));
  expect(screen.getByRole("checkbox", { name: "current" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "voltage" })).not.toBeChecked();
  expect(screen.getByText(en["workbench.fieldChart.liveStart"])).toBeEnabled();
  expect(screen.getByRole("button", { name: "Bench" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    screen.getByLabelText("current", { selector: "output" }),
  ).toHaveTextContent("—");
  fireEvent.change(input, { target: { value: definition } });
  expect(screen.queryByText("Bench")).not.toBeInTheDocument();
  expect(load).toBeDisabled();
  expect(input).toHaveValue(definition);
});

it.each([1, 2])(
  "protects edited field values when switching source with %i captured frames",
  async (count) => {
    const user = userEvent.setup();
    render(
      <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
        <ProtocolFieldPreview frames={frames.slice(0, count)} />
      </I18nContext.Provider>,
    );
    const source = screen.getByRole("combobox", {
      name: en["workbench.fields.frame"],
    });
    expect(source).toHaveTextContent("Bytes [100, 102)");
    fireEvent.change(screen.getByLabelText(en["workbench.fields.definition"]), {
      target: { value: definition },
    });
    const edit = screen.getByRole("button", {
      name: en["workbench.fields.edit"],
    });
    await user.click(edit);
    const value = screen.getByLabelText("reading");
    expect(value).toHaveValue("42");
    fireEvent.change(value, { target: { value: "99" } });
    await user.click(
      screen.getByRole("button", { name: en["workbench.fields.generate"] }),
    );
    expect(source).toBeDisabled();
    expect(source).toHaveAccessibleDescription(
      en["workbench.fieldChart.selectionLocked"],
    );
    await user.click(source);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(value).toHaveValue("99");
    expect(
      screen.getByLabelText(en["workbench.fields.generated"]),
    ).toHaveTextContent("00 63");

    fireEvent.change(value, { target: { value: "42" } });
    expect(source).toBeEnabled();
    expect(source).not.toHaveAttribute("aria-describedby");
    await user.click(source);
    const name =
      count === 1 ? en["workbench.fields.zeroBase"] : "Bytes [102, 104)";
    await user.click(await screen.findByRole("option", { name }));
    expect(source).toHaveTextContent(name);
    if (count === 1) {
      await user.click(edit);
      expect(screen.getByLabelText("reading")).toHaveValue("0");
    } else {
      await user.click(
        screen.getByRole("button", { name: en["workbench.fields.decode"] }),
      );
      const table = within(screen.getByRole("table"));
      expect(table.getByText("43")).toBeInTheDocument();
      expect(table.getByText("Bytes [102, 104)")).toBeInTheDocument();
    }
  },
);
