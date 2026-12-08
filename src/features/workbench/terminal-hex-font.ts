import { useEffect, useState } from "react";
import { defaults, type TerminalTypography } from "@serial-workbench/contracts";

const printableAscii = Array.from({ length: 95 }, (_, index) =>
  String.fromCharCode(32 + index),
).join("");

function hasFixedAsciiWidth(fontFamily: string, fontSize: number): boolean {
  const probe = document.createElement("span");
  Object.assign(probe.style, {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    whiteSpace: "pre",
    fontFamily,
    fontSize: fontSize + "px",
    fontKerning: "none",
    fontVariantLigatures: "none",
  });
  const text = document.createTextNode(printableAscii);
  probe.append(text);
  document.body.append(probe);
  try {
    const range = document.createRange();
    const widthAt = (index: number) => {
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      return range.getBoundingClientRect().width;
    };
    const width = widthAt(0);
    // 文本边界按浏览器布局单位取整，允许 1/64 CSS px 的测量差。
    return (
      width > 0 &&
      Array.from(printableAscii).every(
        (_, index) => Math.abs(widthAt(index) - width) <= 1 / 64,
      )
    );
  } finally {
    probe.remove();
  }
}

export function useTerminalHexFont(
  active: boolean,
  { fontFamily, fontSize }: TerminalTypography = defaults.terminalTypography,
): string | undefined {
  const sharedFamily =
    fontFamily === "ui-monospace" || fontFamily === "monospace";
  const font = `${fontSize}px ${fontFamily}`;
  const [verified, setVerified] = useState<string>();
  useEffect(() => {
    const fonts = document.fonts;
    if (!active || sharedFamily || !fonts) return;
    let current = true;
    void fonts.load(font, printableAscii).then(
      () => {
        if (!current) return;
        setVerified(
          hasFixedAsciiWidth(fontFamily, fontSize) ? font : undefined,
        );
      },
      () => {
        if (current) setVerified(undefined);
      },
    );
    return () => {
      current = false;
    };
  }, [active, font, fontFamily, fontSize, sharedFamily]);

  if (!active) return;
  if (fontFamily === "monospace" || (!sharedFamily && verified === font))
    return fontFamily;
}
