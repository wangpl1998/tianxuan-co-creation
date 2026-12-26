import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAudienceReport, sevenSummary } from "../src/audience.js";
import { createCommunityStore } from "../src/community-store.js";

test("7C 只返回汇总，跨日账号交集去重，回复按原评论归期", () => {
  const now = Date.parse("2026-12-26T09:00:00Z");
  const users = ["demoA", "demoB", "demoC"].map(username => ({ username, createdAt: "2026-01-01" }));
  const shopDays = [
    { username: "demoA", date: "2026-12-26", actions: ["ask", "list"] },
    { username: "demoA", date: "2026-12-24", actions: ["list", "shop"] },
    { username: "demoB", date: "2026-12-26", actions: ["list"] },
    { username: "demoC", date: "2026-12-23", actions: ["shop"] },
    { username: "demoB", date: "2026-12-19", actions: ["shop"] }
  ];
  const community = {
    supports: [{ username: "demoA", createdAt: "2026-12-23" }],
    comments: [
      { username: "demoA", createdAt: "2026-12-19T16:00:00Z", text: "留言原文", ownerReply: { text: "公开回复" } },
      { username: "demoB", createdAt: "2026-12-21", text: "未回复" },
      { username: "demoC", createdAt: "2026-12-19T15:59:59Z", ownerReply: { text: "往期回复" } },
      { username: "demoC", createdAt: "2026-12-26T09:00:30Z", text: "未来" }
    ]
  };
  const result = sevenSummary(buildAudienceReport({ users, community, shopDays, days: 7, now }), community);
  assert.deepEqual(result.counts, { active: 3, ask: 1, list: 2, shop: 2, both: 1, community: 2, comments: 2, answered: 1 });
  assert.doesNotMatch(JSON.stringify(result), /demo|留言原文|公开回复|members|username/);
  const empty = sevenSummary(buildAudienceReport({ now }), null);
  assert.equal(empty.counts.list, 0);
  assert.equal(empty.counts.both, 0);
});

function setup() {
  let stored;
  const storage = {
    async read() { return structuredClone(stored); },
    async write(name, next) { stored = structuredClone(next); }
  };
  const makeStore = () => createCommunityStore({ storage, resolveProduct: productId => ({ productId, name: "芝士酥", price: 34.5 }) });
  const payload = { title: "五个人的分享盒", items: [{ productId: "5034906", qty: 1 }], userNote: "私下备注" };
  return { store: makeStore(), storage, makeStore, payload };
}

test("店主答复绑定留言和版本，不改变投票、留言或购买意向，不向他人公开作者备注", async () => {
  const { store, makeStore, payload } = setup();
  const { work: { workId } } = await store.createWork({ user: "author", payload });
  const meta = { workId, version: 1, user: "friend" };
  const { comment } = await store.addComment({ ...meta, text: "五人怎么分？", ownerReply: { text: "无效" } });
  assert.equal(comment.ownerReply, undefined);
  await store.toggleSupport(meta);
  await store.addIntent(meta);
  const response = { workId, version: 1, commentId: comment.commentId, text: "每人一枚，还有三枚。" };
  assert.equal((await store.replyToComment({ ...response, version: 2 })).ok, false);
  assert.equal((await store.replyToComment({ ...response, text: " " })).ok, false);
  assert.equal((await store.replyToComment({ ...response, text: "啊".repeat(301) })).ok, false);
  assert.equal((await store.replyToComment(response)).ok, true);
  assert.equal((await store.replyToComment({ ...response, text: "更新答复" })).ok, true);
  const view = await makeStore().getWork(workId, 1);
  assert.equal(view.version.userNote, "");
  assert.equal(view.comments[0].ownerReply.text, "更新答复");
  assert.deepEqual(view.counts, { support: 1, intent: 1, comment: 1 });
  assert.equal((await store.getWork(workId, 1, "AUTHOR")).version.userNote, payload.userNote);
  assert.equal((await store.getWork(workId, 1, "friend")).version.userNote, "");
  await store.publishSelection({ workId, shopLink: "https://example.test/sample" });
  await store.createVersion({ user: "author", workId, payload: { ...payload, title: "新版本" } });
  const revised = await store.getWork(workId);
  assert.equal(revised.work.selection, null);
  assert.equal(revised.comments.length, 0);
  assert.equal((await store.getWork(workId, 1)).comments[0].ownerReply.text, "更新答复");
  await store.setDecision({ workId, decision: "end" });
  assert.equal((await store.replyToComment(response)).ok, false);
});

test("写入失败时撤回缓存中的店主答复", async () => {
  const { store, storage, payload } = setup();
  const { work: { workId } } = await store.createWork({ user: "author", payload });
  const { comment } = await store.addComment({ workId, version: 1, user: "friend", text: "想换搭配" });
  storage.write = async () => { throw new Error("test storage failure"); };
  await assert.rejects(store.replyToComment({ workId, version: 1, commentId: comment.commentId, text: "收到" }));
  assert.equal((await store.getWork(workId)).comments[0].ownerReply, undefined);
});
