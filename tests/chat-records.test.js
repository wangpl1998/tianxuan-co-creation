import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { compactChat, parseArchive, prepareArchive } from "../public/chat-archive.js";
import { createAppStorage } from "../src/app-storage.js";
import { createChatRecords } from "../src/chat-records.js";
import { ratingContext, ratingKey, readLiveRatings } from "../src/rating-analysis.js";

async function fixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "chat-test-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const storage = createAppStorage({ dataDir, databaseUrl: "" });
  return { storage, dataDir, chats: createChatRecords(storage) };
}
const context = { user: "someone", sessionId: "private-123", requestId: "answer-1", startedAt: "2026-07-13T12:37:00Z" };
const turn = { ...context, client: { userAgent: "node", ip: "172.16.3.1" },
  userInput: "预算 60 元，给朋友送礼。电话 13800000000", assistantText: "请选礼盒。", mode: "llm",
  recommendations: [{ name: "甜品礼盒", toolPrivate: "secret" }] };
const rate = (rating, second) => ({ ...context, eventType: "rating", createdAt: "2026-07-13T12:38:0" + second + "Z", rating });
const click = { ...context, eventType: "product_detail_click", eventId: "click-id", createdAt: "2026-07-13T12:37:30Z" };

test("BOM、JSON 数组与旧 KV 导出可读，关联标识兼容评分，上传不带账号、原始会话、设备和模型信息", async () => {
  const archive = parseArchive("\uFEFF" + JSON.stringify(turn) + "\r\n" + JSON.stringify({ key: "chat/old", value: turn }));
  const compact = await prepareArchive(archive);
  assert.deepEqual(compact[0], compact[1]);
  assert.deepEqual(await prepareArchive(parseArchive(JSON.stringify(compact))), compact);
  assert.equal(compact[0].id, ratingKey(turn).slice("rating-v1-".length));
  assert.equal(compact[0].source, "course");
  for (const word of [context.user, context.sessionId, context.requestId, "13800000000", "172.16.3.1", "secret", "userAgent"]) {
    assert.ok(!JSON.stringify(compact).includes(word));
  }
  assert.throws(() => parseArchive("{}\n{"), /第 2 行/);
  assert.equal((await compactChat({ ...turn, source: "live", client: {} })).source, "history");
});

test("预览不入库，乱序、多次反馈、匿名和重名账号按回答配对，重传和重启不增加样本", async t => {
  const { chats, storage, dataDir } = await fixture(t);
  const records = [rate(9, 5), turn, rate(7, 1), { ...rate(10, 2), user: "else" }, click, click,
    { ...turn, client: {}, user: null }, { ...turn, startedAt: "2026-11-30T03:00:25Z" , requestId: "b" }];
  const plan = await chats.importArchive(records);
  assert.equal(plan.chats, 3);
  assert.equal(plan.unmatched, 1);
  assert.equal(plan.duplicates, 1);
  assert.equal((await chats.list()).total, 0);
  const added = await chats.importArchive(await prepareArchive(records), { preview: false });
  assert.deepEqual(added, { ...plan, preview: false });
  assert.equal((await chats.importArchive(records, { preview: false })).added, 0);
  const second = createChatRecords(createAppStorage({ dataDir, databaseUrl: "" }));
  const result = await second.list();
  assert.deepEqual(result.counts, { live: 0, history: 1, course: 1, test: 1 });
  assert.equal(result.stats.averageRating, 9);
  assert.equal(result.stats.clickCount, 1);
  assert.equal(result.entries[0].user, null);
  assert.deepEqual(result.entries[0].recommendations, ["甜品礼盒"]);
  assert.equal((await second.list({source:"history"})).entries[0].rating, null);
  assert.equal((await second.list({source:"all",limit:1,offset:1})).entries.length, 1);
  assert.equal((await readLiveRatings(storage)).conversations, 0);
});

test("无效分值或损坏行拒绝整批，已有反馈可分批补充，重复主记录不覆盖原回答", async t => {
  const { chats } = await fixture(t);
  await assert.rejects(chats.importArchive([turn,rate(11,1)], { preview:false }), /第 2 条/);
  await assert.rejects(chats.importArchive([turn,{}], { preview:false }), /第 2 条/);
  assert.equal((await chats.list()).total, 0);
  await chats.importArchive([turn], { preview:false });
  await chats.importArchive([rate(8,1),{ ...turn, assistantText: "替换回答" }], { preview:false });
  const { entries } = await chats.list();
  assert.equal(entries[0].assistantText, turn.assistantText);
  assert.equal(entries[0].rating, 8);
});

test("已合并的 KV 点击不会和同一条补传事件重复计数", async t => {
  const { chats } = await fixture(t);
  const joined = { ...turn, interactionEvents: [click], interactionSummary: { productDetailClickCount: 1 },
    feedback: { rating: 6, ratingSubmittedAt: rate(6, 3).createdAt } };
  await chats.importArchive([joined, click, rate(5, 1)], { preview:false });
  const { stats } = await chats.list();
  assert.equal(stats.averageRating, 6);
  assert.equal(stats.clickCount, 1);
});

test("新咨询及提前反馈可并发写入，历史上传无法修改新咨询的姓名或分数", async t => {
  const { chats } = await fixture(t);
  const online = { ...turn, client: { userAgent: "Mozilla/5.0" }};
  await Promise.all([chats.save(rate(7, 1)), chats.save(online), chats.save(click)]);
  await chats.importArchive([turn, rate(10, 4)], { preview: false });
  const result = await chats.list();
  assert.equal(result.total, 1);
  assert.equal(result.entries[0].user, context.user);
  assert.equal(result.entries[0].rating, 7);
  assert.equal(result.entries[0].clickCount, 1);
  assert.equal(result.source, "live");
});

test("旧本地文件清除 BOM 后恢复第一行，坏行可见，重复启动和并发导入只存一份", async t => {
  const { dataDir, storage } = await fixture(t);
  const files = ["conversations","events"].map(name => path.join(dataDir, name + ".jsonl"));
  await writeFile(files[0], "\uFEFF" + JSON.stringify(turn) + "\r\nbroken\n");
  await writeFile(files[1], "\uFEFF" + JSON.stringify(rate(8, 1)));
  const local = createChatRecords(storage, files);
  const old = await local.list();
  assert.equal(old.stats.averageRating, 8);
  assert.equal(old.skipped, 1);
  const results = await Promise.all(Array.from({length:4}, () => local.importArchive([click], { preview:false })));
  assert.equal(results.reduce((n, r)=>n+r.added,0), 1);
  const after = await createChatRecords(storage, files).list();
  assert.equal(after.total, 1);
  assert.equal(after.stats.clickCount, 1);
  assert.equal((await readFile(files[0], "utf8")).charCodeAt(0), 0xFEFF);
});

test("旧评分只有统计时标出缺失数量，不生成虚构对话，程序测试不计入线上评分", async t => {
  const { chats, storage } = await fixture(t);
  const doc = { ...ratingContext("礼盒"), completed: true, rating: 9 };
  await storage.write(ratingKey(turn), doc);
  await storage.write(ratingKey({ ...turn, requestId: "program-test" }), { ...doc, test: true });
  const partial = await chats.list({ source: "live" });
  assert.equal(partial.missingText, 1);
  assert.equal(partial.total, 0);
  assert.equal(partial.entries.length, 0);
  assert.equal((await readLiveRatings(storage)).conversations, 1);
  await chats.save({ ...turn, client: {userAgent: "browser"} });
  const full = await chats.list({ source: "live" });
  assert.equal(full.missingText, 0);
  assert.equal(full.entries[0].rating, 9);
});

test("同一会话中的追问保留同一个匿名编号，账号切换和第三方反馈相互隔离", async t => {
  const { chats } = await fixture(t);
  const input = [
    turn,
    { ...turn, requestId: "answer-2", userInput: "换个口味", startedAt: "2026-07-13T12:40:00Z" },
    { ...turn, user: "another", startedAt: "2026-07-13T12:45:00Z" },
    { ...click, user: "another" }, rate(7, 1),
    { ...rate(3, 1), user: "stranger" }
  ];
  const result = await chats.importArchive(input, { preview:false });
  assert.equal(result.unmatched, 1);
  const { entries } = await chats.list();
  assert.deepEqual(entries.map(e => e.sessionNumber), [2, 1, 1]);
  assert.deepEqual(entries.map(e => e.clickCount), [1, 0, 0]);
  assert.deepEqual(entries.map(e => e.rating), [null, null, 7]);
  assert.ok(entries.every(row => !row.user && !row.sessionHash && !row.id));
});
