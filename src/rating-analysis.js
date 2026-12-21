import { createHash } from "node:crypto";
import { validRating } from "./log-events.js";
import { classifyRatingTopics, RATING_TOPIC_LABELS } from "./rating-topics.js";
import { shanghaiDay } from "./shop-signals.js";

const prefix = "rating-v1-";
const tenScores = () => Array(10).fill(0);

// The random server-issued request ID, session and signed-in owner bind a score to one answer.
// Only an opaque key, calendar day, controlled labels, completion and score are persisted.
export function ratingKey({ user, sessionId, requestId }) {
  if (!requestId || !sessionId) return null;
  const parts = [String(user || "").toLowerCase(), String(sessionId), String(requestId)];
  return prefix + createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function ratingContext(message, now = Date.now()) {
  return { date: shanghaiDay(now), topics: classifyRatingTopics(message), completed: false };
}

export function createRatingRecorder(storage) {
  const pending = new Map();
  function track(key, write) {
    const saved = write.then(() => true, () => {
      console.warn("[评分] 统计记录暂未保存。");
      return false;
    });
    pending.set(key, saved);
    return saved;
  }
  return {
    // Register concurrently with the stream. Feedback can wait on this answer's write
    // without delaying the first token or keeping the SSE connection open.
    start(key, context) {
      const registered = track(key, storage.write(key, context));
      return async function finish(completed) {
        let saved = registered;
        if (completed) {
          saved = track(key, (async () => {
            await registered;
            // A failed acknowledgement can still mean the row (and an early score) exists.
            if (!await storage.patchExisting(key, { completed: true })) {
              await storage.write(key, { ...context, completed: true });
            }
          })());
        }
        await saved;
        pending.delete(key);
      };
    },
    async rate(key, rating) {
      const saving = pending.get(key);
      if (saving && !await saving) throw new Error("评分登记暂时不可用");
      return storage.patchExisting(key, { rating });
    }
  };
}

export async function readRatingRows(storage) {
  return storage.readDays(prefix + "0".repeat(64), prefix + "f".repeat(64));
}

export async function readLiveRatings(storage) {
  const rows = await readRatingRows(storage);
  const dataset = {
    id: "live", label: storage.kind === "postgres" ? "店铺新收集" : "本机新收集", kind: "live",
    provenance: "自评分分析功能启用后完成的选购助手对话，按北京时间的咨询日期统计。同次回答重复评分以最后一次接受的分值为准。",
    start: null, end: null, conversations: 0, distribution: tenScores(),
    topics: RATING_TOPIC_LABELS.map(label => ({ label, counts: tenScores() })), unmatched: tenScores()
  };
  const byLabel = new Map(dataset.topics.map(topic => [topic.label, topic.counts]));
  for (const { doc } of rows) {
    if (!doc || typeof doc.completed !== "boolean" || !Array.isArray(doc.topics) || !/^\d{4}-\d{2}-\d{2}$/.test(doc.date)) {
      throw new Error("评分统计数据格式无效");
    }
    if (!doc.completed || doc.test) continue;
    dataset.conversations++;
    if (!dataset.start || doc.date < dataset.start) dataset.start = doc.date;
    if (!dataset.end || doc.date > dataset.end) dataset.end = doc.date;
    if (doc.rating == null) continue;
    const score = validRating(doc.rating);
    if (score === null) throw new Error("已保存的评分无效");
    const bucket = score - 1;
    dataset.distribution[bucket]++;
    const tags = new Set(doc.topics.filter(label => byLabel.has(label)));
    if (!tags.size) dataset.unmatched[bucket]++;
    for (const tag of tags) byLabel.get(tag)[bucket]++;
  }
  return dataset;
}

// Older Node logs put feedback in a separate JSONL stream. Match the exact answer and
// owner, compare event times, and count each conversation once (including anonymous archives).
export function mergeLoggedRatings(conversations, events) {
  const byKey = new Map();
  const output = [];
  for (const source of conversations) {
    if (!source || typeof source !== "object" || Array.isArray(source)) continue;
    const key = ratingKey(source);
    const existing = key && byKey.get(key);
    if (existing) continue;
    const entry = { ...source, feedback: { ...source.feedback, rating: validRating(source.feedback?.rating) } };
    output.push(entry);
    if (key) byKey.set(key, entry);
  }
  for (const event of events) {
    if (event?.eventType !== "rating") continue;
    const entry = byKey.get(ratingKey(event));
    const score = validRating(event.rating);
    if (!entry || score === null) continue;
    const at = Date.parse(event.createdAt);
    const prev = Date.parse(entry.feedback.ratingSubmittedAt);
    if (Number.isFinite(prev) && (!Number.isFinite(at) || at < prev)) continue;
    entry.feedback.rating = score;
    entry.feedback.ratingSubmittedAt = event.createdAt;
  }
  return output;
}
