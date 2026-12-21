import { readFile } from "node:fs/promises";
import { compactChat, prepareArchive, SOURCES } from "../public/chat-archive.js";
import { shanghaiDay } from "./shop-signals.js";
import { readRatingRows } from "./rating-analysis.js";
import { validRating } from "./log-events.js";

function rowFor(doc) {
  const name = doc.eventType ? "chat-v1-event-" + doc.eventHash : "chat-v1-turn-" + doc.id;
  return { name, doc };
}

function indexRows(rows) {
  const turns = new Map();
  const events = [];
  for (const { name, doc } of rows) {
    if (doc?.format !== "tx-chat-v1" || rowFor(doc).name !== name) throw new Error("对话存储格式异常");
    if (doc.eventType) events.push(doc);
    else turns.set(doc.id, doc);
  }
  return { turns, events };
}

export function assembleTurns(rows) {
  const { turns, events } = indexRows(rows);
  const output = new Map();
  for (const doc of turns.values()) {
    output.set(doc.id, { ...doc, clickCount: doc.embeddedClicks, clickIds: new Set(doc.clickHashes) });
  }
  for (const e of events) {
    const entry = output.get(e.id);
    if (!entry) continue;
    if (e.eventType === "rating" && (!entry.ratingSubmittedAt || e.createdAt >= entry.ratingSubmittedAt)) {
      entry.rating = e.rating;
      entry.ratingSubmittedAt = e.createdAt;
    } else if (e.eventType === "low_score_reason" && (!entry.reasonAt || e.createdAt >= entry.reasonAt)) {
      entry.reason = e.reason;
      entry.reasonAt = e.createdAt;
    } else if (e.eventType === "product_detail_click" && !entry.clickIds.has(e.eventHash)) {
      entry.clickIds.add(e.eventHash);
      entry.clickCount++;
    }
  }
  return [...output.values()].sort((a,b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
}

const emptyCounts = () => Object.fromEntries(Object.keys(SOURCES).map(key => [key, 0]));
function planImport(stored, docs) {
  const { turns } = indexRows(stored);
  const found = new Set(stored.map(row => row.name));
  const pending = [];
  let duplicates = 0;
  let unmatched = 0;
  for (const doc of docs) {
    if (!doc.eventType && !turns.has(doc.id)) turns.set(doc.id, doc);
  }
  for (const doc of docs) {
    const row = rowFor(doc);
    if (found.has(row.name)) { duplicates++; continue; }
    // Historical imports may fill in historical feedback, never mutate live records.
    if (doc.eventType && (!turns.has(doc.id) || turns.get(doc.id).source === "live")) {
      unmatched++;
      continue;
    }
    pending.push(row);
    found.add(row.name);
  }
  return { pending, duplicates, unmatched };
}

function summarize(plan, accepted) {
  const added = new Set(accepted);
  const sources = emptyCounts();
  let chats = 0, ratings = 0, clicks = 0, reasons = 0;
  for (const { name, doc } of plan.pending) {
    if (!added.has(name)) continue;
    if (!doc.eventType) { chats++; sources[doc.source]++; }
    else if (doc.eventType === "rating") ratings++;
    else if (doc.eventType === "product_detail_click") clicks++;
    else reasons++;
  }
  return {
    chats, ratings, clicks, reasons, sources, added: added.size,
    duplicates: plan.duplicates + plan.pending.length - added.size, unmatched: plan.unmatched
  };
}

// Parse the two original local files only on the first owner read per process.
// Unreadable files trigger a retry, and malformed lines cannot hide valid turns.
async function legacyArchive(paths) {
  let skipped = 0;
  const docs = [];
  for (const file of paths) {
    let text;
    try { text = await readFile(file, "utf8"); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { docs.push(await compactChat(JSON.parse(line.trim()))); }
      catch { skipped++; }
    }
  }
  return { docs, skipped };
}

export function createChatRecords(storage, legacyPaths = []) {
  let migrated;
  async function migrate() {
    if (storage.kind !== "file" || !legacyPaths.length) return 0;
    if (!migrated) {
      migrated = (async () => {
        const { docs, skipped } = await legacyArchive(legacyPaths);
        if (!docs.length) return skipped;
        const plan = planImport(await storage.readChatRows(), docs);
        if (plan.pending.length) await storage.addChatRows(plan.pending);
        return skipped + plan.unmatched;
      })().catch(error => { migrated = null; throw error; });
    }
    return migrated;
  }

  return {
    // Separate rows make answer/feedback writes independent of arrival order.
    async save(input) {
      const doc = await compactChat(input, { live: true });
      await storage.addChatRows([rowFor(doc)]);
    },
    async importArchive(rows, { preview = true } = {}) {
      const docs = await prepareArchive(rows).catch(error => {
        error.name = "ChatImportError";
        throw error;
      });
      await migrate();
      const plan = planImport(await storage.readChatRows(), docs);
      const accepted = preview || !plan.pending.length
        ? plan.pending.map(row => row.name) : await storage.addChatRows(plan.pending);
      return { preview, ...summarize(plan, accepted) };
    },
    async list({ source = "auto", limit = 100, offset = 0 } = {}) {
      const skipped = await migrate();
      const [stored, ratingRows] = await Promise.all([storage.readChatRows(), readRatingRows(storage)]);
      const all = assembleTurns(stored);
      // Pre-migration live rating records have anonymous topic tags but no recoverable text.
      const matched = new Map(all.map(row => ["rating-v1-" + row.id, row]));
      let missingText = 0;
      for (const { name, doc } of ratingRows) {
        if (!doc?.completed || doc.test) continue;
        const turn = matched.get(name);
        if (!turn) { missingText++; continue; }
        // Prefer the rating accepted by the analytics recorder, even if writing a copy failed.
        if (turn.source === "live" && validRating(doc.rating) != null) turn.rating = validRating(doc.rating);
      }
      const counts = emptyCounts();
      for (const turn of all) counts[turn.source]++;
      if (source === "auto") source = ["live", "course", "history", "test"].find(key => counts[key]) || "live";
      const chosen = source === "all" ? all : all.filter(row => row.source === source);
      const sessions = new Map();
      for (const row of [...chosen].reverse()) {
        if (!row.sessionHash) continue;
        const key = row.source + ":" + row.sessionHash;
        if (!sessions.has(key)) sessions.set(key, sessions.size + 1);
        row.sessionNumber = sessions.get(key);
      }
      const today = shanghaiDay(Date.now());
      const ratings = chosen.map(row => row.rating).filter(value => value != null);
      const averageRating = ratings.length
        ? Number((ratings.reduce((sum, value) => sum + value, 0) / ratings.length).toFixed(2)) : null;
      const entries = chosen.slice(offset, offset + limit).map(row => ({
        user: row.user || null, source: row.source, sessionNumber: row.sessionNumber || null,
        startedAt: row.startedAt, mode: row.mode, status: row.status,
        userInput: row.userInput, assistantText: row.assistantText, recommendationCount: row.recommendationCount,
        recommendations: row.recommendations, rating: row.rating, reason: row.reason, clickCount: row.clickCount
      }));
      return {
        entries, source, counts, total: all.length, skipped, offset, limit, missingText,
        dataSource: storage.kind === "postgres" ? "店铺数据库" : "本机文件",
        stats: {
          conversationCount: chosen.length, todayCount: chosen.filter(t => shanghaiDay(Date.parse(t.startedAt)) === today).length,
          ratingCount: ratings.length, averageRating, clickCount: chosen.reduce((sum, t) => sum + t.clickCount, 0)
        }
      };
    }
  };
}
