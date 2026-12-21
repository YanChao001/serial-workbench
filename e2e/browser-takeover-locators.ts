function dialogField(tag: "button" | "input", label: string) {
  return `//*[@role='dialog']//${tag}[@id = ancestor::*[@role='dialog'][1]//label[normalize-space(.)=${JSON.stringify(label)}]/@for]`;
}

export const pairingMode = dialogField("button", "Access level");
export const pairingCode = dialogField("input", "Pairing code");

export function takeoverNotice(port: string, currentClient: string) {
  const field = (label: string, value: string) =>
    `.//dt[normalize-space(.)=${JSON.stringify(label)}]/following-sibling::*[1][self::dd and normalize-space(.)=${JSON.stringify(value)}]`;
  const title =
    ".//*[@data-slot='dialog-title' and normalize-space(.)='Browser requests write access']";
  return `//*[@role='dialog'][${title} and ${field("Port", port)} and ${field("Current client", currentClient)}]`;
}

// 失败时也可能正好收到配对结果，遮住当前和稍后插入的输入框。
export function hidePairingCodes() {
  const style = document.createElement("style");
  style.textContent =
    '[role="dialog"] input[readonly][id$="-code"], #browser-pairing-code { visibility: hidden !important; }';
  document.head.append(style);
}
