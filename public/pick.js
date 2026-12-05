// ---- 元素 ------------------------------------------------------------------
const loginOverlay = document.querySelector("#loginOverlay");
const loginForm = document.querySelector("#loginForm");
const registerForm = document.querySelector("#registerForm");
const loginUsername = document.querySelector("#loginUsername");
const loginPassword = document.querySelector("#loginPassword");
const loginError = document.querySelector("#loginError");
const loginSubmit = loginForm.querySelector(".login-submit");
const registerUsername = document.querySelector("#registerUsername");
const registerPassword = document.querySelector("#registerPassword");
const registerConfirm = document.querySelector("#registerConfirm");
const registerError = document.querySelector("#registerError");
const registerSubmit = registerForm.querySelector(".login-submit");
const authTabs = [...document.querySelectorAll(".auth-tab")];
const authDesc = document.querySelector("#authDesc");
const pickShell = document.querySelector("#pickShell");
const roomCodeEl = document.querySelector("#roomCode");
const pickSub = document.querySelector("#pickSub");
const productGrid = document.querySelector("#productGrid");
const whoami = document.querySelector("#whoami");
const toastEl = document.querySelector("#toast");

const room = (new URLSearchParams(location.search).get("room") || "").toUpperCase();
let currentUser = null;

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

function showToast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  requestAnimationFrame(() => toastEl.classList.add("show"));
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toastEl.classList.remove("show");
    setTimeout(() => {
      toastEl.hidden = true;
    }, 300);
  }, 1800);
}

// ---- 登录 ------------------------------------------------------------------
async function checkAuth() {
  try {
    const res = await fetch("/api/check");
    if (!res.ok) return null;
    const data = await res.json();
    return data.authenticated ? String(data.username || "") : null;
  } catch {
    return null;
  }
}

function switchTab(tab) {
  authTabs.forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  loginForm.hidden = tab !== "login";
  registerForm.hidden = tab !== "register";
  authDesc.textContent = tab === "register" ? "注册后就能把商品摆上桌" : "登录后就能把商品摆上桌";
}

authTabs.forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = loginUsername.value.trim();
  const password = loginPassword.value;
  if (!username || !password) {
    loginError.textContent = "请输入账号和密码。";
    return;
  }
  loginError.textContent = "";
  loginSubmit.disabled = true;
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      loginError.textContent = data.error || "登录失败，请重试。";
      return;
    }
    const user = await checkAuth();
    enterApp(user || username);
  } catch {
    loginError.textContent = "网络错误，请检查连接后重试。";
  } finally {
    loginSubmit.disabled = false;
  }
});

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = registerUsername.value.trim();
  const password = registerPassword.value;
  const confirm = registerConfirm.value;
  if (!username || !password || !confirm) {
    registerError.textContent = "请填写完整的账号和密码。";
    return;
  }
  if (password !== confirm) {
    registerError.textContent = "两次输入的密码不一致。";
    return;
  }
  registerError.textContent = "";
  registerSubmit.disabled = true;
  try {
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      registerError.textContent = data.error || "注册失败，请重试。";
      return;
    }
    enterApp(data.username || username);
  } catch {
    registerError.textContent = "网络错误，请稍后再试。";
  } finally {
    registerSubmit.disabled = false;
  }
});

// ---- 选品 ------------------------------------------------------------------
async function enterApp(username) {
  currentUser = username || "同学";
  whoami.textContent = currentUser;
  loginOverlay.classList.add("hidden");
  pickShell.hidden = false;

  if (!room) {
    roomCodeEl.textContent = "----";
    pickSub.textContent = "没有找到房间号，请扫描大屏上的二维码重新进入。";
    productGrid.innerHTML = `<p class="grid-loading">缺少房间号 🙈</p>`;
    return;
  }

  roomCodeEl.textContent = room;
  await loadRoom();
  await loadProducts();
}

async function loadRoom() {
  try {
    const res = await fetch(`/api/table/room/${room}`);
    if (!res.ok) {
      pickSub.textContent = "房间不存在或已过期，请扫描大屏上最新的二维码。";
      return;
    }
    const data = await res.json();
    pickSub.textContent = `房间 ${room} · 已摆上桌 ${(data.items || []).length} 件，点一下就能加入`;
  } catch {
    pickSub.textContent = "暂时连不上房间，请检查是否和大屏在同一个 WiFi。";
  }
}

async function loadProducts() {
  try {
    const res = await fetch("/api/table/products");
    const data = await res.json();
    renderProducts(data.products || []);
  } catch {
    productGrid.innerHTML = `<p class="grid-loading">商品加载失败，请下拉刷新重试。</p>`;
  }
}

function renderProducts(products) {
  if (!products.length) {
    productGrid.innerHTML = `<p class="grid-loading">暂无可选商品。</p>`;
    return;
  }
  productGrid.innerHTML = "";
  for (const product of products) {
    const card = document.createElement("section");
    card.className = "product-card";
    card.innerHTML = `
      <img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" />
      <div class="product-body">
        <span class="product-brand">${escapeHtml(product.brand)}</span>
        <h2 class="product-name">${product.emoji || "🍽️"} ${escapeHtml(product.name)}</h2>
        <span class="product-spec">规格：${escapeHtml(product.specLabel)}</span>
        <div class="product-line">
          <span class="product-price">${escapeHtml(priceLabel(product))}</span>
          <button type="button" class="pick-button">🍽️ 摆上桌</button>
        </div>
      </div>
    `;
    const button = card.querySelector(".pick-button");
    button.addEventListener("click", () => addToTable(product, button));
    productGrid.append(card);
  }
}

async function addToTable(product, button) {
  button.disabled = true;
  try {
    const res = await fetch(`/api/table/room/${room}/items`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId: product.productId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || "没能摆上桌，请重试");
      return;
    }
    showToast(`已把「${shortName(product)}」摆上桌 ✅`);
    const count = (data.items || []).length;
    pickSub.textContent = `房间 ${room} · 已摆上桌 ${count} 件，点一下就能加入`;
    button.classList.add("done");
    button.textContent = "✅ 已上桌";
    setTimeout(() => {
      button.classList.remove("done");
      button.textContent = "🍽️ 再摆一份";
    }, 1500);
  } catch {
    showToast("网络错误，请稍后再试");
  } finally {
    button.disabled = false;
  }
}

function shortName(product) {
  const parts = String(product.name || "").split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : product.name;
}

// ---- 启动 ------------------------------------------------------------------
(async function init() {
  const user = await checkAuth();
  if (user !== null) {
    enterApp(user);
  } else {
    loginOverlay.classList.remove("hidden");
    requestAnimationFrame(() => loginUsername.focus());
  }
})();
