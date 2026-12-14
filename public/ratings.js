import { renderAudienceChart, downloadAudienceChart, downloadAudienceReport } from "./audience-charts.js";

const el = id => document.getElementById(id);
const scores = Array.from({ length: 10 }, (_, i) => i + 1);
const sum = values => values.reduce((a, b) => a + b, 0);
const scoreTotal = counts => sum(counts.map((count, i) => count * (i + 1)));
const rate = (n, d) => d ? (100 * n / d).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + "%" : "—";
let sample = null;
let selected = null;
let loadedSource = "";
let pending;
let charts = {};

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

// Keep the evidence for each source visible independently of the archive's dated audit notes.
const sourceNotes = {
  history: "课程模拟测试使用 Node 客户端提交题库中的选购需求。评分按会话和推荐请求关联，分布已与项目的推荐日志核对。",
  live: "数据来自选购助手已完成的推荐对话以及对应账号提交的评分。同一回答多次评分，以最后一次成功提交的分值为准。"
};

function summaryOf(data) {
  const counts = data.distribution;
  const rated = sum(counts);
  const mean = rated ? (scoreTotal(counts) / rated).toFixed(2) : "—";
  const peak = Math.max(...counts);
  const modes = scores.filter(n => counts[n - 1] === peak).map(n => n + " 分");
  const finding = !rated ? "当前样本暂无已评分对话。" : modes.length === 1
    ? modes[0] + "最多，共 " + peak + " 次，占全部评分的 " + rate(peak, rated) + "。"
    : modes.join("、") + "并列最多，各 " + peak + " 次。";
  const pairs = scores.slice(0, -1).filter(n => counts[n - 1] && counts[n])
    .map(n => ({ first: n, count: counts[n - 1] + counts[n] })).sort((a, b) => b.count - a.count);
  const pair = pairs[0];
  const insight = pair && pair.count !== pairs[1]?.count
    ? pair.first + " 分和 " + (pair.first + 1) + " 分合计 " + pair.count + " 次，占全部评分的 " + rate(pair.count, rated) + "。"
    : finding;
  return { rated, mean, finding, insight, coverage: rate(rated, data.conversations) };
}

function chartBase() {
  return {
    section: "评分洞察",
    sample: sample.label + " · " + sum(sample.distribution) + " 次评分",
    unit: "次"
  };
}

function topicsByVolume() {
  return sample.topics.map(topic => ({
    label: topic.label, counts: topic.counts, total: sum(topic.counts),
    hits: selected === null ? sum(topic.counts) : topic.counts[selected - 1]
  })).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "zh-CN"));
}

function renderCloud(topics) {
  const scope = selected === null ? "全部评分" : selected + " 分";
  const n = selected === null ? sum(sample.distribution) : sample.distribution[selected - 1];
  const unmatched = selected === null ? sum(sample.unmatched) : sample.unmatched[selected - 1];
  const items = topics.filter(t => t.hits > 0).sort((a, b) => b.hits - a.hits)
    .map(t => ({ label: t.label, value: t.hits }));
  charts.cloud = { ...chartBase(), kind: "wordcloud", title: "选购需求词云",
    subtitle: scope + " · " + n + " 次已评分对话", items,
    emptyMessage: n ? "这些评分没有命中预设主题" : "所选分值暂无评分",
    notes: "按需求原文匹配预设主题，字号随命中对话数变化。一次对话可命中多个主题，每个主题只计一次。" };
  renderAudienceChart(el("rtCloud"), charts.cloud);
  let reading = "这一分值范围还没有评分。可以选择其他分值或查看全部。";
  if (n) {
    reading = "这 " + n + " 次对话中，有 " + (n - unmatched) + " 次命中预设主题，" + unmatched + " 次未命中。";
    if (items.length) {
      const top = items.filter(item => item.value === items[0].value);
      reading += top.map(item => "「" + item.label + "」").join("、") + (top.length > 1 ? "并列最多，各有 " : "最常出现，有 ") + items[0].value + " 次。";
    }
  }
  el("rtReading").textContent = reading;
  const table = el("rtRows");
  table.replaceChildren();
  for (const t of [...topics].sort((a, b) => b.hits - a.hits)) {
    if (!t.total) continue;
    const row = document.createElement("tr");
    for (const text of [t.label, t.hits, t.total, (scoreTotal(t.counts) / t.total).toFixed(2) + " / 10"]) row.append(element("td", text));
    table.append(row);
  }
  if (!table.rows.length) {
    const cell = table.insertRow().insertCell();
    cell.colSpan = 4;
    cell.textContent = "尚无命中主题的评分。";
  }
}

function setSelected(value) {
  if (!sample) return;
  selected = value;
  for (const button of el("rtBars").children) button.setAttribute("aria-pressed", String(Number(button.dataset.score) === selected));
  el("rtAll").setAttribute("aria-pressed", String(selected === null));
  renderCloud(topicsByVolume());
}

function renderSample() {
  const { distribution: counts } = sample;
  const { rated, mean, finding, coverage } = summaryOf(sample);
  el("rtPeriod").textContent = sample.conversations + " 次推荐对话 · " + rated + " 次有效评分";
  el("rtSourceName").textContent = sample.label;
  el("rtMean").textContent = mean;
  el("rtCount").textContent = rated.toLocaleString("zh-CN");
  el("rtCoverage").textContent = coverage;
  el("rtHistCaption").textContent = finding;
  const max = Math.max(1, ...counts);
  el("rtBars").replaceChildren(...scores.map(score => {
    const count = counts[score - 1];
    const button = document.createElement("button");
    button.className = "rt-score-btn";
    button.type = "button";
    button.dataset.score = score;
    button.dataset.peak = String(count === max);
    button.setAttribute("aria-label", score + " 分，" + count + " 次，查看需求词云");
    const bar = document.createElement("i");
    bar.setAttribute("aria-hidden", "true");
    bar.style.setProperty("--bar", (100 * count / max) + "%");
    button.append(element("b", count), bar, element("span", score + "分"));
    return button;
  }));
  const topics = topicsByVolume();
  const common = chartBase();
  const columns = scores.map(n => n + "分");
  const heatRows = topics.filter(t => t.total > 0).map(t => ({ label: t.label, values: t.counts }));
  if (sum(sample.unmatched)) heatRows.push({ label: "未命中主题", values: sample.unmatched });
  charts.heat = { ...common, kind: "heatmap", title: "需求主题 × 推荐评分", subtitle: "全部分值 · 同一行横向读，找出该主题的评分集中区间。",
    columns, rows: heatRows, emptyMessage: "这个来源暂无已评分对话",
    notes: "每格为命中该主题且给出该分值的对话数。主题可重叠，不能将各行相加当作对话总数。" };
  charts.distribution = { ...common, kind: "heatmap", title: "评分分布", subtitle: finding,
    columns, rows: [{ label: "对话数", values: counts }], notes: "范围 1–10 分。每个推荐请求最多计一次有效评分。" };
  renderAudienceChart(el("rtHeat"), charts.heat);
  setSelected(selected);
  el("rtMethods").textContent = sourceNotes[loadedSource] + " 评分覆盖率以本来源的推荐对话为分母，平均分只统计已评分对话。词云来自选购需求，表内按当前选定分值列出命中数。";
}

export async function loadRatings(force = false) {
  const source = el("rtSource").value;
  if (!force && sample && source === loadedSource) return;
  pending?.abort();
  const request = new AbortController();
  pending = request;
  if (source !== loadedSource) selected = null;
  sample = null;
  el("rtResults").hidden = true;
  el("rtExport").disabled = true;
  el("rtPeriod").textContent = "按推荐对话统计 1–10 分反馈";
  el("rtStatus").textContent = "正在读取评分记录…";
  try {
    const res = await fetch("/api/admin/ratings?source=" + source, { signal: request.signal, cache: "no-store" });
    if (pending !== request) return;
    if (!res.ok) {
      el("rtStatus").textContent = res.status === 401 || res.status === 403
        ? "请登录店主账号后查看评分。"
        : "评分读取失败，可点「刷新」重试。";
      return;
    }
    const data = await res.json();
    if (pending !== request) return;
    sample = data.dataset;
    loadedSource = source;
    el("rtResults").hidden = false;
    renderSample();
    el("rtCloudDownload").disabled = false;
    el("rtHeatDownload").disabled = false;
    el("rtStatus").textContent = "";
    el("rtExport").disabled = false;
  } catch {
    if (pending !== request) return;
    sample = null;
    el("rtResults").hidden = true;
    el("rtStatus").textContent = "评分读取失败，可点「刷新」重试。";
  } finally {
    if (pending === request) pending = null;
  }
}

async function download(button, which) {
  if (!sample || button.disabled) return;
  const current = sample;
  button.disabled = true;
  el("rtStatus").textContent = "正在生成高清图片…";
  try {
    if (which) await downloadAudienceChart(charts[which]);
    else {
      const { mean, rated, coverage, insight } = summaryOf(sample);
      await downloadAudienceReport([charts.distribution, charts.cloud, charts.heat], {
        title: "选购助手评分报告", sample: sample.label, insightLabel: "评分观察",
        metrics: [{ label: "平均评分", value: mean + " / 10" }, { label: "已评分", value: rated + " 次" },
          { label: "推荐对话", value: sample.conversations + " 次" }, { label: "评分覆盖率", value: coverage }],
        insight, notes: [sourceNotes[loadedSource], "评分按推荐对话去重。词云与热力图使用预设需求主题。"]
      });
    }
    if (current === sample) el("rtStatus").textContent = "图片已生成。";
  } catch {
    if (current === sample) el("rtStatus").textContent = "图片生成失败，请重试。";
  } finally {
    if (current === sample) button.disabled = false;
  }
}

el("rtBars").addEventListener("click", event => {
  const btn = event.target.closest("button[data-score]");
  if (btn) setSelected(Number(btn.dataset.score));
});
el("rtAll").addEventListener("click", () => setSelected(null));
el("rtSource").addEventListener("change", () => loadRatings());
el("rtExport").addEventListener("click", event => download(event.currentTarget));
el("rtCloudDownload").addEventListener("click", event => download(event.currentTarget, "cloud"));
el("rtHeatDownload").addEventListener("click", event => download(event.currentTarget, "heat"));
