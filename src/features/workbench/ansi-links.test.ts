import { expect, it } from "vitest";
import { createAnsiLinkIndex, createAnsiLinkInput } from "./ansi-links";

it("keeps a replacement independent across every split without altering styles or other OSC commands", () => {
  for (const start of ["\x1b]8;", "\u009d8;"]) {
    const prefix = "\x1b[4mA\x1b[24m\x1b]52;c;QQ==\x07";
    const body = ";file:///x\x07B";
    const text = prefix + start + body;
    const expected = prefix + start + ";\x07" + start + body;
    for (let i = 0; i <= text.length; i++) {
      const write = createAnsiLinkInput();
      expect(write(text.slice(0, i)) + write(text.slice(i))).toBe(expected);
    }
    expect(Array.from(text, createAnsiLinkInput()).join("")).toBe(expected);
  }
});

it("only indexes valid live targets and lets close sequences reach the terminal", () => {
  const links = createAnsiLinkIndex();
  const url = "https://example.invalid/a;b";
  expect(links.acceptsOsc("id=a;" + url)).toBe(true);
  expect(links.acceptsOsc(";" + url)).toBe(true);
  expect(links.acceptsOsc(";")).toBe(true);
  for (const invalid of [
    "",
    ";file:///local",
    ";https://me:pwd@example.invalid/",
    ";https://bad address/",
    ";" + url.repeat(100),
  ])
    expect(links.acceptsOsc(invalid)).toBe(false);
  expect(links.snapshot()).toEqual([url]);
  links.clear();
  expect(links.snapshot()).toEqual([]);
});
