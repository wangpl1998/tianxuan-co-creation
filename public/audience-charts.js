// Standalone SVGs keep the same labels and units on screen and in the PNG.
const NS = "http://www.w3.org/2000/svg";
const FONT = '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
const INK = "#173e34";
const MUTED = "#4d6359";
const TEAL = "#147359";
const GOLD = "#ab6919";
const COLORS = [TEAL, GOLD, "#476aaf"];
const GROUP_COLORS = ["#126a50", "#3e8686", "#b77329", "#80965c", "#a7b4ab"];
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
  const closing = /^[，。！？；：、）》】」』”’％,.!?;:%]$/u;
  const opening = /^[（《【「『“‘]$/u;
  for (const char of String(value ?? "")) {
    if (char === "\n") {
      rows.push(row.trim());
      row = "";
      continue;
    }
    if (row && textWidth(row + char, size, weight) > maxWidth) {
      const previous = Array.from(row.trimEnd());
      let carry = "";
      // Keep a closing mark with its preceding glyph, and opening marks with the next phrase.
      if (closing.test(char)) {
        while (previous.length > 1 && closing.test(previous.at(-1))) carry = previous.pop() + carry;
        if (previous.length > 1) carry = previous.pop() + carry;
      }
      while (previous.length > 1 && opening.test(previous.at(-1))) carry = previous.pop() + carry;
      rows.push(previous.join("").trim());
      row = carry;
    }
    row += char;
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

const percent = (value, total) => total ? (100 * value / total).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "%" : "—";

function box(node, x, y, width, height, fill, rx = 0) {
  return svgNode("rect", { x, y, width, height, rx, fill }, node);
}

function drawComposition(node, chart, width, y, pad) {
  const items = (chart.items || []).filter(item => valueOrNull(item.value) !== null);
  if (!items.length) return blank(node, width, y, pad);
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const content = width - 2 * pad;
  const sideBySide = content >= 445;
  const diameter = sideBySide ? Math.min(212, content * 0.36) : 154;
  const radius = diameter * .40;
  const stroke = diameter * .137;
  const legendX = sideBySide ? pad + diameter + 24 : pad;
  const right = width - pad;
  const countCol = right - Math.max(65, textWidth("100%", 15, 700) + 18);
  const nameWidth = Math.max(65, countCol - legendX - textWidth(formats.format(total), 15) - 30);
  const rows = items.map(item => lines(item.label, nameWidth, 15));
  const rowHeight = rows.map(row => Math.max(31, row.length * 20 + 8));
  const legendHeight = 25 + rowHeight.reduce((sum, height) => sum + height, 0);
  const ringY = y + diameter / 2 + (sideBySide ? Math.max(0, (legendHeight - diameter) / 2) : 0);
  const ringX = sideBySide ? pad + diameter / 2 : width / 2;
  const circumference = 2 * Math.PI * radius;
  const ring = { cx: ringX, cy: ringY, r: radius, fill: "none", "stroke-width": stroke };
  svgNode("circle", { ...ring, stroke: "#e3e9e3" }, node);
  let offset = 0;
  items.forEach((item, i) => {
    if (!item.value) return;
    const length = item.value / total * circumference;
    const arc = svgNode("circle", { ...ring, stroke: GROUP_COLORS[i % GROUP_COLORS.length],
      "stroke-dasharray": length + " " + Math.max(0, circumference - length), "stroke-dashoffset": -offset,
      transform: "rotate(-90 " + ringX + " " + ringY + ")" }, node);
    svgNode("title", {}, arc, item.label + " · " + item.value + " 人 · " + percent(item.value, total));
    offset += length;
  });
  const centerLabel = formats.format(total);
  const centerSize = Math.min(40, radius * 1.40 / Math.max(1, textWidth(centerLabel, 1, 700)));
  label(node, ringX, ringY + 6, centerLabel, centerSize, { "text-anchor": "middle", "font-weight": 700 });
  label(node, ringX, ringY + 28, "注册用户", 13, { "text-anchor": "middle", fill: MUTED });
  let lineY = y + (sideBySide ? Math.max(0, (diameter - legendHeight) / 2) : diameter + 15);
  label(node, legendX, lineY + 13, "用户群", 12, { fill: MUTED });
  label(node, countCol, lineY + 13, "人数", 12, { fill: MUTED, "text-anchor": "end" });
  label(node, right, lineY + 13, "占比", 12, { fill: MUTED, "text-anchor": "end" });
  lineY += 23;
  items.forEach((item, i) => {
    rule(node, legendX, lineY, right, lineY, "#e3e8e1");
    const middle = lineY + rowHeight[i] / 2;
    box(node, legendX, middle - 4, 9, 9, GROUP_COLORS[i % GROUP_COLORS.length], 2);
    rows[i].forEach((row, r) => label(node, legendX + 16, middle + 5 + (r - (rows[i].length - 1) / 2) * 20, row, 15));
    label(node, countCol, middle + 5, formats.format(item.value), 15, { "text-anchor": "end", "font-weight": 700 });
    label(node, right, middle + 5, percent(item.value, total), 14, { "text-anchor": "end", fill: MUTED });
    lineY += rowHeight[i];
  });
  return Math.max(ringY + diameter / 2, lineY) + 5;
}

function drawCohorts(node, chart, width, y, pad) {
  const groups = chart.cohorts || [];
  if (!groups.length) return blank(node, width, y, pad);
  const inner = width - 2 * pad;
  const columns = Math.min(groups.length, Math.max(1, Math.floor((inner + 14) / 274)));
  const cellW = (inner - (columns - 1) * 14) / columns;
  const cellH = 160;
  groups.forEach((group, i) => {
    const x = pad + (i % columns) * (cellW + 14);
    const top = y + Math.floor(i / columns) * (cellH + 12);
    box(node, x, top, cellW, cellH, "#f3f6f2", 10);
    label(node, x + 15, top + 26, group.label, 17, { "font-weight": 700 });
    label(node, x + 15, top + 48, "注册样本 " + formats.format(group.total) + " 人", 13, { fill: MUTED });
    [["参与率", group.active, TEAL], ["意向率", group.intent, GOLD]].forEach(([name, value, color], j) => {
      const rowY = top + 78 + j * 53;
      label(node, x + 15, rowY, name, 14);
      const available = group.total > 0 && valueOrNull(value) !== null;
      const readout = available ? percent(value, group.total) + " · " + formats.format(value) + " 人" : "—";
      label(node, x + cellW - 15, rowY, readout, 14, { "text-anchor": "end", fill: color, "font-weight": 700 });
      const railW = cellW - 30;
      if (available) {
        box(node, x + 15, rowY + 9, railW, 6, "#dce5dc", 3);
        box(node, x + 15, rowY + 9, Math.min(1, value / group.total) * railW, 6, color, 3);
      } else {
        svgNode("path", { d: "M " + (x + 15) + " " + (rowY + 11) + " h " + railW, stroke: "#a8b8ab", "stroke-dasharray": "3 5" }, node);
      }
    });
  });
  return y + Math.ceil(groups.length / columns) * (cellH + 12) - 7;
}

function blank(node, width, y, pad) {
  svgNode("rect", { x: pad, y, width: width - pad * 2, height: 72, rx: 8, fill: "#f0f5f2" }, node);
  label(node, width / 2, y + 42, "所选时段暂无可统计记录", 15, { "text-anchor": "middle", fill: MUTED });
  return y + 72;
}

function drawBars(node, chart, width, y, pad) {
  const items = (chart.items || []).filter(item => valueOrNull(item.value) !== null).sort((a, b) => b.value - a.value);
  if (!items.length) return blank(node, width, y, pad);
  const narrow = width < 390;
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
    box(plot, x, center - 5, plotWidth, 10, "#eff3ef", 5);
    const bar = box(plot, x, center - 5, barWidth, 10, item.value === items[0].value ? INK : "#438875", 5);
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

function drawTrend(node, chart, width, y, pad, preview) {
  const labels = chart.labels || [];
  const series = chart.series || [];
  const values = series.flatMap(s => (s.values || []).slice(0, labels.length)).map(valueOrNull).filter(v => v !== null);
  if (!labels.length || !values.length) return blank(node, width, y, pad);
  let legendX = pad;
  for (const [index, s] of series.entries()) {
    const color = COLORS[index % COLORS.length];
    const legendWidth = textWidth(s.label, 14) + 36;
    if (legendX > pad && legendX + legendWidth > width - pad) { y += 25; legendX = pad; }
    svgNode("line", { x1: legendX, x2: legendX + 15, y1: y + 6, y2: y + 6,
      stroke: color, "stroke-width": 2.5, "stroke-dasharray": ["none", "6 3", "2 3"][index % 3] }, node);
    svgNode("circle", { cx: legendX + 8, cy: y + 6, r: 3.4, fill: color }, node);
    label(node, legendX + 21, y + 11, s.label, 14);
    legendX += legendWidth;
  }
  y += 36;
  const axis = niceAxis(Math.max(...values), 4);
  const left = pad + textWidth(formats.format(axis.top), 12) + 12;
  const right = width - pad - 10;
  const h = width < 520 ? 164 : 199;
  const x = i => labels.length === 1 ? (left + right) / 2 : left + i * (right - left) / (labels.length - 1);
  const posY = v => y + h * (1 - v / axis.top);
  box(node, left, y, right - left, h, "#f7f9f5", 2);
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
    svgNode("path", { d: path, fill: "none", stroke: color, "stroke-width": 2.8,
      "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-dasharray": ["none", "7 5", "1 5"][index % 3] }, node);
  }
  const focus = chart.selectedIndex;
  if (preview && Number.isInteger(focus) && focus >= 0 && focus < labels.length) {
    svgNode("line", { x1: x(focus), y1: y, x2: x(focus), y2: y + h,
      stroke: "#6b7d73", "stroke-width": 1.5, "stroke-dasharray": "4 4" }, node);
    for (const [index, s] of series.entries()) {
      const value = valueOrNull(s.values?.[focus]);
      if (value !== null) svgNode("circle", { cx: x(focus), cy: posY(value), r: 4.5,
        fill: COLORS[index % COLORS.length], stroke: "#fff", "stroke-width": 1.8 }, node);
    }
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

function chartSvg(chart, width, mode = "standalone") {
  const pad = width < 520 ? 16 : 30;
  const bodyWidth = width - 2 * pad;
  const node = svgNode("svg", { width, role: "img", "font-family": FONT,
    "aria-label": [chart.title, chart.period, chart.sample, chart.subtitle].filter(Boolean).join("。") });
  let description = (chart.items || []).map(item => item.label + " " + (valueOrNull(item.value) ?? "缺失"));
  if (chart.kind === "trend") description = (chart.labels || []).map((day, i) =>
    day + "，" + (chart.series || []).map(s => s.label + " " + (valueOrNull(s.values?.[i]) ?? "缺失")).join("，"));
  if (chart.kind === "cohorts") description = (chart.cohorts || []).map(g =>
    g.label + "，样本 " + g.total + " 人，参与率 " + percent(g.active, g.total) + "，意向率 " + percent(g.intent, g.total));
  svgNode("desc", {}, node, [chart.unit && "单位为" + chart.unit, ...description].filter(Boolean).join("。"));
  const bg = svgNode("rect", { width: "100%", height: "100%", fill: "#ffffff" }, node);
  let y = 20;
  if (mode === "standalone") {
    label(node, pad, y + 13, "天选铺子  /  用户分析", 13, { fill: TEAL, "font-weight": 700 });
    y += 28;
  }
  const titleSize = width < 520 ? 22 : 26;
  y = paragraph(node, chart.title, pad, y, bodyWidth, titleSize, titleSize + 8, INK, 700);
  y = paragraph(node, chart.subtitle, pad, y + 3, bodyWidth, 15, 23);
  const standalone = mode === "standalone";
  const meta = [standalone && chart.period, standalone && chart.sample, chart.unit && "单位 · " + chart.unit].filter(Boolean);
  y = paragraph(node, meta.join("　|　"), pad, y + 9, bodyWidth, 13, 20);
  y += 13;
  const draw = { composition: drawComposition, cohorts: drawCohorts, trend: drawTrend, bars: drawBars }[chart.kind] || drawBars;
  y = draw(node, chart, width, y, pad, mode === "preview");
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
  const svg = chartSvg(state.chart, Math.max(260, width), "preview");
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
  return pngDownload(chartSvg(chart, 1080), [chart.title, chart.period].filter(Boolean).join("-"));
}

function reportCover(node, meta, width, pad) {
  const cover = box(node, 0, 0, width, 1, INK);
  const inner = width - 2 * pad;
  label(node, pad, 39, "天选铺子  /  运营分析", 16, { fill: "#f3cc80", "font-weight": 700 });
  const title = (meta.title || "用户分类分析报告").replace(/^天选铺子\s*[·/]\s*/, "");
  let y = paragraph(node, title, pad, 55, inner, 40, 53, "#fbfbf2", 700);
  const source = meta.sample?.includes(meta.source) ? "" : meta.source;
  const info = [meta.period, source, meta.sample, meta.generatedAt && "更新于 " + meta.generatedAt].filter(Boolean);
  y = paragraph(node, info.join("　/　"), pad, y + 8, inner, 15, 24, "#c9dcd1");
  const metrics = meta.metrics || [];
  if (metrics.length) {
    y += 16;
    rule(node, pad, y, width - pad, y, "#547166");
    const cols = Math.min(4, metrics.length);
    const cellW = inner / cols;
    for (let first = 0; first < metrics.length; first += cols) {
      let bottom = y;
      for (const [index, metric] of metrics.slice(first, first + cols).entries()) {
        const x = pad + index * cellW;
        const body = cellW - 25;
        let lineY = paragraph(node, metric.label, x, y + 18, body, 15, 22, "#c9dcd1");
        lineY = paragraph(node, metric.value, x, lineY + 3, body, 32, 39, "#fff8e8", 700);
        lineY = paragraph(node, metric.note, x, lineY + 5, body, 13, 19, "#c9dcd1");
        bottom = Math.max(bottom, lineY);
      }
      y = bottom;
    }
  }
  cover.setAttribute("height", y + 24);
  return y + 24;
}

function reportInsights(node, meta, y, width, pad) {
  const entries = [["本期观察", meta.insight], ["运营建议", meta.action]].filter(([, value]) => value);
  if (!entries.length) return y;
  const panel = box(node, pad, y, width - pad * 2, 1, "#e3ece2", 12);
  const colW = (width - 2 * pad) / entries.length;
  let bottom = y;
  entries.forEach(([title, value], index) => {
    const x = pad + index * colW + 20;
    label(node, x, y + 30, title, 15, { fill: TEAL, "font-weight": 700 });
    bottom = Math.max(bottom, paragraph(node, value, x, y + 40, colW - 40, 17, 26, INK));
  });
  panel.setAttribute("height", bottom - y + 18);
  return bottom + 36;
}

export async function downloadAudienceReport(charts, meta = {}) {
  if (!charts?.length) throw new Error("暂无可导出的图表。");
  await document.fonts.ready;
  const width = 1200;
  const pad = 32;
  const inner = width - 2 * pad;
  const gap = 16;
  const node = svgNode("svg", { width, "font-family": FONT });
  box(node, 0, 0, "100%", "100%", "#f0f3ee");
  let y = reportCover(node, meta, width, pad) + 20;
  y = reportInsights(node, meta, y, width, pad);
  const groups = [];
  const compact = charts.filter(c => ["composition", "bars"].includes(c.kind));
  if (compact.length === 2) groups.push(compact);
  for (const chart of charts) {
    if (!groups.some(row => row.includes(chart))) groups.push([chart]);
  }
  for (const group of groups) {
    const panelW = (inner - (group.length - 1) * gap) / group.length;
    const panels = group.map(chart => chartSvg(chart, panelW, "report"));
    const height = Math.max(...panels.map(svg => Number(svg.getAttribute("height"))));
    for (const [index, panel] of panels.entries()) {
      const x = pad + index * (panelW + gap);
      box(node, x, y, panelW, height, "#fff");
      panel.setAttribute("x", x);
      panel.setAttribute("y", y);
      node.append(panel);
    }
    y += height + gap;
  }
  const notes = Array.isArray(meta.notes) ? meta.notes : [meta.notes];
  for (const note of notes) y = paragraph(node, note, pad, y, inner, 14, 21);
  node.setAttribute("height", y + 12);
  node.setAttribute("viewBox", "0 0 " + width + " " + (y + 12));
  return pngDownload(node, [meta.title || "用户分类分析报告", meta.period].filter(Boolean).join("-"));
}
