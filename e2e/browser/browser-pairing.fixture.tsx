import { createRoot } from "react-dom/client";
import { BrowserPairingScreen } from "@/features/browser/browser-pairing-screen";
import { I18nContext } from "@/providers/i18n-context";
import { getLocale } from "@/i18n/registry";
import { createTranslator } from "@/i18n/translate";
import { HostRequestError } from "@serial-workbench/host-client";

const language = location.hash === "#zh" ? "zh" : "en";
document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
document.documentElement.classList.toggle("dark", language === "zh");
let requests = 0;
// 只记录调用次数。失败由用例控制，不连接主机、不保存配对数据。
async function pair() {
  document.body.dataset.requests = String(++requests);
  await new Promise<void>((resolve) =>
    window.addEventListener("finish-pair", () => resolve(), { once: true }),
  );
  if (requests === 1) throw new Error("unreachable");
  throw new HostRequestError({
    code: "UNAUTHENTICATED",
    message: "expired",
    retryable: false,
  });
}
createRoot(document.getElementById("root")!).render(
  <I18nContext.Provider
    value={{ language, t: createTranslator(getLocale(language).messages) }}
  >
    <BrowserPairingScreen pair={pair} />
  </I18nContext.Provider>,
);
