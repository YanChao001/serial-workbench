// 可信壳交付只读数据与订阅的语言变更，插件仅确认当前批。
const frame = document
  .querySelector("template")
  .content.querySelector("iframe");
const status = document.querySelector("[role=status]");
let locale = document.documentElement.lang;
const frameId = document.body.dataset.frame;
let port;
let awaiting;
let script;
let timer;
let watchdog;
let retired = false;
let retirementCode;
let initialLoad = true;
let localeUpdates = false;
let snapshotSent = false;

// 随包图表 0.1.3 只监听画布尺寸。借用可见时的拉取，在跨屏后触发一次布局往返。
const legacyChart = document.body.hasAttribute("data-chart-scale");
// 已签名的 0.1.3 表格会把微伏值舍入为零。说明放在可信壳中，归档原样加载。
const precision = legacyChart ? document.createElement("p") : undefined;
if (precision) {
  precision.id = "chart-precision";
  precision.hidden = true;
  document.body.append(precision);
}
let scale = legacyChart ? devicePixelRatio : 0;
let layoutFrame;
let lastScaleCheck = -Infinity;
function restoreWidth() {
  cancelAnimationFrame(layoutFrame);
  frame.style.maxWidth = "";
}
function checkChartScale() {
  const now = performance.now();
  if (now - lastScaleCheck < 1000) return;
  lastScaleCheck = now;
  if (scale === devicePixelRatio) return;
  restoreWidth();
  layoutFrame = requestAnimationFrame(() => {
    if (document.hidden || retired || frame.clientWidth < 2) return;
    scale = devicePixelRatio;
    frame.style.maxWidth = `${frame.clientWidth - 1}px`;
    layoutFrame = requestAnimationFrame(restoreWidth);
  });
}

const reasons = new Map([
  [
    "FRAME_CHANGED",
    [
      "插件页面发生变化，已停止读取",
      "Reading stopped because the plugin page changed.",
    ],
  ],
  [
    "FRAME_UNAVAILABLE",
    ["等待插件页面就绪超时", "The plugin page did not respond in time."],
  ],
  [
    "SESSION_TIMEOUT",
    [
      "等待工作台返回会话信息超时",
      "The workbench did not return session details in time.",
    ],
  ],
  [
    "STOPPED_BEFORE_SESSION",
    [
      "插件在收到会话信息前已停止",
      "The plugin stopped before it received session details.",
    ],
  ],
  [
    "UNACKNOWLEDGED",
    [
      "插件确认数据超时，读取已停止",
      "Reading stopped because the plugin did not acknowledge the data in time.",
    ],
  ],
  [
    "INVALID_MESSAGE",
    [
      "插件回复无法解析，已停止读取",
      "Reading stopped because the plugin reply could not be read.",
    ],
  ],
  [
    "CONNECTION",
    [
      "视图与工作台的连接已中断",
      "The view lost its connection to the workbench.",
    ],
  ],
  ["STREAM_ENDED", ["数据流已结束", "The data stream ended."]],
  ["VIEW_CLOSED", ["工作台已结束此视图", "The workbench closed this view."]],
]);

function showFailure() {
  const zh = locale === "zh-CN";
  const title = document.createElement("strong");
  title.textContent =
    reasons.get(retirementCode)?.[zh ? 0 : 1] ??
    (zh ? "插件视图已停止" : "Plugin view stopped.");
  const code = document.createElement("code");
  code.dir = "ltr";
  code.textContent = retirementCode;
  const action = zh
    ? "请关闭此窗口，再从工作台重新打开视图。"
    : "Close this window and reopen the view from the workbench.";
  status.tabIndex = 0;
  status.replaceChildren(title, action, code);
}

globalThis.swbViewSetLocale = (value) => {
  if (value !== "en" && value !== "zh-CN") return;
  locale = value;
  document.documentElement.lang = locale;
  if (precision)
    precision.textContent =
      locale === "zh-CN"
        ? "样本表最多显示 5 位小数，微伏级读数可能显示为 0 V。"
        : "Sample table · Up to 5 decimal places. Microvolt readings can appear as 0 V.";
  const { titleZh, titleEn } = document.body.dataset;
  const title = locale === "zh-CN" ? titleZh : titleEn;
  if (title) {
    document.title = title;
    frame.title = title;
  }
  if (retirementCode !== undefined) {
    if (retirementCode !== "VIEW_STOPPED") showFailure();
  } else if (port && !snapshotSent && !retired) {
    status.textContent =
      locale === "zh-CN" ? "正在核对会话…" : "Checking the session…";
  } else if (!port && !retired) {
    status.textContent =
      locale === "zh-CN" ? "正在打开插件视图…" : "Opening plugin view…";
  }
  if (localeUpdates && snapshotSent && !retired)
    port.postMessage({ kind: "viewLocale", locale });
};

function replaceView(code) {
  const wasFocused = document.activeElement === frame;
  retirementCode = code;
  frame.remove();
  precision?.remove();
  status.hidden = false;
  showFailure();
  if (wasFocused) status.focus();
}

function watch(code) {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => retire(code), 10000);
}

function retire(code) {
  if (retired) return;
  retired = true;
  if (legacyChart) restoreWidth();
  clearTimeout(timer);
  clearTimeout(watchdog);
  script?.remove();
  port?.close();
  if (code === "VIEW_STOPPED") retirementCode = code;
  else replaceView(code);
  const stop = document.createElement("script");
  stop.src = `stop.js?${encodeURIComponent(code)}`;
  document.head.append(stop);
}
function pull() {
  if (retired || !port || script || awaiting !== undefined || document.hidden)
    return;
  if (legacyChart) checkChartScale();
  // 短暂隐藏后立即恢复拉取，撤掉上次空响应留下的轮询。
  clearTimeout(timer);
  // 隐藏期间可能尚未发出首次请求，实际开始核对会话时才计时。
  if (!snapshotSent && watchdog === undefined) watch("SESSION_TIMEOUT");
  script = document.createElement("script");
  script.src = "next.js";
  script.onerror = () => retire("CONNECTION");
  document.head.append(script);
}
globalThis.swbViewReceive = (message) => {
  script?.remove();
  script = undefined;
  if (retired) return;
  if (!message) {
    timer = setTimeout(pull, 100);
    return;
  }
  if (message.error) {
    retire(message.error);
    return;
  }
  if (message.snapshot) {
    // 已签名视图严格校验会话字段。保留 RTS 可用性，驱动配置仅供工作台使用。
    const value = { ...message.snapshot };
    if (value.capabilities?.driverRs485) {
      value.capabilities = { ...value.capabilities };
      delete value.capabilities.driverRs485;
    }
    port.postMessage({ ok: true, result: { kind: "session", value } });
    clearTimeout(watchdog);
    snapshotSent = true;
    status.hidden = true;
    frame.hidden = false;
    if (precision) precision.hidden = false;
    if (localeUpdates) port.postMessage({ kind: "viewLocale", locale });
    pull();
    return;
  }
  if (message.derived) {
    awaiting = message.derived.reply.result.value.nextPosition;
    watch("UNACKNOWLEDGED");
    port.postMessage(message.derived);
    return;
  }
  const wire = message.frame;
  if (!wire) {
    timer = setTimeout(pull, 100);
    return;
  }
  if (wire.body.type === "rawBatch") {
    awaiting = wire.body.batch.cursor.position;
    watch("UNACKNOWLEDGED");
    port.postMessage(wire);
  } else {
    retire(wire.body.error?.code ?? "STREAM_ENDED");
  }
};
window.addEventListener("message", (event) => {
  if (
    retired ||
    event.source !== frame.contentWindow ||
    event.origin !== "null"
  )
    return;
  if (
    port &&
    event.data?.frameId === frameId &&
    event.data.kind === "viewStopped"
  ) {
    retire(snapshotSent ? "VIEW_STOPPED" : "STOPPED_BEFORE_SESSION");
    return;
  }
  const wantsLocale =
    event.data?.frameId === frameId && event.data.localeUpdates === true;
  if (
    port ||
    (event.data !== frameId && !wantsLocale) ||
    event.ports.length !== 1
  )
    return;
  port = event.ports[0];
  localeUpdates = wantsLocale;
  clearTimeout(watchdog);
  watchdog = undefined;
  port.onmessage = ({ data }) => {
    if (awaiting === undefined || data !== awaiting) return;
    awaiting = undefined;
    clearTimeout(watchdog);
    pull();
  };
  port.onmessageerror = () => retire("INVALID_MESSAGE");
  globalThis.swbViewSetLocale(locale);
  pull();
});
frame.addEventListener("load", () => {
  if (initialLoad) {
    initialLoad = false;
    return;
  }
  // 主动停止后只保留原页面。重载时改显恢复提示，不重复请求停止。
  if (retirementCode === "VIEW_STOPPED") replaceView("FRAME_CHANGED");
  else retire("FRAME_CHANGED");
});
document.addEventListener("visibilitychange", () => {
  if (legacyChart) {
    lastScaleCheck = -Infinity;
    if (document.hidden) restoreWidth();
  }
  pull();
});
window.addEventListener(
  "pagehide",
  () => {
    retired = true;
    if (legacyChart) restoreWidth();
    clearTimeout(timer);
    clearTimeout(watchdog);
    port?.close();
  },
  { once: true },
);
globalThis.swbViewSetLocale(locale);
const source = new URL(frame.dataset.src);
const [identifier, , scheme, capability] = source.hash.slice(1).split(".");
source.hash = [identifier, locale, scheme, capability].join(".");
frame.hidden = true;
frame.src = source.href;
document.body.append(frame);
watch("FRAME_UNAVAILABLE");
