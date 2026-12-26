import { api, escapeHtml, money, mountNav, openShopPurchase, recordShopAction, shortName, toast } from "./cx-common.js";
import { initPlanner } from "./cx-planner.js";
import { includeItems, loadSelection, saveSelection, selectionItems, selectionLink, totalCents, maxQuantity } from "./cx-plan.js";

const productsEl = document.querySelector("#shopProducts");
const searchEl = document.querySelector("#shopSearch");
const assistantLink = document.querySelector("#shopAssistantLink");
const categoryEl = document.querySelector("#shopCategory");
const moreEl = document.querySelector("#shopMore");
const statusEl = document.querySelector("#shopStatus");
const listEl = document.querySelector("#shopList");
const toggleEl = document.querySelector("#shopListToggle");
const chosenEl = document.querySelector("#shopChosen");
const enterEl = document.querySelector("#shopEnter");
const heroEl = document.querySelector("#shopHero");
const heroBuy = document.querySelector("#heroBuy");
const heroPoster = document.querySelector("#heroPoster");
const heroImage = document.querySelector("#heroImage");
const featureButtons = heroEl.querySelectorAll("button[data-feature-id]");
const film = document.querySelector("#heroFilm");
const playFilm = document.querySelector("#heroPlay");
const video = document.querySelector("#shopVideo");

const features = new Map([
  ["5034828", { flavor: "puff", name: "榴莲果肉泡芙" }],
  ["5034906", { flavor: "pastry", name: "榴莲芝士酥" }],
  ["5034829", { flavor: "crepe", name: "榴莲可丽饼冰淇淋" }]
]);
const featuredIds = [...features.keys()];
let products = [];
let shop = {};
let expanded = false;
let heroProduct = null;
let selectFeatured;
let selected = new Map();
let currentPlan;
const listDetails = document.querySelector("#shopListDetails");

function featuredPack(product) {
  const sizeInName = product.name?.match(/\d+(?:\.\d+)?\s*(?:克|g)\s*[*×]\s*\d+\s*(?:枚|支)(?:[（(][^）)]*[）)])?/i);
  const spec = sizeInName?.[0] || product.specLabel || "";
  return spec.replace(/\*/g, " × ").replace(/(\d)\s*(?:g|克)/gi, "$1 克")
    .replace(/(\d)\s*(枚|盒|支)/g, "$1 $2");
}

function renderHero(product, emptyMessage = "") {
  heroProduct = product || null;
  for (const button of featureButtons) {
    const id = button.dataset.featureId;
    button.disabled = !products.some(item => item.productId === id);
    button.setAttribute("aria-pressed", String(id === heroProduct?.productId));
  }
  heroBuy.disabled = !heroProduct;
  heroPoster.disabled = !heroProduct;

  const price = document.querySelector("#heroPrice");
  const label = document.querySelector("#heroProductName");
  const pack = document.querySelector("#heroPack");
  const brand = document.querySelector("#heroBrand");
  if (!heroProduct) {
    label.textContent = emptyMessage;
    price.textContent = "";
    pack.textContent = brand.textContent = "";
    heroImage.hidden = true;
    return;
  }
  const feature = features.get(product.productId);
  heroEl.dataset.flavor = feature.flavor;
  pack.textContent = featuredPack(product);
  brand.textContent = product.brand || "";
  label.textContent = feature.name;
  price.textContent = money(product.price);
  heroImage.alt = `${feature.name}商品主图`;
  heroImage.hidden = !product.image;
  if (product.image) heroImage.src = product.image;
  heroPoster.setAttribute("aria-label", `选购${feature.name}`);
  heroBuy.setAttribute("aria-label", `选购${feature.name}，${price.textContent}`);
}

for (const button of featureButtons) {
  button.addEventListener("click", () => {
    const product = products.find(item => item.productId === button.dataset.featureId);
    if (product) {
      renderHero(product);
      selectFeatured?.(product.productId);
    }
  });
}
function buyFeaturedProduct() {
  if (heroProduct) openShopPurchase([heroProduct], shop);
}
heroBuy.addEventListener("click", buyFeaturedProduct);
heroPoster.addEventListener("click", buyFeaturedProduct);

playFilm.addEventListener("click", () => {
  film.showModal();
  video.play().catch(() => { /* 浏览器限制播放时，仍可使用原生播放控件。 */ });
});
document.querySelector("#heroFilmClose").addEventListener("click", () => film.close());
film.addEventListener("click", event => {
  if (event.target !== film) return;
  const bounds = film.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) film.close();
});
film.addEventListener("close", () => {
  video.pause();
  playFilm.focus({ preventScroll: true });
});

function productCard(product, featured) {
  const id = escapeHtml(product.productId);
  const chosen = selected.has(product.productId);
  const media = product.image
    ? `<img class="shop-card-img" src="${escapeHtml(product.image)}" loading="lazy" alt="" />`
    : "";
  return `<article class="shop-product${featured ? " shop-featured" : ""}" data-product="${id}">
    ${media}
    <div class="shop-card-info">
      <div class="shop-brand">${escapeHtml(product.brand)} · ${escapeHtml(product.fulfillment === "frozen" ? "冷冻商品" : product.category)}</div>
      <h3>${escapeHtml(shortName(product))}</h3>
      <p class="shop-spec">${escapeHtml(product.specLabel)}</p>
      <strong class="shop-price">${money(product.price)}</strong>
      <div class="shop-card-actions">
        <button class="shop-button shop-buy" data-action="purchase" type="button">去购买</button>
        <button class="shop-button shop-add" data-action="toggle" type="button" aria-pressed="${chosen}">${chosen ? "已选 ×" + selected.get(product.productId) : "加入清单"}</button>
      </div>
    </div>
  </article>`;
}

function renderCatalog() {
  const term = searchEl.value.trim().toLowerCase();
  const category = categoryEl.value;
  const filterActive = Boolean(term || category);
  const filtered = products.filter(product =>
    (!category || category === product.category) &&
    (!term || [product.name, product.brand, product.specLabel, product.category].join(" ").toLowerCase().includes(term))
  );
  const featured = !filterActive && !expanded;
  let shown = filtered;
  if (featured) {
    const preferred = featuredIds.map(id => products.find(product => product.productId === id)).filter(Boolean);
    const other = products.filter(product => !preferred.includes(product));
    shown = [...preferred, ...other.filter(product => product.image), ...other.filter(product => !product.image)].slice(0, 3);
  }
  productsEl.classList.toggle("shop-full", !featured);
  statusEl.textContent = featured && shown.length ? "精选推荐" : `共 ${filtered.length} 款商品`;
  productsEl.innerHTML = shown.length
    ? shown.map(product => productCard(product, featured)).join("")
    : `<p class="shop-empty">${filterActive ? '没有找到合适的商品。<button type="button" class="shop-text-button" id="shopReset">清空筛选</button>' : "店铺暂未上架商品。"}</p>`;
  moreEl.hidden = filterActive || products.length <= 3;
  moreEl.textContent = expanded ? "收起目录" : `查看全部 ${products.length} 款商品 →`;
  moreEl.setAttribute("aria-expanded", String(expanded));
}

function setExpanded(open) {
  listDetails.hidden = !open;
  toggleEl.setAttribute("aria-expanded", String(open));
  renderSelection();
}

function renderSelection() {
  const items = selectionItems(selected, products);
  listEl.hidden = !items.length;
  document.body.classList.toggle("shop-has-list", Boolean(items.length));
  if (!items.length) {
    listDetails.hidden = true;
    toggleEl.setAttribute("aria-expanded", "false");
  }
  const people = currentPlan?.scene === "share" ? currentPlan.people : 0;
  const total = totalCents(items);
  const count = items.reduce((n, item) => n + item.qty, 0);
  const balance = currentPlan ? Math.round(currentPlan.budget * 100) - total : null;
  const average = people ? ` · ${people} 人 · 人均 ${money(Math.round(total / people) / 100)}` : "";
  document.querySelector("#shopListCount").textContent = `${count} 件 · ${money(total / 100)}${average}`;
  document.querySelector("#shopListHint").textContent = (listDetails.hidden ? "查看清单 ↑" : "收起清单 ↓") +
    (balance === null ? "" : balance < 0 ? " · 超预算 " + money(-balance / 100) : " · 还剩 " + money(balance / 100));
  toggleEl.classList.toggle("shop-over", balance < 0);
  document.querySelector("#shopShare").href = selectionLink("box.html", items, people);
  document.querySelector("#shopStudio").href = selectionLink("studio.html", items, people);
  const create = document.querySelector("#shopCreate");
  create.href = items.length ? selectionLink("studio.html", items, people) : "studio.html";
  create.textContent = items.length ? "用我的清单拼一盒 →" : "我也来拼一盒 →";
  for (const btn of productsEl.querySelectorAll('[data-action="toggle"]')) {
    const qty = selected.get(btn.closest("[data-product]").dataset.product);
    btn.setAttribute("aria-pressed", String(!!qty));
    btn.textContent = qty ? "已选 ×" + qty : "加入清单";
  }
  chosenEl.innerHTML = items.map(p => {
    const title = escapeHtml(p.name);
    return `<li data-id="${escapeHtml(p.productId)}">
      <div class="shop-line-title"><strong>${title}</strong><small>${escapeHtml(p.specLabel)} · ${money(p.price)}/件</small></div>
      <div class="shop-line-controls">
        <button type="button" data-step="-1" aria-label="减少一件${title}" ${p.qty === 1 ? "disabled" : ""}>−</button>
        <span>${p.qty}</span>
        <button type="button" data-step="1" aria-label="增加一件${title}" ${p.qty >= maxQuantity ? "disabled" : ""}>+</button>
        <b>${money(totalCents([p]) / 100)}</b>
        <button type="button" class="shop-text-button" data-step="0" aria-label="移除${title}">移除</button>
      </div>
    </li>`;
  }).join("");
}

function updateSelection(added) {
  if (added) recordShopAction("list");
  if (!saveSelection(selected)) toast("清单仅在当前页面保留，可打开分享清单保存链接。");
  renderSelection();
}

function applyPlan(items) {
  const added = includeItems(selected, items);
  listDetails.hidden = false;
  toggleEl.setAttribute("aria-expanded", "true");
  updateSelection(added);
  toggleEl.focus({ preventScroll: true });
}

productsEl.addEventListener("click", event => {
  if (event.target.closest("#shopReset")) {
    searchEl.value = categoryEl.value = "";
    searchEl.dispatchEvent(new Event("input"));
    searchEl.focus();
    return;
  }
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const id = button.closest("[data-product]").dataset.product;
  const product = products.find(item => item.productId === id);
  if (!product) return;
  if (button.dataset.action === "toggle") {
    if (selected.has(id)) { setExpanded(true); toggleEl.focus({ preventScroll: true }); }
    else { selected.set(id, 1); updateSelection(true); }
  }
  else openShopPurchase([product], shop);
});
searchEl.addEventListener("input", () => {
  const query = searchEl.value.trim().slice(0, 200);
  assistantLink.href = query ? `index.html?${new URLSearchParams({ q: query })}` : "index.html";
  renderCatalog();
});
categoryEl.addEventListener("change", renderCatalog);
moreEl.addEventListener("click", () => {
  expanded = !expanded;
  renderCatalog();
  if (!expanded) document.querySelector("#products").scrollIntoView();
});
toggleEl.addEventListener("click", () => setExpanded(listDetails.hidden));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !listDetails.hidden && !document.querySelector("dialog[open]")) {
    setExpanded(false);
    toggleEl.focus({ preventScroll:true });
  }
});
chosenEl.addEventListener("click", event => {
  const button = event.target.closest("[data-step]");
  if (!button) return;
  const id = button.closest("[data-id]").dataset.id;
  const step = Number(button.dataset.step);
  if (!step) selected.delete(id);
  else selected.set(id, Math.max(1, Math.min(maxQuantity, selected.get(id) + step)));
  updateSelection(false);
  const line = chosenEl.querySelector('[data-id="' + CSS.escape(id) + '"]');
  const active = line?.querySelector('[data-step="' + step + '"]:enabled') || line?.querySelector("button:enabled");
  (active || (listEl.hidden ? searchEl : toggleEl)).focus({ preventScroll: true });
});
document.querySelector("#shopCheckout").addEventListener("click", () => {
  const items = selectionItems(selected, products);
  if (items.length) openShopPurchase(items, shop);
});
enterEl.addEventListener("click", () => openShopPurchase([], shop));

async function load() {
  searchEl.disabled = categoryEl.disabled = true;
  statusEl.textContent = "正在加载商品…";
  productsEl.replaceChildren();
  try {
    const data = await api.get("/api/community/products");
    products = data.products || [];
    shop = data.shop || {};
    const firstFeatured = featuredIds.map(id => products.find(product => product.productId === id)).find(Boolean);
    renderHero(firstFeatured, "本期主推商品暂无在售款");
    enterEl.disabled = false;
    selected = loadSelection(products);
    selectFeatured = initPlanner(products, applyPlan, plan => {
      currentPlan = plan;
      renderSelection();
    });
    const categories = new Set(products.map(product => product.category).filter(Boolean));
    for (const category of categories) categoryEl.add(new Option(category, category));
    searchEl.disabled = categoryEl.disabled = false;
    renderCatalog();
    renderSelection();
    if (location.hash === "#list" && selected.size) setExpanded(true);
    if (["#planner", "#products", "#together"].includes(location.hash)) {
      document.querySelector(location.hash).scrollIntoView();
    }
  } catch {
    renderHero(null, "商品信息暂未载入");
    statusEl.textContent = "商品目录加载失败。";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "shop-button";
    retry.textContent = "重新加载商品";
    retry.addEventListener("click", load, { once: true });
    productsEl.replaceChildren(retry);
  }
}

async function loadWorks() {
  const area = document.querySelector("#shopWorks");
  try {
    const { works } = await api.get("/api/community/works?sort=support");
    area.innerHTML = works.slice(0, 3).map(work => `
      <a class="shop-work" href="work.html?id=${encodeURIComponent(work.workId)}">
        <img src="${escapeHtml(work.cover || "/images/pack-cream.jpg")}" alt="" loading="lazy"/>
        <div><h3>${escapeHtml(work.title)}</h3>
        <p>${Number(work.itemCount)} 件 · ${money(work.total)}</p>
        <span>${Number(work.supportCount)} 人支持 · ${Number(work.commentCount)} 条留言</span></div>
      </a>`).join("");
    if (!works.length) area.textContent = "还没有公开搭配。把你的第一份清单拼成礼盒，邀请朋友来选。";
  } catch {
    area.textContent = "暂时没能读取搭配，可以到礼盒广场重试。";
  }
}

window.addEventListener("pageshow", event => {
  if (event.persisted && products.length) {
    selected = loadSelection(products);
    renderSelection();
    loadWorks();
  }
});
mountNav("shop");
load();
loadWorks();
