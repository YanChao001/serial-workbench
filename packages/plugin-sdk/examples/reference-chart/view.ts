/// <reference lib="dom" />
import {
  connectDerivedView,
  stopViewReading,
} from "@serial-workbench/plugin-sdk/web";
import type { ViewLocale } from "@serial-workbench/plugin-sdk/web";
import { voltageCycles, channelStatistics } from "./voltage-cycles";
import { VoltageWindow } from "./sample-window";
import { voltageFormats, voltageScale } from "./voltage-scale";

const status = document.querySelector<HTMLElement>("#status");
const values = document.querySelector<HTMLTableSectionElement>("#values");
const statistics = document.querySelector<HTMLDListElement>("#statistics");
const plot = document.querySelector<HTMLCanvasElement>("#plot");
const paint = plot?.getContext("2d");
if (!status || !values || !statistics || !plot || !paint)
  throw new Error("Chart layout is missing");

// 保留可读的实时计数，只让前台视图播报等待、缺口和停止。
const sampleCount = document.createElement("span");
const notice = document.createElement("span");
status.setAttribute("aria-live", "off");
status.replaceChildren(sampleCount, notice);
function updateAnnouncement() {
  notice.setAttribute(
    "aria-live",
    !document.hidden && document.hasFocus() ? "polite" : "off",
  );
}
window.addEventListener("focus", updateAnnouncement);
window.addEventListener("blur", updateAnnouncement);
document.addEventListener("visibilitychange", updateAnnouncement);
updateAnnouncement();

const trace = new VoltageWindow();
let samples = trace.samples;
let cycles = voltageCycles(samples, 1);
let firstPosition = trace.firstPosition;
let lastPosition = trace.lastPosition;
const channels = document.createElement("select");
channels.id = "channels";
for (const n of [1, 2, 3, 4]) channels.add(new Option(String(n), String(n)));
const channelStats = document.createElement("select");
channelStats.id = "channel-stats";
const statsLabel = document.createElement("label");
statsLabel.htmlFor = channelStats.id;
statistics.before(statsLabel, channelStats);
// 暂停只冻结显示。新页继续写入有界窗口与离屏表格，恢复时一次换回。
let pendingRows: HTMLTableSectionElement | undefined;
const controls = document.createElement("div");
controls.id = "controls";
const scope = document.createElement("span");
scope.id = "scope";
const source = document.createElement("p");
source.id = "source";
status.after(source);
let sessionId = "";
let anchor: string | undefined;
const follow = document.createElement("button");
follow.id = "follow";
follow.type = "button";
follow.disabled = true;
const zoom = document.createElement("select");
zoom.id = "zoom";
for (const size of [0, 64, 32, 16])
  zoom.add(new Option(String(size), String(size)));
const cursor = document.createElement("input");
cursor.id = "cursor";
cursor.type = "range";
cursor.min = "0";
const readout = document.createElement("span");
readout.id = "readout";
cursor.setAttribute("aria-controls", plot.id);
controls.append(channels, follow, zoom, cursor, scope, readout);
plot.before(controls);
plot.setAttribute("aria-describedby", scope.id + " " + readout.id);
let latestExpired = 0n;
let lastExpired = 0n;
let state: "waiting" | "reading" | "stopped" = "waiting";
let summary = trace.statistics();

function createFormats(locale: ViewLocale) {
  return {
    locale,
    count: new Intl.NumberFormat(locale),
    ...voltageFormats(locale),
    percentage: new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 2,
    }),
  };
}

type Formats = ReturnType<typeof createFormats>;
const formats: Partial<Record<ViewLocale, Formats>> = {};
let current: Formats;

function setText(element: HTMLElement, text: string) {
  if (element.textContent !== text) element.textContent = text;
}

const statLabels = [
  ["minimum", "Minimum", "最小值"],
  ["maximum", "Maximum", "最大值"],
  ["average", "Mean", "均值"],
  ["deviation", "Population standard deviation", "总体标准差"],
  ["p50", "P50", "P50"],
  ["p95", "P95", "P95"],
  ["p99", "P99", "P99"],
  ["valid", "Valid points", "有效点"],
  ["missing", "Missing points", "缺点"],
] as const;

const rows = statLabels.map(([key, en, zh]) => {
  const group = document.createElement("div");
  const term = document.createElement("dt");
  const value = document.createElement("dd");
  group.append(term, value);
  return { key, en, "zh-CN": zh, group, term, value };
});
statistics.replaceChildren(...rows.map(({ group }) => group));

function refreshCycles() {
  cycles = voltageCycles(samples, Number(channels.value));
}
function refreshWindow() {
  lastExpired = latestExpired;
  firstPosition = trace.firstPosition;
  lastPosition = trace.lastPosition;
  summary = trace.statistics();
  refreshCycles();
}
let drawnScale = devicePixelRatio;
function visibleWindow() {
  const size = Number(zoom.value) || cycles.length;
  if (size >= cycles.length) return cycles;
  const start = Math.max(
    0,
    Math.min(cycles.length - size, cursor.valueAsNumber - Math.floor(size / 2)),
  );
  return cycles.slice(start, start + size);
}
function draw(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const selected = pendingRows ? cycles[cursor.valueAsNumber] : undefined;
  const visible = visibleWindow();
  const { width, height } = canvas.getBoundingClientRect();
  const scale = devicePixelRatio || 1;
  drawnScale = scale;
  const pixelsX = Math.ceil(width * scale);
  const pixelsY = Math.ceil(height * scale);
  if (canvas.width !== pixelsX) canvas.width = pixelsX;
  if (canvas.height !== pixelsY) canvas.height = pixelsY;
  context.resetTransform();
  context.clearRect(0, 0, pixelsX, pixelsY);
  context.scale(scale, scale);
  context.lineWidth = 1;
  const metrics = summary.metrics;
  if (!metrics || width < 120 || height < 100) return;
  const style = getComputedStyle(canvas);
  const voltages =
    visible === cycles
      ? undefined
      : visible.flatMap((cycle) =>
          cycle.readings.flatMap((sample) => (sample ? [sample.voltage] : [])),
        );
  const { labels, position } = voltageScale(
    voltages ? Math.min(...voltages) : metrics.minimum,
    voltages ? Math.max(...voltages) : metrics.maximum,
    current,
  );
  context.font = "12px system-ui";
  const labelWidth = Math.max(
    ...labels.map((label) => context.measureText(label).width),
  );
  const left = Math.min(width * 0.5, Math.max(56, Math.ceil(labelWidth) + 14)),
    right = width - 16,
    top = channels.value === "1" ? 18 : 29;
  // 缺点统计包含首尾失效的位置，横轴只覆盖仍可绘制的点。内部断点保留原始间距。
  const first = visible[0]!.position;
  const last = visible[visible.length - 1]!.position;
  const span = Number(last - first) || 1;
  const firstLabel = String(first);
  const lastLabel = String(last);
  // 长序号不取整或省略。横轴两端放不下时给末点单独留一行。
  const firstWidth = context.measureText(firstLabel).width;
  const available = right - left;
  const stacked =
    first !== last &&
    firstWidth + context.measureText(lastLabel).width + 8 > available;
  const rowOffset = stacked ? 18 : 0;
  const firstX = stacked ? Math.max(4, left - firstWidth / 2) : left;
  const bottom = height - 31 - rowOffset;
  // 留白按绘图区高度计算，避免改变端点读数或在小量程下溢。
  const y = (fraction: number) =>
    bottom - ((fraction + 0.06) / 1.12) * (bottom - top);

  context.textAlign = "right";
  context.textBaseline = "middle";
  context.fillStyle = style.getPropertyValue("--muted");
  context.strokeStyle = style.getPropertyValue("--grid");
  for (const [index, label] of labels.entries()) {
    const line = y(labels.length === 1 ? 0.5 : index / (labels.length - 1));
    context.beginPath();
    context.moveTo(left, line);
    context.lineTo(right, line);
    context.stroke();
    context.fillText(label, left - 8, line, left - 12);
  }
  context.textAlign = "left";
  context.fillText(firstLabel, firstX, bottom + 17, width - firstX - 4);
  if (last !== first) {
    context.textAlign = "right";
    context.fillText(lastLabel, right, bottom + 17 + rowOffset, right - 4);
  }
  const colors =
    document.documentElement.dataset.theme === "dark"
      ? ["#79dbb1", "#ffbe67", "#8abaff", "#f196dc"]
      : ["#176c5c", "#a44d00", "#235acc", "#9b3183"];
  const count = Number(channels.value);
  const dashes = [[], [7, 3], [2, 3], [8, 3, 2, 3]];
  for (let channel = 0; channel < count; channel++) {
    const color =
      count === 1 ? style.getPropertyValue("--trace") : colors[channel]!;
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = 2;
    if (count > 1) {
      context.textAlign = "center";
      context.fillText(
        "CH" + (channel + 1),
        ((channel + 0.5) * width) / count,
        10,
      );
    }
    context.setLineDash(dashes[channel]!);
    context.beginPath();
    let previous: bigint | undefined;
    const points = [];
    for (const cycle of visible) {
      const sample = cycle.readings[channel];
      if (!sample) continue;
      const x = left + (Number(cycle.position - first) / span) * (right - left);
      const ordinate = y(position(sample.voltage));
      if (previous === undefined || cycle.position !== previous + 1n)
        context.moveTo(x, ordinate);
      else context.lineTo(x, ordinate);
      points.push({ x, ordinate, active: cycle === selected });
      previous = cycle.position;
    }
    context.stroke();
    context.setLineDash([]);
    for (const { x, ordinate, active } of points) {
      context.beginPath();
      context.arc(x, ordinate, 2.5, 0, Math.PI * 2);
      context.fill();
      if (active) {
        context.beginPath();
        context.strokeStyle = style.getPropertyValue("--ink");
        context.arc(x, ordinate, 5, 0, Math.PI * 2);
        context.stroke();
      }
    }
  }
}

// 每页同步推进样本、统计和确认。画布只在下一帧读取最新窗口，不缓存派生页。
let pendingFrame: number | undefined;
const render = () => {
  if (state === "stopped") return;
  pendingFrame ??= requestAnimationFrame(() => {
    pendingFrame = undefined;
    try {
      draw(plot, paint);
    } catch {
      // 绘制已移出 SDK 的逐页回调，失败时仍需结束读取并告知用户。
      stopReading();
    }
  });
};
function stopReading() {
  if (state === "stopped") return;
  observer.disconnect();
  window.clearInterval(scaleCheck);
  document.removeEventListener("visibilitychange", watchScale);
  if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame);
  stopViewReading(view);
  state = "stopped";
  updateControls();
  renderStatus();
}
function renderStatus() {
  const zh = current.locale === "zh-CN";
  if (state === "reading") {
    const lost = lastExpired >= firstPosition;
    const unit = zh ? "个样本" : samples.length === 1 ? "sample" : "samples";
    setText(
      sampleCount,
      `${samples.length} ${unit}${lost || !samples.length ? " · " : ""}`,
    );
    setText(
      notice,
      lost
        ? zh
          ? "早期数据已过期"
          : "Earlier data expired"
        : !samples.length
          ? zh
            ? "暂无有效电压"
            : "No valid voltages"
          : "",
    );
  } else {
    setText(sampleCount, "");
    if (state === "stopped") {
      setText(notice, zh ? "图表读取已停止" : "Chart reading stopped");
    } else {
      setText(notice, zh ? "正在等待样本…" : "Waiting for samples…");
    }
  }
}

function renderStatistics(samplesChanged = true) {
  const { count, reading, detail, percentage } = current;
  const countChannels = Number(channels.value);
  const stats =
    countChannels === 1
      ? summary
      : channelStatistics(
          cycles,
          countChannels,
          Number(channelStats.value),
          firstPosition,
          lastPosition,
        );
  const { metrics, missingCount, expectedCount, missingRate } = stats;
  for (const row of rows) {
    if (!samplesChanged && row.key !== "missing") continue;
    if (row.key === "valid") {
      setText(row.value, count.format(stats.validCount));
    } else if (row.key === "missing") {
      const missing = `${count.format(missingCount)} / ${count.format(expectedCount)}`;
      setText(
        row.value,
        missingRate === undefined
          ? missing
          : `${missing} (${percentage.format(missingRate)})`,
      );
    } else {
      const value = metrics?.[row.key];
      const format =
        row.key === "minimum" || row.key === "maximum" ? reading : detail;
      setText(row.value, value === undefined ? "—" : `${format(value)} V`);
    }
  }
}

function updateCursor() {
  const cycle = cycles[cursor.valueAsNumber];
  if (!pendingRows || !cycle) return;
  const readings = cycle.readings.map((sample, index) => {
    const prefix = cycle.readings.length === 1 ? "" : "CH" + (index + 1) + " ";
    if (!sample) return prefix + "—";
    const bytes = sample.bytes
      ? " · " + (current.locale === "zh-CN" ? "字节 " : "Bytes ") + sample.bytes
      : "";
    return (
      prefix +
      "#" +
      sample.position +
      " · " +
      current.reading(sample.voltage) +
      " V" +
      bytes
    );
  });
  const entries = readings.map((text, index) => {
    const row = document.createElement("span");
    row.textContent = text;
    if (cycle.readings[index]?.position === anchor) row.dataset.anchor = "true";
    return row;
  });
  readout.replaceChildren(...entries);
  cursor.setAttribute("aria-valuetext", readings.join(" | "));
  const visible = visibleWindow();
  const first = visible[0]!.position;
  const last = visible[visible.length - 1]!.position;
  const zh = current.locale === "zh-CN";
  const unit =
    cycle.readings.length === 1
      ? zh
        ? "序号"
        : "Positions"
      : zh
        ? "轮次"
        : "Cycles";
  setText(
    scope,
    (zh ? "已暂停" : "Paused") +
      " · " +
      unit +
      " " +
      first +
      (first === last ? "" : "–" + last),
  );
  render();
}

function updateControls() {
  const zh = current.locale === "zh-CN";
  const paused = !!pendingRows;
  const count = Number(channels.value);
  setText(source, sessionId ? (zh ? "会话 " : "Session ") + sessionId : "");
  channels.disabled = channelStats.disabled = state === "stopped";
  channels.setAttribute(
    "aria-label",
    zh ? "轮询通道数" : "Interleaved channels",
  );
  for (const option of Array.from(channels.options)) {
    setText(
      option,
      option.value === "1"
        ? zh
          ? "单通道"
          : "Single channel"
        : option.value + (zh ? " 通道轮询" : " interleaved channels"),
    );
  }
  channelStats.hidden = statsLabel.hidden = count === 1;
  setText(statsLabel, zh ? "统计通道" : "Statistics channel");
  channelStats.setAttribute(
    "aria-label",
    zh ? "统计通道" : "Statistics channel",
  );
  if (channelStats.options.length !== count) {
    const previous = channelStats.selectedIndex;
    channelStats.replaceChildren();
    for (let i = 0; i < count; i++)
      channelStats.add(new Option("CH" + (i + 1), String(i)));
    if (previous >= 0 && previous < count)
      channelStats.selectedIndex = previous;
  }

  setText(follow, paused ? (zh ? "恢复" : "Resume") : zh ? "暂停" : "Pause");
  follow.disabled = !samples.length || state === "stopped";
  cursor.disabled = zoom.disabled = !paused || state === "stopped";
  cursor.setAttribute("aria-label", zh ? "样本游标" : "Sample cursor");
  zoom.setAttribute("aria-label", zh ? "显示点数" : "Visible points");
  for (const option of Array.from(zoom.options)) {
    const count = option.value;
    setText(
      option,
      count === "0"
        ? zh
          ? "全部样本"
          : "All samples"
        : count +
            (channels.value === "1"
              ? zh
                ? " 点"
                : " points"
              : zh
                ? " 轮"
                : " cycles"),
    );
  }
  if (state === "stopped") {
    setText(follow, zh ? "已停止" : "Stopped");
    setText(
      scope,
      zh
        ? "请关闭窗口，从工作台重新打开图表。"
        : "Close this view and reopen the chart from the workbench.",
    );
    if (!paused) setText(readout, "");
    return;
  }
  if (paused) updateCursor();
  else {
    setText(scope, "");
    setText(
      readout,
      zh
        ? "暂停显示后可缩放和查看读数，后台仍可接收新样本。"
        : "Pause to zoom and inspect readings. New samples may still arrive.",
    );
  }
}

channels.addEventListener("change", () => {
  refreshCycles();
  if (pendingRows) {
    cursor.max = String(cycles.length - 1);
    // 轮次会随通道数重排，跨多次切换始终按同一原始样本定位。
    cursor.value = String(
      cycles.findIndex((cycle) =>
        cycle.readings.some((sample) => sample?.position === anchor),
      ),
    );
  }
  renderLocale(current.locale);
});
channelStats.addEventListener("change", () => renderStatistics());
cursor.addEventListener("input", () => {
  const readings = cycles[cursor.valueAsNumber]?.readings;
  if (!pendingRows || !readings) return;
  const channel =
    anchor === undefined
      ? 0
      : Number((BigInt(anchor) - 1n) % BigInt(readings.length));
  anchor = (
    readings[channel] ?? readings.find((sample) => sample !== undefined)
  )?.position;
  updateCursor();
});
zoom.addEventListener("change", updateCursor);
for (const control of [
  follow,
  ...Array.from(document.querySelectorAll<HTMLElement>("summary")),
]) {
  control.addEventListener("keydown", (event) => {
    if (
      (event.key === "Enter" || event.key === " ") &&
      (event.repeat || event.isComposing || event.keyCode === 229)
    )
      event.preventDefault();
  });
}
follow.addEventListener("click", () => {
  if (pendingRows) {
    values.replaceChildren(...Array.from(pendingRows.rows));
    pendingRows = undefined;
    anchor = undefined;
    samples = trace.samples;
    refreshWindow();
    zoom.value = "0";
    cursor.removeAttribute("aria-valuetext");
  } else {
    samples = samples.slice();
    anchor = samples.at(-1)?.position;
    pendingRows = document.createElement("tbody");
    for (const row of Array.from(values.rows))
      pendingRows.append(row.cloneNode(true));
    cursor.max = String(cycles.length - 1);
    cursor.value = cursor.max;
  }
  renderLocale(current.locale);
});

function formatPosition(position: string) {
  if (channels.value === "1") return position;
  const channel = ((BigInt(position) - 1n) % BigInt(channels.value)) + 1n;
  return "CH" + channel + " / " + position;
}
function renderLocale(locale: ViewLocale) {
  current = formats[locale] ??= createFormats(locale);
  const zh = locale === "zh-CN";
  for (const row of rows) setText(row.term, row[locale]);

  document.documentElement.lang = locale;
  const multiple = channels.value !== "1";
  document.title = multiple
    ? zh
      ? "轮询电压曲线"
      : "Interleaved voltage traces"
    : zh
      ? "电压曲线"
      : "Voltage trace";
  const labels = {
    heading: document.title,
    samples: zh ? "样本值" : "Sample values",
    position: multiple
      ? zh
        ? "通道 / 序号"
        : "Channel / Position"
      : zh
        ? "序号"
        : "Position",
    voltage: zh ? "电压（V）" : "Voltage (V)",
    "statistics-label": zh ? "统计" : "Statistics",
    "statistics-scope":
      channels.value !== "1"
        ? zh
          ? "按派生序号从 CH1 开始轮询。统计仅包含所选通道，缩放不改变统计范围。"
          : "Positions rotate from CH1. Statistics cover the selected channel across the entire window."
        : zh
          ? "缩放只改变曲线，统计包含整个样本窗口。缺点统计包括当前窗口内的过期序号和无效样本。发布前的丢失没有派生序号。"
          : "Zoom affects the plot only. Statistics cover the whole sample window. Missing points include expired positions and invalid samples in this window. Loss before publication has no derived position.",
  };
  for (const [id, label] of Object.entries(labels)) {
    const element = document.getElementById(id);
    if (element) setText(element, label);
  }

  plot?.setAttribute(
    "aria-label",
    multiple
      ? zh
        ? "按轮次显示各通道电压"
        : "Channel voltages by cycle"
      : zh
        ? "按序号显示电压"
        : "Voltage by sample position",
  );
  samples.forEach((sample, index) => {
    const row = values?.rows[index];
    if (row) setText(row.cells[0]!, formatPosition(sample.position));
    const cell = row?.cells[1];
    if (cell) setText(cell, current.reading(sample.voltage));
  });
  updateControls();
  renderStatus();
  renderStatistics();
  render();
}

// 隔离视图跨屏时可能既不改变 CSS 尺寸，也不派发分辨率变化事件。
// 静止曲线仅在前台低频核对像素比，未变化时不测布局、不申请绘制帧。
let scaleCheck: number | undefined;
function checkScale() {
  if (devicePixelRatio !== drawnScale) render();
}
function watchScale() {
  window.clearInterval(scaleCheck);
  if (document.hidden) return;
  checkScale();
  scaleCheck = window.setInterval(checkScale, 1000);
}
document.addEventListener("visibilitychange", watchScale);
watchScale();
const observer = new ResizeObserver(render);
observer.observe(plot);
window.addEventListener("pagehide", stopReading, { once: true });
const view = connectDerivedView({
  onSession(snapshot) {
    sessionId = snapshot.sessionId + " @ " + snapshot.sessionEpoch;
    setText(
      source,
      (current.locale === "zh-CN" ? "会话 " : "Session ") + sessionId,
    );
  },
  onLocale: renderLocale,
  onPage(page, gap) {
    if (gap) latestExpired = BigInt(gap.skippedThrough);
    const changed = trace.append(
      page,
      pendingRows ?? values,
      current.reading,
      formatPosition,
    );
    if (pendingRows) return;
    if (follow.disabled && changed) follow.disabled = false;
    if (changed) refreshWindow();
    else {
      lastExpired = latestExpired;
      lastPosition = trace.lastPosition;
      summary = trace.statistics();
    }
    state = "reading";
    renderStatus();
    // 无有效电压时仍确认这一页并更新缺点，横轴与折线保持原样。
    renderStatistics(changed);
    if (changed) render();
  },
  onError: stopReading,
});
document.documentElement.dataset.theme = view.dark ? "dark" : "light";
renderLocale(view.locale);
