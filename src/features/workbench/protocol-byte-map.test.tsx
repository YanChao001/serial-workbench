import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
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

function renderByteMap() {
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
  const region = screen.getByRole("region", {
    name: en["workbench.fields.source"],
  });
  const fields = within(
    screen.getByRole("group", { name: en["workbench.fields.name"] }),
  );
  return { user, region, source: within(region), fields };
}

it("cycles the fields that share a byte and keeps arrow navigation on the byte region", async () => {
  const { user, region, source, fields } = renderByteMap();
  const shared = source.getByText("12");
  for (const name of ["address", "length", "address"]) {
    await user.click(shared);
    expect(fields.getByRole("button", { pressed: true })).toHaveTextContent(
      name,
    );
  }
  await user.keyboard("{ArrowRight}");
  expect(region).toHaveFocus();
  expect(fields.getByRole("button", { pressed: true })).toHaveTextContent(
    "length",
  );
  expect(
    screen.getByText("Original bytes [9007199254740995, 9007199254741001)"),
  ).toBeVisible();
});

it("reports checksum mismatch and an unmapped reading without inventing a physical value", async () => {
  const user = userEvent.setup();
  render(
    <ProtocolByteMap
      hex="FF 01"
      origin={0n}
      readings={[
        {
          id: "sample",
          kind: "integer",
          bytes: { start: 0, end: 1 },
          rawHex: "FF",
          value: "",
          unit: "mV",
          rawValue: "255",
          calibration: { kind: "table", revision: "v3", status: "unmapped" },
        },
        {
          id: "sum",
          kind: "checksum",
          bytes: { start: 1, end: 2 },
          rawHex: "01",
          value: "01",
          checksum: {
            coverage: { start: 0, end: 1 },
            expectedHex: "FF",
            valid: false,
          },
        },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "sample" }));
  expect(
    screen.getByText(en["workbench.fields.calibrationUnmapped"]),
  ).toBeVisible();
  expect(screen.getByText("Raw 255 · calibration v3")).toBeVisible();
  expect(screen.queryByText(/mV/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "sum" }));
  expect(screen.getByText("Expected checksum FF")).toBeVisible();
  expect(screen.queryByText(en["workbench.fields.checksumValid"])).toBeNull();
});

it("steps through shared fields, skips gaps and stops at both ends", async () => {
  const { user, region, source, fields } = renderByteMap();
  region.focus();
  const order = ["header", "address", "length", "payload", "reading", "sum"];
  for (const [key, names] of [
    ["ArrowRight", [...order, "sum"]],
    ["ArrowLeft", [...order.slice(0, -1).reverse(), "header"]],
  ] as const) {
    for (const name of names) {
      await user.keyboard(`{${key}}`);
      expect(region).toHaveFocus();
      expect(fields.getByRole("button", { pressed: true })).toHaveTextContent(
        name,
      );
      const segment = source.getByRole("button", { pressed: true });
      expect(segment).toHaveAccessibleName(
        `Inspect ${name} bytes · ${segment.textContent}`,
      );
    }
  }
  for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) {
    expect(
      fireEvent.keyDown(region, { key: "ArrowRight", [modifier]: true }),
    ).toBe(true);
  }
  expect(fields.getByRole("button", { pressed: true })).toHaveTextContent(
    "header",
  );
});

it("reveals the first byte of an offscreen field inside the byte viewport", async () => {
  const { user, region, source, fields } = renderByteMap();
  const last = source.getByText("96");
  vi.spyOn(region, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 100, 300, 120),
  );
  vi.spyOn(last, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 400, 40, 24),
  );
  const button = fields.getByRole("button", { name: "sum" });
  await user.click(button);
  expect(button).toHaveFocus();
  expect(region.scrollTop).toBe(300);
});

it("keeps the role and exact original byte location for fields sharing a byte", async () => {
  const { user, source, fields } = renderByteMap();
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
    source.getByRole("button", { name: "Inspect reading bytes · 34" }),
  ).toHaveAttribute("data-field-role", "plain");

  for (const [name, value, bits] of [
    ["address", "1", "[4, 8)"],
    ["length", "2", "[0, 4)"],
  ] as const) {
    await user.click(fields.getByRole("button", { name }));
    const segment = source.getByRole("button", {
      name: `Inspect ${name} bytes · 12`,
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
    source.queryByRole("button", { name: "Inspect address bytes · 12" }),
  ).toBeNull();
});
