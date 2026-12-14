// 礼盒购买清单：把一份礼盒里的商品小程序码汇总成一页，可分享、可打印。
// 支持两种入口：
//   box.html?id=<作品编号>          —— 已发布的作品
//   box.html?items=<商品编号>:<数量>,… —— 工作台里尚未发布的设计
import {
  api,
  mountNav,
  toast,
  escapeHtml,
  shortName,
  money,
  groupByFulfillment,
  summarizeItems,
  openShopPurchase,
  makeQrDataUrl
} from "./cx-common.js";

const params = new URLSearchParams(location.search);
const workId = params.get("id") || "";
const itemsParam = params.get("items") || "";

const els = {
  title: document.querySelector("#cxBoxTitle"),
  desc: document.querySelector("#cxBoxDesc"),
  summary: document.querySelector("#cxBoxSummary"),
  items: document.querySelector("#cxBoxItems"),
  print: document.querySelector("#cxPrint"),
  copyLink: document.querySelector("#cxCopyLink"),
  qr: document.querySelector("#cxBoxQr"),
  link: document.querySelector("#cxBoxLink")
};

function parseEntries() {
  if (!itemsParam) return null;
  return itemsParam
    .split(",")
    .map((chunk) => {
      const [id, qty] = chunk.split(":");
      return { productId: String(id || "").trim(), qty: Math.max(1, Math.min(20, Number(qty) || 1)) };
    })
    .filter((entry) => entry.productId);
}

function itemCard(item) {
  const qr = item.qrCodePath
    ? `<img src="${escapeHtml(item.qrCodePath)}" alt="${escapeHtml(item.name)} 小程序码" /><span class="cx-muted">微信扫一扫购买</span>`
    : `<div class="cx-buy-empty">暂未配置小程序码，请到店铺小程序内搜索「${escapeHtml(shortName(item))}」下单。</div>`;
  return `
    <div class="cx-panel cx-box-card">
      <div class="cx-box-card-main">
        <h4>${item.emoji || "🎁"} ${escapeHtml(shortName(item))}</h4>
        <p class="cx-muted">${escapeHtml(item.brand || "天选铺子")} · ${escapeHtml(item.specLabel)}</p>
        <p class="cx-li-price">${money(item.price)} ×${item.qty} = ${money(item.price * item.qty)}</p>
      </div>
      <div class="cx-box-card-qr">${qr}</div>
    </div>`;
}

function render(items, subtitle) {
  if (!items.length) {
    els.summary.hidden = true;
    els.items.innerHTML = `<div class="cx-empty" style="margin-top:16px">清单是空的，可能商品已下架或链接已失效。</div>`;
    return;
  }
  const stats = summarizeItems(items);
  const groups = groupByFulfillment(items);
  els.title.textContent = subtitle ? `${subtitle} · 购买清单` : "礼盒购买清单";
  document.title = `${subtitle || "礼盒"}购买清单 · 天选共创社`;
  els.summary.hidden = false;
  els.summary.innerHTML = `
    <span>🧾 <strong>${stats.distinct}</strong> 款商品 · 共 <strong>${stats.itemCount}</strong> 件</span>
    <span>💰 合计 <strong>${money(stats.total)}</strong></span>
    <span>📦 ${groups.length} 个包裹</span>`;
  els.items.innerHTML = groups
    .map(
      (group) =>
        `<div class="cx-group-title">📦 ${escapeHtml(group.label)}</div>` + group.items.map(itemCard).join("")
    )
    .join("");
}

async function buildItems(productsById) {
  let entries = parseEntries();
  let subtitle = "";
  if (!entries) {
    if (!workId) return { items: [], subtitle: "" };
    const data = await api.get(`/api/community/work/${encodeURIComponent(workId)}`);
    entries = (data.version?.items || []).map((item) => ({ productId: String(item.productId), qty: item.qty }));
    subtitle = data.work?.title || "";
  }
  const items = entries
    .map((entry) => {
      const product = productsById.get(String(entry.productId));
      return product ? { ...product, qty: entry.qty } : null;
    })
    .filter(Boolean);
  return { items, subtitle };
}

els.print.addEventListener("click", () => window.print());

els.copyLink.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast("清单链接已复制。");
  } catch {
    els.link.select();
    document.execCommand("copy");
    toast("清单链接已复制。");
  }
});

async function boot() {
  await mountNav("");
  try {
    const productData = await api.get("/api/community/products");
    const productsById = new Map((productData.products || []).map((item) => [String(item.productId), item]));
    const { items, subtitle } = await buildItems(productsById);
    render(items, subtitle);
    const purchase = document.querySelector("#cxBuySelection");
    purchase.disabled = !items.length;
    purchase.addEventListener("click", () => openShopPurchase(items, productData.shop));
  } catch (error) {
    els.items.innerHTML = `<div class="cx-empty" style="margin-top:16px">清单加载失败：${escapeHtml(error.message || "")}</div>`;
  }

  els.link.value = location.href;
  els.qr.src = makeQrDataUrl(location.href, 5, 4);
}

boot();
