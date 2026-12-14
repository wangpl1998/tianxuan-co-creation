// 共创广场（平台首页）：活动展示 + 作品广场 + 本期入选。
import {
  api,
  mountNav,
  escapeHtml,
  money,
  fmtDate,
  themeLabel,
  themeChipClass,
  styleMeta
} from "./cx-common.js";

const activityEl = document.querySelector("#cxActivity");
const gridEl = document.querySelector("#cxWorkGrid");
const selectionSection = document.querySelector("#selections");
const selectionsEl = document.querySelector("#cxSelections");
const selectionError = document.querySelector("#cxSelectionError");
const filtersEl = document.querySelector("#cxFilters");

let currentSort = "latest";
// 旧版默认文案要求先生成 AI 文案，与现在的直接发布流程不符。
const legacyHowTo = "登录后在「设计我的礼盒」里挑商品、选包装风格，生成文案后提交到共创广场。";

async function loadActivity() {
  try {
    const data = await api.get("/api/community/activity");
    const activity = data.activity || {};
    const deadline = /^\d{4}-\d{2}-\d{2}$/.test(activity.deadline)
      ? activity.deadline
      : fmtDate(activity.deadline);
    activityEl.innerHTML = [
      activity.title && `<strong>${escapeHtml(activity.title)}</strong>`,
      activity.theme && `<span>${escapeHtml(activity.theme)}</span>`,
      deadline && `<span>截止 ${escapeHtml(deadline)}</span>`,
      activity.howTo && activity.howTo !== legacyHowTo &&
        `<details><summary>活动说明</summary><p>${escapeHtml(activity.howTo)}</p></details>`
    ].filter(Boolean).join(" ");
    activityEl.hidden = !activityEl.textContent.trim();
  } catch {
    activityEl.textContent = "活动信息暂时加载失败。";
    activityEl.hidden = false;
  }
}

function workCard(work, styles) {
  const style = styleMeta(styles, work.style);
  const productNames = work.previewProductNames || [];
  const moreProducts = work.distinctCount > productNames.length ? `等 ${Number(work.distinctCount)} 款` : "";
  return `
    <a class="cx-card" href="work.html?id=${encodeURIComponent(work.workId)}">
      <div class="cx-card-cover">
        <img src="${escapeHtml(work.cover || style.image)}" alt="" loading="lazy" />
        <span class="${themeChipClass(work.theme)}">${escapeHtml(themeLabel(work.theme))}</span>
      </div>
      <div class="cx-card-body">
        <h3 class="cx-card-title">${escapeHtml(work.title || "未命名礼盒")}</h3>
        ${productNames.length ? `<div class="cx-card-products">${escapeHtml(productNames.join("、"))}${moreProducts}</div>` : ""}
        <div class="cx-card-author">${escapeHtml(work.authorNick || work.author || "同学")} 拼的礼盒</div>
        <div class="cx-card-price">
          <span class="cx-price">${money(work.total)}</span>
          <span class="cx-muted">${Number(work.itemCount) || 0} 件商品合计</span>
        </div>
        <div class="cx-card-support">♡ <strong>${Number(work.supportCount) || 0}</strong> 人支持</div>
      </div>
    </a>`;
}

async function loadWorks(sort) {
  try {
    const data = await api.get(`/api/community/works?sort=${encodeURIComponent(sort)}`);
    if (sort !== currentSort) return;
    const works = data.works || [];
    if (!works.length) {
      gridEl.innerHTML = `
        <div class="cx-empty" style="grid-column:1/-1">
          <span class="cx-empty-emoji">🎁</span>
          广场还有空位，来拼第一盒吧。
          <div style="margin-top:14px"><a class="cx-btn primary" href="studio.html">拼个礼盒</a></div>
        </div>`;
      return;
    }
    gridEl.innerHTML = works.map((work) => workCard(work, data.styles)).join("");
  } catch (error) {
    if (sort !== currentSort) return;
    gridEl.innerHTML = `<div class="cx-empty" style="grid-column:1/-1">礼盒加载失败：${escapeHtml(error.message)}</div>`;
  }
}

async function loadSelections() {
  try {
    const data = await api.get("/api/community/selections");
    const list = data.selections || [];
    if (!list.length) return;
    selectionsEl.innerHTML = list
      .map((work) => {
        const selection = work.selection || {};
        const shopLink = /^https?:\/\//i.test(selection.shopLink || "") ? selection.shopLink : "";
        return `
        <div class="cx-selection">
          <img src="${escapeHtml(work.cover)}" alt="" loading="lazy" />
          <div class="cx-selection-main">
            <h3>${escapeHtml(selection.title || work.title)}</h3>
            ${selection.intro ? `<p>${escapeHtml(selection.intro)}</p>` : ""}
            <p class="cx-muted">商品合计 ${money(work.total)}</p>
          </div>
          <div>
            ${shopLink
              ? `<a class="cx-btn primary" href="${escapeHtml(shopLink)}" target="_blank" rel="noopener">去店铺看看</a>`
              : `<a class="cx-btn ghost" href="work.html?id=${encodeURIComponent(work.workId)}">查看礼盒</a>`}
          </div>
        </div>`;
      })
      .join("");
    selectionSection.hidden = false;
  } catch {
    selectionError.textContent = "店主选中的礼盒暂时加载失败。";
    selectionError.hidden = false;
  }
}

filtersEl.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-filter");
  if (!button) return;
  filtersEl.querySelectorAll(".cx-filter").forEach((item) => {
    item.classList.toggle("active", item === button);
    item.setAttribute("aria-pressed", String(item === button));
  });
  currentSort = button.dataset.sort;
  loadWorks(currentSort);
});

mountNav("square");
loadActivity();
loadWorks(currentSort);
loadSelections();
