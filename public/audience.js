import { renderAudienceChart, downloadAudienceChart, downloadAudienceReport } from "./audience-charts.js";

const el = id => document.getElementById(id);
const pageSize = 15;
let report = null;
let charts = [];
let page = 0;
let request = null;
let slide = 0;
let preferredFocus = "";

function percentage(count, total) {
  return total ? (100 * count / total).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "%" : "—";
}

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function tableRow(values) {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement("td");
    cell.append(value);
    row.append(cell);
  }
  return row;
}

function metricsFor({ totals: t }) {
  return [
    { label: "累计注册", value: t.registered, note: "截至统计时的账号" },
    { label: "本期新增", value: t.newUsers, note: "本期首次注册的账号" },
    { label: "本期参与", value: t.active, note: t.registered ? "占注册用户 " + percentage(t.active, t.registered) : "暂无注册样本" },
    { label: "选购意向", value: t.intent, note: t.active ? "占参与用户 " + percentage(t.intent, t.active) : "暂无参与样本" }
  ];
}

function metric({ label, value, note }) {
  const card = document.createElement("article");
  const count = node("strong", value.toLocaleString("zh-CN"));
  count.append(node("em", "人"));
  card.append(node("span", label), count, node("small", note));
  return card;
}

function makeCharts(data) {
  const common = {
    period: data.period.start + " 至 " + data.period.end + " · 北京时间",
    sample: (data.dataSource ? data.dataSource + " · " : "") + "注册样本 " + data.totals.registered + " 人",
    unit: "人"
  };
  return [
    { ...common, kind: "composition", title: "用户分群构成", subtitle: "五类人群，各占注册样本多少？",
      items: data.segments.map(s => ({ label: s.label, value: s.count })),
      notes: "判定顺序与图中排序一致。样本为截至统计时的注册账号。" },
    { ...common, kind: "bars", title: "站内行为排行", subtitle: "做过每项行为的用户数，按人数排序。",
      items: data.behaviors.map(b => ({ label: b.label, value: b.count })),
      notes: "同一人可出现在多项。咨询、加入清单、打开入口从分析功能上线起记录；小程序付款数据未接入。" },
    { ...common, kind: "trend", title: "每天的参与变化", subtitle: "按自然日查看新增、参与和意向人数。",
      labels: data.trend.map(d => d.date),
      series: [["本日新增", "newUsers"], ["本日参与", "active"], ["本日有意向", "intent"]].map(([label, key]) =>
        ({ label, values: data.trend.map(d => d[key]) })),
      notes: "同日同类行为只计一人，同一人可跨日出现。上线前的咨询、清单和进店行为未采集。最后一天截至生成时刻。" },
    { ...common, kind: "cohorts", title: "新老用户的参与差异", subtitle: "在各自人群中，有多少人参与或表达了选购意向？",
      unit: "%", cohorts: cohortCounts(data),
      notes: "参与率和意向率分别以各组注册人数为分母。新用户按周期内首次注册识别，剔除匿名浏览。" }
  ];
}

function focusReading(data) {
  const group = data.segments.find(s => s.id === el("audFocus").value);
  if (!group || !data.totals.registered) return { title: "等待第一位注册用户", body: "邀请同学带着一个真实的预算体验选购，这里会显示他们采取的行动。" };
  const titles = {
    intent: " 人表达了选购意向", creator: " 人参与了礼盒共创",
    engaged: " 人咨询了助手或参与互动", new: " 位新用户尚无参与记录", unobserved: " 个账号本期无行为记录"
  };
  if (!group.count) return { group, title: group.label + " · 本期 0 人", body: "当前周期内没有账号符合该组条件。可切换观察人群或分析周期。" };
  return { group, title: group.count + titles[group.id], body: "占注册用户 " + percentage(group.count, data.totals.registered) + "。" + group.action };
}

function cohortCounts(data) {
  const buckets = ["本期新注册", "期初已注册", "注册日未知"].map(label => ({ label, total: 0, active: 0, intent: 0 }));
  for (const m of data.members) {
    const index = !m.registeredOn ? 2 : m.registeredOn >= data.period.start ? 0 : 1;
    const bucket = buckets[index];
    bucket.total++;
    if (m.activeDays) bucket.active++;
    if (m.segment === "intent") bucket.intent++;
  }
  return buckets.filter((b, i) => i !== 2 || b.total);
}

function renderFocus() {
  if (!report) return;
  const { group, title, body } = focusReading(report);
  el("audInsightTitle").textContent = title;
  el("audInsightBody").textContent = body;
  el("audFocusMembers").disabled = !group?.count;
}

function showMembers(groupId) {
  el("audSegment").value = groupId;
  el("audSearch").value = "";
  page = 0;
  renderMembers();
  el("audSegment").focus({ preventScroll: true });
  el("audMemberPanel").scrollIntoView({ block: "start" });
}

function trendReader(chart, plot) {
  const wrap = document.createElement("div");
  wrap.className = "aud-trend-reader";
  const label = node("label", "逐日读数");
  const date = document.createElement("time");
  const slider = document.createElement("input");
  slider.type = "range";
  slider.id = "audDateSlider";
  label.htmlFor = slider.id;
  slider.min = "0";
  slider.max = String(chart.labels.length - 1);
  slider.value = slider.max;
  const row = node("p", "");
  function selectDay() {
    const index = Number(slider.value);
    date.textContent = date.dateTime = chart.labels[index];
    slider.setAttribute("aria-valuetext", chart.labels[index]);
    row.textContent = chart.series.map(s => s.label + " " + s.values[index] + " 人").join("　·　");
    renderAudienceChart(plot, { ...chart, selectedIndex: index });
  }
  selectDay();
  slider.addEventListener("input", selectDay);
  wrap.append(label, date, slider, row);
  return wrap;
}

function renderMembers() {
  if (!report) return;
  const group = el("audSegment").value;
  const query = el("audSearch").value.trim().toLowerCase();
  const filtered = report.members.filter(m => (!group || m.segment === group) && m.username.toLowerCase().includes(query));
  const groupNames = new Map(report.segments.map(s => [s.id, s.label]));
  const behaviorNames = new Map(report.behaviors.map(b => [b.id, b.label]));
  const maxPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  page = Math.min(page, maxPage);
  const rows = filtered.slice(page * pageSize, (page + 1) * pageSize).map(m => tableRow([
    m.username, groupNames.get(m.segment), m.registeredOn || "未知", m.lastActiveOn || "—",
    m.activeDays + " 天", m.behaviors.map(b => behaviorNames.get(b)).join("、") || "—"
  ]));
  el("audMembers").replaceChildren(...rows);
  el("audMemberCount").textContent = filtered.length
    ? "共 " + filtered.length + " 人 · 第 " + (page + 1) + " / " + (maxPage + 1) + " 页" : "没有符合条件的账号";
  el("audPrev").disabled = page === 0;
  el("audNext").disabled = page === maxPage;
}

function renderReport(data) {
  const { totals, period } = data;
  const generated = new Date(period.generatedAt).toLocaleTimeString("zh-CN", { timeZone: period.timezone, hour12: false });
  el("audPeriod").textContent = period.start + " 至 " + period.end + "（北京时间） · " + (data.dataSource || "注册用户") + " · 更新于 " + generated;
  el("audKpis").replaceChildren(...metricsFor(data).map(metric));
  // Start with the largest observed group. With equal counts, retain the published segment priority.
  el("audFocus").replaceChildren(...data.segments.map(s => new Option(s.label, s.id)));
  const largest = data.segments.reduce((previous, group) => group.count > previous.count ? group : previous);
  el("audFocus").value = data.segments.some(group => group.id === preferredFocus) ? preferredFocus : largest.id;
  el("audFocus").disabled = !totals.registered;
  renderFocus();
  charts = makeCharts(data);
  const chartGrid = el("audCharts");
  chartGrid.replaceChildren();
  for (const [index, chart] of charts.entries()) {
    const article = document.createElement("article");
    article.className = "aud-chart aud-chart-" + chart.kind;
    const plot = document.createElement("div");
    const footer = document.createElement("footer");
    const button = node("button", "下载此图 ↓");
    button.type = "button";
    button.dataset.chartIndex = index;
    button.setAttribute("aria-label", "下载" + chart.title + " PNG");
    footer.append(button);
    article.append(plot, footer);
    chartGrid.append(article);
    if (chart.kind === "trend") article.insertBefore(trendReader(chart, plot), footer);
    else renderAudienceChart(plot, chart);
    if (chart.kind === "cohorts") {
      const detail = document.createElement("details");
      detail.className = "aud-cohort-detail";
      detail.append(node("summary", "查看各组人数与占比"));
      const table = document.createElement("table");
      const head = table.createTHead().insertRow();
      for (const column of ["人群", "人数", "参与 / 占比", "意向 / 占比"]) head.append(node("th", column));
      const body = table.createTBody();
      for (const c of chart.cohorts) body.append(tableRow([c.label, c.total + " 人",
        c.active + " / " + percentage(c.active, c.total), c.intent + " / " + percentage(c.intent, c.total)]));
      detail.append(table);
      article.insertBefore(detail, footer);
    }
  }
  const oldFilter = el("audSegment").value;
  el("audSegment").replaceChildren(new Option("全部群体", ""), ...data.segments.map(s => new Option(s.label, s.id)));
  el("audSegment").value = oldFilter;
  el("audRules").replaceChildren(...data.segments.map(s => {
    const pick = node("button", s.label);
    pick.type = "button";
    pick.dataset.segmentId = s.id;
    return tableRow([pick, s.count + " 人 / " + percentage(s.count, totals.registered), s.rule, s.action]);
  }));
  page = 0;
  renderMembers();
  el("audScope").textContent = "统计已注册账号；参与至少包含一次图中行为。咨询、加入清单和打开入口从本功能上线起采集；礼盒数据来自留存的作品、支持、评论与想买记录。取消的支持不计入。登录、匿名浏览和微信成交未计入参与。本期有 " + totals.unknownRegistration + " 个账号缺少可用注册日期，保留在总样本中，无法计入新增。";
}

export async function loadAudience(force = false) {
  const days = Number(el("audDays").value);
  if (!force && report?.period.days === days && !request) return;
  request?.abort();
  const current = new AbortController();
  request = current;
  report = null;
  charts = [];
  el("audStatus").textContent = "正在读取本期数据…";
  el("audExport").disabled = true;
  el("audPresent").disabled = true;
  if (el("audProjection").open) el("audProjection").close();
  el("audResults").hidden = true;
  try {
    const response = await fetch("/api/admin/audience?days=" + days, { signal: current.signal, cache: "no-store" });
    const data = await response.json();
    if (current !== request) return;
    if (!response.ok) throw new Error(data.error || "读取用户分析失败。");
    report = data;
    el("audResults").hidden = false;
    renderReport(data);
    el("audExport").disabled = false;
    el("audPresent").disabled = false;
    el("audStatus").textContent = "";
  } catch (error) {
    if (request !== current) return;
    report = null;
    charts = [];
    el("audResults").hidden = true;
    el("audStatus").textContent = error.message + " 可点「刷新」重新读取。";
  } finally {
    if (request === current) request = null;
  }
}

async function exportPng(button, chart) {
  if (!report || button.disabled) return;
  const data = report;
  button.disabled = true;
  el("audStatus").textContent = "正在生成高清图片…";
  try {
    if (chart) await downloadAudienceChart(chart);
    else {
      const focus = focusReading(data);
      await downloadAudienceReport(charts, {
        title: "用户分群与行为报告",
        period: charts[0].period, sample: charts[0].sample,
        source: data.dataSource, generatedAt: new Date(data.period.generatedAt).toLocaleString("zh-CN", { timeZone: data.period.timezone, hour12: false }) + " 北京时间",
        metrics: metricsFor(data).map(m => ({ ...m, value: m.value + " 人" })),
        insight: focus.title, action: focus.body,
        notes: ["统计对象为注册账号。选购意向来自站内行为，小程序付款数据未接入。"]
      });
    }
    if (data === report) el("audStatus").textContent = "图片已生成。";
  } catch {
    if (data === report) el("audStatus").textContent = "图片生成失败，可以重新下载。";
  } finally {
    if (data === report) button.disabled = false;
  }
}

function showSlide(index) {
  slide = Math.max(0, Math.min(charts.length - 1, index));
  const chart = charts[slide];
  renderAudienceChart(el("audProjectionPlot"), chart);
  el("audProjectionPeriod").textContent = chart.period + " · " + chart.sample;
  el("audSlideCount").textContent = (slide + 1) + " / " + charts.length + "　" + chart.title;
  el("audSlidePrev").disabled = slide === 0;
  el("audSlideNext").disabled = slide === charts.length - 1;
}

el("audPresent").addEventListener("click", () => {
  if (!charts.length) return;
  el("audProjection").showModal();
  showSlide(0);
});
el("audProjectionClose").addEventListener("click", () => el("audProjection").close());
el("audSlidePrev").addEventListener("click", () => showSlide(slide - 1));
el("audSlideNext").addEventListener("click", () => showSlide(slide + 1));
el("audProjection").addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  showSlide(slide + (event.key === "ArrowLeft" ? -1 : 1));
});

el("audDays").addEventListener("change", () => loadAudience());
el("audFocus").addEventListener("change", event => {
  preferredFocus = event.target.value;
  renderFocus();
});
el("audFocusMembers").addEventListener("click", () => showMembers(el("audFocus").value));
el("audExport").addEventListener("click", event => exportPng(event.currentTarget));
el("audCharts").addEventListener("click", event => {
  const button = event.target.closest("button[data-chart-index]");
  if (button) exportPng(button, charts[Number(button.dataset.chartIndex)]);
});
el("audRules").addEventListener("click", event => {
  const button = event.target.closest("button[data-segment-id]");
  if (!button) return;
  showMembers(button.dataset.segmentId);
});
for (const [id, event] of [["audSearch", "input"], ["audSegment", "change"]]) {
  el(id).addEventListener(event, () => { page = 0; renderMembers(); });
}
el("audPrev").addEventListener("click", () => { page--; renderMembers(); });
el("audNext").addEventListener("click", () => { page++; renderMembers(); });
