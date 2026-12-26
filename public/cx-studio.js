// 拼盒活动：挑礼物，预览并发布。
import {
  api,
  mountNav,
  currentUser,
  ensureLogin,
  toast,
  escapeHtml,
  shortName,
  money,
  styleMeta,
  groupByFulfillment,
  summarizeItems,
  openShopPurchase
} from "./cx-common.js";
import { parseSelection } from "./cx-plan.js";

const BOX_POSITIONS = [
  { x: 8, y: 12 },
  { x: 40, y: 8 },
  { x: 72, y: 14 },
  { x: 14, y: 46 },
  { x: 46, y: 44 },
  { x: 76, y: 50 },
  { x: 26, y: 72 },
  { x: 60, y: 74 }
];

const params = new URLSearchParams(location.search);
const editWorkId = params.get("work") || "";
let fromList = params.has("items") && !editWorkId;
const occasions = new Map([
  ["朋友生日", { heading: "给过生日的朋友拼一盒", title: "生日这天，你最大" }],
  ["考试结束", { heading: "给考完试的同学拼一盒", title: "考完啦，甜一下" }],
  ["自己享用", { heading: "给努力的自己拼一盒", title: "今天也辛苦啦" }],
  ["节日心意", { heading: "拼一盒节日心意", title: "一起过个好节" }]
]);

const els = {
  productList: document.querySelector("#cxProductList"),
  categories: document.querySelector("#cxCategories"),
  search: document.querySelector("#cxProductSearch"),
  productCount: document.querySelector("#cxProductCount"),
  scenes: document.querySelector("#cxScenes"),
  sceneCustom: document.querySelector("#cxSceneCustom"),
  styles: document.querySelector("#cxStyles"),
  preview: document.querySelector("#cxPreview"),
  boxLayer: document.querySelector("#cxBoxLayer"),
  title: document.querySelector("#cxTitle"),
  delivery: document.querySelector("#cxDelivery"),
  giftItems: document.querySelector("#cxGiftItems"),
  buyList: document.querySelector("#cxBuyList"),
  buyAll: document.querySelector("#cxBuyAll"),
  note: document.querySelector("#cxNote"),
  generate: document.querySelector("#cxGenerate"),
  progress: document.querySelector("#cxProgress"),
  blessing: document.querySelector("#cxBlessing"),
  poster: document.querySelector("#cxPoster"),
  copy: document.querySelector("#cxCopy"),
  publish: document.querySelector("#cxPublish"),
  saveDraft: document.querySelector("#cxSaveDraft"),
  count: document.querySelector("#cxCount"),
  total: document.querySelector("#cxTotal"),
  showAll: document.querySelector("#cxShowAll"),
  reviewTotal: document.querySelector("#cxReviewTotal"),
  pickPanel: document.querySelector("#cxPickPanel"),
  reviewPanel: document.querySelector("#cxReviewPanel"),
  pickStep: document.querySelector("#cxPickStep"),
  reviewStep: document.querySelector("#cxReviewStep"),
  review: document.querySelector("#cxReview")
};

const state = {
  products: [],
  shop: {},
  styles: [],
  items: new Map(),
  category: "all",
  showAll: false,
  scene: "",
  style: "cream",
  sourceWorkId: null
};

let loggedIn = false;
let saveTimer = 0;
let edited = false;

function currentStyle() {
  return styleMeta(state.styles, state.style);
}

function sceneText() {
  return (els.sceneCustom.value || "").trim() || state.scene;
}

function suggestedTitle() {
  const scene = sceneText();
  return occasions.get(scene)?.title || (scene ? `${scene}的小礼盒` : "我的心意礼盒");
}

function renderOccasion() {
  const scene = sceneText();
  document.querySelector("#cxStudioTitle").textContent = occasions.get(scene)?.heading || "给朋友拼个礼盒";
  els.title.placeholder = suggestedTitle();
}

function fullItems() {
  const list = [];
  for (const [productId, qty] of state.items) {
    const product = state.products.find((item) => item.productId === productId);
    if (product) list.push({ ...product, qty });
  }
  return list;
}

function draftItems() {
  return [...state.items.entries()].map(([productId, qty]) => ({ productId, qty }));
}

// ---- 渲染 ------------------------------------------------------------------

function renderCategories() {
  const counts = new Map();
  for (const product of state.products) {
    const category = product.category || "其他商品";
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  const categories = [
    `<option value="all">全部商品（${state.products.length}）</option>`,
    ...[...counts.entries()].map(
      ([category, count]) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}（${count}）</option>`
    )
  ];
  els.categories.innerHTML = categories.join("");
  els.categories.value = state.category;
}

function renderProducts() {
  const query = els.search.value.trim().toLocaleLowerCase();
  const list = state.products.filter((item) => {
    const matchesCategory = state.category === "all" || item.category === state.category;
    const searchable = `${item.name} ${item.brand} ${item.specLabel} ${item.category}`.toLocaleLowerCase();
    return matchesCategory && (!query || searchable.includes(query));
  });
  // 先露出几件有商品图的礼物，完整目录仍可直接搜索。
  const previewOnly = !state.showAll && !query && state.category === "all" && list.length > 4;
  const shown = previewOnly ? list.slice(0, 4) : list;
  els.productCount.textContent = previewOnly ? "先看看这几样" : `共 ${list.length} 款商品`;
  els.showAll.hidden = !previewOnly;
  els.showAll.textContent = `查看全部 ${state.products.length} 款`;
  if (!list.length) {
    els.productList.innerHTML = `<div class="cx-empty" style="padding:24px 12px">没有找到商品，试试其他分类或关键词。</div>`;
    return;
  }
  els.productList.innerHTML = shown
    .map((product) => {
      const qty = state.items.get(product.productId) || 0;
      const visual = product.image
        ? `<img src="${escapeHtml(product.image)}" alt="" />`
        : `<div class="cx-product-placeholder" aria-hidden="true">${escapeHtml(product.emoji || "🎁")}</div>`;
      const action = qty
        ? `<div class="cx-qty" data-id="${product.productId}">
             <button data-act="dec" aria-label="减少一件" type="button">−</button><span>${qty}</span><button data-act="inc" aria-label="增加一件" type="button">+</button>
           </div>`
        : `<button class="cx-btn small" data-act="add" data-id="${product.productId}" type="button">加入礼盒</button>`;
      return `
        <div class="cx-product">
          ${visual}
          <div class="cx-product-info">
            <h4>${escapeHtml(product.name)}</h4>
            <div class="cx-spec">${escapeHtml(product.brand)} · ${escapeHtml(product.specLabel)}</div>
            <div class="cx-price">${money(product.price)}</div>
            <div class="cx-product-actions">${action}</div>
          </div>
        </div>`;
    })
    .join("");
}

function renderStyles() {
  els.styles.innerHTML = state.styles
    .map(
      (style) => `
      <button class="cx-style-opt${style.key === state.style ? " active" : ""}" data-style="${style.key}" type="button">
        <img src="${escapeHtml(style.image)}" alt="" />
        <span>${escapeHtml(style.label)}</span>
      </button>`
    )
    .join("");
}

function renderPreview() {
  const items = fullItems();
  const style = currentStyle();
  els.preview.style.backgroundImage = `url('${style.image}')`;
  if (!items.length) {
    els.boxLayer.innerHTML = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#7a6a54">礼盒还是空的</div>`;
  } else {
    els.boxLayer.innerHTML = items.slice(0, BOX_POSITIONS.length)
      .map((item, index) => {
        const pos = BOX_POSITIONS[index];
        const label = escapeHtml(shortName(item).slice(0, 6));
        return `<div class="cx-box-item" style="left:${pos.x}%;top:${pos.y}%;animation-delay:${index * 40}ms">
          <span class="cx-box-emoji">${escapeHtml(item.emoji || "🎁")}</span>
          <span>${label}</span>
          ${item.qty > 1 ? `<span class="cx-box-qty">×${item.qty}</span>` : ""}
        </div>`;
      })
      .join("");
  }

  const groups = groupByFulfillment(items);
  els.delivery.innerHTML = groups
    .map((group) => `<span class="cx-chip plain">📦 ${escapeHtml(group.label)} · ${group.items.reduce((sum, item) => sum + item.qty, 0)} 件</span>`)
    .join("");
  els.giftItems.innerHTML = items.map((item) =>
    `<li>${escapeHtml(item.name)} × ${item.qty}</li>`
  ).join("");
}

function renderBar() {
  const stats = summarizeItems(fullItems());
  els.count.textContent = String(stats.itemCount);
  els.total.textContent = money(stats.total);
  els.reviewTotal.textContent = `商品合计 ${money(stats.total)}（包装与运费另计）`;
  els.review.disabled = stats.itemCount === 0;
  els.reviewStep.disabled = stats.itemCount === 0;
}

function findProduct(productId) {
  return state.products.find((item) => item.productId === String(productId)) || null;
}

// 购买清单：礼盒里每一件商品都能单独扫码下单。
function renderBuyList() {
  const items = fullItems();
  if (!items.length) {
    els.buyList.innerHTML = `<p class="cx-muted" style="margin:0">加入商品后，这里会列出每一件的扫码购买入口。</p>`;
    return;
  }
  els.buyList.innerHTML = items
    .map(
      (item) => `
      <div class="cx-buy-row">
        <div class="cx-buy-row-main">
          <strong>${escapeHtml(item.emoji || "🎁")} ${escapeHtml(shortName(item))}</strong>
          <span class="cx-muted">${escapeHtml(item.specLabel)} ×${item.qty} · ${money(item.price * item.qty)}</span>
        </div>
        <button class="cx-buy-mini" data-act="buy" data-id="${item.productId}" type="button">去购买</button>
      </div>`
    )
    .join("");
}

function showReview(review) {
  if (review && els.review.disabled) return;
  els.pickPanel.hidden = review;
  els.reviewPanel.hidden = !review;
  if (!editWorkId) {
    document.querySelector("#cxStudioHint").textContent = review
      ? "发布后，朋友们就能给这盒礼物点「我想收到」。"
      : "挑一样你想送的，再打开礼盒看看。";
  }
  const active = review ? els.reviewStep : els.pickStep;
  const previous = review ? els.pickStep : els.reviewStep;
  active.setAttribute("aria-current", "step");
  previous.removeAttribute("aria-current");
  (review ? els.reviewPanel : els.pickPanel).querySelector("h2").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function renderAll() {
  renderCategories();
  renderProducts();
  renderStyles();
  renderPreview();
  renderBar();
  renderBuyList();
  renderOccasion();
}

// ---- 草稿 ------------------------------------------------------------------

function scheduleSave() {
  edited = true;
  if (!loggedIn || fromList) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveDraft(false), 800);
}

async function saveDraft(manual) {
  if (!loggedIn) {
    if (manual) toast("登录后才能保存草稿。");
    return;
  }
  try {
    await api.post("/api/community/draft", {
      items: draftItems(),
      scene: sceneText(),
      style: state.style,
      title: els.title.value.trim(),
      blessing: els.blessing.value,
      posterText: els.poster.value,
      userNote: els.note.value.trim(),
      sourceWorkId: state.sourceWorkId
    });
    if (manual) {
      if (fromList) {
        // 此后刷新读取店铺草稿，避免链接里的初始商品覆盖手动改动。
        history.replaceState(history.state, "", "studio.html");
        fromList = false;
        document.querySelector("#cxStudioHint").textContent = "草稿已保存，后续修改会自动保存。";
      }
      toast("草稿已保存，刷新后还在。");
    }
  } catch (error) {
    if (manual) toast(error.message || "草稿保存失败。");
  }
}

// ---- 交互 ------------------------------------------------------------------

els.categories.addEventListener("change", () => {
  state.category = els.categories.value || "all";
  renderAll();
});
els.search.addEventListener("input", renderProducts);
els.showAll.addEventListener("click", () => {
  state.showAll = true;
  renderProducts();
  els.search.focus();
});

els.productList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-act]");
  if (!button) return;
  const id = button.dataset.id || button.closest(".cx-qty")?.dataset.id;
  if (!id) return;
  const current = state.items.get(id) || 0;
  let next = current;
  if (button.dataset.act === "add") next = 1;
  if (button.dataset.act === "inc") next = Math.min(20, current + 1);
  if (button.dataset.act === "dec") next = current - 1;
  if (next <= 0) state.items.delete(id);
  else state.items.set(id, next);
  renderAll();
  scheduleSave();
});

els.buyList.addEventListener("click", (event) => {
  const button = event.target.closest('button[data-act="buy"]');
  if (!button) return;
  const product = findProduct(button.dataset.id);
  if (product) openShopPurchase([{ ...product, qty: state.items.get(product.productId) || 1 }], state.shop);
});

els.buyAll.addEventListener("click", () => {
  if (!state.items.size) {
    toast("先往礼盒里加入至少一件商品。");
    return;
  }
  openShopPurchase(fullItems(), state.shop);
});

els.scenes.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-scene-opt");
  if (!button) return;
  setScene(button.classList.contains("active") ? "" : button.dataset.scene);
  onSceneChanged();
});

els.sceneCustom.addEventListener("input", () => {
  if (els.sceneCustom.value.trim()) {
    state.scene = "";
    els.scenes.querySelectorAll(".cx-scene-opt").forEach((item) => item.classList.remove("active"));
  }
  onSceneChanged();
});

function onSceneChanged() {
  // 用户主动改过主题后，刷新应读取已保存的草稿场景。
  if (params.has("scene")) {
    params.delete("scene");
    const url = new URL(location.href);
    url.search = params.toString();
    history.replaceState(history.state, "", url);
  }
  renderOccasion();
  scheduleSave();
}

els.styles.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-style-opt");
  if (!button) return;
  state.style = button.dataset.style;
  renderStyles();
  renderPreview();
  scheduleSave();
});

els.title.addEventListener("input", scheduleSave);
els.note.addEventListener("input", scheduleSave);
els.blessing.addEventListener("input", scheduleSave);
els.poster.addEventListener("input", scheduleSave);
els.reviewStep.addEventListener("click", () => showReview(true));
els.review.addEventListener("click", () => showReview(true));
els.pickStep.addEventListener("click", () => showReview(false));
document.querySelector("#cxBack").addEventListener("click", () => showReview(false));

// ---- 生成设计 --------------------------------------------------------------

async function generate() {
  const user = await ensureLogin();
  if (!user) return;
  loggedIn = true;
  const items = fullItems();
  if (!items.length) {
    toast("请先往礼盒里加入至少一件商品。");
    return;
  }

  els.generate.disabled = true;
  els.progress.textContent = "正在写祝福与分享文案…";

  try {
    const data = await api.post("/api/community/ai/copy", {
      items: draftItems(),
      scene: sceneText(),
      style: state.style,
      note: els.note.value.trim()
    });
    if (!els.title.value.trim()) els.title.value = data.title || "";
    els.blessing.value = data.blessing || els.blessing.value;
    els.poster.value = data.posterText || els.poster.value;
    els.progress.textContent =
      data.source === "fallback"
        ? "已根据模板写好，你可以再改几句。"
        : "写好了，你可以再改几句。";
    scheduleSave();
  } catch (error) {
    els.progress.textContent = error.message || "暂时没写好，可以再试一次。";
  } finally {
    els.generate.disabled = false;
  }
}

els.generate.addEventListener("click", generate);

els.copy.addEventListener("click", async () => {
  const text = els.poster.value;
  if (!text) return toast("先写一句想分享的话。");
  try {
    await navigator.clipboard.writeText(text);
    toast("分享文案已复制。");
  } catch {
    els.poster.select();
    document.execCommand("copy");
    toast("分享文案已复制。");
  }
});

// ---- 发布 ------------------------------------------------------------------

els.publish.addEventListener("click", async () => {
  const user = await ensureLogin();
  if (!user) return;
  loggedIn = true;
  if (!state.items.size) {
    toast("请先往礼盒里加入至少一件商品。");
    return;
  }
  els.publish.disabled = true;
  const payload = {
    items: draftItems(),
    title: els.title.value.trim() || suggestedTitle(),
    scene: sceneText(),
    style: state.style,
    blessing: els.blessing.value,
    posterText: els.poster.value,
    userNote: els.note.value.trim(),
    sourceWorkId: state.sourceWorkId
  };
  try {
    let workId = editWorkId;
    if (editWorkId) {
      await api.post(`/api/community/work/${encodeURIComponent(editWorkId)}/version`, payload);
    } else {
      const data = await api.post("/api/community/works", payload);
      workId = data.work?.workId || "";
    }
    toast(editWorkId ? "修改版已发布。" : "已发布到共创广场。");
    if (workId) {
      location.href = `work.html?id=${encodeURIComponent(workId)}`;
    }
  } catch (error) {
    toast(error.message || "发布失败，请重试。");
  } finally {
    els.publish.disabled = false;
  }
});

els.saveDraft.addEventListener("click", async () => {
  const user = await ensureLogin();
  if (!user) return;
  loggedIn = true;
  if (fromList) {
    try {
      const { draft } = await api.get("/api/community/draft");
      if (draft && !window.confirm("保存这份清单会替换你原来的礼盒草稿，确认保存吗？")) return;
    } catch {
      toast("未能核对原有草稿，请稍后再保存。");
      return;
    }
  }
  await saveDraft(true);
});

// ---- 导购助手 --------------------------------------------------------------

const assistBody = document.querySelector("#cxAssistBody");
const assistInput = document.querySelector("#cxAssistInput");

function appendMsg(role, text) {
  const el = document.createElement("div");
  el.className = `cx-msg ${role}`;
  el.textContent = text;
  assistBody.appendChild(el);
  assistBody.scrollTop = assistBody.scrollHeight;
  return el;
}

async function sendAssist() {
  const text = assistInput.value.trim();
  if (!text) return;
  const user = await ensureLogin();
  if (!user) return;
  assistInput.value = "";
  appendMsg("user", text);
  const botEl = appendMsg("bot", "…");

  try {
    const res = await fetch("/api/recommend/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: text, sessionId: "studio-assistant", history: [] })
    });
    if (!res.ok || !res.body) {
      botEl.textContent = "暂时无法回答，请稍后再试。";
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let answer = "";
    botEl.textContent = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const raw = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        let event = "message";
        let dataStr = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
        }
        let payload = {};
        try {
          payload = JSON.parse(dataStr);
        } catch {
          payload = {};
        }
        if (event === "token") {
          answer += payload.text || "";
          botEl.textContent = answer;
          assistBody.scrollTop = assistBody.scrollHeight;
        } else if (event === "recommendations") {
          const list = payload.recommendations || [];
          if (list.length) {
            const hint = document.createElement("div");
            hint.className = "cx-msg bot";
            hint.innerHTML = list
              .map((item) => `<div>🎁 <b>${escapeHtml(item.name)}</b> · ${escapeHtml(item.reason || "")}</div>`)
              .join("");
            assistBody.appendChild(hint);
            assistBody.scrollTop = assistBody.scrollHeight;
          }
        } else if (event === "error") {
          botEl.textContent = payload.error || "出错了，请稍后再试。";
        }
      }
    }
    if (!answer && botEl.textContent === "") botEl.textContent = "（没有返回内容）";
  } catch {
    botEl.textContent = "网络错误，请稍后再试。";
  }
}

document.querySelector("#cxAssistSend").addEventListener("click", sendAssist);
assistInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    sendAssist();
  }
});

// ---- 初始化 ----------------------------------------------------------------

function setScene(scene) {
  state.scene = "";
  els.sceneCustom.value = "";
  for (const button of els.scenes.querySelectorAll("[data-scene]")) {
    const selected = button.dataset.scene === scene;
    button.classList.toggle("active", selected);
    if (selected) state.scene = scene;
  }
  if (!state.scene) els.sceneCustom.value = scene;
}

function applyDraft(draft) {
  if (!draft) return;
  if (Array.isArray(draft.items)) {
    state.items = new Map(draft.items.map((item) => [String(item.productId), Math.max(1, Number(item.qty) || 1)]));
  }
  if (draft.style) state.style = draft.style;
  setScene(draft.scene || "");
  els.title.value = draft.title || "";
  els.blessing.value = draft.blessing || "";
  els.poster.value = draft.posterText || "";
  els.note.value = draft.userNote || "";
  state.sourceWorkId = draft.sourceWorkId || null;
}

async function loadEditWork() {
  try {
    const data = await api.get(`/api/community/work/${encodeURIComponent(editWorkId)}`);
    if (!data.canEdit) {
      toast("只有作者可以创建修改版。");
      location.href = `work.html?id=${encodeURIComponent(editWorkId)}`;
      return;
    }
    const version = data.version;
    applyDraft(version);
    els.publish.textContent = "发布修改版";
    document.querySelector("#cxStudioHint").textContent = `正在创建修改版：${version.title}`;
  } catch (error) {
    toast(error.message || "作品加载失败。");
  }
}

async function boot() {
  await mountNav("studio");
  loggedIn = Boolean(await currentUser());
  try {
    const [productData, activityData] = await Promise.all([
      api.get("/api/community/products"),
      api.get("/api/community/activity")
    ]);
    // 有商品图的甜品优先，所有商品依然可按名称和分类找到。
    const displayRank = (item) => item.image ? (item.theme === "dessert" ? 0 : 1) : 2;
    state.products = (productData.products || []).sort((a, b) => displayRank(a) - displayRank(b));
    state.shop = productData.shop || {};
    state.styles = activityData.styles || [];
  } catch (error) {
    toast(error.message || "商品数据加载失败。");
  }

  if (editWorkId) {
    await loadEditWork();
  } else if (fromList) {
    state.items = parseSelection(params.get("items"), state.products);
    const people = Number(params.get("people"));
    if (Number.isInteger(people) && people > 0 && people <= 20) setScene(people + " 人分享");
    state.products.sort((a, b) => Number(state.items.has(b.productId)) - Number(state.items.has(a.productId)));
  } else if (loggedIn) {
    try {
      const data = await api.get("/api/community/draft");
      applyDraft(data.draft);
    } catch {
      // 无草稿时忽略
    }
  }
  const requestedScene = params.get("scene");
  if (!editWorkId && occasions.has(requestedScene)) {
    setScene(requestedScene);
  }
  renderAll();
  if (fromList) {
    if (state.items.size) showReview(true);
    document.querySelector("#cxStudioHint").textContent = state.items.size
      ? "已带入选购清单。手动保存时才会替换原有草稿，发布后大家可以投票和留言。"
      : "清单暂无可用商品，可以重新挑选。";
  }
}

boot();

window.addEventListener("beforeunload", () => {
  // 关闭页面前尽力保存一次草稿，保证刷新后还在。
  if (!loggedIn || !edited || fromList) return;
  const body = JSON.stringify({
    items: draftItems(),
    scene: sceneText(),
    style: state.style,
    title: els.title.value.trim(),
    blessing: els.blessing.value,
    posterText: els.poster.value,
    userNote: els.note.value.trim(),
    sourceWorkId: state.sourceWorkId
  });
  navigator.sendBeacon("/api/community/draft", new Blob([body], { type: "application/json" }));
});
