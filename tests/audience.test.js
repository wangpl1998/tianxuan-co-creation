import assert from "node:assert/strict";
import test from "node:test";
import { buildAudienceReport } from "../src/audience.js";

const now = Date.parse("2026-12-14T02:00:00Z");
const older = "2026-11-10T08:00:00Z";
const cutoff = "2026-12-07T16:00:00Z"; // 北京时间 8 日零点
const today = "2026-12-14T00:15:00Z";
const account = (username, createdAt = older) => ({ username, createdAt });

test("周期按北京时间跨日，严格过滤未来时间和无法归属的记录，保留无注册日期的旧账号", () => {
  const users = [account("a", cutoff), account("old", "2026-02-30"), account("after", "2026-12-14T03:00:00Z")];
  const community = {
    supports: [
      { username: "a", createdAt: "2026-12-07T15:59:59Z" },
      { username: "a", createdAt: "2026-12-14T10:00:01+08:00" },
      { username: "a", createdAt: "bad date" },
      { username: "deleted", createdAt: today }
    ],
    comments: [{ username: "old", createdAt: "2026-12-08T00:00:00" }]
  };
  const report = buildAudienceReport({ users, community, days: 7, now });
  assert.deepEqual(report.totals, { registered: 2, newUsers: 1, active: 1, intent: 0, unknownRegistration: 1 });
  assert.deepEqual(report.trend[0], { date: "2026-12-08", newUsers: 1, active: 1, intent: 0 });
  assert.equal(report.trend.length, 7);
  assert.equal(report.period.end, "2026-12-14");
  assert.equal(report.members.find(m => m.username === "a").segment, "new");
  assert.equal(report.members.find(m => m.username === "old").registeredOn, null);
});

test("多来源按账号、日期分别去重，并按选购、创作、互动、新客和其余账号互斥分类", () => {
  const users = [account("Ada"), account("Bea"), account("Chen"), account("Dan", today), account("Eve")];
  users[0].phone = "private-contact";
  const community = {
    works: [
      { author: "ADA", createdAt: today, versions: [{ createdAt: today }], title: "private-content" },
      { author: "Bea", createdAt: older, versions: [{ createdAt: older }, { createdAt: today }] },
      { author: "Eve", createdAt: older, updatedAt: today } // 店主审核
    ],
    comments: [{ username: "Chen", createdAt: today, text: "private-comment" }],
    intents: [{ username: "ada", createdAt: today }]
  };
  const shopDays = [
    { username: "Ada", date: "2026-12-08", actions: ["ask", "list"] },
    { username: "ADA", date: "2026-12-14", actions: ["ask", "ask", "list", "shop"] },
    { username: "Ada", date: "2026-12-14", actions: ["shop"] },
    { username: "Dan", date: "2026-12-13", actions: ["shop"] },
    { username: "Eve", date: "2026-12-07", actions: ["list"] }
  ];
  const report = buildAudienceReport({ users, community, shopDays, days: 7, now });
  assert.deepEqual(report.totals, { registered: 5, newUsers: 1, active: 3, intent: 1, unknownRegistration: 0 });
  assert.deepEqual(report.segments.map(s => s.count), [1, 1, 1, 1, 1]);
  const ada = report.members.find(m => m.username === "Ada");
  assert.equal(ada.segment, "intent");
  assert.equal(ada.lastActiveOn, "2026-12-14");
  assert.equal(ada.activeDays, 2);
  assert.deepEqual(ada.behaviors, ["ask", "list", "shop", "intent", "publish"]);
  assert.deepEqual(report.trend.at(-1), { date: "2026-12-14", newUsers: 1, active: 3, intent: 1 });
  assert.deepEqual(report.behaviors.map(b => b.count), [1, 1, 1, 1, 2, 0, 1]);
  assert.ok(!JSON.stringify(report).includes("private-"));
});

test("空资料仍提供完整日序列与分母为零的各组", () => {
  const report = buildAudienceReport({ now, community: null, days: 90 });
  assert.equal(report.members.length, 0);
  assert.equal(report.trend.length, 90);
  assert.ok(report.segments.every(group => group.count === 0));
  assert.ok(report.behaviors.every(behavior => behavior.count === 0));
});
