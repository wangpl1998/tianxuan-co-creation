// Run from any directory: node scripts/build-rating-history.mjs [path/to/archived/logs].
// Rebuilds the July course benchmark only. Later store records belong to the live source.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyRatingTopics, RATING_TOPIC_LABELS } from "../src/rating-topics.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const logs = process.argv[2] || path.join(root, "logs");
const start = Date.parse("2026-07-13T00:00:00+08:00");
const end = start + 86400000;

async function archiveRows(name) {
  const source = await readFile(path.join(logs, name), "utf8");
  return source.trim().split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line))
    .filter(row => Date.parse(row.startedAt) >= start && Date.parse(row.startedAt) < end);
}

function key(row) {
  assert.ok(row.sessionId && row.requestId, "缺少对话关联键");
  return JSON.stringify([row.sessionId, row.requestId]);
}

const [conversations, events] = await Promise.all([
  archiveRows("chat-conversations.jsonl"),
  archiveRows("chat-events.jsonl")
]);
const turns = new Map(conversations.map(row => [key(row), row]));
assert.equal(turns.size, 235, "历史报告应有 235 个唯一对话请求");
assert.equal(conversations.length, turns.size, "同批历史记录重复");
assert.ok(conversations.every(row => row.client?.userAgent === "node"), "未匹配课程测试批次");
const ratingEvents = events.filter(row => row.eventType === "rating");
const latest = new Map();
for (const event of ratingEvents) {
  const id = key(event);
  assert.ok(turns.has(id), "历史评分无法与对话配对");
  assert.ok(Number.isInteger(event.rating) && event.rating >= 1 && event.rating <= 10, "评分超出 1–10 范围");
  if (!latest.has(id) || latest.get(id).createdAt <= event.createdAt) latest.set(id, event);
}

const distribution = Array(10).fill(0);
const unmatched = Array(10).fill(0);
const topicCounts = new Map(RATING_TOPIC_LABELS.map(label => [label, Array(10).fill(0)]));
for (const [id, event] of latest) {
  const index = event.rating - 1;
  distribution[index]++;
  const labels = classifyRatingTopics(turns.get(id).userInput);
  if (!labels.length) unmatched[index]++;
  for (const label of labels) topicCounts.get(label)[index]++;
}
// Published aggregates in docs/recommendation-log-analysis.md identify this batch.
assert.deepEqual(distribution, [0, 0, 0, 0, 0, 23, 107, 90, 1, 0], "分布与原始历史报告不一致");
const snapshot = {
  id: "course-2026-07-13", label: "课程模拟测试", kind: "simulation",
  start: "2026-07-13", end: "2026-07-13", conversations: turns.size,
  provenance: "2026 年 7 月 13 日 20:23–21:02（北京时间）。235 次请求均来自 Node 客户端，提问与课程模拟题库一致。按会话与请求关联评分，分数分布与项目既有推荐日志分析核对。",
  distribution, topics: [...topicCounts].map(([label, counts]) => ({ label, counts })), unmatched
};
const directory = path.join(root, "src", "data");
await mkdir(directory, { recursive: true });
await writeFile(path.join(directory, "rating-history.json"), JSON.stringify(snapshot, null, 2) + "\n", "utf8");
console.log(`已重建课程模拟样本：${turns.size} 次请求、${latest.size} 条评分、${topicCounts.size} 个受控主题。`);
