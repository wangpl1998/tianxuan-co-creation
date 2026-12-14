import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createAppStorage } from "../src/app-storage.js";
import { createRatingRecorder, mergeLoggedRatings, ratingContext, ratingKey, readLiveRatings } from "../src/rating-analysis.js";
import { normalizeClientLogEvent } from "../src/log-events.js";

const context = { sessionId: "session-1", requestId: "answer-1", user: "顾客" };

test("首帧可以立即发送，提前反馈在登记落地后保存，完成标记与评分都保留", async () => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  let doc = null;
  const recorder = createRatingRecorder({
    async write(key, initial) { await blocked; doc = { ...initial }; },
    async patchExisting(key, changes) {
      if (!doc) return false;
      Object.assign(doc, changes);
      return true;
    }
  });
  const finish = recorder.start("answer", { completed: false });
  assert.equal(typeof finish, "function");
  const earlyRating = recorder.rate("answer", 7);
  const completed = finish(true);
  const updatedRating = recorder.rate("answer", 9);
  await Promise.resolve();
  assert.equal(doc, null);
  release();
  assert.deepEqual(await Promise.all([earlyRating, completed, updatedRating]), [true, undefined, true]);
  assert.deepEqual(doc, { rating: 9, completed: true });
});

test("登记失败时反馈提示可重试，回答完成会重建记录或保留已落库的评分", async () => {
  for (const persisted of [false, true]) {
    let doc = null;
    let writes = 0;
    const recorder = createRatingRecorder({
      async write(key, value) {
        if (++writes === 1) {
          if (persisted) doc = { ...value, rating: 8 };
          throw new Error("登记中断");
        }
        doc = { ...value };
      },
      async patchExisting(key, changes) {
        if (!doc) return false;
        Object.assign(doc, changes);
        return true;
      }
    });
    const finish = recorder.start("answer", { completed: false });
    await assert.rejects(recorder.rate("answer", 4));
    await finish(true);
    assert.equal(doc.completed, true);
    assert.equal(doc.rating, persisted ? 8 : undefined);
    assert.equal(await recorder.rate("answer", 9), true);
    assert.equal(doc.rating, 9);
  }
});

test("旧日志按账号、会话、回答归属，忽略孤立/无效评分，重试不增加样本", () => {
  const other = { ...context, user: "另一位" };
  const anonymous = { ...context, user: null, requestId: "legacy-anonymous" };
  const vote = (row, rating, createdAt) => ({ ...row, rating, createdAt, eventType: "rating" });
  const rows = mergeLoggedRatings([context, context, other, anonymous], [
    vote(context, 7, "2026-08-01"), vote(context, 8, "2026-08-03"), vote(context, 6, "2026-08-02"),
    vote(context, true, "2026-08-04"), vote({ ...other, sessionId: "unknown" }, 9, "2026-08-03"),
    vote(anonymous, 10, "2026-08-03")
  ]);
  assert.deepEqual(rows.map(row => row.feedback.rating), [8, null, 10]);
  for (const invalid of [true, null, [], 0, 11, 5.5, "1e1"]) {
    assert.throws(() => normalizeClientLogEvent(vote(context, invalid)));
  }
});

test("可先评分后完成，重试及并发完成保留同一个分数，重启后只导出受控聚合", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "tx-ratings-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const storage = createAppStorage({ dataDir, databaseUrl: "" });
  const key = ratingKey(context);
  const data = ratingContext("送朋友零食，预算60元。私人字样XYZ", Date.parse("2026-07-13T16:30:00Z"));
  assert.equal(data.date, "2026-07-14");
  assert.equal(await storage.patchExisting(key, { rating: 6 }), false);
  await storage.write(key, data);
  const wrongUser = ratingKey({ ...context, user: "陌生账号" });
  assert.equal(await storage.patchExisting(wrongUser, { rating: 6 }), false);
  await storage.patchExisting(key, { rating: 8 });
  assert.equal((await readLiveRatings(storage)).conversations, 0);
  await Promise.all([storage.patchExisting(key, { rating: 9 }), storage.patchExisting(key, { completed: true })]);
  await storage.patchExisting(key, { rating: 9 });
  const storeAfterRestart = createAppStorage({ dataDir, databaseUrl: "" });
  const report = await readLiveRatings(storeAfterRestart);
  assert.equal(report.conversations, 1);
  assert.deepEqual(report.distribution, [0,0,0,0,0,0,0,0,1,0]);
  assert.equal(report.topics.find(topic => topic.label === "零食").counts[8], 1);
  assert.equal(report.unmatched[8], 0);
  for (const secret of [context.user, context.sessionId, context.requestId, "私人字样XYZ", key]) {
    assert.ok(!JSON.stringify(report).includes(secret));
  }
});
