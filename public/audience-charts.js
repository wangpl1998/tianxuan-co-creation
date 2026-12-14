// Standalone SVGs keep the same labels and units on screen and in the PNG.
const NS = "http://www.w3.org/2000/svg";
const FONT = '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
const INK = "#183832";
const MUTED = "#49645e";
const TEAL = "#147267";
const COLORS = [TEAL, "#a14d1c", "#4a5daa", "#825185"];
const formats = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const measure = document.createElement("canvas").getContext("2d");

function svgNode(tag, attrs, parent, value) {
  const node = document.createElementNS(NS, tag);
  for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, String(val));
  if (value != null) node.textContent = value;
  if (parent) parent.append(node);
  return node;
}

function textWidth(value, size, weight = 400) {
  measure.font = weight + " " + size + "px " + FONT;
  return measure.measureText(value).width;
}

function label(node, x, y, value, size = 14, options = {}) {
  return svgNode("text", { x, y, fill: INK, "font-size": size, ...options }, node, value);
}

function rule(node, x1, y1, x2, y2, color = "#d6e0dc") {
  svgNode("line", { x1, y1, x2, y2, stroke: color, "stroke-width": 1 }, node);
}

// Wrap at glyph boundaries for Chinese labels and metadata, including narrow phones.
function lines(value, maxWidth, size, weight = 400) {
  const rows = [];
  let row = "";
  for (const char of String(value ?? "")) {
    if (char === "\n" || (row && textWidth(row + char, size, weight) > maxWidth)) {
      rows.push(row.trim());
      row = "";
    }
    if (char !== "\n") row += char;
  }
  if (row.trim()) rows.push(row.trim());
  return rows;
}

function paragraph(node, value, x, top, width, size, step, color = MUTED, weight = 400) {
  for (const line of lines(value, width, size, weight)) {
    label(node, x, top + size, line, size, { fill: color, "font-weight": weight });
    top += step;
  }
  return top;
}

function niceAxis(max, target = 4) {
  const rough = Math.max(max, 1) / target;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const factor = [1, 2, 5, 10].find(n => n * mag >= rough);
  const step = Math.max(1, factor * mag);
  const ticks = Math.max(1, Math.ceil(max / step));
  return { step, ticks, top: ticks * step };
}

function valueOrNull(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function blank(node, width, y, pad) {
  svgNode("rect", { x: pad, y, width: width - pad * 2, height: 72, rx: 8, fill: "#f0f5f2" }, node);
  label(node, width / 2, y + 42, "所选时段暂无可统计记录", 15, { "text-anchor": "middle", fill: MUTED });
  return y + 72;
}

function drawBars(node, chart, width, y, pad) {
  const items = (chart.items || []).filter(item => valueOrNull(item.value) !== null);
  if (!items.length) return blank(node, width, y, pad);
  const narrow = width < 560;
  const axis = niceAxis(Math.max(...items.map(item => item.value)), narrow ? 3 : 5);
  const valuePad = Math.max(36, textWidth(formats.format(axis.top), 14, 700) + 16);
  const labelSpace = narrow ? 0 : Math.min(width * 0.33, Math.max(...items.map(item => textWidth(item.label, 15))) + 20);
  const x = pad + labelSpace;
  const plotWidth = Math.max(1, width - pad - x - valuePad);
  const start = y + 9;
  let baseline = start;
  const plot = svgNode("g", {}, node);
  const grid = svgNode("g", {}, plot);
  for (const item of items) {
    const rows = lines(item.label, narrow ? width - 2 * pad : labelSpace - 10, 15);
    const rowHeight = narrow ? 24 + 20 * rows.length : Math.max(39, 20 * rows.length + 8);
    const center = baseline + (narrow ? rowHeight - 12 : rowHeight / 2);
    rows.forEach((line, index) => {
      const lineY = narrow ? baseline + 13 + index * 20 : center + 5 + (index - (rows.length - 1) / 2) * 20;
      label(plot, pad, lineY, line, 15);
    });
    const barWidth = item.value / axis.top * plotWidth;
    const bar = svgNode("rect", { x, y: center - 7, width: barWidth, height: 14, rx: 3, fill: TEAL }, plot);
    svgNode("title", {}, bar, item.label + " · " + formats.format(item.value) + (chart.unit || ""));
    label(plot, x + barWidth + 7, center + 5, formats.format(item.value), 14, { "font-weight": 700 });
    baseline += rowHeight;
  }
  for (let i = 0; i <= axis.ticks; i++) {
    const tickX = x + plotWidth * i / axis.ticks;
    rule(grid, tickX, start, tickX, baseline + 3, i === 0 ? "#a1b8af" : "#e2eae6");
    label(plot, tickX, baseline + 21, formats.format(i * axis.step), 12, { "text-anchor": "middle", fill: MUTED });
  }
  return baseline + 27;
}

function shortDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.slice(5) : value;
}

function drawTrend(node, chart, width, y, pad) {
  const labels = chart.labels || [];
  const series = chart.series || [];
  const values = series.flatMap(s => (s.values || []).slice(0, labels.length)).map(valueOrNull).filter(v => v !== null);
  if (!labels.length || !values.length) return blank(node, width, y, pad);
  let legendX = pad;
  for (const [index, s] of series.entries()) {
    const color = COLORS[index % COLORS.length];
    const legendWidth = textWidth(s.label, 14) + 36;
    if (legendX > pad && legendX + legendWidth > width - pad) { y += 25; legendX = pad; }
    rule(node, legendX, y + 6, legendX + 15, y + 6, color);
    svgNode("circle", { cx: legendX + 8, cy: y + 6, r: 3.4, fill: color }, node);
    label(node, legendX + 21, y + 11, s.label, 14);
    legendX += legendWidth;
  }
  y += 36;
  const axis = niceAxis(Math.max(...values), 4);
  const left = pad + textWidth(formats.format(axis.top), 12) + 12;
  const right = width - pad - 10;
  const h = width < 520 ? 145 : 183;
  const x = i => labels.length === 1 ? (left + right) / 2 : left + i * (right - left) / (labels.length - 1);
  const posY = v => y + h * (1 - v / axis.top);
  for (let i = 0; i <= axis.ticks; i++) {
    const tickY = posY(i * axis.step);
    rule(node, left, tickY, right, tickY, i === 0 ? "#99afa6" : "#dde7e2");
    label(node, left - 9, tickY + 4, formats.format(i * axis.step), 12, { "text-anchor": "end", fill: MUTED });
  }
  for (const [index, s] of series.entries()) {
    const color = COLORS[index % COLORS.length];
    let path = "";
    let joined = false;
    for (let i = 0; i < labels.length; i++) {
      const v = valueOrNull(s.values?.[i]);
      if (v === null) { joined = false; continue; }
      path += (joined ? " L " : " M ") + x(i) + " " + posY(v);
      // An isolated observation stays visible even in a ninety-day period.
      if (labels.length <= 14 || (!joined && valueOrNull(s.values?.[i + 1]) === null)) {
        svgNode("circle", { cx: x(i), cy: posY(v), r: 3.2, fill: color }, node);
      }
      joined = true;
    }
    svgNode("path", { d: path, fill: "none", stroke: color, "stroke-width": 2.5,
      "stroke-linejoin": "round", "stroke-dasharray": index % 2 ? "7 4" : "none" }, node);
  }
  const tickCount = Math.min(labels.length, Math.max(2, Math.floor((right - left) / 72)));
  for (let t = 0; t < tickCount; t++) {
    const i = tickCount === 1 ? 0 : Math.round(t * (labels.length - 1) / (tickCount - 1));
    label(node, x(i), y + h + 22, shortDate(labels[i]), 12, {
      fill: MUTED, "text-anchor": (tickCount === 1 || (t > 0 && t < tickCount - 1)) ? "middle" : t === 0 ? "start" : "end"
    });
  }
  labels.forEach((day, i) => {
    const start = i === 0 ? left : (x(i - 1) + x(i)) / 2;
    const end = i === labels.length - 1 ? right : (x(i) + x(i + 1)) / 2;
    const band = svgNode("rect", { x: start, y: y - 4, width: end - start, height: h + 8, fill: "transparent" }, node);
    const entries = series.map(s => s.label + " " + (valueOrNull(s.values?.[i]) ?? "—"));
    svgNode("title", {}, band, [day, ...entries].join(" · "));
  });
  return y + h + 30;
}

function chartSvg(chart, width, inReport = false) {
  const pad = width < 520 ? 16 : 30;
  const bodyWidth = width - 2 * pad;
  const node = svgNode("svg", { width, role: "img", "font-family": FONT,
    "aria-label": [chart.title, chart.period, chart.sample, chart.subtitle].filter(Boolean).join("。") });
  const description = chart.kind === "trend"
    ? (chart.labels || []).map((day, i) => day + "，" + (chart.series || []).map(s =>
      s.label + " " + (valueOrNull(s.values?.[i]) ?? "缺失")).join("，"))
    : (chart.items || []).map(item => item.label + " " + (valueOrNull(item.value) ?? "缺失"));
  svgNode("desc", {}, node, [chart.unit && "单位为" + chart.unit, ...description].filter(Boolean).join("。"));
  const bg = svgNode("rect", { width: "100%", height: "100%", fill: "#ffffff" }, node);
  let y = 20;
  if (!inReport) {
    label(node, pad, y + 13, "天选铺子  /  用户分析", 13, { fill: TEAL, "font-weight": 700 });
    y += 28;
  }
  const titleSize = width < 520 ? 22 : 26;
  y = paragraph(node, chart.title, pad, y, bodyWidth, titleSize, titleSize + 8, INK, 700);
  y = paragraph(node, chart.subtitle, pad, y + 3, bodyWidth, 15, 23);
  const meta = [inReport ? "" : chart.period, chart.sample, chart.unit && "单位 · " + chart.unit].filter(Boolean);
  y = paragraph(node, meta.join("　|　"), pad, y + 9, bodyWidth, 13, 20);
  y += 13;
  y = chart.kind === "trend" ? drawTrend(node, chart, width, y, pad) : drawBars(node, chart, width, y, pad);
  if (chart.notes?.length) {
    y += 13;
    rule(node, pad, y, width - pad, y);
    const notes = Array.isArray(chart.notes) ? chart.notes : [chart.notes];
    y += 9;
    for (const note of notes) y = paragraph(node, note, pad, y, bodyWidth, 13, 20);
  }
  const h = Math.ceil(y + 18);
  node.setAttribute("height", h);
  node.setAttribute("viewBox", "0 0 " + width + " " + h);
  bg.setAttribute("height", h);
  return node;
}

const previews = new WeakMap();
const observer = new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    if (!target.isConnected) { observer.unobserve(target); continue; }
    if (contentRect.width > 0) paintPreview(target, Math.floor(contentRect.width));
  }
});

function paintPreview(container, width) {
  const state = previews.get(container);
  if (!state || state.width === width) return;
  const svg = chartSvg(state.chart, Math.max(260, width));
  svg.style.cssText = "display:block;width:100%;height:auto";
  container.replaceChildren(svg);
  state.width = width;
}

export function renderAudienceChart(container, chart) {
  previews.set(container, { chart, width: 0 });
  paintPreview(container, container.clientWidth || 700);
  observer.observe(container);
}

async function pngDownload(node, name) {
  const w = Number(node.getAttribute("width"));
  const h = Number(node.getAttribute("height"));
  // Respect common mobile canvas limits for multi-chart report pages.
  const scale = Math.min(2, 8192 / h, 8192 / w, Math.sqrt(15000000 / (w * h)));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(node)], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("浏览器未能生成图片，请重试。");
    const link = document.createElement("a");
    const pngUrl = URL.createObjectURL(blob);
    link.href = pngUrl;
    link.download = "天选铺子-" + String(name).replace(/[\\/:*?"<>|]/g, "-") + ".png";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(pngUrl), 30000);
    canvas.width = canvas.height = 1;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadAudienceChart(chart) {
  await document.fonts.ready;
  return pngDownload(chartSvg(chart, 960), [chart.title, chart.period].filter(Boolean).join("-"));
}

export async function downloadAudienceReport(charts, meta = {}) {
  if (!charts?.length) throw new Error("暂无可导出的图表。");
  await document.fonts.ready;
  const width = 1000;
  const pad = 24;
  const title = meta.title || "用户分类分析报告";
  const node = svgNode("svg", { width, "font-family": FONT });
  svgNode("rect", { width: "100%", height: "100%", fill: "#eaf0ed" }, node);
  label(node, pad + 4, 42, "天选铺子  /  运营分析", 16, { fill: TEAL, "font-weight": 700 });
  let y = paragraph(node, title, pad, 58, width - 2 * pad, 38, 50, INK, 700);
  y = paragraph(node, [meta.period, meta.sample].filter(Boolean).join("　|　"), pad + 3, y + 4, width - 2 * pad, 18, 27);
  y += 18;
  for (const chart of charts) {
    const panel = chartSvg(chart, width - 2 * pad, Boolean(meta.period && meta.period === chart.period));
    panel.setAttribute("x", pad);
    panel.setAttribute("y", y);
    node.append(panel);
    y += Number(panel.getAttribute("height")) + 16;
  }
  const notes = Array.isArray(meta.notes) ? meta.notes : [meta.notes];
  for (const note of notes) y = paragraph(node, note, pad, y, width - 2 * pad, 15, 22);
  node.setAttribute("height", y + 12);
  node.setAttribute("viewBox", "0 0 " + width + " " + (y + 12));
  return pngDownload(node, [title, meta.period].filter(Boolean).join("-"));
}
