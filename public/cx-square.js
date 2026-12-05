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
const descEl = document.querySelector("#cxWorksDesc");
const selectionsEl = document.querySelector("#cxSelections");
const filtersEl = document.querySelector("#cxFilters");

let styles = [];
let currentSort = "latest";

function deadlineText(deadline) {
  if (!deadline) return "待店主设置";
  const date = new Date(deadline);
  if (Number.isNaN(date.getTime())) return deadline;
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function daysLeft(deadline) {
  const date = new Date(deadline);
  if (Number.isNaN(date.getTime())) return null;
  const diff = date.getTime() - Date.now();
  if (diff <= 0) return 0;
  return Math.ceil(diff / (24 * 60 * 60 * 1000));
}

async function loadActivity() {
  try {
    const data = await api.get("/api/community/activity");
    styles = data.styles || [];
    const activity = data.activity || {};
    const left = daysLeft(activity.deadline);
    activityEl.innerHTML = `
      <div class="cx-activity">
        <div>
          <span class="cx-chip">本期共创活动</span>
          <h3 style="margin-top:10px">${escapeHtml(activity.title || "冬日心意礼盒共创季")}</h3>
          <p>${escapeHtml(activity.theme || "")}</p>
          <p style="margin-top:8px">${escapeHtml(activity.howTo || "")}</p>
        </div>
        <div class="cx-activity-meta">
          <div>
            <strong>${escapeHtml(deadlineText(activity.deadline))}</strong>
            <span>真实截止时间</span>
          </div>
          <div>
            <strong>${left === null ? "—" : left === 0 ? "已截止" : `${left} 天`}</strong>
            <span>距截止</span>
          </div>
          <div>
            <strong><a class="cx-btn primary small" href="studio.html">参与方式</a></strong>
            <span>设计并发布作品</span>
          </div>
        </div>
      </div>`;
  } catch (error) {
    activityEl.innerHTML = `<div class="cx-empty">活动信息加载失败：${escapeHtml(error.message)}</div>`;
  }
}

function workCard(work) {
  const style = styleMeta(styles, work.style);
  return `
    <a class="cx-card" href="work.html?id=${encodeURIComponent(work.workId)}">
      <div class="cx-card-cover">
        <img src="${escapeHtml(work.cover || style.image)}" alt="${escapeHtml(work.title)}" />
        <span class="${themeChipClass(work.theme)}">${escapeHtml(themeLabel(work.theme))}</span>
      </div>
      <div class="cx-card-body">
        <h3 class="cx-card-title">${escapeHtml(work.title || "未命名礼盒")}</h3>
        <div class="cx-card-author">by ${escapeHtml(work.authorNick || work.author || "同学")} · ${escapeHtml(work.styleLabel || style.label)}</div>
        <div class="cx-card-price">
          <span class="cx-price">${money(work.total)}</span>
          <span class="cx-muted">${work.itemCount} 件 / ${work.distinctCount} 款</span>
        </div>
        <div class="cx-card-stats">
          <span>❤️ 支持 <strong>${work.supportCount || 0}</strong></span>
          <span>🛒 想买 <strong>${work.intentCount || 0}</strong></span>
          <span>💬 <strong>${work.commentCount || 0}</strong></span>
        </div>
      </div>
    </a>`;
}

async function loadWorks() {
  try {
    const data = await api.get(`/api/community/works?sort=${encodeURIComponent(currentSort)}`);
    if (data.styles?.length) styles = data.styles;
    const works = data.works || [];
    if (!works.length) {
      descEl.textContent = "还没有人提交作品";
      gridEl.innerHTML = `
        <div class="cx-empty" style="grid-column:1/-1">
          <span class="cx-empty-emoji">🎁</span>
          成为第一位礼盒设计者
          <div style="margin-top:14px"><a class="cx-btn primary" href="studio.html">开始设计</a></div>
        </div>`;
      return;
    }
    descEl.textContent = `已有 ${works.length} 件作品，支持你喜欢的创意`;
    gridEl.innerHTML = works.map(workCard).join("");
  } catch (error) {
    gridEl.innerHTML = `<div class="cx-empty" style="grid-column:1/-1">作品加载失败：${escapeHtml(error.message)}</div>`;
  }
}

async function loadSelections() {
  try {
    const data = await api.get("/api/community/selections");
    const list = data.selections || [];
    if (!list.length) {
      selectionsEl.innerHTML = `<div class="cx-empty"><span class="cx-empty-emoji">✨</span>本期尚无入选方案，店主正在等待好创意。</div>`;
      return;
    }
    selectionsEl.innerHTML = list
      .map((work) => {
        const selection = work.selection || {};
        return `
        <div class="cx-selection">
          <img src="${escapeHtml(work.cover)}" alt="" />
          <div class="cx-selection-main">
            <h4>${escapeHtml(selection.title || work.title)} <span class="cx-badge select">已入选</span></h4>
            <p>${escapeHtml(selection.intro || "由店主审核选中，已上架店铺专题。")}</p>
            <p class="cx-muted">商品合计 ${money(work.total)} · 支持 ${work.supportCount || 0} 人 · 想买 ${work.intentCount || 0} 人</p>
          </div>
          <div>
            <a class="cx-btn primary" href="${escapeHtml(selection.shopLink || "#")}" target="_blank" rel="noopener">前往店铺购买</a>
          </div>
        </div>`;
      })
      .join("");
  } catch (error) {
    selectionsEl.innerHTML = `<div class="cx-empty">入选方案加载失败：${escapeHtml(error.message)}</div>`;
  }
}

filtersEl.addEventListener("click", (event) => {
  const button = event.target.closest(".cx-filter");
  if (!button) return;
  filtersEl.querySelectorAll(".cx-filter").forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
  currentSort = button.dataset.sort;
  loadWorks();
});

async function boot() {
  await mountNav("square");
  await Promise.all([loadActivity(), loadWorks(), loadSelections()]);
}

boot();
