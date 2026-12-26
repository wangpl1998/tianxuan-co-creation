// 《天选共创社》前端共享模块：接口请求、顶部导航、登录弹层、通用格式化。
// 供 community / studio / work / mine / owner 五个页面共用。

import { totalCents } from "./cx-plan.js";

const PAGE_LABELS = [
  { key: "shop", href: "community.html", label: "店铺首页" },
  { key: "planner", href: "community.html#planner", label: "合购试算" },
  { key: "catalog", href: "community.html#products", label: "货架" },
  { key: "assistant", href: "index.html", label: "导购" },
  { key: "square", href: "gift-square.html", label: "礼盒广场" }
];
const GIFT_LABELS = [
  PAGE_LABELS[4],
  { key: "studio", href: "studio.html", label: "拼礼盒" },
  { key: "mine", href: "mine.html", label: "我的礼盒" }
];

async function request(url, options = {}) {
  const opts = { method: options.method || "GET", headers: {} };
  if (options.body !== undefined) {
    opts.headers["content-type"] = "application/json";
    opts.body = JSON.stringify(options.body);
  }
  const res = await fetch(url, opts);
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    const error = new Error(data.error || `请求失败（${res.status}）`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const api = {
  get: (url) => request(url),
  post: (url, body) => request(url, { method: "POST", body }),
  put: (url, body) => request(url, { method: "PUT", body })
};

export async function currentUser() {
  try {
    const res = await fetch("/api/check");
    if (!res.ok) return null;
    const data = await res.json();
    return data.authenticated ? String(data.username || "") : null;
  } catch {
    return null;
  }
}

export async function currentOwner() {
  try {
    const res = await fetch("/api/admin/check");
    if (!res.ok) return null;
    const data = await res.json();
    return data.authenticated ? String(data.username || "店主") : null;
  } catch {
    return null;
  }
}

// ---- 通用格式化 -------------------------------------------------------------

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function money(value) {
  const num = Number(value) || 0;
  return Number.isInteger(num) ? `¥${num}` : `¥${num.toFixed(2)}`;
}

export function fmtDate(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function shortName(item) {
  const name = String(item?.name || "").trim();
  const brand = String(item?.brand || "").trim();
  return brand && name.startsWith(brand + " ") ? name.slice(brand.length).trim() : name;
}

export function themeLabel(theme) {
  if (theme === "dessert") return "甜品主题";
  if (theme === "wine") return "酒饮主题";
  if (theme === "snack") return "休闲食品主题";
  if (theme === "fresh") return "生鲜主题";
  if (theme === "lifestyle") return "生活好物主题";
  if (theme === "other") return "好物主题";
  return "混合主题";
}

export function themeChipClass(theme) {
  if (theme === "dessert") return "cx-chip pink";
  if (theme === "wine") return "cx-chip green";
  if (theme === "snack") return "cx-chip gold";
  return "cx-chip";
}

export function styleMeta(styles, key) {
  const list = Array.isArray(styles) ? styles : [];
  return list.find((item) => item.key === key) || list[0] || { key: "cream", label: "奶油金", image: "/images/pack-cream.jpg", accent: "#c8a35a" };
}

export function fulfillmentLabel(group) {
  if (group === "frozen") return "冷冻商品包裹";
  if (group === "wine") return "酒饮包裹";
  return "常温商品包裹";
}

export function makeQrDataUrl(text, cell = 6, margin = 8) {
  try {
    const qr = window.qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return qr.createDataURL(cell, margin);
  } catch {
    return "";
  }
}

// ---- 提示 ------------------------------------------------------------------

let toastEl = null;
let toastTimer = 0;

export function toast(message) {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "cx-toast";
    toastEl.setAttribute("role", "status");
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
}

// ---- 登录弹层 ---------------------------------------------------------------

let loginResolver = null;
let pendingLogin = null;

function buildLoginModal() {
  const modal = document.createElement("dialog");
  modal.className = "cx-login-dialog";
  modal.id = "cxLoginModal";
  modal.setAttribute("aria-labelledby", "cxAuthTitle");
  modal.innerHTML = `
    <div class="cx-modal-card">
      <header class="cx-login-head">
        <img src="/assets/brand/tianxuan-icon.png" alt="" width="48" height="48" />
        <h3 id="cxAuthTitle">登录天选铺子</h3>
        <button class="cx-login-close" id="cxLoginCancel" type="button" aria-label="关闭">×</button>
      </header>
      <p class="cx-muted" id="cxAuthDesc">登录后可向选购助手提问，也能保存礼盒草稿。</p>
      <div class="cx-auth-tabs" role="group" aria-label="账号操作">
        <button class="cx-auth-tab active" data-tab="login" type="button" aria-pressed="true">登录</button>
        <button class="cx-auth-tab" data-tab="register" type="button" aria-pressed="false">注册</button>
      </div>
      <form id="cxLoginForm">
        <div class="cx-field">
          <label class="cx-label" for="cxLoginUser">账号</label>
          <input class="cx-input" id="cxLoginUser" name="username" autocomplete="username" required autofocus />
        </div>
        <div class="cx-field">
          <label class="cx-label" for="cxLoginPass">密码</label>
          <input class="cx-input" id="cxLoginPass" name="password" type="password" autocomplete="current-password" required />
        </div>
        <div class="cx-form-error" id="cxLoginError" role="alert"></div>
        <button class="cx-btn primary block" id="cxLoginSubmit" type="submit">登录</button>
      </form>
      <form id="cxRegisterForm" hidden>
        <div class="cx-field">
          <label class="cx-label" for="cxRegUser">账号</label>
          <input class="cx-input" id="cxRegUser" name="username" autocomplete="username" placeholder="2–20 位，例如小栗同学" minlength="2" maxlength="20" required />
        </div>
        <div class="cx-field">
          <label class="cx-label" for="cxRegPass">密码</label>
          <input class="cx-input" id="cxRegPass" name="password" type="password" autocomplete="new-password" placeholder="6–64 位" minlength="6" maxlength="64" required />
        </div>
        <div class="cx-field">
          <label class="cx-label" for="cxRegConfirm">确认密码</label>
          <input class="cx-input" id="cxRegConfirm" name="confirm" type="password" autocomplete="new-password" required />
        </div>
        <div class="cx-form-error" id="cxRegError" role="alert"></div>
        <button class="cx-btn primary block" id="cxRegSubmit" type="submit">注册并登录</button>
      </form>
    </div>`;
  document.body.appendChild(modal);

  const loginForm = modal.querySelector("#cxLoginForm");
  const registerForm = modal.querySelector("#cxRegisterForm");
  const authDesc = modal.querySelector("#cxAuthDesc");

  function setTab(tab) {
    modal.querySelectorAll(".cx-auth-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
      btn.setAttribute("aria-pressed", String(btn.dataset.tab === tab));
    });
    loginForm.hidden = tab !== "login";
    registerForm.hidden = tab !== "register";
    modal.querySelector("#cxAuthTitle").textContent = tab === "register" ? "注册天选铺子" : "登录天选铺子";
    authDesc.textContent = tab === "register" ? "账号名会显示在你发布的礼盒上。" : "登录后可向选购助手提问，也能保存礼盒草稿。";
  }

  modal.querySelectorAll(".cx-auth-tab").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });

  function close(username = null) {
    modal.close();
    loginForm.reset();
    registerForm.reset();
    setTab("login");
    const resolve = loginResolver;
    loginResolver = null;
    pendingLogin = null;
    if (resolve) resolve(username);
  }
  modal.addEventListener("cancel", event => {
    event.preventDefault();
    close();
  });

  modal.querySelector("#cxLoginCancel").addEventListener("click", () => close());

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = modal.querySelector("#cxLoginError");
    const username = modal.querySelector("#cxLoginUser").value.trim();
    const password = modal.querySelector("#cxLoginPass").value;
    if (!username || !password) {
      errorEl.textContent = "请输入账号和密码。";
      return;
    }
    errorEl.textContent = "";
    const btn = modal.querySelector("#cxLoginSubmit");
    btn.disabled = true;
    try {
      await api.post("/api/login", { username, password });
      close(username);
      toast(`欢迎回来，${username}`);
    } catch (error) {
      errorEl.textContent = error.message || "登录失败。";
    } finally {
      btn.disabled = false;
    }
  });

  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = modal.querySelector("#cxRegError");
    const username = modal.querySelector("#cxRegUser").value.trim();
    const password = modal.querySelector("#cxRegPass").value;
    const confirm = modal.querySelector("#cxRegConfirm").value;
    if (!username || !password) {
      errorEl.textContent = "请填写账号和密码。";
      return;
    }
    if (password !== confirm) {
      errorEl.textContent = "两次输入的密码不一致。";
      return;
    }
    errorEl.textContent = "";
    const btn = modal.querySelector("#cxRegSubmit");
    btn.disabled = true;
    try {
      await api.post("/api/register", { username, password });
      close(username);
      toast(`注册成功，欢迎 ${username}`);
    } catch (error) {
      errorEl.textContent = error.message || "注册失败。";
    } finally {
      btn.disabled = false;
    }
  });

  return modal;
}

export function openLogin(opener = document.activeElement) {
  if (pendingLogin) return pendingLogin;
  pendingLogin = new Promise((resolve) => {
    const modal = document.querySelector("#cxLoginModal") || buildLoginModal();
    loginResolver = resolve;
    modal.querySelector("#cxLoginError").textContent = "";
    modal.querySelector("#cxRegError").textContent = "";
    modal.showModal();
  }).then(async username => {
    if (username) {
      await mountNav(document.body.dataset.page || "");
      if (opener?.id === "cxLoginBtn") document.querySelector("#cxNavName")?.focus({ preventScroll: true });
    } else if (opener?.isConnected) {
      opener.focus({ preventScroll: true });
    }
    return username;
  });
  return pendingLogin;
}

/** 确保已登录：已登录返回用户名，否则弹登录框，登录后返回用户名，取消返回 null。 */
export async function ensureLogin() {
  const user = await currentUser();
  if (user) return user;
  return openLogin();
}

export async function logout() {
  await fetch("/api/logout", { method: "POST" }).catch(() => {});
  location.reload();
}

// ---- 进店选购 ---------------------------------------------------------------

function purchaseHref(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function recordShopAction(action) {
  fetch("/api/shop/signal", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }), keepalive: true
  }).catch(() => {});
}

export function openShopPurchase(items, shop = {}) {
  recordShopAction("shop");
  const single = items.length === 1 ? items[0] : null;
  const productUrl = purchaseHref(single?.purchaseUrl);
  if (productUrl && (single.qty || 1) === 1) {
    window.location.assign(productUrl);
    return;
  }

  const multi = items.length > 1;
  const shopUrl = purchaseHref(shop?.url);
  const shortLink = shop?.shortLink?.startsWith("#小程序://") ? shop.shortLink : "";
  const linkedItem = items.find(item => purchaseHref(item.purchaseUrl));
  const url = productUrl || shopUrl || purchaseHref(linkedItem?.purchaseUrl);
  const qrItem = items.find(item => item.qrCodePath);
  const qr = single?.qrCodePath || shop?.qrCodePath || qrItem?.qrCodePath;
  const usesItemQr = qr && (single ? qr === single.qrCodePath : qr !== shop?.qrCodePath);
  const priced = items.length && items.every(item => Number(item.price) > 0);
  const missingCode = items.filter(item => !item.qrCodePath && !purchaseHref(item.purchaseUrl));
  const subtotal = priced ? money(totalCents(items.map(item => ({...item, qty: item.qty || 1}))) / 100) : "";
  const lines = items.map(item => `${item.name}${item.specLabel ? "（" + item.specLabel + "）" : ""} ×${item.qty || 1}`);
  if (priced) lines.push("商品合计 " + subtotal + "，未含运费，以小程序结算为准。");
  const listText = lines.join("\n");
  const clipboardText = [shortLink, listText].filter(Boolean).join("\n\n");

  const modal = document.createElement("dialog");
  modal.id = "cxBuyModal";
  modal.className = "cx-purchase-dialog";
  modal.setAttribute("aria-labelledby", "cxBuyName");
  const title = single?.name || (multi ? "带选购清单进店" : "去港城新选逛逛");
  const qrCaption = usesItemQr ? `${qrItem.name} · 商品小程序码` : "店铺小程序码";
  modal.innerHTML = `
    <button type="button" class="cx-purchase-close" aria-label="关闭" id="cxBuyClose">×</button>
    <h2 id="cxBuyName">${escapeHtml(title)}</h2>
    ${multi ? `<ul class="cx-purchase-items">${items.map(item => `<li><span>${escapeHtml(item.name)}<small>${escapeHtml(item.specLabel)}</small></span> <b>×${Number(item.qty) || 1}</b></li>`).join("")}</ul>` : ""}
    ${single ? `<p class="cx-muted">${escapeHtml(single.specLabel)} × ${Number(single.qty) || 1}</p>` : ""}
    ${priced ? `<p class="cx-purchase-total">商品合计 <strong>${subtotal}</strong>（未含运费）</p>` : ""}
    ${url ? `<a class="cx-btn primary block" href="${escapeHtml(url)}">${url === shopUrl ? "打开店铺" : (multi ? "从这件商品进店" : "打开商品")}</a>` : ""}
    ${clipboardText ? `<button class="cx-btn ${url ? "ghost" : "primary"} block" id="cxCopyPurchase" type="button">${shortLink ? (items.length ? "复制商品和进店口令" : "复制进店口令") : (multi ? "复制商品清单" : "复制商品名称")}</button>` : ""}
    ${shortLink ? '<p class="cx-muted">粘贴到微信「文件传输助手」并发送，点消息里的小程序口令进店。</p>' : ""}
    ${missingCode.length ? '<p class="cx-muted">其中 ' + missingCode.length + ' 款暂未配置商品码，请进店后按清单中的商品名搜索。</p>' : ""}
    ${items.length ? '<p class="cx-muted">在「港城新选」按清单选购，核对规格、数量和运费后付款。订单和物流请在小程序查看。</p>' : ""}
    ${qr ? `<details class="cx-purchase-code" ${(single && !url) || (!shortLink && !url) ? "open" : ""}>
      <summary>${usesItemQr ? (multi ? "用其中一件商品码进店" : "用商品码购买") : "用店铺码进店"}</summary>
      <img src="${escapeHtml(qr)}" alt="${escapeHtml(qrCaption)}" />
      <p class="cx-muted">${escapeHtml(qrCaption)}<br>用微信扫一扫，也可保存图片后从扫一扫的相册识别。</p>
    </details>` : ""}
    ${!url && !qr && !shortLink ? '<p class="cx-muted">可在微信搜索「港城新选」进入小程序。</p>' : ""}
    <textarea class="cx-input" id="cxManualCopy" aria-label="手动复制进店信息" readonly hidden></textarea>
    <p class="cx-muted" id="cxCopyStatus" role="status" hidden></p>`;
  modal.querySelector("#cxBuyClose").onclick = () => modal.close();
  modal.addEventListener("click", event => {
    if (event.target !== modal) return;
    const bounds = modal.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) modal.close();
  });
  modal.addEventListener("close", () => modal.remove(), { once: true });
  const copy = modal.querySelector("#cxCopyPurchase");
  if (copy) copy.onclick = async () => {
    const status = modal.querySelector("#cxCopyStatus");
    const manual = modal.querySelector("#cxManualCopy");
    try {
      await navigator.clipboard.writeText(clipboardText);
    } catch {
      manual.value = clipboardText;
      manual.hidden = false;
      manual.focus();
      manual.select();
      if (!document.execCommand("copy")) {
        status.hidden = false;
        status.textContent = "请长按或按 Ctrl+C 复制上方内容。";
        return;
      }
      manual.hidden = true;
    }
    status.hidden = false;
    status.textContent = shortLink ? "已复制，可以到微信粘贴了。" : "选购信息已复制。";
  };
  document.body.appendChild(modal);
  modal.showModal();
}

// ---- 顶部导航 ---------------------------------------------------------------

let lastNavSync;
export async function mountNav(activePage) {
  const nav = document.querySelector("#cxNav");
  if (!nav) return;
  const links = ["square", "studio", "mine", "work"].includes(document.body.dataset.page)
    ? [PAGE_LABELS[0], ...GIFT_LABELS] : PAGE_LABELS;
  nav.className = "cx-nav";
  nav.innerHTML = `
    <div class="cx-wrap cx-nav-inner">
      <a class="cx-brand" href="community.html">
        <img class="cx-logo" src="/assets/brand/tianxuan-icon.png" alt="" width="36" height="36">天选铺子
      </a>
      <div class="cx-nav-links">
        ${links.map(
          (item) =>
            `<a class="cx-nav-link" data-page-key="${item.key}" href="${item.href}">${item.label}</a>`
        ).join("")}
      </div>
      <div class="cx-nav-right">
        <button class="cx-admin-btn" id="cxAdminBtn" type="button" title="管理员入口" aria-label="管理员入口">⚙️</button>
        <div class="cx-nav-user" id="cxNavUser"></div>
      </div>
    </div>`;

  const syncNav = () => {
    const active = activePage === "shop" ? ({ "#planner": "planner", "#products": "catalog", "#together": "square" }[location.hash] || "shop") : activePage;
    nav.querySelectorAll(".cx-nav-link").forEach(link => {
      const selected = link.dataset.pageKey === active;
      link.classList.toggle("active", selected);
      if (selected) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  };
  syncNav();
  if (lastNavSync) window.removeEventListener("hashchange", lastNavSync);
  if (activePage === "shop") {
    lastNavSync = syncNav;
    window.addEventListener("hashchange", syncNav);
  }
  const [user, owner] = await Promise.all([currentUser(), currentOwner()]);

  const adminBtn = nav.querySelector("#cxAdminBtn");
  adminBtn.addEventListener("click", async () => {
    if (owner) {
      // 已登录店主：弹出快捷菜单选择工作台或数据后台
      showAdminMenu(adminBtn);
    } else if (user) {
      // 已登录普通用户：提示无管理员权限
      toast("您没有管理员权限，仅店主可登录店主工作台。");
    } else {
      // 未登录：跳转到店主工作台（会自动弹出店主登录）
      window.location.href = "owner.html";
    }
  });

  const userBox = nav.querySelector("#cxNavUser");
  if (user) {
    const displayName = escapeHtml(user);
    userBox.innerHTML = `<span id="cxNavName" tabindex="-1" title="${displayName}">${displayName}</span><button class="cx-btn ghost small" id="cxLogoutBtn" type="button">退出</button>`;
    userBox.querySelector("#cxLogoutBtn").addEventListener("click", logout);
  } else {
    userBox.innerHTML = `<button class="cx-btn primary small" id="cxLoginBtn" type="button">登录 / 注册</button>`;
    userBox.querySelector("#cxLoginBtn").addEventListener("click", event => openLogin(event.currentTarget));
  }
}

/** 已登录店主时，点击齿轮图标弹出快捷菜单。 */
function showAdminMenu(anchor) {
  const existing = document.querySelector("#cxAdminMenu");
  if (existing) { existing.remove(); return; }
  const menu = document.createElement("div");
  menu.id = "cxAdminMenu";
  menu.className = "cx-admin-menu";
  menu.innerHTML = `
    <a href="owner.html">店主工作台</a>
    <a href="admin.html">数据后台</a>
    <a href="admin.html#seven">7C 复盘</a>`;
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.top = `${rect.bottom + window.scrollY + 6}px`;
  menu.style.right = `${window.innerWidth - rect.right}px`;
  setTimeout(() => {
    document.addEventListener("click", function close(e) {
      if (!menu.contains(e.target) && e.target !== anchor) {
        menu.remove();
        document.removeEventListener("click", close);
      }
    });
  }, 0);
}

/** 商品清单按履约分组，冷冻甜品与酒饮分开呈现。 */
export function groupByFulfillment(items) {
  const order = ["frozen", "wine", "normal"];
  const map = new Map();
  for (const item of items || []) {
    const group = item.fulfillment || "normal";
    if (!map.has(group)) map.set(group, []);
    map.get(group).push(item);
  }
  return order
    .filter((group) => map.has(group))
    .map((group) => ({ group, label: fulfillmentLabel(group), items: map.get(group) }));
}

export function summarizeItems(items) {
  const list = items || [];
  return {
    itemCount: list.reduce((sum, item) => sum + (Number(item.qty) || 0), 0),
    total: list.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0),
    distinct: list.length
  };
}
