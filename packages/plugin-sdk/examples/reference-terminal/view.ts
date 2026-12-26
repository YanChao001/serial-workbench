/// <reference lib="dom" />
import {
  connectReadOnlyView,
  stopViewReading,
} from "@serial-workbench/plugin-sdk/web";
import type { ViewLocale } from "@serial-workbench/plugin-sdk/web";

const status = document.querySelector<HTMLElement>("#connection");
const receive = document.querySelector<HTMLPreElement>("#receive");
const stop = document.querySelector<HTMLButtonElement>("#stop");
const hold = document.querySelector<HTMLButtonElement>("#hold");
const clipped = document.querySelector<HTMLElement>("#clipped");
const source = document.querySelector<HTMLElement>("#source");
const device = document.querySelector<HTMLElement>("#device");
const pending = document.querySelector<HTMLElement>("#pending");
if (
  !status ||
  !receive ||
  !stop ||
  !hold ||
  !clipped ||
  !source ||
  !device ||
  !pending
)
  throw new Error("Monitor layout is missing");

const displayLimit = 256 * 1024;
let displayed = 0;
let frozen: DocumentFragment | null = null;
let trimmed = false;
let session = "";
let backlog: "none" | "new" | "clipped" = "none";
let lineStart = true;
let zh = false;
let state: "connecting" | "waiting" | "receiving" | "stopped" | "disconnected" =
  "connecting";
let rx = new TextDecoder();
let rxEndsWithCarriageReturn = false;
const deviceText = (value: string) =>
  value.replace(/\r\n?/g, "\n").replace(
    // eslint-disable-next-line no-control-regex -- Display literal serial control bytes safely.
    /[\u0000-\u0008\u000b-\u001f\u007f]/g,
    (character) =>
      "\\x" + character.charCodeAt(0).toString(16).padStart(2, "0"),
  );

function showPending() {
  if (!pending) return;
  const labels = zh
    ? { none: "", new: "有新数据", clipped: "缓冲已截短" }
    : { none: "", new: "New data", clipped: "Buffer clipped" };
  pending.textContent = labels[backlog];
}

// 冻结时只更新独立的文本片段，保留可见节点、选区和滚动位置。
function append(text: string) {
  if (!receive || !text) return;
  const target = frozen ?? receive;
  const atEnd =
    !frozen &&
    receive.scrollHeight - receive.clientHeight - receive.scrollTop < 4;
  target.append(document.createTextNode(text));
  displayed += text.length;
  const clipping = displayed > displayLimit;
  while (displayed > displayLimit && target.firstChild instanceof Text) {
    const first = target.firstChild;
    let count = displayed - displayLimit;
    if (count >= first.length) {
      displayed -= first.length;
      first.remove();
    } else {
      // 截断位置不能落在一个 UTF-16 代理对中间。
      const next = first.data.charCodeAt(count);
      if (next >= 0xdc00 && next <= 0xdfff) count++;
      first.deleteData(0, count);
      displayed -= count;
    }
    trimmed = true;
  }
  if (target.childNodes.length > 1024) target.normalize();
  if (frozen) {
    if (backlog === "none" || (backlog === "new" && clipping)) {
      backlog = clipping ? "clipped" : "new";
      showPending();
    }
  } else if (trimmed && clipped?.hidden) clipped.hidden = false;
  if (atEnd) receive.scrollTop = receive.scrollHeight;
}

function toggleDisplay() {
  if (!receive || !hold || !clipped) return;
  if (!frozen) {
    frozen = document.createDocumentFragment();
    frozen.append(receive.textContent);
  } else {
    if (backlog !== "none") {
      receive.replaceChildren(frozen);
      backlog = "none";
      showPending();
    }
    frozen = null;
    receive.scrollTop = receive.scrollHeight;
    clipped.hidden = !trimmed;
    if (stop?.disabled) {
      receive.focus();
      hold.disabled = true;
    }
  }
  renderStatus();
}

function decode(base64: string, decoder: TextDecoder, stream = false) {
  const bytes = Uint8Array.from(atob(base64), (character) =>
    character.charCodeAt(0),
  );
  return decoder.decode(bytes, { stream });
}

function receivedText(base64: string) {
  const chunk = decode(base64, rx, true);
  if (!chunk) return "";
  // CR 立即换行。后续 RX 的 LF 仍属于同一 CRLF，即使期间有 TX。
  const text =
    rxEndsWithCarriageReturn && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
  rxEndsWithCarriageReturn = chunk.endsWith("\r");
  return deviceText(text);
}

function addDisplayLine(parts: string[], text: string) {
  if (!lineStart) parts.push("\n");
  parts.push(text);
  if (!text.endsWith("\n")) parts.push("\n");
  lineStart = true;
}

function renderStatus() {
  if (!status || !hold) return;
  status.dataset.state =
    frozen && state !== "stopped" && state !== "disconnected"
      ? "paused"
      : state;
  hold.textContent = frozen
    ? zh
      ? "显示最新"
      : "Show latest"
    : zh
      ? "暂停显示"
      : "Pause display";
  if (frozen && (state === "waiting" || state === "receiving")) {
    status.textContent = zh
      ? "已暂停显示，仍在读取"
      : "Display paused, still reading";
    return;
  }
  status.textContent = zh
    ? {
        connecting: "正在连接…",
        waiting: "等待串口数据…",
        receiving: "正在读取",
        stopped: "读取已停止",
        disconnected: "监听已断开",
      }[state]
    : {
        connecting: "Connecting…",
        waiting: "Waiting for serial data…",
        receiving: "Reading",
        stopped: "Reading stopped",
        disconnected: "Monitor disconnected",
      }[state];
}

function showSession() {
  if (source && session) {
    source.textContent = (zh ? "会话 " : "Session ") + session;
    source.title = source.textContent;
  }
}

function renderLocale(locale: ViewLocale) {
  zh = locale === "zh-CN";
  document.documentElement.lang = locale;
  showSession();
  showPending();
  if (clipped) clipped.textContent = zh ? "仅显示最近数据" : "Latest data only";
  if (stop) stop.textContent = zh ? "停止读取" : "Stop reading";
  document.title = zh ? "串口监听" : "Serial Monitor";
  receive?.setAttribute("aria-label", zh ? "串口数据" : "Serial data");
  renderStatus();
}

const view = connectReadOnlyView({
  onSession(snapshot) {
    session = snapshot.sessionId + " @ " + snapshot.sessionEpoch;
    device.textContent = snapshot.deviceId;
    device.title = snapshot.deviceId;
    showSession();
    hold.disabled = false;
    stop.disabled = false;
    state = "waiting";
    renderStatus();
  },
  onLocale: renderLocale,
  onBatch(batch) {
    const terms: string[] = [];
    for (const item of batch.items) {
      if (item.kind === "reader_gap" || item.event.kind === "gap") {
        rx = new TextDecoder();
        rxEndsWithCarriageReturn = false;
        addDisplayLine(
          terms,
          zh ? "[部分串口数据缺失]" : "[Some serial data is missing]",
        );
      } else if (item.event.kind === "rx") {
        const text = receivedText(item.event.payload.bytesBase64);
        terms.push(text);
        if (text) lineStart = text.endsWith("\n");
      } else if (item.event.kind === "tx") {
        addDisplayLine(
          terms,
          `[TX] ${deviceText(decode(item.event.payload.bytesBase64, new TextDecoder()))}`,
        );
      }
    }
    const text = terms.join("");
    if (text && state === "waiting") {
      state = "receiving";
      renderStatus();
    }
    append(text);
  },
  onError() {
    finish("disconnected");
  },
});

function finish(reason: "stopped" | "disconnected") {
  if (!stop || !receive || state === "stopped" || state === "disconnected")
    return;
  // 回调失败时 SDK 已释放独立读取器。
  if (reason === "stopped") stopViewReading(view);
  state = reason;
  if (
    reason === "stopped" ||
    document.activeElement === stop ||
    (!frozen && document.activeElement === hold)
  )
    receive.focus();
  if (hold) hold.disabled = !frozen;
  stop.disabled = true;
  renderStatus();
}
// 暂停和恢复共用同一按钮。长按不能将刚选中的文本替换成后台缓冲。
for (const button of [hold, stop]) {
  button.addEventListener("keydown", (event) => {
    if (
      (event.key === "Enter" || event.key === " ") &&
      (event.repeat || event.isComposing || event.keyCode === 229)
    )
      event.preventDefault();
  });
}
hold.addEventListener("click", toggleDisplay);
stop.addEventListener("click", () => finish("stopped"));
document.documentElement.dataset.theme = view.dark ? "dark" : "light";
renderLocale(view.locale);
