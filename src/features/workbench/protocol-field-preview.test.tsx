import {
  act,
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
import type { OperationInputReader } from "./operation-input";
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

function draftView(read: OperationInputReader, id = "draft") {
  return (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <ProtocolFieldPreview
        frames={frames}
        draftOperationId={id}
        readOperationInput={read}
      />
    </I18nContext.Provider>
  );
}
const draft = {
  kind: "protocol_draft",
  value: { definition, bytesBase64: "ACs=" },
} as const;
const applyDraft = () =>
  screen.findByRole("button", { name: en["workbench.fields.applyDraft"] });

it("previews the supplied sample separately and rechecks the operation before adoption", async () => {
  const calls: string[] = [];
  render(
    draftView(async (id) => {
      calls.push(id);
      return draft;
    }),
  );
  const apply = await applyDraft();
  const input = screen.getByLabelText(en["workbench.fields.definition"]);
  expect(input).toHaveValue("");
  expect(screen.getByText("43")).toBeVisible();
  expect(calls).toEqual(["draft"]);
  await userEvent.setup().click(apply);
  expect(input).toHaveValue(definition);
  expect(input).toHaveFocus();
  expect(calls).toEqual(["draft", "draft"]);
  expect(screen.queryByText("43")).not.toBeInTheDocument();
});

it("keeps YAML field definitions intact through preview and adoption", async () => {
  const yaml = `version: "1"
byteLength: 2
fields:
  - id: rpm
    kind: integer
    byteOffset: 0
    width: 2
    order: big
    signed: false
`;
  render(
    draftView(async () => ({
      kind: "protocol_draft",
      value: {
        definition: yaml,
        definitionFormat: "yaml",
        bytesBase64: "ACo=",
      },
    })),
  );
  const user = userEvent.setup();
  const apply = await applyDraft();
  const preview = screen.getByRole("region", {
    name: en["workbench.fields.draft"],
  });
  expect(within(preview).getByRole("cell")).toHaveTextContent("42");
  await user.click(within(preview).getByText("Field definition · YAML"));
  const source = await within(preview).findByLabelText(
    en["workbench.fields.definition"],
  );
  expect(source.textContent).toBe(yaml);
  expect(source.querySelector("[data-token]")).toBeNull();
  await user.click(apply);
  expect(screen.getByLabelText(en["workbench.fields.definition"])).toHaveValue(
    yaml,
  );
});

it("rejects a mismatched sample and clears the preview after revocation", async () => {
  let permitted = false;
  let revoked = false;
  const read: OperationInputReader = async () => {
    if (revoked) throw new Error("PERMISSION_DENIED");
    return permitted
      ? draft
      : { ...draft, value: { definition, bytesBase64: "AQ==" } };
  };
  render(draftView(read));
  const user = userEvent.setup();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    en["workbench.fields.draftUnavailable"],
  );
  permitted = true;
  await user.click(screen.getByText(en["common.retry"]));
  const apply = await applyDraft();
  revoked = true;
  await user.click(apply);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    en["workbench.fields.draftUnavailable"],
  );
  expect(screen.queryByText("43")).not.toBeInTheDocument();
  expect(screen.getByLabelText(en["workbench.fields.definition"])).toHaveValue(
    "",
  );
});

function deferredDraft() {
  let resolve!: (value: typeof draft) => void;
  const promise = new Promise<typeof draft>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("does not overwrite local edits while authorization is pending", async () => {
  let first = true;
  const delayed = deferredDraft();
  const read: OperationInputReader = async () => {
    if (!first) return delayed.promise;
    first = false;
    return draft;
  };
  render(draftView(read));
  const input = screen.getByLabelText(en["workbench.fields.definition"]);
  const apply = await applyDraft();
  fireEvent.click(apply);
  fireEvent.change(input, { target: { value: "my edits" } });
  await act(async () => {
    delayed.resolve(draft);
    await delayed.promise;
  });
  expect(input).toHaveValue("my edits");
  expect(apply).toBeDisabled();
});

it("ignores a previous operation that arrives after navigating to a different draft", async () => {
  const delayed = deferredDraft();
  const read: OperationInputReader = async (id) =>
    id === "old"
      ? delayed.promise
      : { ...draft, value: { ...draft.value, bytesBase64: "ACo=" } };
  const view = render(draftView(read, "old"));
  view.rerender(draftView(read, "new"));
  await applyDraft();
  await act(async () => {
    delayed.resolve(draft);
    await delayed.promise;
  });
  expect(screen.getByText("42")).toBeVisible();
  expect(screen.queryByText("43")).not.toBeInTheDocument();
});

it("keeps edited fields detached from a replacement frame and requires discard confirmation", async () => {
  const user = userEvent.setup();
  const tree = (source: typeof frames) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <ProtocolFieldPreview frames={source} />
    </I18nContext.Provider>
  );
  const { rerender } = render(tree(frames));
  const button = (name: string) => screen.getByRole("button", { name });
  const editor = screen.getByLabelText(en["workbench.fields.definition"]);
  fireEvent.change(editor, { target: { value: definition } });
  await user.click(button(en["workbench.fields.edit"]));
  const field = screen.getByLabelText("reading");
  fireEvent.change(field, { target: { value: "99" } });
  await user.click(button(en["workbench.fields.generate"]));
  expect(button(en["workbench.fields.decode"])).toBeDisabled();
  expect(
    screen.getByLabelText(en["workbench.fields.generated"]),
  ).toHaveTextContent("00 63");
  rerender(tree(frames.slice(1)));
  expect(field).toHaveValue("99");
  expect(field).toHaveAttribute("readonly");
  expect(screen.getByText(en["workbench.fields.detached"])).toBeVisible();
  expect(screen.queryByLabelText(en["workbench.fields.generated"])).toBeNull();
  expect(button(en["workbench.fields.generate"])).toBeDisabled();
  await user.click(button(en["workbench.fields.discardValues"]));
  await user.click(button(en["common.cancel"]));
  expect(field).toHaveValue("99");
  await user.click(button(en["workbench.fields.discardValues"]));
  const confirmation = screen.getByRole("dialog");
  await user.click(
    within(confirmation).getByRole("button", {
      name: en["workbench.fields.discardValues"],
    }),
  );
  expect(editor).toHaveValue(definition);
  expect(editor).not.toHaveAttribute("readonly");
  await user.click(button(en["workbench.fields.edit"]));
  expect(screen.getByLabelText("reading")).toHaveValue("43");
});

it("keeps a read-only replay definition intact when the example is cancelled", async () => {
  const user = userEvent.setup();
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <ProtocolFieldPreview frames={frames} readOnly />
    </I18nContext.Provider>,
  );
  const editor = screen.getByLabelText(en["workbench.fields.definition"]);
  fireEvent.change(editor, { target: { value: definition } });
  await user.click(
    screen.getByRole("button", { name: en["workbench.fields.decode"] }),
  );
  await user.click(
    screen.getByRole("button", { name: en["workbench.fields.example"] }),
  );
  await user.click(screen.getByRole("button", { name: en["common.cancel"] }));
  expect(editor).toHaveValue(definition);
  expect(within(screen.getByRole("table")).getByText("42")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: en["workbench.fields.edit"] }),
  ).toBeNull();
});

it("does not truncate a text field into a valid JSON string or reuse an old preview", () => {
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <ProtocolFieldPreview frames={[]} />
    </I18nContext.Provider>,
  );
  const input = JSON.stringify({
    version: "1",
    byteLength: 1,
    fields: [{ id: "label", kind: "utf8", byteOffset: 0, width: 1 }],
  });
  fireEvent.change(screen.getByLabelText(en["workbench.fields.definition"]), {
    target: { value: input },
  });
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.fields.edit"] }),
  );
  const field = screen.getByLabelText("label");
  const submit = screen.getByRole("button", {
    name: en["workbench.fields.generate"],
  });
  fireEvent.change(field, { target: { value: '"A"' } });
  fireEvent.click(submit);
  expect(
    screen.getByLabelText(en["workbench.fields.generated"]),
  ).toHaveTextContent("41");
  const invalid = '"\\u0041"!';
  fireEvent.change(field, { target: { value: invalid } });
  expect(field).toHaveValue(invalid);
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(submit).toBeDisabled();
  fireEvent.submit(submit.closest("form")!);
  expect(screen.queryByLabelText(en["workbench.fields.generated"])).toBeNull();
});
