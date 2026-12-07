// 《天选共创社》前端共享模块：接口请求、顶部导航、登录弹层、通用格式化。
// 供 community / studio / work / mine / owner 五个页面共用。

const PAGE_LABELS = [
  { key: "square", href: "community.html", label: "共创广场" },
  { key: "studio", href: "studio.html", label: "设计我的礼盒" },
  { key: "mine", href: "mine.html", label: "我的作品" },
  { key: "assistant", href: "index.html", label: "导购助手" }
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
  const parts = String(item?.name || "").split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : item?.name || "";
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
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
}

// ---- 登录弹层 ---------------------------------------------------------------

let loginResolver = null;

function buildLoginModal() {
  const modal = document.createElement("div");
  modal.className = "cx-modal";
  modal.id = "cxLoginModal";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="cx-modal-card">
      <h3>登录天选共创社</h3>
      <p class="cx-muted" id="cxAuthDesc">登录后即可设计礼盒、参与共创。</p>
      <div class="cx-auth-tabs">
        <button class="cx-auth-tab active" data-tab="login" type="button">登录</button>
        <button class="cx-auth-tab" data-tab="register" type="button">注册</button>
      </div>
      <form id="cxLoginForm">
        <div class="cx-field">
          <label class="cx-label">账号</label>
          <input class="cx-input" id="cxLoginUser" autocomplete="username" placeholder="2-20 位中文、字母或数字" />
        </div>
        <div class="cx-field">
          <label class="cx-label">密码</label>
          <input class="cx-input" id="cxLoginPass" type="password" autocomplete="current-password" placeholder="至少 6 位" />
        </div>
        <div class="cx-form-error" id="cxLoginError"></div>
        <button class="cx-btn primary block" id="cxLoginSubmit" type="submit">登录</button>
      </form>
      <form id="cxRegisterForm" hidden>
        <div class="cx-field">
          <label class="cx-label">账号</label>
          <input class="cx-input" id="cxRegUser" autocomplete="username" placeholder="2-20 位中文、字母或数字" />
        </div>
        <div class="cx-field">
          <label class="cx-label">密码</label>
          <input class="cx-input" id="cxRegPass" type="password" autocomplete="new-password" placeholder="至少 6 位" />
        </div>
        <div class="cx-field">
          <label class="cx-label">确认密码</label>
          <input class="cx-input" id="cxRegConfirm" type="password" autocomplete="new-password" />
        </div>
        <div class="cx-field">
          <label class="cx-label">手机号（选填）</label>
          <input class="cx-input" id="cxRegPhone" inputmode="numeric" autocomplete="tel" placeholder="店主联系你时使用，可留空" />
        </div>
        <div class="cx-field">
          <label class="cx-label">微信号（选填）</label>
          <input class="cx-input" id="cxRegWechat" placeholder="方便加群或对接，可留空" />
        </div>
        <p class="cx-muted" style="margin:0 0 10px">手机号与微信号仅用于天选铺子联系你处理礼盒与订单，不会对外公开；不填也能正常参与共创。</p>
        <div class="cx-form-error" id="cxRegError"></div>
        <button class="cx-btn primary block" id="cxRegSubmit" type="submit">注册并登录</button>
      </form>
      <button class="cx-btn ghost block" id="cxLoginCancel" type="button" style="margin-top:10px">暂不登录</button>
    </div>`;
  document.body.appendChild(modal);

  const loginForm = modal.querySelector("#cxLoginForm");
  const registerForm = modal.querySelector("#cxRegisterForm");
  const authDesc = modal.querySelector("#cxAuthDesc");

  function setTab(tab) {
    modal.querySelectorAll(".cx-auth-tab").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));
    loginForm.hidden = tab !== "login";
    registerForm.hidden = tab !== "register";
    authDesc.textContent = tab === "register" ? "创建一个账号，开启礼盒共创。" : "登录后即可设计礼盒、参与共创。";
  }

  modal.querySelectorAll(".cx-auth-tab").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });

  function close(username) {
    modal.hidden = true;
    const resolve = loginResolver;
    loginResolver = null;
    if (resolve) resolve(username || null);
  }

  modal.querySelector("#cxLoginCancel").addEventListener("click", () => close(null));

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
      mountNav(document.body.dataset.page || "");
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
    const phone = modal.querySelector("#cxRegPhone").value.trim();
    const wechat = modal.querySelector("#cxRegWechat").value.trim();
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
      await api.post("/api/register", { username, password, phone, wechat });
      close(username);
      mountNav(document.body.dataset.page || "");
      toast(`注册成功，欢迎 ${username}`);
    } catch (error) {
      errorEl.textContent = error.message || "注册失败。";
    } finally {
      btn.disabled = false;
    }
  });

  return modal;
}

export function openLogin() {
  return new Promise((resolve) => {
    const modal = document.querySelector("#cxLoginModal") || buildLoginModal();
    loginResolver = resolve;
    modal.hidden = false;
    modal.querySelector("#cxLoginError").textContent = "";
    modal.querySelector("#cxRegError").textContent = "";
    setTimeout(() => modal.querySelector("#cxLoginUser").focus(), 30);
  });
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

// ---- 扫码购买弹层 -----------------------------------------------------------

function buildBuyModal() {
  const modal = document.createElement("div");
  modal.className = "cx-modal";
  modal.id = "cxBuyModal";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="cx-modal-card cx-buy-card">
      <h3 id="cxBuyName">商品</h3>
      <p class="cx-muted" id="cxBuySpec" style="margin:0 0 12px"></p>
      <div class="cx-buy-qr" id="cxBuyQr"></div>
      <p class="cx-muted" id="cxBuyTip" style="margin:12px 0 0;text-align:center">打开微信「扫一扫」，扫描小程序码即可进入该商品下单。</p>
      <button class="cx-btn ghost block" id="cxBuyClose" type="button" style="margin-top:14px">关闭</button>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelector("#cxBuyClose").addEventListener("click", () => {
    modal.hidden = true;
  });
  modal.addEventListener("click", (event) => {
    if (event.target === modal) modal.hidden = true;
  });
  return modal;
}

/** 打开某个商品的小程序码弹层，供顾客扫码购买。 */
export function openBuyQr(item) {
  const modal = document.querySelector("#cxBuyModal") || buildBuyModal();
  const path = item?.qrCodePath || "";
  modal.querySelector("#cxBuyName").textContent = item?.name || "商品";
  modal.querySelector("#cxBuySpec").textContent = [item?.brand, item?.specLabel].filter(Boolean).join(" · ");
  modal.querySelector("#cxBuyQr").innerHTML = path
    ? `<img src="${escapeHtml(path)}" alt="${escapeHtml(item?.name || "商品")} 小程序码" />`
    : `<div class="cx-buy-empty">该商品暂未配置小程序码，请到店铺小程序内搜索商品名称下单。</div>`;
  modal.querySelector("#cxBuyTip").hidden = !path;
  modal.hidden = false;
}

// ---- 顶部导航 ---------------------------------------------------------------

export async function mountNav(activePage) {
  const nav = document.querySelector("#cxNav");
  if (!nav) return;
  nav.className = "cx-nav";
  nav.innerHTML = `
    <div class="cx-wrap cx-nav-inner">
      <a class="cx-brand" href="community.html">
        <span class="cx-logo">🎁</span>天选共创社
        <small>天选铺子 · 礼盒共创</small>
      </a>
      <div class="cx-nav-links">
        ${PAGE_LABELS.map(
          (item) =>
            `<a class="cx-nav-link${item.key === activePage ? " active" : ""}" href="${item.href}">${item.label}</a>`
        ).join("")}
      </div>
      <div class="cx-nav-right">
        <button class="cx-admin-btn" id="cxAdminBtn" type="button" title="管理员入口" aria-label="管理员入口">⚙️</button>
        <div class="cx-nav-user" id="cxNavUser"></div>
      </div>
    </div>`;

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
    userBox.innerHTML = `<span>👋 ${escapeHtml(user)}</span><button class="cx-btn ghost small" id="cxLogoutBtn" type="button">退出</button>`;
    userBox.querySelector("#cxLogoutBtn").addEventListener("click", logout);
  } else {
    userBox.innerHTML = `<button class="cx-btn primary small" id="cxLoginBtn" type="button">登录 / 注册</button>`;
    userBox.querySelector("#cxLoginBtn").addEventListener("click", () => openLogin().then(() => mountNav(activePage)));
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
    <a href="admin.html">数据后台</a>`;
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
