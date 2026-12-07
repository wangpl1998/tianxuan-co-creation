// 礼盒工作台：选商品 → 选风格 → 生成设计 → 保存或发布。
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
  openBuyQr
} from "./cx-common.js";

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

const editWorkId = new URLSearchParams(location.search).get("work") || "";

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
  boxHint: document.querySelector("#cxBoxHint"),
  buyList: document.querySelector("#cxBuyList"),
  buyAll: document.querySelector("#cxBuyAll"),
  note: document.querySelector("#cxNote"),
  generate: document.querySelector("#cxGenerate"),
  progress: document.querySelector("#cxProgress"),
  result: document.querySelector("#cxResult"),
  blessing: document.querySelector("#cxBlessing"),
  poster: document.querySelector("#cxPoster"),
  copy: document.querySelector("#cxCopy"),
  retry: document.querySelector("#cxRetry"),
  publish: document.querySelector("#cxPublish"),
  saveDraft: document.querySelector("#cxSaveDraft"),
  count: document.querySelector("#cxCount"),
  total: document.querySelector("#cxTotal"),
  studio: document.querySelector("#cxStudio"),
  mobileSteps: document.querySelector("#cxMobileSteps"),
  step1: document.querySelector("#cxStep1"),
  step2: document.querySelector("#cxStep2"),
  step3: document.querySelector("#cxStep3"),
  step4: document.querySelector("#cxStep4"),
  step5: document.querySelector("#cxStep5")
};

const state = {
  products: [],
  styles: [],
  items: new Map(),
  category: "all",
  scene: "",
  style: "cream",
  title: "",
  blessing: "",
  posterText: "",
  sourceWorkId: null,
  hasGenerated: false
};

let loggedIn = false;
let saveTimer = 0;

function currentStyle() {
  return styleMeta(state.styles, state.style);
}

function sceneText() {
  return (els.sceneCustom.value || "").trim() || state.scene;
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
  els.productCount.textContent = `当前显示 ${list.length} 款，共 ${state.products.length} 款商品`;
  if (!list.length) {
    els.productList.innerHTML = `<div class="cx-empty" style="padding:24px 12px">没有找到商品，试试其他分类或关键词。</div>`;
    return;
  }
  els.productList.innerHTML = list
    .map((product) => {
      const qty = state.items.get(product.productId) || 0;
      const visual = product.image
        ? `<img src="${escapeHtml(product.image)}" alt="" />`
        : `<div class="cx-product-placeholder" aria-hidden="true">${escapeHtml(product.emoji || "🎁")}</div>`;
      const qrLink = `<button class="cx-buy-mini" data-act="buy" data-id="${product.productId}" type="button">📱 扫码购买</button>`;
      const action = qty
        ? `<div class="cx-qty" data-id="${product.productId}">
             <button data-act="dec" type="button">−</button><span>${qty}</span><button data-act="inc" type="button">+</button>
           </div>`
        : `<button class="cx-btn small" data-act="add" data-id="${product.productId}" type="button">加入礼盒</button>`;
      return `
        <div class="cx-product">
          ${visual}
          <div class="cx-product-info">
            <h4>${escapeHtml(product.name)}</h4>
            <div class="cx-spec">${escapeHtml(product.brand)} · ${escapeHtml(product.specLabel)}</div>
            ${qrLink}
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
    els.boxLayer.innerHTML = items
      .map((item, index) => {
        const pos = BOX_POSITIONS[index % BOX_POSITIONS.length];
        const label = escapeHtml(shortName(item)).slice(0, 6);
        return `<div class="cx-box-item" style="left:${pos.x}%;top:${pos.y}%;animation-delay:${index * 40}ms">
          <span class="cx-box-emoji">${item.emoji}</span>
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
  els.boxHint.textContent = items.length
    ? "同一个送礼主题，购买清单会按实际配送规则分为不同包裹。"
    : "还没有商品，先从左侧挑一件加入礼盒。";
}

function renderBar() {
  const stats = summarizeItems(fullItems());
  els.count.textContent = String(stats.itemCount);
  els.total.textContent = money(stats.total);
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
        <button class="cx-buy-mini" data-act="buy" data-id="${item.productId}" type="button">📱 扫码购买</button>
      </div>`
    )
    .join("");
}

function renderSteps() {
  const items = fullItems();
  const setStep = (el, done) => {
    el.classList.toggle("done", done);
  };
  setStep(els.step1, Boolean(sceneText()));
  setStep(els.step2, items.length > 0);
  setStep(els.step3, items.length > 0);
  setStep(els.step4, state.hasGenerated);
  setStep(els.step5, false);
  const active = !items.length ? els.step2 : !state.hasGenerated ? els.step4 : els.step5;
  [els.step1, els.step2, els.step3, els.step4, els.step5].forEach((el) =>
    el.classList.toggle("active", el === active)
  );
}

function renderAll() {
  renderCategories();
  renderProducts();
  renderStyles();
  renderPreview();
  renderBar();
  renderBuyList();
  renderSteps();
}

// ---- 草稿 ------------------------------------------------------------------

function scheduleSave() {
  if (!loggedIn) return;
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
    if (manual) toast("草稿已保存，刷新后还在。");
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

els.productList.addEventListener("click", (event) => {
  const buyButton = event.target.closest('button[data-act="buy"]');
  if (buyButton) {
    const product = findProduct(buyButton.dataset.id);
    if (product) openBuyQr(product);
    return;
  }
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
  if (product) openBuyQr(product);
});

els.buyAll.addEventListener("click", () => {
  if (!state.items.size) {
    toast("先往礼盒里加入至少一件商品。");
    return;
  }
  const items = [...state.items.entries()].map(([id, qty]) => `${id}:${qty}`).join(",");
  window.open(`box.html?items=${encodeURIComponent(items)}`, "_blank");
});

els.scenes.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-scene-opt");
  if (!button) return;
  const already = button.classList.contains("active");
  els.scenes.querySelectorAll(".cx-scene-opt").forEach((item) => item.classList.remove("active"));
  if (already) {
    state.scene = "";
  } else {
    button.classList.add("active");
    state.scene = button.dataset.scene;
    els.sceneCustom.value = "";
  }
  renderSteps();
  scheduleSave();
});

els.sceneCustom.addEventListener("input", () => {
  if (els.sceneCustom.value.trim()) {
    state.scene = "";
    els.scenes.querySelectorAll(".cx-scene-opt").forEach((item) => item.classList.remove("active"));
  }
  renderSteps();
  scheduleSave();
});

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

els.mobileSteps.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-mobile-step");
  if (!button) return;
  els.mobileSteps.querySelectorAll(".cx-mobile-step").forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
  els.studio.dataset.mobileStep = button.dataset.step;
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// ---- 生成设计 --------------------------------------------------------------

const GENERATE_STEPS = ["正在拟定主题…", "正在设计包装…", "正在制作分享卡…"];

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
  els.retry.disabled = true;
  let index = 0;
  els.progress.textContent = GENERATE_STEPS[0];
  const timer = setInterval(() => {
    index = Math.min(index + 1, GENERATE_STEPS.length - 1);
    els.progress.textContent = GENERATE_STEPS[index];
  }, 850);

  try {
    const data = await api.post("/api/community/ai/copy", {
      items: draftItems(),
      scene: sceneText(),
      style: state.style,
      note: els.note.value.trim()
    });
    els.result.hidden = false;
    els.title.value = data.title || els.title.value;
    els.blessing.value = data.blessing || els.blessing.value;
    els.poster.value = data.posterText || els.poster.value;
    state.hasGenerated = true;
    els.progress.textContent =
      data.source === "fallback"
        ? "已用品牌模板生成文案（未连接大模型），可自行修改。"
        : "生成完成，文案可以直接修改。";
    renderPreview();
    renderSteps();
    scheduleSave();
  } catch (error) {
    // 失败时保留已完成内容，并提供模板封面与重试入口。
    els.result.hidden = false;
    els.progress.textContent = `${error.message || "生成失败"}。已保留品牌模板封面，可点「重新生成」重试。`;
    if (!els.title.value) els.title.value = `${sceneText() || "冬日"}·${currentStyle().label}心意礼盒`;
    els.hasGenerated = els.hasGenerated || Boolean(els.blessing.value);
    renderPreview();
  } finally {
    clearInterval(timer);
    els.generate.disabled = false;
    els.retry.disabled = false;
  }
}

els.generate.addEventListener("click", generate);
els.retry.addEventListener("click", generate);

els.copy.addEventListener("click", async () => {
  const text = els.poster.value;
  if (!text) return;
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
    title: els.title.value.trim() || `${sceneText() || "冬日"}·${currentStyle().label}心意礼盒`,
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
  await saveDraft(true);
});

// ---- 导购助手 --------------------------------------------------------------

const assistBody = document.querySelector("#cxAssistBody");
const assistInput = document.querySelector("#cxAssistInput");
const assistPanel = document.querySelector("#cxAssistPanel");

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

document.querySelector("#cxAssistBtn").addEventListener("click", () => {
  assistPanel.hidden = !assistPanel.hidden;
  if (!assistPanel.hidden) assistInput.focus();
});
document.querySelector("#cxAssistClose").addEventListener("click", () => {
  assistPanel.hidden = true;
});
document.querySelector("#cxAssistSend").addEventListener("click", sendAssist);
assistInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    sendAssist();
  }
});

// ---- 初始化 ----------------------------------------------------------------

function applyDraft(draft) {
  if (!draft) return;
  if (Array.isArray(draft.items)) {
    state.items = new Map(draft.items.map((item) => [String(item.productId), Math.max(1, Number(item.qty) || 1)]));
  }
  if (draft.style) state.style = draft.style;
  if (draft.scene) {
    state.scene = draft.scene;
    const button = els.scenes.querySelector(`[data-scene="${CSS.escape(draft.scene)}"]`);
    if (button) button.classList.add("active");
    else els.sceneCustom.value = draft.scene;
  }
  els.title.value = draft.title || "";
  els.blessing.value = draft.blessing || "";
  els.poster.value = draft.posterText || "";
  els.note.value = draft.userNote || "";
  state.sourceWorkId = draft.sourceWorkId || null;
  if (draft.posterText || draft.blessing) {
    els.result.hidden = false;
    state.hasGenerated = true;
  }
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
    state.items = new Map(version.items.map((item) => [item.productId, item.qty]));
    state.style = version.style || "cream";
    state.scene = version.scene || "";
    els.title.value = version.title || "";
    els.blessing.value = version.blessing || "";
    els.poster.value = version.posterText || "";
    els.note.value = version.userNote || "";
    if (version.scene) {
      const button = els.scenes.querySelector(`[data-scene="${CSS.escape(version.scene)}"]`);
      if (button) button.classList.add("active");
      else els.sceneCustom.value = version.scene;
    }
    if (version.blessing || version.posterText) {
      els.result.hidden = false;
      state.hasGenerated = true;
    }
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
    state.products = productData.products || [];
    state.styles = activityData.styles || [];
  } catch (error) {
    toast(error.message || "商品数据加载失败。");
  }

  if (editWorkId) {
    await loadEditWork();
  } else if (loggedIn) {
    try {
      const data = await api.get("/api/community/draft");
      applyDraft(data.draft);
    } catch {
      // 无草稿时忽略
    }
  }
  renderAll();
}

boot();

window.addEventListener("beforeunload", () => {
  // 关闭页面前尽力保存一次草稿，保证刷新后还在。
  if (!loggedIn) return;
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
