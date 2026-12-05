// ---- 独立聚会菜单页 --------------------------------------------------------
const sheetEl = document.querySelector("#menuSheet");
const tipEl = document.querySelector("#menuTip");

const roomId = (new URLSearchParams(location.search).get("room") || "").toUpperCase();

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

function renderMenu(list) {
  const total = list.reduce((sum, item) => sum + Number(item.priceMax ?? item.priceMin ?? 0), 0);
  const dateText = new Date().toLocaleString("zh-CN", { hour12: false });
  const selfUrl = `${location.origin}/menu.html?room=${roomId}`;
  const qrDataUrl = makeQr(selfUrl);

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

  sheetEl.innerHTML = `
    <div class="menu-head">
      <div class="menu-logo">🍽️</div>
      <div>
        <p class="menu-eyebrow">天选铺子 · 聚会菜单</p>
        <h2>这一桌，一起选的</h2>
        <p class="menu-date">房间 ${escapeHtml(roomId)} · ${escapeHtml(dateText)}</p>
      </div>
    </div>
    <ul class="menu-list">${rows || "<li class='menu-empty'>这一桌还没有商品</li>"}</ul>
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

async function load() {
  if (!roomId) {
    sheetEl.innerHTML = `<p class="menu-empty">链接缺少房间号，请重新扫码。</p>`;
    return;
  }
  try {
    const res = await fetch(`/api/table/room/${roomId}`);
    if (!res.ok) throw new Error("room not found");
    const room = await res.json();
    renderMenu(room.items || []);
    tipEl.textContent = `🍽️ 天选铺子 · 房间 ${roomId} · 共 ${(room.items || []).length} 件`;
  } catch {
    sheetEl.innerHTML = `<p class="menu-empty">菜单生成失败，房间可能已过期，请回到大屏重新扫码。</p>`;
  }
}

load();
