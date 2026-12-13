/// <reference lib="dom" />
import { connectDerivedView } from "@serial-workbench/plugin-sdk/web";
import type { ViewLocale } from "@serial-workbench/plugin-sdk/web";
import { sampleStatistics } from "./sample-statistics";
import { VoltageWindow } from "./sample-window";

const status = document.querySelector<HTMLElement>("#status");
const values = document.querySelector<HTMLTableSectionElement>("#values");
const statistics = document.querySelector<HTMLDListElement>("#statistics");
const plot = document.querySelector<HTMLCanvasElement>("#plot");
const paint = plot?.getContext("2d");
if (!status || !values || !statistics || !plot || !paint)
  throw new Error("Chart layout is missing");

const trace = new VoltageWindow();
const { samples } = trace;
let lost = false;
let state: "waiting" | "reading" | "stopped" = "waiting";
let summary = sampleStatistics([], trace.expectedCount);

function createFormats(locale: ViewLocale) {
  return {
    locale,
    number: new Intl.NumberFormat(locale, { maximumFractionDigits: 5 }),
    detail: new Intl.NumberFormat(locale, { maximumSignificantDigits: 8 }),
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

// 同一采样点会跨页保留，序号只解析一次。淘汰后不再持有该点。
const coordinates = new WeakMap<
  (typeof samples)[number],
  { position: bigint; x: number; y: number }
>();

function draw(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const { width, height } = canvas.getBoundingClientRect();
  const scale = devicePixelRatio || 1;
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  context.scale(scale, scale);
  const metrics = summary.metrics;
  if (!metrics || width < 120 || height < 100) return;
  const style = getComputedStyle(canvas);
  const left = 56,
    right = width - 16,
    top = 18,
    bottom = height - 31;
  const { minimum: low, maximum: high } = metrics;
  const padding = (high - low) * 0.06 || 0.5;
  const min = low - padding,
    max = high + padding;
  const first = trace.firstPosition;
  const last = trace.lastPosition;
  const span = Number(last - first) || 1;
  const y = (value: number) =>
    bottom - ((value - min) / (max - min)) * (bottom - top);

  context.font = "12px system-ui";
  context.textAlign = "right";
  context.textBaseline = "middle";
  context.fillStyle = style.getPropertyValue("--muted");
  context.strokeStyle = style.getPropertyValue("--grid");
  for (let tick = 0; tick <= 4; tick++) {
    const value = min + ((max - min) * tick) / 4;
    const line = y(value);
    context.beginPath();
    context.moveTo(left, line);
    context.lineTo(right, line);
    context.stroke();
    context.fillText(current.number.format(value), left - 8, line);
  }
  context.textAlign = "left";
  context.fillText(String(first), left, bottom + 17);
  if (last !== first) {
    context.textAlign = "right";
    context.fillText(String(last), right, bottom + 17);
  }
  context.strokeStyle = style.getPropertyValue("--trace");
  context.fillStyle = context.strokeStyle;
  context.lineWidth = 2;
  context.beginPath();
  let previous: bigint | undefined;
  for (const sample of samples) {
    let point = coordinates.get(sample);
    if (!point) {
      point = { position: BigInt(sample.position), x: 0, y: 0 };
      coordinates.set(sample, point);
    }
    point.x = left + (Number(point.position - first) / span) * (right - left);
    point.y = y(sample.voltage);
    if (previous === undefined || point.position !== previous + 1n)
      context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
    previous = point.position;
  }
  context.stroke();
  for (const sample of samples) {
    const { x, y } = coordinates.get(sample)!;
    context.beginPath();
    context.arc(x, y, 2.5, 0, Math.PI * 2);
    context.fill();
  }
}

const render = () => draw(plot, paint);
function renderStatus() {
  if (!status) return;
  const zh = current.locale === "zh-CN";
  if (state === "stopped") {
    setText(status, zh ? "图表读取已停止" : "Chart reading stopped");
  } else if (state === "waiting") {
    setText(status, zh ? "正在等待样本…" : "Waiting for samples…");
  } else {
    setText(
      status,
      zh
        ? `${samples.length} 个样本${lost ? " · 早期数据已过期" : ""}`
        : `${samples.length} samples${lost ? " · Earlier data expired" : ""}`,
    );
  }
}

function renderStatistics() {
  const { number, detail, percentage } = current;
  const { metrics, missingCount, expectedCount, missingRate } = summary;
  for (const row of rows) {
    if (row.key === "valid") {
      setText(row.value, detail.format(summary.validCount));
    } else if (row.key === "missing") {
      const missing = `${number.format(missingCount)} / ${number.format(expectedCount)}`;
      setText(
        row.value,
        missingRate === undefined
          ? missing
          : `${missing} (${percentage.format(missingRate)})`,
      );
    } else {
      const value = metrics?.[row.key];
      setText(
        row.value,
        value === undefined ? "—" : `${detail.format(value)} V`,
      );
    }
  }
}

function renderLocale(locale: ViewLocale) {
  current = formats[locale] ??= createFormats(locale);
  const zh = locale === "zh-CN";
  for (const row of rows) setText(row.term, row[locale]);

  document.documentElement.lang = locale;
  document.title = zh ? "电压曲线" : "Voltage trace";
  const labels = {
    heading: document.title,
    samples: zh ? "样本值" : "Sample values",
    position: zh ? "序号" : "Position",
    voltage: zh ? "电压（V）" : "Voltage (V)",
    "statistics-label": zh ? "统计" : "Statistics",
    "statistics-scope": zh
      ? "按当前图表的派生样本序号计数，包括过期序号和无效样本。发布前的丢失没有派生序号。"
      : "Counts positions in the current derived sample range, including expired positions and invalid samples. Loss before publication has no derived position.",
  };
  for (const [id, label] of Object.entries(labels)) {
    const element = document.getElementById(id);
    if (element) setText(element, label);
  }
  plot?.setAttribute(
    "aria-label",
    zh ? "按序号显示电压" : "Voltage by sample position",
  );
  samples.forEach((sample, index) => {
    const cell = values?.rows[index]?.cells[1];
    if (cell) setText(cell, current.number.format(sample.voltage));
  });
  renderStatus();
  renderStatistics();
  render();
}

const observer = new ResizeObserver(render);
observer.observe(plot);
window.addEventListener("pagehide", () => observer.disconnect(), {
  once: true,
});
const view = connectDerivedView({
  onSession() {},
  onLocale: renderLocale,
  onPage(page, gap) {
    lost ||= gap !== undefined;
    trace.append(page, values, current.number);
    summary = sampleStatistics(
      samples.map(({ voltage }) => voltage),
      trace.expectedCount,
    );
    state = "reading";
    renderStatus();
    renderStatistics();
    render();
  },
  onError() {
    state = "stopped";
    renderStatus();
  },
});
document.documentElement.dataset.theme = view.dark ? "dark" : "light";
renderLocale(view.locale);
