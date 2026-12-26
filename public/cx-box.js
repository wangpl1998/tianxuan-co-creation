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
import { parseSelection, selectionItems, selectionLink, totalCents } from "./cx-plan.js";

const params = new URLSearchParams(location.search);
const workId = params.get("id") || "";
const itemsParam = params.get("items") || "";
const peopleValue = Number(params.get("people"));
const people = Number.isInteger(peopleValue) && peopleValue >= 1 && peopleValue <= 20 ? peopleValue : 0;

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

function itemCard(item) {
  const qr = item.qrCodePath
    ? `<img src="${escapeHtml(item.qrCodePath)}" alt="${escapeHtml(item.name)} 小程序码" /><span class="cx-muted">微信扫一扫购买</span>`
    : `<div class="cx-buy-empty">暂未配置小程序码，请到店铺小程序内搜索「${escapeHtml(shortName(item))}」下单。</div>`;
  return `
    <div class="cx-panel cx-box-card">
      <div class="cx-box-card-main">
        <h4>${escapeHtml(shortName(item))}</h4>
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
  els.title.textContent = subtitle ? `${subtitle} · 购买清单` : (people ? people + " 人分享清单" : "选购清单");
  document.title = els.title.textContent + " · 天选铺子";
  const total = totalCents(items);
  els.summary.hidden = false;
  els.summary.innerHTML = `
    <span><strong>${stats.distinct}</strong> 款商品 · 共 <strong>${stats.itemCount}</strong> 件</span>
    <span>合计 <strong>${money(total / 100)}</strong></span>
    ${people ? `<span>人均约 <strong>${money(Math.round(total / people) / 100)}</strong></span>` : ""}
    <span>有商品码 ${items.filter(item => item.qrCodePath).length} / ${stats.distinct} 款</span>`;
  els.items.innerHTML = groups
    .map(
      (group) =>
          `<div class="cx-group-title">${escapeHtml(group.label.replace("包裹", ""))}</div>` + group.items.map(itemCard).join("")
    )
    .join("");
}

async function buildItems(products) {
  let entries = itemsParam;
  let subtitle = "";
  if (!entries) {
    if (!workId) return { items: [], subtitle: "" };
    const version = params.get("version");
    const query = version ? "?version=" + encodeURIComponent(version) : "";
    const data = await api.get(`/api/community/work/${encodeURIComponent(workId)}${query}`);
    entries = (data.version?.items || []).map(item => [String(item.productId), item.qty]);
    subtitle = data.version?.title || data.work?.title || "";
  }
  const items = selectionItems(parseSelection(entries, products), products);
  const rows = Array.isArray(entries) ? entries.length : entries.split(",").length;
  if (rows !== items.length) els.desc.textContent = "部分商品已下架、重复或规格无效，仅列出可用商品。请核对清单，运费另计。";
  return { items, subtitle };
}

els.print.addEventListener("click", () => window.print());

els.copyLink.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.link.value);
    toast("清单链接已复制。");
  } catch {
    els.link.select();
    toast(document.execCommand("copy") ? "清单链接已复制。" : "已选中链接，请长按或按 Ctrl+C 复制。");
  }
});

async function boot() {
  await mountNav("");
  try {
    const productData = await api.get("/api/community/products");
    const { items, subtitle } = await buildItems(productData.products || []);
    render(items, subtitle);
    if (!items.length) return;
    const purchase = document.querySelector("#cxBuySelection");
    purchase.disabled = !items.length;
    purchase.addEventListener("click", () => openShopPurchase(items, productData.shop));
    const studio = document.querySelector("#cxDesignList");
    studio.href = selectionLink("studio.html", items, people);
    studio.hidden = false;
    els.print.disabled = els.copyLink.disabled = false;
    document.querySelector(".cx-box-share").hidden = false;
    els.link.value = new URL(selectionLink("box.html", items, people), location.href).href;
    const code = makeQrDataUrl(els.link.value, 5, 20);
    els.qr.hidden = !code;
    if (code) els.qr.src = code;
    else document.querySelector(".cx-box-share p").textContent = "请复制下方清单链接分享给朋友。";
  } catch (error) {
    els.items.innerHTML = `<div class="cx-empty" style="margin-top:16px">清单加载失败：${escapeHtml(error.message || "")}</div>`;
  }

}

boot();
