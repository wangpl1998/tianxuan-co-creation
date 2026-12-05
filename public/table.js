// ---- 元素 ------------------------------------------------------------------
const roomCodeEl = document.querySelector("#roomCode");
const roomCode2El = document.querySelector("#roomCode2");
const joinUrlEl = document.querySelector("#joinUrl");
const qrBox = document.querySelector("#qrBox");
const dishLayer = document.querySelector("#dishLayer");
const tableInner = document.querySelector("#tableInner");
const tableHint = document.querySelector("#tableHint");
const detailCard = document.querySelector("#detailCard");
const menuButton = document.querySelector("#menuButton");
const resetButton = document.querySelector("#resetButton");
const menuOverlay = document.querySelector("#menuOverlay");
const menuSheet = document.querySelector("#menuSheet");
const menuClose = document.querySelector("#menuClose");

let roomId = "";
let baseUrl = "";
const dishes = new Map(); // itemId -> { item, el, x, y }
let selectedId = null;

// ---- 工具 ------------------------------------------------------------------
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function priceLabel(item) {
  if (item.priceMin === item.priceMax) return `¥${item.priceMin}`;
  return `¥${item.priceMin}-${item.priceMax}`;
}

function shortName(item) {
  const parts = String(item.name || "").split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : item.name;
}

function makeQr(text) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createDataURL(6, 8);
  } catch {
    return "";
  }
}

// ---- 启动 ------------------------------------------------------------------
async function boot() {
  try {
    const net = await (await fetch("/api/table/net")).json();
    baseUrl = net.baseUrl || location.origin;
  } catch {
    baseUrl = location.origin;
  }

  const room = await (await fetch("/api/table/room", { method: "POST" })).json();
  roomId = room.roomId;
  roomCodeEl.textContent = roomId;
  roomCode2El.textContent = roomId;
  renderJoin();

  syncItems(room.items || []);
  poll();
  setInterval(poll, 1200);
}

function renderJoin() {
  const joinUrl = `${baseUrl}/pick.html?room=${roomId}`;
  joinUrlEl.textContent = joinUrl;
  const dataUrl = makeQr(joinUrl);
  if (dataUrl) {
    qrBox.innerHTML = `<img src="${dataUrl}" alt="扫码加入同桌" />`;
  } else {
    qrBox.innerHTML = `<div class="qr-loading">请在手机浏览器输入下方网址</div>`;
  }
}

// ---- 同步 ------------------------------------------------------------------
async function poll() {
  if (!roomId) return;
  try {
    const res = await fetch(`/api/table/room/${roomId}`);
    if (!res.ok) return;
    const room = await res.json();
    syncItems(room.items || []);
  } catch {
    // 忽略偶发网络错误，下一轮继续
  }
}

function syncItems(list) {
  const seen = new Set();
  for (const item of list) {
    seen.add(item.itemId);
    if (dishes.has(item.itemId)) continue;
    addDish(item);
  }
  for (const [id, entry] of dishes) {
    if (!seen.has(id)) {
      entry.el.remove();
      dishes.delete(id);
      if (selectedId === id) closeDetail();
    }
  }
  tableHint.classList.toggle("hidden", list.length > 0);
  menuButton.disabled = list.length === 0;
}

// ---- 商品图层 --------------------------------------------------------------
function addDish(item) {
  const el = document.createElement("div");
  el.className = "dish";
  el.style.left = `${item.x ?? 50}%`;
  el.style.top = `${item.y ?? 50}%`;
  el.innerHTML = `
    <div class="dish-plate"><img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" /></div>
    <div class="dish-label">${item.emoji || "🍽️"} ${escapeHtml(shortName(item))}</div>
    <div class="dish-by">👤 ${escapeHtml(item.pickedBy)}</div>
  `;
  dishLayer.append(el);

  const entry = { item, el, x: item.x ?? 50, y: item.y ?? 50 };
  dishes.set(item.itemId, entry);
  makeDraggable(entry);
  return entry;
}

function makeDraggable(entry) {
  const el = entry.el;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let startLeft = entry.x;
  let startTop = entry.y;

  el.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    startY = event.clientY;
    startLeft = entry.x;
    startTop = entry.y;
    el.classList.add("dragging");
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      // 忽略
    }
  });

  el.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const rect = tableInner.getBoundingClientRect();
    const dx = ((event.clientX - startX) / rect.width) * 100;
    const dy = ((event.clientY - startY) / rect.height) * 100;
    if (Math.abs(event.clientX - startX) + Math.abs(event.clientY - startY) > 5) moved = true;
    entry.x = Math.min(94, Math.max(6, startLeft + dx));
    entry.y = Math.min(92, Math.max(8, startTop + dy));
    el.style.left = `${entry.x}%`;
    el.style.top = `${entry.y}%`;
  });

  const end = (event) => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove("dragging");
    try {
      el.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略
    }
    if (!moved) {
      if (selectedId === entry.item.itemId) {
        closeDetail();
      } else {
        selectDish(entry.item.itemId);
      }
    }
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

// ---- 详情卡 ----------------------------------------------------------------
function selectDish(itemId) {
  const entry = dishes.get(itemId);
  if (!entry) return;
  selectedId = itemId;
  for (const [id, other] of dishes) other.el.classList.toggle("selected", id === itemId);

  const item = entry.item;
  detailCard.innerHTML = `
    <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" />
    <p class="detail-brand">${escapeHtml(item.brand)}</p>
    <h3>${item.emoji || "🍽️"} ${escapeHtml(item.name)}</h3>
    <p class="detail-spec">规格：${escapeHtml(item.specLabel)}</p>
    <p class="detail-price">${escapeHtml(priceLabel(item))}</p>
    <p class="detail-by">👤 ${escapeHtml(item.pickedBy)} 选的</p>
    <button type="button" class="detail-remove" data-remove="${escapeHtml(item.itemId)}">从桌上撤下</button>
  `;
  detailCard.classList.remove("hidden");
  positionDetail(entry);
}

function positionDetail(entry) {
  const rect = entry.el.getBoundingClientRect();
  const cardW = 258;
  const cardH = 300;
  let left = rect.right + 14;
  if (left + cardW > window.innerWidth - 12) left = rect.left - cardW - 14;
  left = Math.min(Math.max(12, left), window.innerWidth - cardW - 12);
  const top = Math.min(Math.max(12, rect.top - 40), window.innerHeight - cardH);
  detailCard.style.left = `${left}px`;
  detailCard.style.top = `${top}px`;
}

function closeDetail() {
  selectedId = null;
  detailCard.classList.add("hidden");
  for (const [, other] of dishes) other.el.classList.remove("selected");
}

detailCard.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-remove]");
  if (!button) return;
  const itemId = button.dataset.remove;
  button.disabled = true;
  try {
    await fetch(`/api/table/room/${roomId}/items/${itemId}`, { method: "DELETE" });
    await poll();
  } finally {
    closeDetail();
  }
});

document.addEventListener("click", (event) => {
  if (detailCard.classList.contains("hidden")) return;
  if (event.target.closest(".dish") || event.target.closest("#detailCard")) return;
  closeDetail();
});

// ---- 清空 ------------------------------------------------------------------
resetButton.addEventListener("click", async () => {
  if (dishes.size && !confirm("确定清空桌上的商品吗？")) return;
  closeDetail();
  await fetch(`/api/table/room/${roomId}/reset`, { method: "POST" });
  await poll();
});

// ---- 聚会菜单 --------------------------------------------------------------
function buildMenuSheet() {
  const list = [...dishes.values()].map((entry) => entry.item);
  const total = list.reduce((sum, item) => sum + Number(item.priceMax ?? item.priceMin ?? 0), 0);
  const now = new Date();
  const dateText = now.toLocaleString("zh-CN", { hour12: false });
  const menuUrl = `${baseUrl}/menu.html?room=${roomId}`;
  const qrDataUrl = makeQr(menuUrl);

  const rows = list
    .map(
      (item) => `
      <li class="menu-row">
        <img src="${escapeHtml(item.image)}" alt="" />
        <div class="menu-row-body">
          <strong>${item.emoji || "🍽️"} ${escapeHtml(shortName(item))}</strong>
          <span>${escapeHtml(item.specLabel)} · ${escapeHtml(item.pickedBy)} 选的</span>
        </div>
        <b>${escapeHtml(priceLabel(item))}</b>
      </li>`
    )
    .join("");

  return `
    <div class="menu-head">
      <div class="menu-logo">🍽️</div>
      <div>
        <p class="menu-eyebrow">天选铺子 · 聚会菜单</p>
        <h2>这一桌，一起选的</h2>
        <p class="menu-date">房间 ${roomId} · ${escapeHtml(dateText)}</p>
      </div>
    </div>
    <ul class="menu-list">${rows || "<li class='menu-empty'>还没有商品</li>"}</ul>
    <div class="menu-foot">
      <div class="menu-total">
        <span>合计（${list.length} 件）</span>
        <strong>¥${total}</strong>
      </div>
      <div class="menu-qr">
        ${qrDataUrl ? `<img src="${qrDataUrl}" alt="扫码带走菜单" />` : ""}
        <span>扫码带走菜单</span>
      </div>
    </div>
  `;
}

menuButton.addEventListener("click", () => {
  menuSheet.innerHTML = buildMenuSheet();
  menuOverlay.classList.remove("hidden");
});

menuClose.addEventListener("click", () => menuOverlay.classList.add("hidden"));
menuOverlay.addEventListener("click", (event) => {
  if (event.target === menuOverlay) menuOverlay.classList.add("hidden");
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    menuOverlay.classList.add("hidden");
    closeDetail();
  }
});

boot();
