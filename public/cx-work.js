// 作品详情：效果图 + 实际商品清单 + 设计说明 + 评论 + 支持/购买意向/基于它设计。
import {
  api,
  mountNav,
  ensureLogin,
  toast,
  escapeHtml,
  shortName,
  money,
  fmtDate,
  groupByFulfillment,
  makeQrDataUrl,
  openShopPurchase
} from "./cx-common.js";

const workId = new URLSearchParams(location.search).get("id") || "";
let current = null;
let latestRequest = 0;
// 商品编号 → 商品资料（含小程序码），用于清单里的单件扫码购买。
let productsById = new Map();
let shop = {};

const els = {
  title: document.querySelector("#cxWorkTitle"),
  meta: document.querySelector("#cxWorkMeta"),
  selected: document.querySelector("#cxSelected"),
  cover: document.querySelector("#cxCover"),
  blessing: document.querySelector("#cxBlessing"),
  poster: document.querySelector("#cxPoster"),
  versions: document.querySelector("#cxVersions"),
  comments: document.querySelector("#cxComments"),
  commentCount: document.querySelector("#cxCommentCount"),
  commentInput: document.querySelector("#cxCommentInput"),
  commentSend: document.querySelector("#cxCommentSend"),
  hints: document.querySelector("#cxHints"),
  itemList: document.querySelector("#cxItemList"),
  counts: document.querySelector("#cxCounts"),
  voteCount: document.querySelector("#cxVoteCount"),
  support: document.querySelector("#cxSupport"),
  intent: document.querySelector("#cxIntent"),
  fork: document.querySelector("#cxFork"),
  boxList: document.querySelector("#cxBoxList"),
  share: document.querySelector("#cxShare"),
  revise: document.querySelector("#cxRevise"),
  shareBox: document.querySelector("#cxShareBox"),
  qr: document.querySelector("#cxQr"),
  shareLink: document.querySelector("#cxShareLink")
};

function itemRow(item) {
  const available = productsById.has(String(item.productId));
  const buyButton = available
    ? `<button class="cx-buy-mini" data-buy="${escapeHtml(item.productId)}" type="button">去购买</button>`
    : '<span class="cx-muted">当前货架暂无此商品</span>';
  return `
    <div class="cx-list-item">
      ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" />` : ""}
      <div class="cx-li-main">
        <h5>${escapeHtml(item.emoji || "")} ${escapeHtml(shortName(item))}</h5>
        <div class="cx-spec">${escapeHtml(item.specLabel)}</div>
        ${buyButton}
      </div>
      <div style="text-align:right">
        <div class="cx-li-price">${money(item.price * item.qty)}</div>
        <div class="cx-muted">×${item.qty}</div>
      </div>
    </div>`;
}

function render() {
  const { work, version, counts, comments, versions, my, canEdit } = current;

  els.title.textContent = version.title || work.title || "未命名礼盒";
  els.meta.textContent = [`${work.authorNick || work.author} 拼的礼盒`, version.scene].filter(Boolean).join(" · ");
  document.title = `${els.title.textContent} · 天选共创社`;
  els.cover.src = version.cover || work.cover;

  els.selected.hidden = true;
  if (work.selection && version.version === work.version) {
    els.selected.hidden = false;
    els.selected.innerHTML = `
      <div class="cx-activity">
        <div>
          <span class="cx-chip">本期入选方案</span>
          <h3 style="margin-top:10px">${escapeHtml(work.selection.title || work.title)}</h3>
          <p>${escapeHtml(work.selection.intro || "已由店主审核选中并上架店铺专题。")}</p>
        </div>
        ${/^https:\/\//i.test(work.selection.shopLink || "") ? `<a class="cx-btn primary" href="${escapeHtml(work.selection.shopLink)}" target="_blank" rel="noopener">前往店铺购买</a>` : ""}
      </div>`;
  }

  document.querySelector("#cxGiftNote").hidden = !(version.blessing || version.posterText || version.sourceWorkId || versions.length > 1);
  els.blessing.textContent = version.blessing || "";
  els.poster.textContent = version.posterText || "";
  if (version.sourceWorkId) {
    els.poster.textContent += ` （灵感来自作品 ${version.sourceWorkId}）`;
  }

  if (versions.length > 1) {
    els.versions.innerHTML = `<div class="cx-group-title">版本记录</div>` +
      versions
        .slice()
        .reverse()
        .map(
          (item) =>
            `<button class="cx-quote" type="button" data-version="${item.version}" aria-pressed="${version.version === item.version}">v${item.version} · ${escapeHtml(item.title)} · ${money(item.total)} · ${escapeHtml(fmtDate(item.createdAt))}</button>`
        )
        .join("");
  } else {
    els.versions.innerHTML = "";
  }

  const groups = groupByFulfillment(version.items);
  document.querySelector("#cxPurchaseBox").disabled = !version.items.some(item => productsById.has(String(item.productId)));
  if (!els.shareBox.hidden) refreshShare();
  els.itemList.innerHTML = groups
    .map(
      (group) =>
        `<div class="cx-group-title">📦 ${escapeHtml(group.label)}</div>` + group.items.map(itemRow).join("")
    )
    .join("");

  els.counts.textContent = `${version.itemCount} 件商品 · 商品合计 ${money(version.total)}`;
  els.voteCount.textContent = `${counts.support} 人支持这份搭配`;
  els.support.textContent = my.supported ? "♥ 已支持 · 可撤回" : "♡ 我想收到";
  els.support.setAttribute("aria-pressed", String(Boolean(my.supported)));
  els.support.disabled = false;
  els.intent.textContent = my.intended ? "已表达购买意向" : "这个价格我想买";
  els.intent.disabled = my.intended;
  els.revise.hidden = !canEdit;

  const replies = comments.filter(comment => comment.ownerReply).length;
  els.commentCount.textContent = `共 ${comments.length} 条` + (replies ? ` · 店主已回复 ${replies} 条` : "");
  els.comments.innerHTML = comments.length
    ? comments
        .map(
          (comment) => `
        <div class="cx-comment">
          <div class="cx-c-head"><span>${escapeHtml(comment.userNick || comment.username)}</span><span>${escapeHtml(fmtDate(comment.createdAt))}</span></div>
          <p>${escapeHtml(comment.text)}</p>
          ${comment.ownerReply ? `<p class="cx-owner-response">${escapeHtml(comment.ownerReply.text)}<small>${escapeHtml(fmtDate(comment.ownerReply.createdAt))}</small></p>` : ""}
        </div>`
        )
        .join("")
    : `<div class="cx-muted">还没有评论，来说说你的想法吧。</div>`;
}

async function load(version) {
  const request = ++latestRequest;
  els.title.textContent = "加载中…";
  try {
    const query = version ? `?version=${encodeURIComponent(version)}` : "";
    const result = await api.get(`/api/community/work/${encodeURIComponent(workId)}${query}`);
    if (request !== latestRequest) return;
    current = result;
    if (version) {
      const url = new URL(location.href);
      url.searchParams.set("version", current.version.version);
      history.replaceState(history.state, "", url);
    }
    render();
  } catch (error) {
    if (request !== latestRequest) return;
    if (current) {
      render();
      toast("暂时无法读取这个版本，请稍后刷新。");
      return;
    }
    els.title.textContent = "作品不存在";
    els.meta.textContent = error.message || "";
    document.querySelector(".cx-detail").innerHTML = `<div class="cx-empty" style="grid-column:1/-1">找不到这件作品，它可能已被结束展示。</div>`;
  }
}

async function requireLogin() {
  const user = await ensureLogin();
  return user;
}

els.support.addEventListener("click", async () => {
  els.support.disabled = true;
  try {
    if (!(await requireLogin())) return;
    const data = await api.post(`/api/community/work/${encodeURIComponent(workId)}/support`, {
      version: current.version.version
    });
    current.my.supported = data.supported;
    current.counts.support = data.supportCount;
    render();
    toast(data.supported ? "这一票送给了这份礼盒。" : "已撤回这一票。");
  } catch (error) {
    toast(error.message || "操作失败。");
  } finally {
    els.support.disabled = false;
  }
});

els.intent.addEventListener("click", async () => {
  if (!(await requireLogin())) return;
  try {
    const data = await api.post(`/api/community/work/${encodeURIComponent(workId)}/intent`, {
      version: current.version.version
    });
    current.my.intended = true;
    current.counts.intent = data.intentCount;
    render();
    toast("已记录你的购买意向，谢谢反馈。");
  } catch (error) {
    toast(error.message || "操作失败。");
  }
});

els.fork.addEventListener("click", async () => {
  if (!current || !(await requireLogin())) return;
  try {
    const { draft } = await api.get("/api/community/draft");
    if (draft && !window.confirm("用这个搭配拼一盒会替换你原来的礼盒草稿，确认继续吗？")) return;
    await api.post(`/api/community/work/${encodeURIComponent(workId)}/fork`, {
      version: current.version.version
    });
    toast("商品组合已复制到你的草稿，正在打开工作台…");
    setTimeout(() => {
      location.href = "studio.html";
    }, 700);
  } catch (error) {
    toast(error.message || "复制失败。");
  }
});

els.revise.addEventListener("click", async () => {
  if (!(await requireLogin())) return;
  location.href = `studio.html?work=${encodeURIComponent(workId)}`;
});

els.itemList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-buy]");
  if (!button) return;
  const id = button.dataset.buy;
  const product = productsById.get(id);
  const item = current.version.items.find(item => String(item.productId) === id);
  if (product && item) openShopPurchase([{ ...product, qty: item.qty }], shop);
});

document.querySelector("#cxPurchaseBox").addEventListener("click", () => {
  const items = current.version.items.flatMap(item => {
    const product = productsById.get(String(item.productId));
    return product ? [{ ...product, qty: item.qty }] : [];
  });
  if (items.length !== current.version.items.length &&
    !window.confirm("部分商品不在当前货架中，仅带可选商品进店吗？")) return;
  openShopPurchase(items, shop);
});

els.boxList.addEventListener("click", () => {
  if (current) window.open(`box.html?id=${encodeURIComponent(workId)}&version=${current.version.version}`, "_blank", "noopener");
});

function refreshShare() {
  const link = `${location.origin}/work.html?id=${encodeURIComponent(workId)}&version=${current.version.version}`;
  els.shareLink.value = link;
  els.qr.src = makeQrDataUrl(link, 6, 24);
}

els.share.addEventListener("click", () => {
  if (!current) return;
  els.shareBox.hidden = !els.shareBox.hidden;
  els.share.setAttribute("aria-expanded", String(!els.shareBox.hidden));
  if (!els.shareBox.hidden) refreshShare();
});

els.shareLink.addEventListener("click", () => {
  els.shareLink.select();
});

async function addComment() {
  if (!current || els.commentSend.disabled) return;
  const text = els.commentInput.value.trim();
  if (!text) {
    toast("请先写下评论内容。");
    return;
  }
  els.commentSend.disabled = true;
  const version = current.version.version;
  try {
    if (!(await requireLogin())) return;
    await api.post(`/api/community/work/${encodeURIComponent(workId)}/comment`, {
      version,
      text
    });
    if (els.commentInput.value.trim() === text) els.commentInput.value = "";
    if (current.version.version === version) await load(version);
    toast("评论已发布。");
  } catch (error) {
    toast(error.message || "评论失败。");
  } finally {
    els.commentSend.disabled = false;
  }
}

els.commentSend.addEventListener("click", addComment);
els.commentInput.addEventListener("keydown", (event) => {
  if (!event.isComposing && event.key === "Enter") addComment();
});

els.hints.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-hint");
  if (!button) return;
  els.commentInput.value = button.textContent.trim();
  els.commentInput.focus();
});

els.versions.addEventListener("click", (event) => {
  const row = event.target.closest("[data-version]");
  if (!row) return;
  load(row.dataset.version);
});

async function loadProducts() {
  try {
    const data = await api.get("/api/community/products");
    shop = data.shop || {};
    productsById = new Map((data.products || []).map((item) => [String(item.productId), item]));
  } catch {
    productsById = new Map();
  }
}

async function boot() {
  await mountNav("square");
  if (!workId) {
    els.title.textContent = "缺少作品参数";
    return;
  }
  const version = new URLSearchParams(location.search).get("version");
  await loadProducts();
  await load(version);
}

boot();
