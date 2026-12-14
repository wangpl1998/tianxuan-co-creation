// 我的作品：草稿 + 已发布作品。
import {
  api,
  mountNav,
  currentUser,
  ensureLogin,
  escapeHtml,
  money,
  fmtDate,
  themeLabel,
  themeChipClass,
  shortName
} from "./cx-common.js";

const draftEl = document.querySelector("#cxDraft");
const worksEl = document.querySelector("#cxMyWorks");

const DECISION_LABEL = {
  pending: { text: "待店主审核", cls: "pending" },
  revise: { text: "建议修改", cls: "revise" },
  select: { text: "已入选", cls: "select" },
  end: { text: "已结束展示", cls: "end" }
};

function renderDraft(draft, products) {
  if (!draft || !Array.isArray(draft.items) || !draft.items.length) {
    draftEl.innerHTML = "";
    return;
  }
  const nameOf = (id) => products.find((item) => item.productId === id)?.name || id;
  const count = draft.items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  draftEl.innerHTML = `
    <div class="cx-activity">
      <div>
        <span class="cx-chip">未发布的草稿</span>
        <h3 style="margin-top:10px">${escapeHtml(draft.title || "未命名礼盒")}</h3>
        <p>${draft.items.map((item) => `${escapeHtml(shortName({ name: nameOf(item.productId) }))}×${item.qty}`).join("、")} · 共 ${count} 件</p>
        <p class="cx-muted">最近保存：${escapeHtml(fmtDate(draft.updatedAt))}${draft.sourceWorkId ? ` · 灵感来自作品 ${escapeHtml(draft.sourceWorkId)}` : ""}</p>
      </div>
      <div><a class="cx-btn primary" href="studio.html">继续设计</a></div>
    </div>`;
}

function workCard(work) {
  const decision = DECISION_LABEL[work.decision] || DECISION_LABEL.pending;
  return `
    <div class="cx-card">
      <a class="cx-card-cover" href="work.html?id=${encodeURIComponent(work.workId)}">
        <img src="${escapeHtml(work.cover)}" alt="" />
        <span class="${themeChipClass(work.theme)}">${escapeHtml(themeLabel(work.theme))}</span>
      </a>
      <div class="cx-card-body">
        <h3 class="cx-card-title">${escapeHtml(work.title)}</h3>
        <div class="cx-card-author">${escapeHtml(work.styleLabel)} · ${escapeHtml(fmtDate(work.updatedAt))}</div>
        <div class="cx-card-price">
          <span class="cx-price">${money(work.total)}</span>
          <span class="cx-badge ${decision.cls}">${decision.text}</span>
        </div>
        <div class="cx-card-stats">
          <span><strong>${work.supportCount || 0}</strong> 人支持</span>
          <span><strong>${work.intentCount || 0}</strong> 人想买</span>
          <span><strong>${work.commentCount || 0}</strong> 条留言</span>
        </div>
        <div style="display:flex;gap:8px;margin-top:4px">
          <a class="cx-btn ghost small" href="work.html?id=${encodeURIComponent(work.workId)}">查看</a>
          <a class="cx-btn ghost small" href="studio.html?work=${encodeURIComponent(work.workId)}">创建修改版</a>
        </div>
      </div>
    </div>`;
}

async function boot() {
  await mountNav("mine");
  const user = await currentUser();
  if (!user) {
    draftEl.innerHTML = `<div class="cx-empty"><span class="cx-empty-emoji">🔑</span>登录后可以查看你的草稿与作品。<div style="margin-top:14px"><button class="cx-btn primary" id="cxMineLogin" type="button">登录 / 注册</button></div></div>`;
    worksEl.innerHTML = "";
    document.querySelector("#cxMineLogin").addEventListener("click", async () => {
      if (await ensureLogin()) location.reload();
    });
    return;
  }

  try {
    const [mine, productData] = await Promise.all([
      api.get("/api/community/mine"),
      api.get("/api/community/products")
    ]);
    renderDraft(mine.draft, productData.products || []);
    const works = mine.works || [];
    if (!works.length) {
      worksEl.innerHTML = `<div class="cx-empty" style="grid-column:1/-1"><span class="cx-empty-emoji">🎁</span>你还没有发布作品，去设计第一份心意吧。<div style="margin-top:14px"><a class="cx-btn primary" href="studio.html">开始设计</a></div></div>`;
    } else {
      worksEl.innerHTML = works.map(workCard).join("");
    }
  } catch (error) {
    worksEl.innerHTML = `<div class="cx-empty" style="grid-column:1/-1">加载失败：${escapeHtml(error.message)}</div>`;
  }
}

boot();
