// 店主工作台：作品列表 + 反馈分析 + 最终决定 + 入选发布 + 分享海报 + 活动设置。
import {
  api,
  mountNav,
  currentOwner,
  toast,
  escapeHtml,
  shortName,
  money,
  fmtDate,
  themeLabel,
  themeChipClass,
  groupByFulfillment,
  makeQrDataUrl
} from "./cx-common.js";

const gateEl = document.querySelector("#cxOwnerGate");
const appEl = document.querySelector("#cxOwnerApp");
const toolsEl = document.querySelector("#cxOwnerTools");
const listEl = document.querySelector("#cxOwnerList");
const countEl = document.querySelector("#cxOwnerCount");
const detailEl = document.querySelector("#cxOwnerDetail");

const DECISION_LABEL = {
  pending: { text: "待审核", cls: "pending" },
  revise: { text: "建议修改", cls: "revise" },
  select: { text: "已入选", cls: "select" },
  end: { text: "已结束", cls: "end" }
};

let works = [];
let activeId = "";

// ---- 登录门 ----------------------------------------------------------------

function adminDestination() {
  const next = new URLSearchParams(location.search).get("next");
  if (["ratings", "logs", "seven"].includes(next)) return "/admin.html#" + next;
  if (next === "analytics") return "/admin.html";
  return "";
}

function renderGate() {
  gateEl.innerHTML = `
    <div class="cx-panel" style="margin-top:20px;max-width:400px">
      <h3 class="cx-panel-title">店主登录</h3>
      <div class="cx-field">
        <label class="cx-label">管理员账号</label>
        <input class="cx-input" id="cxOwnerUser" autocomplete="username" />
      </div>
      <div class="cx-field">
        <label class="cx-label">密码</label>
        <input class="cx-input" id="cxOwnerPass" type="password" autocomplete="current-password" />
      </div>
      <div class="cx-form-error" id="cxOwnerErr"></div>
      <button class="cx-btn primary block" id="cxOwnerLogin" type="button">登录</button>
      <p class="cx-muted" style="margin-top:10px">线上账号配置在 Render 服务的 Environment：ADMIN_USERNAME / ADMIN_PASSWORD。</p>
    </div>`;

  const submit = async () => {
    const username = document.querySelector("#cxOwnerUser").value.trim();
    const password = document.querySelector("#cxOwnerPass").value;
    const errEl = document.querySelector("#cxOwnerErr");
    if (!username || !password) {
      errEl.textContent = "请输入账号和密码。";
      return;
    }
    errEl.textContent = "";
    try {
      await api.post("/api/admin/login", { username, password });
      const destination = adminDestination();
      if (destination) location.replace(destination);
      else location.reload();
    } catch (error) {
      errEl.textContent = error.message || "登录失败。";
    }
  };
  document.querySelector("#cxOwnerLogin").addEventListener("click", submit);
  document.querySelector("#cxOwnerPass").addEventListener("keydown", (event) => {
    if (event.key === "Enter") submit();
  });
}

// ---- 作品列表 --------------------------------------------------------------

function renderList() {
  const totals = works.reduce(
    (sum, work) => ({
      support: sum.support + (Number(work.supportCount) || 0),
      intent: sum.intent + (Number(work.intentCount) || 0),
      comment: sum.comment + (Number(work.commentCount) || 0)
    }),
    { support: 0, intent: 0, comment: 0 }
  );
  countEl.textContent = `作品 ${works.length} · 支持 ${totals.support} · 想买 ${totals.intent} · 评论 ${totals.comment}`;
  if (!works.length) {
    listEl.innerHTML = `<div class="cx-empty" style="padding:26px 14px">还没有顾客提交作品。</div>`;
    return;
  }
  listEl.innerHTML = works
    .map((work) => {
      const decision = DECISION_LABEL[work.decision] || DECISION_LABEL.pending;
      return `
      <div class="cx-owner-item${work.workId === activeId ? " active" : ""}" data-id="${work.workId}">
        <h4>${escapeHtml(work.title)}</h4>
        <div class="cx-muted">by ${escapeHtml(work.authorNick)} · ${escapeHtml(themeLabel(work.theme))} · ${money(work.total)}</div>
        <div style="display:flex;gap:10px;margin-top:6px;font-size:12px;color:var(--brown-soft);flex-wrap:wrap">
          <span>❤️ 支持 <b>${work.supportCount || 0}</b></span>
          <span>🛒 想买 <b>${work.intentCount || 0}</b></span>
          <span>💬 评论 <b>${work.commentCount || 0}</b></span>
          <span class="cx-badge ${decision.cls}">${decision.text}</span>
        </div>
      </div>`;
    })
    .join("");
}

listEl.addEventListener("click", (event) => {
  const item = event.target.closest(".cx-owner-item");
  if (!item) return;
  activeId = item.dataset.id;
  renderList();
  loadFeedback(activeId);
});

// ---- 反馈分析 --------------------------------------------------------------

function quoteRows(quotes) {
  if (!quotes || !quotes.length) return "";
  return `<div style="margin-top:8px">${quotes
    .map((quote) => `<div class="cx-quote">${escapeHtml(quote.user || "参与者")}：${escapeHtml(quote.text)}</div>`)
    .join("")}</div>`;
}

function renderAnalysis(data) {
  const { work, version, comments, counts, feedback } = data;
  const groups = groupByFulfillment(version.items);
  const decision = DECISION_LABEL[work.decision] || DECISION_LABEL.pending;

  const productBlocks = (feedback.productFocus || [])
    .filter((item) => item.count > 0)
    .map(
      (item) => `
      <div style="margin-bottom:10px">
        <div><b>${escapeHtml(shortName(item))}</b> · <span class="cx-quote" data-toggle="1" style="display:inline-block;padding:0 8px">${item.count} 条评论提及</span></div>
        <div class="cx-bar"><span style="width:${Math.min(100, item.count * 20)}%"></span></div>
        <div class="cx-quotes-slot" hidden>${quoteRows(item.quotes)}</div>
      </div>`
    )
    .join("") || `<p class="cx-muted">评论区暂未提到具体商品。</p>`;

  const priceBlocks = (feedback.priceFeedback || [])
    .map(
      (group) => `
      <div style="margin-bottom:10px">
        <div><b>${escapeHtml(group.stance)}</b> · ${group.count} 人</div>
        <div class="cx-bar"><span style="width:${Math.min(100, group.count * 25)}%"></span></div>
        ${quoteRows(group.quotes)}
      </div>`
    )
    .join("") || `<p class="cx-muted">评论区暂未明确提到价格。</p>`;

  const packBlocks = (feedback.packagingFeedback || [])
    .map(
      (group) => `
      <div style="margin-bottom:10px">
        <div><b>${escapeHtml(group.aspect)}</b> · ${group.count} 人提到</div>
        ${quoteRows(group.quotes)}
      </div>`
    )
    .join("") || `<p class="cx-muted">评论区暂未提到包装。</p>`;

  const suggestionBlocks = feedback.insufficient
    ? `<p class="cx-muted">${escapeHtml(feedback.message)}</p>`
    : `${feedback.summary ? `<p><b>总结：</b>${escapeHtml(feedback.summary)}</p>` : ""}
       ${(feedback.suggestions || [])
         .map(
           (item) => `<div style="margin-bottom:8px"><p style="margin:0">${escapeHtml(item.text)}</p><p class="cx-muted" style="margin:0">依据：${escapeHtml(item.basis)}</p></div>`
         )
         .join("")}`;

  detailEl.innerHTML = `
    <div class="cx-panel">
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
        <img src="${escapeHtml(version.cover)}" alt="" style="width:120px;height:90px;object-fit:cover;border-radius:12px" />
        <div style="flex:1;min-width:180px">
          <h3 style="margin:0 0 4px">${escapeHtml(work.title)} <span class="cx-badge ${decision.cls}">${decision.text}</span></h3>
          <div class="cx-muted">by ${escapeHtml(work.authorNick)} · ${escapeHtml(work.styleLabel)} · v${version.version}</div>
          <div class="cx-muted">支持 ${counts.support} · 想买 ${counts.intent} · 评论 ${counts.comment}</div>
        </div>
        <a class="cx-btn ghost small" href="work.html?id=${encodeURIComponent(work.workId)}" target="_blank" rel="noopener">打开作品页</a>
      </div>
      <div style="margin-top:14px">
        <div class="cx-group-title">核对商品与配送</div>
        ${groups
          .map(
            (group) =>
              `<div style="margin-bottom:6px"><b>${escapeHtml(group.label)}</b>` +
              group.items
                .map((item) => `<div class="cx-muted">· ${escapeHtml(shortName(item))} ×${item.qty} · ${escapeHtml(item.specLabel)} · ${money(item.price * item.qty)}</div>`)
                .join("") +
              `</div>`
          )
          .join("")}
        <div class="cx-muted">商品合计 ${money(version.total)} · 共 ${version.itemCount} 件（不含包装费与运费）</div>
      </div>
    </div>

    <div class="cx-analysis-block">
      <h4>用户关注的商品</h4>
      ${productBlocks}
    </div>

    <div class="cx-analysis-block">
      <h4>价格反馈</h4>
      ${priceBlocks}
    </div>

    <div class="cx-analysis-block">
      <h4>包装偏好</h4>
      ${packBlocks}
    </div>

    <div class="cx-analysis-block">
      <h4>改进建议（AI 依据评论归纳）</h4>
      ${suggestionBlocks}
    </div>

    <div class="cx-analysis-block">
      <h4>评论原文 <span class="cx-muted">（${comments.length} 条）</span></h4>
      <div class="cx-comments">
        ${
          comments.length
            ? comments
                .map(
                  (comment) =>
                    `<div class="cx-comment">
                       <div class="cx-c-head"><span>${escapeHtml(comment.userNick || comment.username)}</span><span>${escapeHtml(fmtDate(comment.createdAt))}</span></div>
                       <p>${escapeHtml(comment.text)}</p>
                       <p class="cx-owner-response" ${comment.ownerReply ? "" : "hidden"}>${escapeHtml(comment.ownerReply?.text || "")}</p>
                       ${comment.commentId && work.decision !== "end" ? `<details class="cx-reply-editor">
                         <summary>${comment.ownerReply ? "修改店主回复" : "回复这条留言"}</summary>
                         <form data-reply="${escapeHtml(comment.commentId)}">
                           <textarea class="cx-textarea" aria-label="店主公开回复" maxlength="300" required placeholder="针对这条建议说说会怎么调整，不要填写联系方式。">${escapeHtml(comment.ownerReply?.text || "")}</textarea>
                           <button type="submit" class="cx-btn small primary">发布公开回复</button>
                           <span role="status" class="cx-muted"></span>
                         </form>
                       </details>` : ""}
                     </div>`
                )
                .join("")
            : `<div class="cx-muted">暂无评论。</div>`
        }
      </div>
    </div>

    <div class="cx-analysis-block">
      <h4>最终决定</h4>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="cx-btn" data-decision="revise" type="button">继续修改</button>
        <button class="cx-btn primary" id="cxShowSelect" type="button">入选本期</button>
        <button class="cx-btn ghost" data-decision="end" type="button">结束展示</button>
      </div>
      <div id="cxSelectForm" hidden style="margin-top:14px">
        <div class="cx-field">
          <label class="cx-label">对应店铺商品或专题链接</label>
          <input class="cx-input" id="cxSelectLink" placeholder="https://…" value="${escapeHtml(work.selection?.shopLink || "")}" />
        </div>
        <div class="cx-field">
          <label class="cx-label">专题标题</label>
          <input class="cx-input" id="cxSelectTitle" maxlength="60" value="${escapeHtml(work.selection?.title || work.title)}" />
        </div>
        <div class="cx-field">
          <label class="cx-label">专题介绍（可粘贴到店铺专题）</label>
          <textarea class="cx-textarea" id="cxSelectIntro" maxlength="300">${escapeHtml(work.selection?.intro || work.blessing || "")}</textarea>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="cx-btn primary" id="cxPublishSelect" type="button">发布到「本期入选」</button>
          <button class="cx-btn ghost" id="cxCopyIntro" type="button">复制标题与介绍</button>
        </div>
      </div>
      <div id="cxPosterBox" hidden style="margin-top:16px"></div>
    </div>`;

  detailEl.querySelectorAll("form[data-reply]").forEach(form => {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = form.querySelector("button");
      const input = form.querySelector("textarea");
      const status = form.querySelector('[role="status"]');
      if (!input.value.trim()) { status.textContent = "请先填写回复。"; return; }
      button.disabled = input.disabled = true;
      status.textContent = "正在保存…";
      try {
        const data = await api.post(`/api/community/owner/work/${encodeURIComponent(work.workId)}/reply`, {
          commentId: form.dataset.reply, version: version.version, text: input.value.trim()
        });
        const response = form.closest(".cx-comment").querySelector(".cx-owner-response");
        response.hidden = false;
        response.textContent = input.value = data.reply.text;
        const editor = form.closest("details");
        editor.querySelector("summary").textContent = "修改店主回复";
        editor.open = false;
        status.textContent = "";
        toast("已在这条留言下公开回复。");
      } catch (error) {
        status.textContent = error.message || "发布失败，回复内容已保留。";
      } finally { button.disabled = input.disabled = false; }
    });
  });
  detailEl.querySelectorAll("[data-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const slot = button.closest("div").parentElement.querySelector(".cx-quotes-slot");
      if (slot) slot.hidden = !slot.hidden;
    });
  });

  detailEl.querySelectorAll("[data-decision]").forEach((button) => {
    button.addEventListener("click", () => setDecision(work.workId, button.dataset.decision));
  });

  const selectForm = detailEl.querySelector("#cxSelectForm");
  detailEl.querySelector("#cxShowSelect").addEventListener("click", () => {
    selectForm.hidden = false;
    selectForm.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  detailEl.querySelector("#cxPublishSelect").addEventListener("click", () => publishSelection(work.workId, version));

  detailEl.querySelector("#cxCopyIntro").addEventListener("click", async () => {
    const title = detailEl.querySelector("#cxSelectTitle").value.trim();
    const intro = detailEl.querySelector("#cxSelectIntro").value.trim();
    try {
      await navigator.clipboard.writeText(`${title}\n\n${intro}`);
      toast("标题与介绍已复制。");
    } catch {
      toast("复制失败，请手动选择文本。");
    }
  });

  if (work.selection) {
    selectForm.hidden = false;
    renderPoster(work, version);
  }
}

async function loadFeedback(workId) {
  detailEl.innerHTML = `<div class="cx-empty">正在归纳反馈…</div>`;
  try {
    const data = await api.post(`/api/community/owner/work/${encodeURIComponent(workId)}/feedback`, {});
    if (activeId === workId) renderAnalysis(data);
  } catch (error) {
    if (activeId === workId) detailEl.innerHTML = `<div class="cx-empty">反馈加载失败：${escapeHtml(error.message)}</div>`;
  }
}

async function setDecision(workId, decision) {
  try {
    await api.post(`/api/community/owner/work/${encodeURIComponent(workId)}/decision`, { decision });
    toast("已更新审核结论。");
    await refresh();
    await loadFeedback(workId);
  } catch (error) {
    toast(error.message || "操作失败。");
  }
}

async function publishSelection(workId, version) {
  const shopLink = detailEl.querySelector("#cxSelectLink").value.trim();
  const title = detailEl.querySelector("#cxSelectTitle").value.trim();
  const intro = detailEl.querySelector("#cxSelectIntro").value.trim();
  if (!shopLink) {
    toast("请填写对应的店铺链接。");
    return;
  }
  try {
    await api.post(`/api/community/owner/work/${encodeURIComponent(workId)}/select`, { shopLink, title, intro });
    toast("已发布到「本期入选」。");
    await refresh();
    await loadFeedback(workId);
  } catch (error) {
    toast(error.message || "发布失败。");
  }
}

// ---- 分享海报 --------------------------------------------------------------

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function buildPoster(work, version) {
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 840;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fbf7f0";
  ctx.fillRect(0, 0, 600, 840);

  ctx.fillStyle = "#4a3b2a";
  ctx.font = "bold 30px 'PingFang SC','Microsoft YaHei',sans-serif";
  ctx.fillText("天选共创社 · 本期入选", 40, 62);

  try {
    const cover = await loadImage(version.cover);
    ctx.save();
    ctx.beginPath();
    const r = 20;
    const x = 40;
    const y = 88;
    const w = 520;
    const h = 380;
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(cover, x, y, w, h);
    ctx.restore();
  } catch {
    // 封面加载失败时留白
  }

  ctx.fillStyle = "#4a3b2a";
  ctx.font = "bold 28px 'PingFang SC','Microsoft YaHei',sans-serif";
  const title = work.selection?.title || work.title;
  ctx.fillText(title.length > 16 ? `${title.slice(0, 16)}…` : title, 40, 516);

  ctx.fillStyle = "#a9863f";
  ctx.font = "20px 'PingFang SC','Microsoft YaHei',sans-serif";
  ctx.fillText(`商品合计 ${money(version.total)} · 共 ${version.itemCount} 件`, 40, 556);

  ctx.fillStyle = "#7a6a54";
  ctx.font = "16px 'PingFang SC','Microsoft YaHei',sans-serif";
  const intro = (work.selection?.intro || version.blessing || "").replace(/\s+/g, "");
  const line1 = intro.slice(0, 24);
  const line2 = intro.slice(24, 48);
  ctx.fillText(line1, 40, 596);
  if (line2) ctx.fillText(line2, 40, 622);

  const link = `${location.origin}/work.html?id=${work.workId}`;
  const qrUrl = makeQrDataUrl(link, 6, 2);
  try {
    const qr = await loadImage(qrUrl);
    ctx.drawImage(qr, 400, 650, 160, 160);
  } catch {
    // 忽略二维码失败
  }
  ctx.fillStyle = "#7a6a54";
  ctx.font = "16px 'PingFang SC','Microsoft YaHei',sans-serif";
  ctx.fillText("扫码查看作品", 40, 700);
  ctx.font = "14px 'PingFang SC','Microsoft YaHei',sans-serif";
  ctx.fillText(link.length > 36 ? `${link.slice(0, 36)}…` : link, 40, 726);

  return canvas.toDataURL("image/png");
}

async function renderPoster(work, version) {
  const box = detailEl.querySelector("#cxPosterBox");
  if (!box) return;
  const dataUrl = await buildPoster(work, version);
  box.hidden = false;
  box.innerHTML = `
    <div class="cx-group-title">分享海报</div>
    <img src="${dataUrl}" alt="分享海报" style="max-width:280px;border:1px solid var(--line);border-radius:12px" />
    <div style="margin-top:8px">
      <a class="cx-btn small" download="天选共创社-${work.workId}.png" href="${dataUrl}">下载海报</a>
    </div>`;
}

// ---- 活动设置 --------------------------------------------------------------

async function openActivityPanel() {
  const panel = document.querySelector("#cxActivityPanel");
  try {
    const data = await api.get("/api/community/activity");
    const activity = data.activity || {};
    document.querySelector("#cxActTitle").value = activity.title || "";
    document.querySelector("#cxActTheme").value = activity.theme || "";
    document.querySelector("#cxActDeadline").value = activity.deadline || "";
    document.querySelector("#cxActHowTo").value = activity.howTo || "";
  } catch {
    // 忽略
  }
  panel.hidden = !panel.hidden;
}

document.querySelector("#cxActivityBtn").addEventListener("click", openActivityPanel);

document.querySelector("#cxActSave").addEventListener("click", async () => {
  try {
    await api.post("/api/community/activity", {
      title: document.querySelector("#cxActTitle").value.trim(),
      theme: document.querySelector("#cxActTheme").value.trim(),
      deadline: document.querySelector("#cxActDeadline").value,
      howTo: document.querySelector("#cxActHowTo").value.trim()
    });
    toast("活动设置已保存。");
  } catch (error) {
    toast(error.message || "保存失败。");
  }
});

document.querySelector("#cxOwnerLogout").addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST" }).catch(() => {});
  location.reload();
});

// ---- 初始化 ----------------------------------------------------------------

async function refresh() {
  const data = await api.get("/api/community/owner/works");
  works = (data.works || []).sort((a, b) => (b.supportCount || 0) - (a.supportCount || 0));
  renderList();
}

async function boot() {
  await mountNav("owner");
  const owner = await currentOwner();
  if (!owner) {
    renderGate();
    return;
  }
  if (adminDestination()) {
    location.replace(adminDestination());
    return;
  }
  gateEl.innerHTML = `<p class="cx-muted" style="margin-top:14px">已登录店主：${escapeHtml(owner)}</p>`;
  appEl.hidden = false;
  toolsEl.hidden = false;
  try {
    await refresh();
    if (works.length) {
      activeId = works[0].workId;
      renderList();
      await loadFeedback(activeId);
    }
  } catch (error) {
    listEl.innerHTML = `<div class="cx-empty">加载失败：${escapeHtml(error.message)}</div>`;
  }
}

boot();
