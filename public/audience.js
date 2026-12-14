import { renderAudienceChart, downloadAudienceChart, downloadAudienceReport } from "./audience-charts.js";

const el = id => document.getElementById(id);
const pageSize = 15;
let report = null;
let charts = [];
let page = 0;
let request = null;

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

function metric(title, value, note) {
  const card = document.createElement("article");
  card.append(node("span", title), node("strong", value.toLocaleString("zh-CN")), node("small", note));
  return card;
}

function makeCharts(data) {
  const common = {
    period: data.period.start + " 至 " + data.period.end + " · 北京时间",
    sample: (data.dataSource ? data.dataSource + " · " : "") + "注册样本 " + data.totals.registered + " 人",
    unit: "人"
  };
  return [
    { ...common, kind: "bars", title: "用户分群构成", subtitle: "按本期行为优先级，每位注册用户归入一组。",
      items: data.segments.map(s => ({ label: s.label, value: s.count })),
      notes: "判定顺序与图中排序一致。样本为截至统计时的注册账号。" },
    { ...common, kind: "bars", title: "哪些行为有人做？", subtitle: "分别统计做过每项行为的注册用户。",
      items: data.behaviors.map(b => ({ label: b.label, value: b.count })),
      notes: "同一人可出现在多项。咨询、加入清单、打开入口从分析功能上线起记录；小程序付款数据未接入。" },
    { ...common, kind: "trend", title: "每日新增、参与和选购意向", subtitle: "观察活动前后，每天分别有多少人注册或采取行动。",
      labels: data.trend.map(d => d.date),
      series: [["本日新增", "newUsers"], ["本日参与", "active"], ["本日有意向", "intent"]].map(([label, key]) =>
        ({ label, values: data.trend.map(d => d[key]) })),
      notes: "同日同类行为只计一人；同一人可跨日出现。上线前的咨询、清单及进店入口行为未采集。最后一天截至生成时刻。" }
  ];
}

function insight(data) {
  const { totals, segments } = data;
  if (!totals.registered) return ["当前还没有注册样本", "可以从一次班级选品投票开始，邀请同学注册后体验选购，再回来查看他们主动采取了哪些行动。"];
  if (!totals.active) return ["本期还未观察到选购或共创行为", "可邀请新用户用选购助手提出一个真实预算，下次观察咨询人数和加入清单人数是否变化。"];
  const topCount = Math.max(...segments.map(s => s.count));
  const top = segments.filter(s => s.count === topCount);
  const heading = top.length === 1
    ? top[0].label + "人数最多，" + topCount + " 人"
    : top.map(s => s.label).join("、") + "并列最多，各 " + topCount + " 人";
  const action = top.length === 1 ? top[0].action : "可以先选一个群体做小范围运营测试，再观察对应行为人数。";
  return [heading, "本期有 " + totals.active + " 人参与，其中 " + totals.intent + " 人表达选购意向。" + action];
}

function renderCohorts(data) {
  const buckets = [["本期新注册", []], ["期初已注册", []], ["注册日期缺失", []]];
  for (const m of data.members) {
    const index = !m.registeredOn ? 2 : m.registeredOn >= data.period.start ? 0 : 1;
    buckets[index][1].push(m);
  }
  el("audCohorts").replaceChildren(...buckets.filter(([, people], i) => i !== 2 || people.length).map(([label, people]) => {
    const n = people.length;
    const active = people.filter(m => m.activeDays > 0).length;
    const intent = people.filter(m => m.segment === "intent").length;
    return tableRow([label, n + " 人", active + " 人 / " + percentage(active, n), intent + " 人 / " + percentage(intent, n)]);
  }));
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
  el("audKpis").replaceChildren(
    metric("累计注册用户", totals.registered, "截至统计时的账号数"),
    metric("本期新注册", totals.newUsers, "首次注册落在本周期"),
    metric("本期参与用户", totals.active, "占注册用户 " + percentage(totals.active, totals.registered)),
    metric("有选购意向", totals.intent, "占注册用户 " + percentage(totals.intent, totals.registered))
  );
  const [title, body] = insight(data);
  el("audInsightTitle").textContent = title;
  el("audInsightBody").textContent = body;
  charts = makeCharts(data);
  const chartGrid = el("audCharts");
  chartGrid.replaceChildren();
  for (const [index, chart] of charts.entries()) {
    const article = document.createElement("article");
    article.className = "aud-chart";
    const plot = document.createElement("div");
    const footer = document.createElement("footer");
    const button = node("button", "下载此图 PNG");
    button.type = "button";
    button.dataset.chartIndex = index;
    button.setAttribute("aria-label", "下载" + chart.title + " PNG");
    footer.append(button);
    article.append(plot, footer);
    chartGrid.append(article);
    renderAudienceChart(plot, chart);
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
  renderCohorts(data);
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
    else await downloadAudienceReport(charts, {
      title: "天选铺子 · 用户分群与行为报告",
      period: charts[0].period, sample: charts[0].sample,
      notes: ["本期新注册 " + data.totals.newUsers + " 人，参与 " + data.totals.active + " 人，有选购意向 " + data.totals.intent + " 人。", ...insight(data)]
    });
    if (data === report) el("audStatus").textContent = "图片已生成。";
  } catch {
    if (data === report) el("audStatus").textContent = "图片生成失败，可以重新下载。";
  } finally {
    if (data === report) button.disabled = false;
  }
}

el("audDays").addEventListener("change", () => loadAudience());
el("audExport").addEventListener("click", event => exportPng(event.currentTarget));
el("audCharts").addEventListener("click", event => {
  const button = event.target.closest("button[data-chart-index]");
  if (button) exportPng(button, charts[Number(button.dataset.chartIndex)]);
});
el("audRules").addEventListener("click", event => {
  const button = event.target.closest("button[data-segment-id]");
  if (!button) return;
  el("audSegment").value = button.dataset.segmentId;
  el("audSearch").value = "";
  page = 0;
  renderMembers();
  el("audSegment").focus();
});
for (const [id, event] of [["audSearch", "input"], ["audSegment", "change"]]) {
  el(id).addEventListener(event, () => { page = 0; renderMembers(); });
}
el("audPrev").addEventListener("click", () => { page--; renderMembers(); });
el("audNext").addEventListener("click", () => { page++; renderMembers(); });
