import { createHash, webcrypto } from "node:crypto";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { saveTextExport } from "@/lib/tauri";
import { FrontendLicenses } from "./frontend-licenses";

vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  saveTextExport: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en) }) };
});

const item = { name: "z", version: "1", identifier: "MIT", text: "许可" };
const original =
  JSON.stringify([item, { ...item, name: "a" }], null, 2) + "\r\n";

const metaName = "swb-frontend-licenses-sha256";
function open(
  body: string | Uint8Array<ArrayBuffer>,
  digests = [createHash("sha256").update(body).digest("hex")],
) {
  for (const digest of digests) {
    const tag = document.createElement("meta");
    tag.name = metaName;
    tag.content = digest;
    document.head.append(tag);
  }
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
  render(<FrontendLicenses />);
  fireEvent.click(screen.getByRole("button", { name: en["licenses.open"] }));
}
afterEach(() => {
  cleanup();
  document.head
    .querySelectorAll(`meta[name="${metaName}"]`)
    .forEach((tag) => tag.remove());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  { name: "missing", values: [] },
  { name: "malformed", values: ["invalid"] },
  { name: "duplicate", values: ["0".repeat(64), "1".repeat(64)] },
])(
  "rejects a $name build digest before loading any text",
  async ({ values }) => {
    open(original, values);
    await screen.findByText(en["licenses.failed"]);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: en["licenses.export"] }),
    ).toBeNull();
  },
);

it("checks original bytes before parsing and sorting", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const digest = createHash("sha256").update(original).digest("hex");
  open(original.trimEnd(), [digest]);
  await screen.findByText(en["licenses.changed"]);
  screen.getByText(digest);
  expect(
    screen.queryByRole("button", { name: en["licenses.export"] }),
  ).toBeNull();
  expect(screen.queryByText("z")).toBeNull();
});

it("keeps the complete original through native cancellation, failure and retry", async () => {
  let cancel!: () => void;
  const pending = new Promise<null>((resolve) => {
    cancel = () => resolve(null);
  });
  const save = vi
    .mocked(saveTextExport)
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(new Error("write"))
    .mockResolvedValueOnce("frontend-licenses.json");
  open(original);
  const button = await screen.findByRole("button", {
    name: en["licenses.export"],
  });
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "missing" },
  });
  screen.getByText(en["licenses.empty"]);
  fireEvent.click(button);
  fireEvent.click(button);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("frontend-licenses.json", original);
  screen.getByText(en["licenses.saving"]);
  cancel();
  await screen.findByText(en["licenses.cancelled"]);
  fireEvent.click(button);
  await screen.findByText(en["licenses.exportFailed"]);
  fireEvent.click(button);
  await screen.findByText(en["licenses.saved"]);
  expect(save).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps the inventory usable without a secure-context digest", async () => {
  vi.stubGlobal("crypto", {});
  open(original);
  await screen.findByText(en["licenses.noDigest"]);
  screen.getByText(en["licenses.unchecked"]);
  screen.getByText("z");
  vi.mocked(saveTextExport).mockResolvedValueOnce("frontend-licenses.json");
  fireEvent.click(screen.getByRole("button", { name: en["licenses.export"] }));
  await screen.findByText(en["licenses.saved"]);
  expect(saveTextExport).toHaveBeenCalledWith(
    "frontend-licenses.json",
    original,
  );
});

it.each([
  ["repeated packages", JSON.stringify([item, item])],
  ["blank text", JSON.stringify([{ ...item, text: " " }])],
  [
    "invalid UTF-8",
    new TextEncoder()
      .encode(original)
      .map((byte) => (byte === 122 ? 255 : byte)),
  ],
] as const)("withholds export for %s", async (_, body) => {
  open(body);
  await screen.findByText(en["licenses.failed"]);
  expect(
    screen.queryByRole("button", { name: en["licenses.export"] }),
  ).toBeNull();
});
