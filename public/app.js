// ---- Auth（使用共创社统一登录）------------------------------------------------
import { api, ensureLogin, money, mountNav, recordShopAction, toast } from "./cx-common.js";
import { includeItems, loadSelection, saveSelection, totalCents } from "./cx-plan.js";

// ---- App -----------------------------------------------------------------
const messagesEl = document.querySelector("#messages");
const form = document.querySelector("#chatForm");
const input = document.querySelector("#messageInput");
const sendButton = document.querySelector("#sendButton");
const recommendationList = document.querySelector("#recommendationList");
const recommendationMode = document.querySelector("#recommendationMode");
const recPanel = document.querySelector("#recPanel");
const recBackdrop = document.querySelector("#recBackdrop");
const recToggle = document.querySelector("#recToggle");
const recClose = document.querySelector(".rec-close");
const adminEntryButton = document.querySelector("#adminEntryButton");
const adminModal = document.querySelector("#adminModal");
const adminModalClose = document.querySelector("#adminModalClose");
const adminLoginForm = document.querySelector("#adminLoginForm");
const adminUsername = document.querySelector("#adminUsername");
const adminPassword = document.querySelector("#adminPassword");
const adminLoginError = document.querySelector("#adminLoginError");
const adminLoginSubmit = document.querySelector("#adminLoginSubmit");

const starters = ["🎁 送礼零食", "🍰 榴莲甜品", "🍷 聚会红酒", "🥟 实惠小吃"];
const privacyText = "店主可查看选购咨询、推荐和反馈，用于课程分析与服务改进。请勿填写手机号、地址等个人信息。";

const CATEGORY_EMOJI = [
  ["酒", "🍷"],
  ["咖啡", "☕"],
  ["茶", "🍵"],
  ["榴莲", "🍮"],
  ["冰淇淋", "🍦"],
  ["甜品", "🍰"],
  ["零食", "🍫"],
  ["坚果", "🥜"],
  ["果", "🍓"],
  ["肉", "🥩"],
  ["面", "🍜"],
  ["粽子", "🍙"],
  ["耳机", "🎧"],
  ["水晶", "💎"],
  ["礼盒", "🎁"]
];

function productEmoji(product) {
  const haystack = `${product.category1 || ""}${product.category2 || ""}${product.category3 || ""}${
    product.name || ""
  }`;
  const hit = CATEGORY_EMOJI.find(([keyword]) => haystack.includes(keyword));
  return hit ? hit[1] : "🛒";
}

let isSending = false;
let privacyNoticeShown = false;
let conversationHistory = [];
let activeResponseContext = null;
let feedbackState = null;
const sentInteractionKeys = new Set();

function fallbackId() {
  return `session_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function getSessionId() {
  const key = "shopAgentSessionId";
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = globalThis.crypto?.randomUUID?.() || fallbackId();
    localStorage.setItem(key, created);
    return created;
  } catch {
    return fallbackId();
  }
}

const sessionId = getSessionId();

const feedbackWidget = createFeedbackWidget();

function showAdminLogin() {
  adminModal.classList.remove("hidden");
  adminModal.setAttribute("aria-hidden", "false");
  adminLoginError.textContent = "";
  adminPassword.value = "";
  requestAnimationFrame(() => adminUsername.focus());
}

function hideAdminLogin() {
  adminModal.classList.add("hidden");
  adminModal.setAttribute("aria-hidden", "true");
}

async function checkAdminAuth() {
  try {
    const response = await fetch("/api/admin/check");
    return response.ok;
  } catch {
    return false;
  }
}

async function openAdmin() {
  if (await checkAdminAuth()) {
    window.location.href = "/admin.html";
    return;
  }
  showAdminLogin();
}

async function handleAdminLogin(event) {
  event.preventDefault();
  const username = adminUsername.value.trim();
  const password = adminPassword.value;
  if (!username || !password) {
    adminLoginError.textContent = "请输入管理员账号和密码。";
    return;
  }

  adminLoginError.textContent = "";
  adminLoginSubmit.disabled = true;
  try {
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      adminLoginError.textContent = data.error || "登录失败。";
      return;
    }
    window.location.href = "/admin.html";
  } catch {
    adminLoginError.textContent = "网络错误，请稍后再试。";
  } finally {
    adminLoginSubmit.disabled = false;
  }
}

function openRecPanel() {
  recToggle.setAttribute("aria-expanded", "true");
  recPanel.classList.add("open");
  recBackdrop.classList.add("open");
}

function closeRecPanel() {
  recToggle.setAttribute("aria-expanded", "false");
  recPanel.classList.remove("open");
  recBackdrop.classList.remove("open");
}

function toggleRecPanel() {
  if (recPanel.classList.contains("open")) {
    closeRecPanel();
  } else {
    openRecPanel();
  }
}

function boot() {
  input.value = new URLSearchParams(location.search).get("q")?.trim() || "";
  showPrivacyNotice();
  addMessage({
    role: "agent",
    text: "想挑哪种好吃的？告诉我预算、喜欢的口味，或者你想送给谁。登录后就能发送，我会帮你从店里挑几款。",
    chips: starters
  });
  resizeInput();
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderMarkdown(markdown) {
  let html = escapeHtml(markdown);
  html = html
    .replace(/^###\s+(.+)$/gm, "<h4>$1</h4>")
    .replace(/^##\s+(.+)$/gm, "<h3>$1</h3>")
    .replace(/^#\s+(.+)$/gm, "<h3>$1</h3>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/^\s*[-*]\s+(.+)$/gm, "<li>$1</li>")
    .replace(/(<li>.*<\/li>)/gs, "<ul>$1</ul>")
    .replace(/\n{2,}/g, "</p><p>")
    .replace(/\n/g, "<br />");
  return `<p>${html}</p>`;
}

function priceLabel(product) {
  if (product.priceMin === product.priceMax) return `¥${product.priceMin}`;
  return `¥${product.priceMin}-${product.priceMax}`;
}

function specLabel(product) {
  const specs = (product.specs || []).map((spec) => spec.value).filter(Boolean);
  if (!specs.length) return "规格详见商品页";
  const unique = [...new Set(specs)];
  return unique.slice(0, 3).join(" / ") + (unique.length > 3 ? ` 等${unique.length}种` : "");
}

function responseContextFrom(data) {
  if (!data?.requestId) return null;
  return {
    requestId: String(data.requestId),
    sessionId: String(data.sessionId || sessionId),
    startedAt: String(data.startedAt || new Date().toISOString())
  };
}

async function sendLogEvent(payload) {
  const response = await fetch("/api/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true
  });
  if (!response.ok) {
    const error = new Error("反馈未能保存。");
    error.status = response.status;
    throw error;
  }
  return response;
}

function eventPayload(context, eventType, data = {}) {
  return {
    ...context,
    eventType,
    ...data
  };
}

function trackProductDetailClick(context, product, source) {
  if (!context?.requestId || !product?.productId) return;
  const key = `${context.requestId}:product_detail_click:${product.productId}`;
  if (sentInteractionKeys.has(key)) return;
  sentInteractionKeys.add(key);

  sendLogEvent(
    eventPayload(context, "product_detail_click", {
      productId: product.productId,
      productName: product.name,
      source
    })
  ).catch(() => {});
}

function detailControlHtml(product) {
  const hasDetail = product.hasQrCode && product.qrCodePath;
  const prompt = hasDetail ? "查看详情" : "暂无详情";
  return `
    <button type="button" class="qr-wrap detail-toggle ${hasDetail ? "has-detail" : "no-detail"}" aria-label="${escapeHtml(product.name)} 商品详情" ${hasDetail ? "" : "disabled"}>
      ${
        hasDetail
          ? `<img class="detail-qr" src="${escapeHtml(product.qrCodePath)}" alt="${escapeHtml(product.name)} 小程序二维码" />`
          : `<div class="qr-empty">暂无<br />二维码</div>`
      }
      <span>${escapeHtml(prompt)}</span>
    </button>
  `;
}

function createFeedbackWidget() {
  const widget = document.createElement("aside");
  widget.className = "feedback-widget hidden";
  widget.setAttribute("aria-live", "polite");
  widget.innerHTML = `
    <button type="button" class="feedback-close" aria-label="关闭评分">×</button>
    <form class="feedback-form">
      <strong>这次回答评分</strong>
      <label>
        <span>1-10 分</span>
        <select class="feedback-score" required>
          <option value="">选择</option>
          ${Array.from({ length: 10 }, (_, index) => `<option value="${index + 1}">${index + 1}</option>`).join("")}
        </select>
      </label>
      <label class="feedback-reason hidden">
        <span>原因</span>
        <textarea rows="2" placeholder="哪里不合适？"></textarea>
      </label>
      <button type="submit" class="feedback-submit">提交</button>
      <p class="feedback-status"></p>
    </form>
  `;
  const closeButton = widget.querySelector(".feedback-close");
  const formEl = widget.querySelector(".feedback-form");
  const scoreEl = widget.querySelector(".feedback-score");
  const reasonWrap = widget.querySelector(".feedback-reason");
  const reasonEl = reasonWrap.querySelector("textarea");
  const submitEl = widget.querySelector(".feedback-submit");
  const statusEl = widget.querySelector(".feedback-status");

  closeButton.addEventListener("click", () => {
    widget.classList.add("hidden");
  });

  scoreEl.addEventListener("change", () => {
    const rating = Number(scoreEl.value);
    reasonWrap.classList.toggle("hidden", !(rating > 0 && rating < 5 && feedbackState?.ratingSubmitted));
    statusEl.textContent = "";
  });

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!feedbackState?.context) return;
    const response = feedbackState;

    const rating = Number(scoreEl.value);
    if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
      statusEl.textContent = "请选择 1-10 分。";
      return;
    }

    submitEl.disabled = true;
    statusEl.textContent = "";

    try {
      if (!feedbackState.ratingSubmitted) {
        await sendLogEvent(eventPayload(response.context, "rating", { rating }));
        if (response !== feedbackState) return;
        feedbackState.ratingSubmitted = true;
        feedbackState.rating = rating;

        if (rating < 5) {
          scoreEl.disabled = true;
          reasonWrap.classList.remove("hidden");
          reasonEl.focus();
          statusEl.textContent = "可以写下原因。";
          submitEl.textContent = "提交原因";
          return;
        }

        statusEl.textContent = "已提交";
        setTimeout(() => { if (response === feedbackState) widget.classList.add("hidden"); }, 900);
        return;
      }

      const reason = reasonEl.value.trim();
      if (feedbackState.rating < 5 && !reason) {
        statusEl.textContent = "请简单写下原因。";
        return;
      }

      await sendLogEvent(eventPayload(response.context, "low_score_reason", { reason }));
      if (response !== feedbackState) return;
      statusEl.textContent = "已提交";
      setTimeout(() => { if (response === feedbackState) widget.classList.add("hidden"); }, 900);
    } catch (error) {
      if (response !== feedbackState) return;
      statusEl.textContent = error.status === 404 ? "这次回答已无法关联评分，请重新提问后评价。" : "提交失败，请稍后再试。";
    } finally {
      if (response === feedbackState && statusEl.textContent !== "已提交") submitEl.disabled = false;
    }
  });

  return {
    show(context) {
      if (!context?.requestId) return;
      feedbackState = {
        context,
        rating: null,
        ratingSubmitted: false
      };
      scoreEl.value = "";
      scoreEl.disabled = false;
      reasonEl.value = "";
      reasonWrap.classList.add("hidden");
      submitEl.textContent = "提交";
      submitEl.disabled = false;
      statusEl.textContent = "";
      messagesEl.append(widget);
      widget.classList.remove("hidden");
      scrollToBottom();
    },
    hide() {
      feedbackState = null;
      widget.classList.add("hidden");
    }
  };
}

function addMessage({ role, text, recommendations = [], chips = [] }) {
  const message = document.createElement("article");
  message.className = `message ${role}`;

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.innerHTML = `<p>${escapeHtml(text)}</p>`;

  if (chips.length) {
    const chipRow = document.createElement("div");
    chipRow.className = "chip-row";
    chips.forEach((chip) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.textContent = chip;
      button.addEventListener("click", () => {
        input.value = chip;
        resizeInput();
        input.focus();
      });
      chipRow.append(button);
    });
    bubble.append(chipRow);
  }

  if (recommendations.length) {
    const list = document.createElement("div");
    list.className = "recommendations";
    recommendations.forEach((product, index) => {
      const card = document.createElement("section");
      card.className = "product-card";
      card.style.setProperty("--delay", `${index * 90}ms`);
      card.innerHTML = `
        <div class="product-main">
          <div class="product-meta">
            <span>${escapeHtml(product.brand || "精选商品")}</span>
            <span>${escapeHtml(product.category3 || product.category2 || "推荐")}</span>
          </div>
          <h2>${productEmoji(product)} ${escapeHtml(product.name)}</h2>
          <p class="reason">${escapeHtml(product.reason || "这款商品比较符合你的需求。")}</p>
          <div class="product-facts">
            <strong>${escapeHtml(priceLabel(product))}</strong>
            <span>${escapeHtml(specLabel(product))}</span>
          </div>
        </div>
        ${detailControlHtml(product)}
      `;
      const detailButton = card.querySelector(".detail-toggle");
      detailButton.addEventListener("click", () => {
        if (detailButton.disabled) return;
        detailButton.classList.add("revealed");
        detailButton.querySelector("span").textContent = product.scanPrompt || "扫码查看";
      });
      list.append(card);
    });
    bubble.append(list);
  }

  message.append(bubble);
  messagesEl.append(message);
  scrollToBottom();
  return message;
}

function showPrivacyNotice() {
  if (privacyNoticeShown) return;
  privacyNoticeShown = true;

  const notice = document.createElement("section");
  notice.className = "privacy-banner";
  notice.textContent = privacyText;
  messagesEl.append(notice);
}

function setRecommendationStatus(text, tone = "idle") {
  recommendationMode.textContent = text;
  recommendationMode.dataset.tone = tone;
}

function setRecommendationLoading() {
  openRecPanel();
  setRecommendationStatus("生成中", "loading");
  recommendationList.innerHTML = `
    <section class="recommendation-empty loading-card">
      <div class="mini-loader" aria-hidden="true"><span></span><span></span><span></span></div>
      <strong>正在挑选商品</strong>
      <span>正在按你的需求查看店铺商品。</span>
    </section>
  `;
}

function addListAction(card, group) {
  const requested = group.map(p => ({ ...p, qty: p.suggestedQty || 1 }));
  const actions = document.createElement("div");
  actions.className = "rec-list-actions";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "rec-list-add";
  const combined = group.length > 1;
  const first = requested[0];
  if (!combined && (first.priceMin !== first.priceMax || first.specs?.length > 1)) {
    const caption = document.createElement("small");
    caption.textContent = "清单按 " + first.specLabel + " 试算";
    actions.append(caption);
  }
  button.textContent = (combined ? "整组加入" : first.qty > 1 ? "加入 " + first.qty + " 件" : "加入清单") +
    " · " + money(totalCents(requested) / 100);
  actions.append(button);
  card.append(actions);
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const { products } = await api.get("/api/community/products");
      if (requested.some(item => !products.some(p => p.productId === item.productId &&
          p.price === item.price && p.specLabel === item.specLabel))) {
        toast("商品或规格已变化，请回到货架核对。");
        return;
      }
      const selection = loadSelection(products);
      const changed = includeItems(selection, requested);
      if (!saveSelection(selection)) {
        toast("当前浏览器无法保存清单，请打开商品详情查看。");
        return;
      }
      if (changed) recordShopAction("list");
      const link = document.createElement("a");
      link.href = "/#list";
      link.textContent = "已加入 · 查看清单 →";
      button.replaceWith(link);
      link.focus({ preventScroll: true });
    } catch {
      toast("货架暂时无法读取，请再试一次。");
    } finally {
      button.disabled = false;
    }
  });
}

function renderRecommendations(recommendations) {
  if (!recommendations.length) {
    setRecommendationStatus("暂无推荐", "idle");
    recToggle.classList.remove("has-recs");
    recommendationList.innerHTML = `
      <section class="recommendation-empty">
        <strong>💬 暂时没有匹配商品</strong>
        <span>可以换一种需求描述，比如预算、口味、送礼对象或使用场景。</span>
      </section>
    `;
    return;
  }

  openRecPanel();
  recToggle.classList.add("has-recs");
  const isPlan = recommendations.every(product => product.suggestedQty);
  setRecommendationStatus(isPlan ? "选购试算" : "已生成", "ready");
  recommendationList.innerHTML = "";
  const context = activeResponseContext ? { ...activeResponseContext } : null;
  recommendations.forEach((product, index) => {
    const card = document.createElement("section");
    card.className = "product-card";
    card.style.setProperty("--delay", `${index * 90}ms`);
    card.innerHTML = `
      <div class="product-main">
        <div class="product-meta">
          <span>${escapeHtml(product.brand || "精选商品")}</span>
          <span>${escapeHtml(product.angle || product.category3 || product.category2 || "推荐")}</span>
        </div>
        <h2>${escapeHtml(product.name)}</h2>
        <p class="reason">${escapeHtml(product.reason || "这款商品比较符合你的需求。")}</p>
        <div class="product-facts">
          <strong>${escapeHtml(priceLabel(product))}</strong>
          <span>${escapeHtml(specLabel(product))}</span>
        </div>
      </div>
      ${detailControlHtml(product)}
    `;
    const detailButton = card.querySelector(".detail-toggle");
    detailButton.addEventListener("click", () => {
      if (detailButton.disabled) return;
      detailButton.classList.add("revealed");
      detailButton.querySelector("span").textContent = product.scanPrompt || "扫码查看";
      trackProductDetailClick(context, product, "detail_button");
    });
    addListAction(card, isPlan ? recommendations : [product]);
    recommendationList.append(card);
  });
}

function renderNoMatchRecommendationState() {
  setRecommendationStatus("暂无匹配", "idle");
  recToggle.classList.remove("has-recs");
  recommendationList.innerHTML = `
    <section class="recommendation-empty">
      <strong>🔍 商品库暂无匹配</strong>
      <span>可以从店内现有类目里重新选择，再让我生成商品卡片。</span>
    </section>
  `;
}

function addStreamingMessage() {
  const message = document.createElement("article");
  message.className = "message agent streaming-message";

  const bubble = document.createElement("div");
  bubble.className = "bubble streaming";
  const paragraph = document.createElement("p");
  bubble.append(paragraph);
  message.append(bubble);
  messagesEl.append(message);
  scrollToBottom();

  let text = "";
  return {
    message,
    bubble,
    setText(next) {
      text = next;
      paragraph.innerHTML = renderMarkdown(text);
      scrollToBottom();
    },
    appendText(chunk) {
      text += chunk;
      paragraph.innerHTML = renderMarkdown(text);
      scrollToBottom();
    },
    getText() {
      return text;
    },
    addRecommendations(recommendations) {
      renderRecommendations(recommendations);
    },
    finish() {
      bubble.classList.remove("streaming");
    }
  };
}

function rememberTurn(userText, assistantText) {
  const cleanUserText = String(userText || "").trim();
  const cleanAssistantText = String(assistantText || "").trim();

  if (cleanUserText) conversationHistory.push({ role: "user", content: cleanUserText });
  if (cleanAssistantText) conversationHistory.push({ role: "assistant", content: cleanAssistantText });

  conversationHistory = conversationHistory
    .filter((item) => item.content)
    .slice(-12);
}

function scrollToBottom() {
  requestAnimationFrame(() => {
    messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: "smooth" });
  });
}

function setSending(next) {
  isSending = next;
  sendButton.disabled = next;
  input.disabled = next;
}

async function requestRecommendationStream(message, history, handlers) {
  const response = await fetch("/api/recommend/stream", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, sessionId, history })
  });

  if (response.status === 401) {
    input.value = message;
    resizeInput();
    throw new Error("登录已过期，已保留你的问题。请再点发送并登录。");
  }

  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "推荐服务暂时不可用。");
  }

  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";

    for (const rawEvent of events) {
      const event = parseSseEvent(rawEvent);
      if (!event) continue;
      handlers[event.event]?.(event.data);
    }
  }
}

function parseSseEvent(rawEvent) {
  let event = "message";
  const dataLines = [];
  for (const line of rawEvent.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return null;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) };
  } catch {
    return null;
  }
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = input.value.trim();
  if (!message || isSending) return;
  setSending(true);
  if (!(await ensureLogin())) {
    setSending(false);
    input.focus();
    return;
  }

  addMessage({ role: "user", text: message });
  input.value = "";
  resizeInput();
  activeResponseContext = null;
  feedbackWidget.hide();
  const stream = addStreamingMessage();
  const historySnapshot = conversationHistory.slice(-12);

  try {
    await requestRecommendationStream(message, historySnapshot, {
      meta(data) {
        const context = responseContextFrom(data);
        if (context) activeResponseContext = context;

        if (data.mode === "started") {
          return;
        } else if (data.mode === "selecting") {
          setRecommendationLoading();
        } else if (data.mode === "local") {
          setRecommendationStatus("本地推荐", "local");
          if (!stream.getText().trim()) {
            stream.setText("我先按店铺现有商品为你推荐，真实大模型暂时不可用。\n\n");
          }
        } else if (data.mode === "llm") {
          setRecommendationStatus("AI 推荐", "ready");
        } else if (data.mode === "search") {
          setRecommendationStatus("已查库", "idle");
        } else if (data.mode === "no_match") {
          renderNoMatchRecommendationState();
        } else if (data.mode === "chat") {
          setRecommendationStatus("仅聊天", "idle");
        } else {
          setRecommendationStatus("等待需求", "idle");
        }
      },
      recommendations(data) {
        stream.addRecommendations(data.recommendations || []);
      },
      token(data) {
        stream.appendText(data.text || "");
      },
      error(data) {
        throw new Error(data.error || "推荐服务暂时不可用。");
      },
      done(data) {
        const context = responseContextFrom(data);
        if (context) activeResponseContext = context;
        stream.finish();
        feedbackWidget.show(activeResponseContext);
      }
    });
    stream.finish();
    rememberTurn(message, stream.getText());
  } catch (error) {
    stream.setText(error.message || "暂时无法获取推荐，请稍后再试。");
    stream.finish();
    rememberTurn(message, stream.getText());
  } finally {
    setSending(false);
    input.focus();
  }
});

input.addEventListener("input", resizeInput);
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

recBackdrop.addEventListener("click", closeRecPanel);
recToggle.addEventListener("click", toggleRecPanel);
recClose.addEventListener("click", closeRecPanel);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && recPanel.classList.contains("open") && recToggle.offsetWidth) {
    closeRecPanel();
    recToggle.focus();
  }
});
adminEntryButton.addEventListener("click", openAdmin);
adminModalClose.addEventListener("click", hideAdminLogin);
adminModal.addEventListener("click", (event) => {
  if (event.target === adminModal) hideAdminLogin();
});
adminLoginForm.addEventListener("submit", handleAdminLogin);

// ---- Init ----------------------------------------------------------------
boot();
mountNav("assistant");
