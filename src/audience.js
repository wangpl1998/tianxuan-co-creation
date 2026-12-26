import { shanghaiDay } from "./shop-signals.js";

// 课堂投屏只返回聚合值。行为信号是按日标记，不能据此推断事件顺序。
export function sevenSummary(report, community = {}) {
  const { period, members } = report;
  const count = test => members.filter(member => test(member.behaviors)).length;
  const comments = (community?.comments || []).filter(row => {
    const time = timestamp(row?.createdAt);
    if (!Number.isFinite(time) || time > Date.parse(period.generatedAt)) return false;
    const date = shanghaiDay(time);
    return date >= period.start && date <= period.end;
  });
  return {
    period,
    counts: {
      active: report.totals.active,
      ask: count(actions => actions.includes("ask")),
      community: count(actions => actions.some(action => ["publish", "support", "comment"].includes(action))),
      list: count(actions => actions.includes("list")),
      shop: count(actions => actions.includes("shop")),
      both: count(actions => actions.includes("list") && actions.includes("shop")),
      comments: comments.length,
      answered: comments.filter(row => row.ownerReply?.text).length
    }
  };
}

const DAY = 86_400_000;
const INTENT = new Set(["list", "shop", "intent"]);
const BEHAVIORS = {
  ask: "咨询选购助手", list: "加入选购清单", shop: "打开进店入口",
  intent: "礼盒标记想买", publish: "发布或修订礼盒", support: "支持礼盒", comment: "评论礼盒"
};

// 从上到下只归一组；行为分布则允许同一账号出现在多个栏目。
const SEGMENTS = [
  { id: "intent", label: "选购意向", rule: "加入清单、打开进店入口或标记礼盒想买，至少一项。", action: "在商品卡补全规格与进店说明，再观察打开入口的人数。" },
  { id: "creator", label: "共创作者", rule: "本期发布或修订过礼盒，且未记录选购意向。", action: "精选一件用户作品做主题展示，邀请作者说明选品理由。" },
  { id: "engaged", label: "咨询互动", rule: "咨询助手、支持或评论过礼盒，且未进入前两组。", action: "围绕常见选购场景提供商品对比，引导感兴趣的人加入清单。" },
  { id: "new", label: "新注册待体验", rule: "本期新注册，尚未观察到上述七类行为。", action: "在首次进入店铺时提供一个可直接提问的选购场景。" },
  { id: "unobserved", label: "本期无可见行为", rule: "其余账号，本期没有上述七类记录。", action: "在下轮内容中尝试新的主题入口，再观察参与人数的变化。" }
];

function timestamp(value) {
  if (typeof value !== "string") return NaN;
  const iso = value.trim();
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/i.exec(iso);
  if (!match) return NaN;
  const day = Date.parse(match[1] + "T00:00:00Z");
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return NaN;
  if (iso.length === 10) return Date.parse(iso + "T00:00:00+08:00");
  return Date.parse(iso.replace(" ", "T") + (match[2] ? "" : "+08:00"));
}

function segmentOf(person, isNew) {
  if ([...INTENT].some(action => person.behaviors.has(action))) return "intent";
  if (person.behaviors.has("publish")) return "creator";
  if (person.behaviors.size) return "engaged";
  return isNew ? "new" : "unobserved";
}

// 仅返回统计所需字段；数据库中的联系方式、密码、礼盒内容及评论原文均不进入响应。
export function buildAudienceReport({ users = [], community = {}, shopDays = [], days = 30, now = Date.now() }) {
  const end = shanghaiDay(now);
  const start = shanghaiDay(now - (days - 1) * DAY);
  const trendByDate = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const date = shanghaiDay(now - i * DAY);
    trendByDate.set(date, { date, newUsers: 0, active: 0, intent: 0 });
  }

  const people = new Map();
  for (const user of users) {
    if (typeof user?.username !== "string" || !user.username.trim()) continue;
    const username = user.username.trim();
    const key = username.toLowerCase();
    const registeredAt = timestamp(user.createdAt);
    if (registeredAt > now || people.has(key)) continue;
    const registeredOn = Number.isFinite(registeredAt) ? shanghaiDay(registeredAt) : null;
    people.set(key, { username, registeredAt, registeredOn, behaviors: new Set(), days: new Set(), intentDays: new Set() });
  }

  function observe(person, date, action) {
    if (!trendByDate.has(date) || (person.registeredOn && date < person.registeredOn)) return;
    person.behaviors.add(action);
    person.days.add(date);
    if (INTENT.has(action)) person.intentDays.add(date);
  }

  function communityEvent(username, at, action) {
    const person = people.get(String(username || "").trim().toLowerCase());
    const time = timestamp(at);
    if (!person || !Number.isFinite(time) || time > now || time < person.registeredAt) return;
    observe(person, shanghaiDay(time), action);
  }

  // 店主审核同样会改 work.updatedAt；只有创建日期和作者的版本快照可归因于作者。
  for (const work of community?.works || []) {
    communityEvent(work?.author, work?.createdAt, "publish");
    for (const version of work?.versions || []) communityEvent(work.author, version?.createdAt, "publish");
  }
  for (const [collection, action] of [["supports", "support"], ["comments", "comment"], ["intents", "intent"]]) {
    for (const row of community?.[collection] || []) communityEvent(row?.username, row?.createdAt, action);
  }
  for (const row of shopDays) {
    const person = people.get(String(row?.username || "").trim().toLowerCase());
    if (!person || !Array.isArray(row.actions)) continue;
    for (const action of row.actions) {
      if (["ask", "list", "shop"].includes(action)) observe(person, row.date, action);
    }
  }

  const totals = { registered: people.size, newUsers: 0, active: 0, intent: 0, unknownRegistration: 0 };
  const segmentCounts = new Map(SEGMENTS.map(({ id }) => [id, 0]));
  const behaviorCounts = new Map(Object.keys(BEHAVIORS).map(id => [id, 0]));
  const members = [];
  for (const person of people.values()) {
    const joined = trendByDate.get(person.registeredOn);
    if (joined) { joined.newUsers++; totals.newUsers++; }
    if (!person.registeredOn) totals.unknownRegistration++;
    if (person.days.size) totals.active++;
    if (person.intentDays.size) totals.intent++;
    for (const date of person.days) trendByDate.get(date).active++;
    for (const date of person.intentDays) trendByDate.get(date).intent++;
    for (const id of person.behaviors) behaviorCounts.set(id, behaviorCounts.get(id) + 1);
    const segment = segmentOf(person, Boolean(joined));
    segmentCounts.set(segment, segmentCounts.get(segment) + 1);
    members.push({
      username: person.username, segment, registeredOn: person.registeredOn,
      lastActiveOn: [...person.days].sort().at(-1) || null, activeDays: person.days.size,
      behaviors: Object.keys(BEHAVIORS).filter(id => person.behaviors.has(id))
    });
  }
  members.sort((a, b) => (b.lastActiveOn || "").localeCompare(a.lastActiveOn || "")
    || a.username.localeCompare(b.username, "zh-CN"));
  return {
    period: { days, start, end, timezone: "Asia/Shanghai", generatedAt: new Date(now).toISOString() },
    totals, members, trend: [...trendByDate.values()],
    segments: SEGMENTS.map(segment => ({ ...segment, count: segmentCounts.get(segment.id) })),
    behaviors: [...behaviorCounts].map(([id, count]) => ({ id, label: BEHAVIORS[id], count }))
  };
}
