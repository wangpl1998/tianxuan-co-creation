import { IMPORT_BYTES, IMPORT_ROWS, SOURCES, parseArchive, prepareArchive } from "./chat-archive.js";

const el = id => document.getElementById(id);
const modes = new Map(Object.entries({
  llm: "智能推荐", chat: "日常咨询", search: "商品查询", no_match: "未匹配", local: "本地推荐", planner: "选购试算"
}));
const scopeNotes = {
  course: "课堂模拟题库，仅用于评估推荐效果，不计入店铺新咨询。",
  test: "程序发出的测试请求，单独统计。",
  history: "从历史文件恢复的咨询。账号已隐藏，无法据此判断购买或成交。",
  live: "选购助手新增的非程序测试对话。每次提问计一条，评分以最后一次为准。"
};
const pageSize = 25;

function node(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function chatRow(entry) {
  const row = document.createElement("tr");
  const user = row.insertCell();
  const session = entry.sessionNumber ? "会话 " + String(entry.sessionNumber).padStart(2, "0") : "匿名会话";
  user.append(node("strong", entry.user || session));
  if (entry.user) user.append(node("small", session));
  const details = document.createElement("details");
  details.append(node("summary", entry.userInput));
  const reply = node("div", "", "chat-answer");
  reply.append(node("b", "助手回答"));
  const answer = document.createElement("p");
  const text = entry.assistantText || "这条记录没有保存回答。";
  // Interpret bold labels only, never render model or uploaded text as HTML.
  for (const [i, chunk] of text.split(/\*\*([^*\n]+)\*\*/g).entries()) {
    answer.append(i % 2 ? node("strong", chunk) : document.createTextNode(chunk));
  }
  reply.append(answer);
  if (entry.recommendations?.length) {
    reply.append(node("b", "推荐商品"));
    const ul = document.createElement("ul");
    for (const product of entry.recommendations) ul.append(node("li", product));
    reply.append(ul);
  }
  if (entry.reason) reply.append(node("b", "评分反馈"), node("p", entry.reason));
  details.append(reply);
  row.insertCell().append(details);
  const values = [
    entry.status === "error" ? "回答中断" : modes.get(entry.mode) || entry.mode || "—",
    entry.recommendationCount + " 款", entry.clickCount + " 次",
    entry.rating == null ? "—" : entry.rating + " 分"
  ];
  for (const value of values) row.insertCell().textContent = value;
  return row;
}

function describe(result) {
  const groups = Object.entries(result.sources).filter(([, n]) => n).map(([key, n]) => SOURCES[key] + " " + n + " 条");
  const info = [
    (result.preview ? "预计新增 " : "已新增 ") + result.chats + " 条对话",
    result.ratings + " 条评分事件", result.clicks + " 次详情点击", result.reasons + " 条低分原因"
  ];
  const messages = [info.join("，") + "。"];
  if (groups.length) messages.push(groups.join("，") + "。");
  if (result.duplicates) messages.push("跳过 " + result.duplicates + " 条重复记录。");
  if (result.unmatched) messages.push(result.unmatched + " 条反馈未匹配到历史对话，请同时选择对应的对话文件。");
  return messages.join(" ");
}

async function readResponse(res) {
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    if (res.status === 401 || res.status === 403) {
      el("adminSignIn").href = "/owner.html?next=logs";
      el("adminSignIn").hidden = false;
    }
    throw new Error(data?.error || "未能连接对话后台，请刷新后重试。");
  }
  return data;
}

export function initChatRecords({ renderStats, setStatus, active }) {
  let source = "auto";
  let offset = 0;
  let request;
  let staged;
  const select = el("logSource");
  const body = el("logTableBody");
  const empty = el("logEmpty");
  const panel = el("logImportPanel");
  const files = el("logFiles");
  const preview = el("logPreview");
  const confirm = el("logConfirm");
  const message = el("logPreviewStatus");

  async function load() {
    request?.abort();
    const current = new AbortController();
    request = current;
    const params = new URLSearchParams({ source, offset, limit: pageSize });
    setStatus("正在读取对话…");
    renderStats({}, "当前来源对话");
    select.disabled = true;
    el("logPrev").disabled = el("logNext").disabled = true;
    body.replaceChildren();
    empty.classList.remove("hidden");
    empty.textContent = "正在读取对话…";
    el("logCount").textContent = "";
    try {
      const response = await fetch("/api/admin/logs?" + params, { cache: "no-store", signal: current.signal });
      const result = await readResponse(response);
      if (current !== request || !active()) return;
      if (offset && !result.entries.length) { offset = 0; return load(); }
      source = result.source;
      select.replaceChildren(...Object.entries(SOURCES).map(([key, label]) =>
        new Option(label + "（" + result.counts[key] + "）", key)));
      select.value = source;
      const { stats } = result;
      renderStats(stats, source === "live" ? "店铺新咨询" : SOURCES[source] + "对话");
      const missing = result.missingText && source === "live"
        ? " 另有 " + result.missingText + " 次咨询仅保留了统计信息，没有可显示的对话正文。" : "";
      el("logSourceNote").textContent = scopeNotes[source] + missing;
      el("countText").textContent = "全部来源共 " + result.total + " 条";
      setStatus(result.dataSource + " · " + SOURCES[source] + " " + stats.conversationCount
        + " 条 · 商品详情点击 " + stats.clickCount + " 次"
        + (result.skipped ? " · " + result.skipped + " 条本机旧记录未能读取或关联" : ""));
      body.replaceChildren(...result.entries.map(chatRow));
      empty.classList.toggle("hidden", result.entries.length > 0);
      empty.textContent = source === "live"
        ? "还没有新咨询。用户在选购助手提问后，点「刷新」查看。"
        : "此来源暂无记录。可选择其他来源，或导入历史对话与反馈文件。";
      const end = offset + result.entries.length;
      el("logCount").textContent = (end ? "第 " + (offset + 1) + "–" + end + " 条，" : "")
        + "共 " + stats.conversationCount + " 条。点选需求可展开回答。";
      el("logPrev").disabled = offset === 0;
      el("logNext").disabled = end >= stats.conversationCount;
      select.disabled = false;
    } catch (error) {
      if (current.signal.aborted || !active()) return;
      setStatus("读取对话失败");
      el("countText").textContent = "";
      empty.textContent = error.message;
    }
  }

  function reset() {
    staged = null;
    message.textContent = "";
    message.removeAttribute("data-error");
    confirm.hidden = true;
    preview.disabled = !files.files.length;
  }
  function busy(pending) {
    files.disabled = pending;
    el("logCancel").disabled = el("logImport").disabled = pending;
    preview.disabled = pending || !files.files.length;
    confirm.disabled = pending;
  }
  async function upload(action, rows) {
    const body = JSON.stringify({ action, rows });
    if (new Blob([body]).size > IMPORT_BYTES) throw new Error("整理后超过 8 MB，请分批上传。");
    const response = await fetch("/api/admin/logs/import", {
      method: "POST", headers: { "content-type": "application/json" }, body
    });
    return readResponse(response);
  }
  function fail(error) {
    message.dataset.error = "true";
    message.textContent = error.message || "导入未完成，请稍后重试。";
  }
  select.addEventListener("change", () => { source = select.value; offset = 0; load(); });
  el("logPrev").addEventListener("click", () => { offset = Math.max(0, offset - pageSize); load(); });
  el("logNext").addEventListener("click", () => { offset += pageSize; load(); });
  el("logImport").addEventListener("click", () => {
    panel.hidden = false;
    el("logNotice").hidden = true;
    files.focus();
  });
  el("logCancel").addEventListener("click", () => {
    panel.hidden = true;
    files.value = "";
    reset();
    el("logImport").focus();
  });
  files.addEventListener("change", reset);
  preview.addEventListener("click", async () => {
    reset();
    busy(true);
    message.textContent = "正在检查文件并移除账号和设备信息…";
    try {
      if (!globalThis.crypto?.subtle) throw new Error("请通过 HTTPS 或本机 localhost 打开后台后导入。");
      const selected = [...files.files];
      if (selected.reduce((n, file) => n + file.size, 0) > IMPORT_BYTES) throw new Error("文件总大小超过 8 MB，请分批上传。");
      const rows = [];
      for (const file of selected) {
        if (!/\.(jsonl?|ndjson)$/i.test(file.name)) throw new Error("请使用 JSON 或 JSONL 文件。");
        let parsed;
        try { parsed = parseArchive(await file.text()); }
        catch (e) { throw new Error(file.name + " 的" + e.message + "。"); }
        if (rows.length + parsed.length > IMPORT_ROWS) throw new Error("每批最多 10,000 条，请分批上传。");
        rows.push(...parsed);
      }
      const prepared = await prepareArchive(rows);
      const result = await upload("preview", prepared);
      message.textContent = describe(result);
      if (result.added) {
        staged = prepared;
        confirm.hidden = false;
        confirm.textContent = "确认导入 " + result.added + " 条记录";
      }
    } catch (error) { fail(error); }
    finally { busy(false); }
  });
  confirm.addEventListener("click", async () => {
    if (!staged || confirm.disabled) return;
    busy(true);
    message.removeAttribute("data-error");
    message.textContent = "正在保存…";
    try {
      const result = await upload("import", staged);
      const notice = el("logNotice");
      notice.textContent = "导入完成。" + describe(result);
      notice.hidden = false;
      files.value = "";
      reset();
      panel.hidden = true;
      source = Object.keys(result.sources).sort((a, b) => result.sources[b] - result.sources[a])
        .find(k => result.sources[k]) || source;
      offset = 0;
      if (active()) await load();
    } catch (error) { fail(error); }
    finally { busy(false); }
  });
  return { load, setSource(value) { source = value; offset = 0; } };
}
