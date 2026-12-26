import { defaultPlan, suggestions } from "./cx-plan.js";
import { escapeHtml } from "./cx-common.js";

const days = document.getElementById("sevenDays");
const status = document.getElementById("sevenStatus");
const period = document.getElementById("sevenPeriod");
const results = document.getElementById("sevenResults");
let pending;

function renderReview(report, products) {
  const c = report.counts;
  const missing = products.filter(p => !p.qrCodePath);
  const qr = products.length - missing.length;
  const photos = products.filter(p => p.image).length;
  const choices = suggestions(products, defaultPlan).length;
  const gifts = suggestions(products, { ...defaultPlan, scene: "gift" }).length;
  const percent = c.list ? Math.round(c.both / c.list * 1000) / 10 : null;
  const metrics = [
    ["有站内行为", c.active], ["加入清单", c.list], ["打开进店入口", c.shop], ["两项均有", c.both]
  ];
  const rows = [
    ["Context", "界面布局", "首页从分享场景进入试算，再按分类找商品。", "手机和电脑均可编辑清单", "看首页", "/"],
    ["Content", "商品内容", "短片展示口感，货架列出规格、单价和商品类型。", photos + " / " + products.length + " 款配置商品图", "查货架", "/#products"],
    ["Community", "顾客社区", "把清单拼成礼盒，邀请朋友投票、留言。", c.community + " 个账号发布、支持或评论过礼盒", "看作品", "/gift-square.html"],
    ["Customization", "个性化", "按人数和预算比较包装，可选择在本机记住偏好。", choices + " 款可按人数算份量，" + gifts + " 款可选作伴手礼", "试一试", "/#planner"],
    ["Communication", "双向沟通", "导购接收选购需求，店主可在礼盒留言下公开答复。", c.ask + " 个账号咨询 · 本期 " + c.comments + " 条留言中已回复 " + c.answered + " 条", "看导购", "/index.html"],
    ["Connection", "外部连接", "通过商品码或口令进入微信小程序，缺码时可搜索商品名。", qr + " / " + products.length + " 款配置小程序码", "看入口", "/#products"],
    ["Commerce", "交易支持", "改数量、算人均、分享清单，在微信确认运费并支付。", c.both + " 个账号既加过清单又打开过进店入口", "选商品", "/#planner"]
  ];
  const headline = c.list
    ? "加过清单的 " + c.list + " 个账号中，" + c.both + " 个也打开过进店入口"
    : "本期还没有账号加入清单";
  const action = !c.list
    ? "先邀请顾客试算一份分享装，观察他们是否会加入清单。"
    : c.both < c.list
      ? "还有 " + (c.list - c.both) + " 个清单账号未记录进店操作。可测试更清晰的进店说明，再比较相同天数的表现。"
      : "用微信后台的订单记录核对实际成交情况，单靠站内行为无法判断是否付款。";
  period.textContent = report.period.start + " 至 " + report.period.end + "　·　北京时间　·　" + report.dataSource;
  results.innerHTML = `
    <section class="seven-overview" aria-label="清单和进店行为">
      <div class="seven-question">
        <div><span>清单与进店的账号重合情况</span><b>${percent === null ? "—" : percent + "%"}</b></div>
        <h3>${headline}</h3>
        <p>${action}</p>
      </div>
      <dl>${metrics.map(([name, n]) => '<div><dt>' + name + '</dt><dd>' + n + '<small> 个账号</small></dd></div>').join("")}</dl>
    </section>
    <p class="seven-note">仅统计本期可识别的注册账号，同一账号去重。重合比例 = 两项均有的账号数 ÷ 加入清单的账号数。无法判断先后顺序，打开入口也不能证明已进入微信或付款。</p>
    <section class="seven-rows" aria-label="七个维度与对应功能">
      ${rows.map(([name, label, detail, evidence, link, url]) => `
        <div class="seven-row">
          <div><h3>${label}</h3><span lang="en">${name}</span></div>
          <p>${detail}</p><p>${evidence}</p>
          <a href="${url}" target="_blank" rel="noopener">${link} ↗</a>
        </div>`).join("")}
    </section>
    <p class="seven-note">商品图、包装和小程序码按当前货架统计。店主回复按原留言发表时间归期。历史导入的对话不计入本期咨询账号数。</p>
    ${missing.length ? `<details class="seven-missing">
      <summary>待补小程序码的 ${missing.length} 款商品</summary>
      <p>从店铺后台按商品编号导出对应的小程序码。补码前，顾客可以复制清单并在微信店铺搜索。</p>
      <ul>${missing.map(item => '<li><b>' + escapeHtml(item.productId) + '</b><span>' +
        escapeHtml(item.name) + '</span></li>').join("")}</ul>
    </details>` : ""}`;
}

async function getJson(url, signal) {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (response.status === 401 || response.status === 403) throw new Error("login");
  if (!response.ok) throw new Error("read");
  return response.json();
}

export async function loadSeven() {
  pending?.abort();
  const request = new AbortController();
  pending = request;
  results.hidden = true;
  results.replaceChildren();
  period.textContent = "按北京时间统计站内行为";
  status.textContent = "正在核对顾客行为和商品目录…";
  try {
    const [report, catalog] = await Promise.all([
      getJson("/api/admin/audience?summary=seven&days=" + days.value, request.signal),
      getJson("/api/community/products", request.signal)
    ]);
    if (pending !== request) return;
    renderReview(report, catalog.products);
    status.textContent = "";
    results.hidden = false;
  } catch (err) {
    if (pending !== request) return;
    if (err.message === "login") status.innerHTML = '登录已过期，请<a href="/owner.html?next=seven">重新登录</a>。';
    else status.textContent = "暂时无法读取数据，请点击上方的刷新重试。";
  }
}

days.addEventListener("change", loadSeven);
