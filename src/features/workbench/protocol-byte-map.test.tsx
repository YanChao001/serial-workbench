import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { compileProtocolFields } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { ProtocolByteMap } from "./protocol-byte-map";

vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});

afterEach(cleanup);

it("keeps the role and exact original byte location for fields sharing a byte", async () => {
  const nibble = {
    kind: "bits",
    byteOffset: 1,
    width: 1,
    order: "big",
    bitLength: 4,
  };
  const codec = compileProtocolFields({
    version: "1",
    byteLength: 6,
    fields: [
      { id: "header", kind: "bytes", byteOffset: 0, width: 1 },
      { ...nibble, id: "address", bitOffset: 4 },
      { ...nibble, id: "length", bitOffset: 0 },
      { id: "payload", kind: "bytes", byteOffset: 2, width: 1 },
      { id: "reading", kind: "bytes", byteOffset: 4, width: 1 },
      {
        id: "sum",
        kind: "checksum",
        byteOffset: 5,
        algorithm: "sum",
        order: "big",
        coverageStart: 0,
        coverageEnd: 5,
      },
    ],
  });
  const readings = codec.decode(Uint8Array.of(0xa5, 0x12, 0xab, 0, 0x34, 0x96));
  const user = userEvent.setup();
  render(
    <ProtocolByteMap
      hex="A5 12 AB 00 34 96"
      origin={9007199254740995n}
      readings={readings}
    />,
  );
  const source = within(
    screen.getByRole("region", { name: en["workbench.fields.source"] }),
  );
  const fields = within(
    screen.getByRole("group", { name: en["workbench.fields.name"] }),
  );
  for (const [name, role] of [
    ["header", "header"],
    ["address", "address"],
    ["length", "length"],
    ["payload", "payload"],
    ["reading", "plain"],
    ["sum", "checksum"],
  ] as const) {
    expect(fields.getByRole("button", { name })).toHaveAttribute(
      "data-field-role",
      role,
    );
  }
  expect(source.getByText("00")).toHaveAttribute("data-unclassified-bytes");
  expect(
    source.getByRole("button", { name: "Inspect reading bytes" }),
  ).toHaveAttribute("data-field-role", "plain");

  for (const [name, value, bits] of [
    ["address", "1", "[4, 8)"],
    ["length", "2", "[0, 4)"],
  ] as const) {
    await user.click(fields.getByRole("button", { name }));
    const segment = source.getByRole("button", {
      name: `Inspect ${name} bytes`,
      pressed: true,
    });
    expect(segment).toHaveTextContent("12");
    expect(segment).toHaveAttribute("data-field-role", name);
    expect(screen.getByText(value)).toBeVisible();
    expect(
      screen.getByText(
        `Bytes [9007199254740996, 9007199254740997) · Field bits ${bits}`,
      ),
    ).toBeVisible();
  }
  expect(
    source.queryByRole("button", { name: "Inspect address bytes" }),
  ).toBeNull();
});
