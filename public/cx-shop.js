import { api, escapeHtml, money, mountNav, openShopPurchase, recordShopAction } from "./cx-common.js";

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
const selectionKey = "tianxuan.shop.selected";
let products = [];
let shop = {};
let expanded = false;
let heroProduct = null;
const selected = new Set();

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
    if (product) renderHero(product);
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

function productTitle(product) {
  const name = String(product.name || "");
  const brand = String(product.brand || "");
  return brand && name.startsWith(brand + " ") ? name.slice(brand.length).trim() : name;
}

function productCard(product, featured) {
  const id = escapeHtml(product.productId);
  const chosen = selected.has(product.productId);
  const media = product.image
    ? `<img class="shop-card-img" src="${escapeHtml(product.image)}" loading="lazy" alt="" />`
    : "";
  return `<article class="shop-product${featured ? " shop-featured" : ""}" data-product="${id}">
    ${media}
    <div class="shop-card-info">
      <div class="shop-brand">${escapeHtml(product.brand)}</div>
      <h3>${escapeHtml(productTitle(product))}</h3>
      <p class="shop-spec">${escapeHtml(product.specLabel)}</p>
      <strong class="shop-price">${money(product.price)}</strong>
      <div class="shop-card-actions">
        <button class="shop-button shop-buy" data-action="purchase" type="button">去购买</button>
        <button class="shop-button shop-add" data-action="toggle" type="button" aria-pressed="${chosen}">${chosen ? "✓ 已加入" : "加入清单"}</button>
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
    : `<p class="shop-empty">${filterActive ? "没有找到这款商品，换个关键词或分类试试。" : "店铺暂未上架商品。"}</p>`;
  moreEl.hidden = filterActive || products.length <= 3;
  moreEl.textContent = expanded ? "收起目录" : `查看全部 ${products.length} 款商品 →`;
  moreEl.setAttribute("aria-expanded", String(expanded));
}

function renderSelection() {
  const items = products.filter(product => selected.has(product.productId));
  listEl.hidden = !items.length;
  document.body.classList.toggle("shop-has-list", Boolean(items.length));
  if (!items.length) {
    chosenEl.hidden = true;
    toggleEl.setAttribute("aria-expanded", "false");
    toggleEl.querySelector("span").textContent = "查看清单";
  }
  document.querySelector("#shopListCount").textContent = `已选 ${items.length} 款`;
  chosenEl.innerHTML = items.map(product =>
    `<li><span>${escapeHtml(product.name)}</span>
       <button type="button" class="shop-text-button" data-remove="${escapeHtml(product.productId)}" aria-label="移除${escapeHtml(product.name)}">移除</button>
     </li>`
  ).join("");
}

function toggleSelection(id) {
  if (selected.has(id)) selected.delete(id);
  else {
    selected.add(id);
    recordShopAction("list");
  }
  try {
    sessionStorage.setItem(selectionKey, JSON.stringify([...selected]));
  } catch { /* 清单在当前页仍可使用。 */ }
  const card = productsEl.querySelector(`[data-product="${CSS.escape(id)}"] [data-action="toggle"]`);
  if (card) {
    card.setAttribute("aria-pressed", String(selected.has(id)));
    card.textContent = selected.has(id) ? "✓ 已加入" : "加入清单";
  }
  renderSelection();
}

productsEl.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const id = button.closest("[data-product]").dataset.product;
  const product = products.find(item => item.productId === id);
  if (!product) return;
  if (button.dataset.action === "toggle") toggleSelection(id);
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
toggleEl.addEventListener("click", () => {
  chosenEl.hidden = !chosenEl.hidden;
  toggleEl.setAttribute("aria-expanded", String(!chosenEl.hidden));
  toggleEl.querySelector("span").textContent = chosenEl.hidden ? "查看清单" : "收起清单";
});
chosenEl.addEventListener("click", event => {
  const button = event.target.closest("[data-remove]");
  if (button) {
    toggleSelection(button.dataset.remove);
    if (!listEl.hidden) toggleEl.focus();
    else searchEl.focus();
  }
});
document.querySelector("#shopCheckout").addEventListener("click", () => {
  const items = products.filter(product => selected.has(product.productId));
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
    try {
      const ids = JSON.parse(sessionStorage.getItem(selectionKey));
      if (Array.isArray(ids)) {
        for (const product of products) {
          if (ids.includes(product.productId)) selected.add(product.productId);
        }
      }
    } catch { /* 没有已保存的清单。 */ }
    const categories = new Set(products.map(product => product.category).filter(Boolean));
    for (const category of categories) categoryEl.add(new Option(category, category));
    searchEl.disabled = categoryEl.disabled = false;
    renderCatalog();
    renderSelection();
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

mountNav("shop");
load();
