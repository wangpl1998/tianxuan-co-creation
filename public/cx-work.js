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
  themeLabel,
  themeChipClass,
  groupByFulfillment,
  makeQrDataUrl,
  openBuyQr
} from "./cx-common.js";

const workId = new URLSearchParams(location.search).get("id") || "";
let current = null;
// 商品编号 → 商品资料（含小程序码），用于清单里的单件扫码购买。
let productsById = new Map();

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
  const buyButton = `<button class="cx-buy-mini" data-buy="${escapeHtml(item.productId)}" type="button">📱 扫码购买</button>`;
  return `
    <div class="cx-list-item">
      <img src="${escapeHtml(item.image)}" alt="" />
      <div class="cx-li-main">
        <h5>${item.emoji || ""} ${escapeHtml(shortName(item))}</h5>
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

  els.title.textContent = work.title || "未命名礼盒";
  els.meta.innerHTML = `by ${escapeHtml(work.authorNick || work.author)} · <span class="${themeChipClass(work.theme)}">${escapeHtml(themeLabel(work.theme))}</span> · ${escapeHtml(work.styleLabel)} · 更新于 ${escapeHtml(fmtDate(work.updatedAt))}`;
  document.title = `${work.title} · 天选共创社`;
  els.cover.src = version.cover || work.cover;

  if (work.selection) {
    els.selected.hidden = false;
    els.selected.innerHTML = `
      <div class="cx-activity">
        <div>
          <span class="cx-chip">本期入选方案</span>
          <h3 style="margin-top:10px">${escapeHtml(work.selection.title || work.title)}</h3>
          <p>${escapeHtml(work.selection.intro || "已由店主审核选中并上架店铺专题。")}</p>
        </div>
        <a class="cx-btn primary" href="${escapeHtml(work.selection.shopLink || "#")}" target="_blank" rel="noopener">前往店铺购买</a>
      </div>`;
  }

  els.blessing.textContent = version.blessing || "（作者暂未填写祝福卡）";
  els.poster.textContent = version.posterText || "";
  if (version.scene) {
    els.poster.textContent = `送礼场景：${version.scene}。${version.posterText || ""}`;
  }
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
            `<div class="cx-quote" data-version="${item.version}">v${item.version} · ${escapeHtml(item.title)} · ${money(item.total)} · ${escapeHtml(fmtDate(item.createdAt))}</div>`
        )
        .join("");
  } else {
    els.versions.innerHTML = "";
  }

  const groups = groupByFulfillment(version.items);
  els.itemList.innerHTML = groups
    .map(
      (group) =>
        `<div class="cx-group-title">📦 ${escapeHtml(group.label)}</div>` + group.items.map(itemRow).join("")
    )
    .join("");

  els.counts.innerHTML = `
    <span>❤️ 支持 <strong>${counts.support}</strong></span>
    <span>🛒 想买 <strong>${counts.intent}</strong></span>
    <span>💬 评论 <strong>${counts.comment}</strong></span>
    <span style="margin-left:auto">合计 <strong>${money(version.total)}</strong></span>`;

  els.support.textContent = my.supported ? "❤️ 已支持（点击取消）" : "🤍 支持这个设计";
  els.intent.textContent = my.intended ? "🛒 已表达购买意向" : "🛒 这个价格我会考虑购买";
  els.intent.disabled = my.intended;
  els.revise.hidden = !canEdit;

  els.commentCount.textContent = `共 ${comments.length} 条`;
  els.comments.innerHTML = comments.length
    ? comments
        .map(
          (comment) => `
        <div class="cx-comment">
          <div class="cx-c-head"><span>${escapeHtml(comment.userNick || comment.username)}</span><span>${escapeHtml(fmtDate(comment.createdAt))}</span></div>
          <p>${escapeHtml(comment.text)}</p>
        </div>`
        )
        .join("")
    : `<div class="cx-muted">还没有评论，来说说你的想法吧。</div>`;
}

async function load(version) {
  els.title.textContent = "加载中…";
  try {
    const query = version ? `?version=${encodeURIComponent(version)}` : "";
    current = await api.get(`/api/community/work/${encodeURIComponent(workId)}${query}`);
    render();
  } catch (error) {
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
  if (!(await requireLogin())) return;
  try {
    const data = await api.post(`/api/community/work/${encodeURIComponent(workId)}/support`, {
      version: current.version.version
    });
    current.my.supported = data.supported;
    current.counts.support = data.supportCount;
    render();
    toast(data.supported ? "已支持这个设计。" : "已取消支持。");
  } catch (error) {
    toast(error.message || "操作失败。");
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
  if (!(await requireLogin())) return;
  try {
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
  const product = productsById.get(String(button.dataset.buy));
  if (product) openBuyQr(product);
});

els.boxList.addEventListener("click", () => {
  window.open(`box.html?id=${encodeURIComponent(workId)}`, "_blank");
});

els.share.addEventListener("click", () => {
  els.shareBox.hidden = !els.shareBox.hidden;
  if (els.shareBox.hidden) return;
  const link = `${location.origin}/work.html?id=${encodeURIComponent(workId)}`;
  els.shareLink.value = link;
  els.qr.src = makeQrDataUrl(link, 6, 4);
});

els.shareLink.addEventListener("click", () => {
  els.shareLink.select();
});

async function addComment() {
  const text = els.commentInput.value.trim();
  if (!text) {
    toast("请先写下评论内容。");
    return;
  }
  if (!(await requireLogin())) return;
  try {
    await api.post(`/api/community/work/${encodeURIComponent(workId)}/comment`, {
      version: current.version.version,
      text
    });
    els.commentInput.value = "";
    await load(current.version.version);
    toast("评论已发布。");
  } catch (error) {
    toast(error.message || "评论失败。");
  }
}

els.commentSend.addEventListener("click", addComment);
els.commentInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") addComment();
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
  await Promise.all([loadProducts(), load()]);
}

boot();
