export function ansiLinkUrl(uri: string): string | undefined {
  if (
    uri.length > 2048 ||
    !/^https?:\/\//i.test(uri) ||
    Array.from(uri).some(
      (character) => character.charCodeAt(0) <= 32 || character === "\\",
    )
  )
    return;
  try {
    const url = new URL(uri);
    if (url.username || url.password) return;
    return url.href;
  } catch {
    return;
  }
}

const linkStart = "\x1b]8;";
const shortLinkStart = "\u009d8;";
const partialStarts = ["\x1b]8", "\x1b]", "\x1b", "\u009d8", "\u009d"];

// 对端可直接换目标，不必先关闭旧链接。显式先结束旧目标，避免拦截新地址后
// 其文字仍指向上个网址。只处理显示流，跨批最多保留三个引导字符。
export function createAnsiLinkInput() {
  let pending = "";
  return (text: string) => {
    const input = pending + text;
    if (!input.includes("\x1b") && !input.includes("\u009d")) return input;
    pending = partialStarts.find((part) => input.endsWith(part)) ?? "";
    return input
      .slice(0, input.length - pending.length)
      .replaceAll(linkStart, linkStart + ";\x07" + linkStart)
      .replaceAll(shortLinkStart, shortLinkStart + ";\x07" + shortLinkStart);
  };
}

export function createAnsiLinkIndex() {
  const listeners = new Set<() => void>();
  let urls: readonly string[] = [];
  function publish(next: readonly string[]) {
    urls = next;
    for (const listener of listeners) listener();
  }
  return {
    snapshot: () => urls,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    acceptsOsc(data: string) {
      if (data === ";") return true;
      const separator = data.indexOf(";");
      if (separator === -1) return false;
      const href = ansiLinkUrl(data.slice(separator + 1));
      if (!href) return false;
      if (!urls.includes(href)) publish([...urls.slice(-15), href]);
      return true;
    },
    clear() {
      if (urls.length) publish([]);
    },
  };
}
