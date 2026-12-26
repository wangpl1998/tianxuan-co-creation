import { loadAudience } from "./audience.js";
import { loadSeven } from "./seven.js";
import { loadRatings } from "./ratings.js";
import { initChatRecords } from "./chat-records.js";

// ---- 通用 ------------------------------------------------------------------
const statusText = document.querySelector("#statusText");
const countText = document.querySelector("#countText");
const tabs = [...document.querySelectorAll(".admin-tab")];
const views = {
  audience: document.querySelector("#viewAudience"),
  seven: document.querySelector("#viewSeven"),
  ratings: document.querySelector("#viewRatings"),
  users: document.querySelector("#viewUsers"),
  logs: document.querySelector("#viewLogs"),
  kv: document.querySelector("#viewKv")
};
const refreshLocalButton = document.querySelector("#refreshLocalButton");

const statUsers = document.querySelector("#statUsers");
const statChats = document.querySelector("#statChats");
const statRatedChats = document.querySelector("#statRatedChats");
const statRating = document.querySelector("#statRating");
const userTableBody = document.querySelector("#userTableBody");
const userEmpty = document.querySelector("#userEmpty");
const chat = initChatRecords({ renderStats, setStatus, active: () => currentView === "logs" });

// KV（线上部署时可用）
const prefixSelect = document.querySelector("#prefixSelect");
const refreshButton = document.querySelector("#refreshButton");
const downloadSelectedButton = document.querySelector("#downloadSelectedButton");
const downloadPrefixButton = document.querySelector("#downloadPrefixButton");
const deleteSelectedButton = document.querySelector("#deleteSelectedButton");
const deletePrefixButton = document.querySelector("#deletePrefixButton");
const deleteConfirmInput = document.querySelector("#deleteConfirmInput");
const keyTableBody = document.querySelector("#keyTableBody");
const emptyState = document.querySelector("#emptyState");
const loadMoreButton = document.querySelector("#loadMoreButton");
const selectAllBox = document.querySelector("#selectAllBox");

let currentView = "audience";
let usersRequest;
let keys = [];
let cursor = "";
let listComplete = true;
let kvLoaded = false;

document.querySelector("#rtChats").addEventListener("click", () => {
  const source = document.querySelector("#rtSource").value === "live" ? "live" : "course";
  chat.setSource(source);
  history.replaceState(null, "", location.pathname + location.search + "#logs");
  switchView("logs");
});

function setStatus(message, tone = "normal") {
  statusText.textContent = message;
  statusText.dataset.tone = tone;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function timeText(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("zh-CN", { hour12: false });
}

async function checkAuth() {
  const response = await fetch("/api/admin/check");
  if (response.ok) return true;
  document.querySelector("#adminSignIn").hidden = false;
  if (location.hash === "#ratings") document.querySelector("#adminSignIn").href = "/owner.html?next=ratings";
  if (location.hash === "#logs") document.querySelector("#adminSignIn").href = "/owner.html?next=logs";
  if (location.hash === "#seven") document.querySelector("#adminSignIn").href = "/owner.html?next=seven";
  setStatus(response.status === 403 ? "尚未配置店主账号。" : "请使用店主账号登录，查看店铺分析数据。");
  return false;
}

// ---- 视图切换 --------------------------------------------------------------
function switchView(view) {
  currentView = view;
  tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.view === view);
    tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
  });
  for (const [key, el] of Object.entries(views)) {
    el.classList.toggle("hidden-view", key !== view);
  }
  const legacyView = view === "users" || view === "logs";
  document.querySelector("#legacyStats").hidden = !legacyView;
  document.querySelector("#adminStatus").hidden = ["audience", "ratings", "seven"].includes(view);
  countText.textContent = "";
  if (view === "audience") loadAudience();
  if (view === "seven") loadSeven();
  if (view === "ratings") loadRatings();
  if (view === "users") loadUsers();
  if (view === "logs") chat.load();
  if (view === "kv" && !kvLoaded) loadKeys();
}

tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const view = tab.dataset.view;
    history.replaceState(null, "", location.pathname + location.search + (view === "audience" ? "" : "#" + view));
    switchView(view);
  });
});

// ---- 注册用户 / 对话记录 --------------------------------------------------
function renderStats(stats, label = "店铺新咨询") {
  document.querySelector("#statChatsLabel").textContent = label;
  statUsers.textContent = stats.userCount ?? "–";
  statChats.textContent = stats.conversationCount ?? "–";
  statRatedChats.textContent = stats.ratingCount ?? "–";
  statRating.textContent = stats.averageRating != null ? `${stats.averageRating} 分` : "暂无";
}

function renderUsers(users) {
  userTableBody.innerHTML = "";
  for (const user of users) {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td><strong>${escapeHtml(user.username)}</strong></td>
      <td class="muted">${user.phone ? escapeHtml(user.phone) : "—"}</td>
      <td class="muted">${user.wechat ? escapeHtml(user.wechat) : "—"}</td>
      <td class="muted">${escapeHtml(timeText(user.createdAt))}</td>
      <td class="muted">${escapeHtml(timeText(user.lastLoginAt))}</td>
      <td class="muted">${escapeHtml(user.loginCount ?? 0)}</td>
    `;
    userTableBody.append(row);
  }
  userEmpty.classList.toggle("hidden", users.length > 0);
}

async function loadUsers() {
  const request = new AbortController();
  usersRequest?.abort();
  usersRequest = request;
  setStatus("正在读取注册用户…");
  renderStats({});
  try {
    const options = { cache: "no-store", signal: request.signal };
    const [usersRes, logsRes] = await Promise.all([
      fetch("/api/admin/users", options),
      fetch("/api/admin/logs?limit=1&source=live", options).catch(() => null)
    ]);
    const usersData = await usersRes.json();
    const logsData = logsRes?.ok ? await logsRes.json().catch(() => null) : null;
    if (usersRequest !== request || currentView !== "users") return;
    if (!usersRes.ok) throw new Error(usersData.error || "读取用户失败。");
    renderStats({ ...logsData?.stats, userCount: usersData.users.length });
    renderUsers(usersData.users);
    setStatus(logsData ? "用户数据已更新，评分仅统计店铺新咨询。" : "用户数据已更新，暂时无法读取对话统计。");
  } catch (error) {
    if (request.signal.aborted || currentView !== "users") return;
    setStatus(error.message || "加载失败");
  }
}

refreshLocalButton.addEventListener("click", () => {
  if (currentView === "kv") loadKeys();
  else if (currentView === "audience") loadAudience(true);
  else if (currentView === "seven") loadSeven();
  else if (currentView === "ratings") loadRatings(true);
  else if (currentView === "logs") chat.load();
  else loadUsers();
});

// ---- KV 数据（线上部署时可用）-----------------------------------------------
function setBusy(busy) {
  for (const button of [
    refreshButton,
    downloadSelectedButton,
    downloadPrefixButton,
    deleteSelectedButton,
    deletePrefixButton,
    loadMoreButton
  ]) {
    button.disabled = busy;
  }
}

function selectedKeys() {
  return [...keyTableBody.querySelectorAll("input[type='checkbox']:checked")]
    .map((input) => input.value)
    .filter(Boolean);
}

function metadataText(metadata) {
  if (!metadata) return "无";
  const parts = [];
  if (metadata.status) parts.push(metadata.status);
  if (metadata.mode) parts.push(metadata.mode);
  if (metadata.eventType) parts.push(metadata.eventType);
  if (metadata.hasRecommendations === "true") parts.push("有推荐");
  if (metadata.hasFeedback === "true") parts.push("有评分");
  if (metadata.productDetailClicked === "true") parts.push("点过详情");
  return parts.join(" / ") || "有元数据";
}

function recordLabel(key, index) {
  const group = key.split("/", 1)[0];
  if (group !== "chat" && group !== "chat-events") return key;
  const id = key.match(/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.json$/i)?.[1];
  return (group === "chat" ? "对话记录 " : "反馈事件 ") + (id || String(index + 1));
}

function renderKeys() {
  keyTableBody.innerHTML = "";
  selectAllBox.checked = false;

  for (const [index, item] of keys.entries()) {
    const row = document.createElement("tr");
    const label = escapeHtml(recordLabel(item.name, index));
    row.innerHTML = `
      <td><input type="checkbox" value="${escapeHtml(item.name)}" aria-label="选择 ${label}" /></td>
      <td class="key-cell">${label}</td>
      <td class="muted">${escapeHtml(metadataText(item.metadata))}</td>
    `;
    keyTableBody.append(row);
  }

  emptyState.classList.toggle("hidden", keys.length > 0);
  loadMoreButton.classList.toggle("hidden", listComplete || !cursor);
  countText.textContent = keys.length ? `已加载 ${keys.length} 条` : "";
}

async function loadKeys({ append = false } = {}) {
  setBusy(true);
  try {
    if (!append) {
      keys = [];
      cursor = "";
      listComplete = true;
      renderKeys();
    }

    const params = new URLSearchParams({
      prefix: prefixSelect.value,
      limit: "100"
    });
    if (append && cursor) params.set("cursor", cursor);

    const response = await fetch(`/api/admin/kv?${params.toString()}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "读取 KV 失败。");

    keys = append ? [...keys, ...(data.keys || [])] : data.keys || [];
    cursor = data.cursor || "";
    listComplete = !!data.listComplete;
    kvLoaded = true;
    setStatus("KV 读取完成");
    renderKeys();
  } catch (error) {
    setStatus(error.message || "读取失败");
    renderKeys();
  } finally {
    setBusy(false);
  }
}

async function postKvAction(body) {
  const response = await fetch("/api/admin/kv", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  if (body.action === "export" && response.ok) return response;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "操作失败。");
  return data;
}

async function download(body) {
  setBusy(true);
  try {
    const response = await postKvAction({ action: "export", ...body });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const count = response.headers.get("x-exported-count") || "0";
    link.href = url;
    link.download = `chat-logs-${new Date().toISOString().slice(0, 10)}.jsonl`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setStatus(`已下载 ${count} 条`);
  } catch (error) {
    setStatus(error.message || "下载失败");
  } finally {
    setBusy(false);
  }
}

async function deleteLogs(body) {
  setBusy(true);
  try {
    const data = await postKvAction({ action: "delete", ...body });
    setStatus(`已删除 ${data.deletedCount || 0} 条`);
    await loadKeys();
  } catch (error) {
    setStatus(error.message || "删除失败");
  } finally {
    setBusy(false);
  }
}

refreshButton.addEventListener("click", () => loadKeys());
prefixSelect.addEventListener("change", () => loadKeys());
loadMoreButton.addEventListener("click", () => loadKeys({ append: true }));

selectAllBox.addEventListener("change", () => {
  for (const input of keyTableBody.querySelectorAll("input[type='checkbox']")) {
    input.checked = selectAllBox.checked;
  }
});

downloadSelectedButton.addEventListener("click", () => {
  const picked = selectedKeys();
  if (!picked.length) {
    setStatus("请先选择要下载的 key。");
    return;
  }
  download({ keys: picked });
});

downloadPrefixButton.addEventListener("click", () => {
  download({ prefix: prefixSelect.value });
});

deleteSelectedButton.addEventListener("click", () => {
  const picked = selectedKeys();
  if (!picked.length) {
    setStatus("请先选择要删除的 key。");
    return;
  }
  if (!confirm(`确认删除已选 ${picked.length} 条 KV？`)) return;
  deleteLogs({ keys: picked });
});

deletePrefixButton.addEventListener("click", () => {
  if (deleteConfirmInput.value.trim() !== "DELETE") {
    setStatus("请输入 DELETE 后再删除当前范围。");
    return;
  }
  const label = prefixSelect.value || "全部 KV";
  if (!confirm(`确认删除「${label}」范围内的 KV？此操作不可恢复。`)) return;
  deleteLogs({ prefix: prefixSelect.value, confirm: "DELETE" });
});

// ---- Init ------------------------------------------------------------------
async function init() {
  if (!(await checkAuth())) return;
  document.querySelector(".admin-tabs").hidden = false;
  const view = location.hash.slice(1);
  switchView(Object.hasOwn(views, view) ? view : "audience");
}

init().catch(() => setStatus("未能连接后台，请刷新页面重试。"));
