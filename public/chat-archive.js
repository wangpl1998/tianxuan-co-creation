// Shared by the owner page and Node. Remove IPs, user agents, account names,
// raw session/request IDs and model internals before an archive leaves the device.
export const IMPORT_BYTES = 8 * 1024 * 1024;
export const IMPORT_ROWS = 10000;
export const SOURCES = { live: "店铺新咨询", history: "历史导入", course: "课堂模拟", test: "程序测试" };

const FORMAT = "tx-chat-v1";
const hex = /^[a-f0-9]{64}$/;
const fields = { userInput: 4000, assistantText: 12000, reason: 1000, mode: 40, name: 240 };
function clean(value, max) {
  if (typeof value !== "string") return "";
  return value.slice(0, max + 256).replace(/\u0000/g, "").trim()
    .replace(/[\w.+-]{1,96}@[\w.-]{1,190}\.[a-zA-Z]{2,}/g, "[邮箱]")
    .replace(/(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)|\d{15,18}[xX]?/g, "[号码]")
    .replace(/(?:微信号?|微 ?信|vx|wechat)\s*[:：=]?\s*[a-zA-Z][\w-]{5,}/gi, "[联系方式]")
    .slice(0, max).replace(/[\ud800-\udfff]/gu, "�");
}

function iso(value) {
  if (typeof value !== "string") return null;
  const d = Date.parse(value);
  return Number.isFinite(d) ? new Date(d).toISOString() : null;
}

function score(n) {
  if (typeof n === "string" && /^(?:[1-9]|10)$/.test(n)) n = Number(n);
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error("评分应为 1 至 10 的整数");
  return n;
}

function sourceFor(row, startedAt) {
  if (row.client?.userAgent === "node") {
    const day = new Date(Date.parse(startedAt) + 28800000).toISOString().slice(0, 10);
    return day === "2026-07-13" ? "course" : "test";
  }
  return ["course", "test"].includes(row.source) ? row.source : "history";
}

export async function digest(text) {
  const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

// A compact record can be passed through here again at the server trust boundary.
// Only trusted server callbacks can create "live" records, never an upload.
export async function compactChat(input, { live = false } = {}) {
  let row = input;
  if (asObject(row) && typeof row.key === "string" && Object.hasOwn(row, "value")) {
    row = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
  }
  if (!asObject(row)) throw new Error("需要一条对话或反馈记录");
  const packed = row.format === FORMAT && !live;
  let id;
  if (packed) {
    if (typeof row.id !== "string" || !hex.test(row.id)) throw new Error("对话标识无效");
    id = row.id;
  } else {
    if (![row.requestId, row.sessionId].every(v => typeof v === "string" && v.trim() && v.length <= 256)
        || (row.user != null && typeof row.user !== "string")) throw new Error("缺少有效的会话或回答编号");
    // Same digest as ratingKey, including the account, even when session IDs are reused.
    id = await digest(JSON.stringify([(row.user || "").toLowerCase(), row.sessionId, row.requestId]));
  }
  const base = { format: FORMAT, id };
  if (row.eventType != null) {
    const eventType = row.eventType;
    const createdAt = iso(row.createdAt);
    if (!createdAt) throw new Error("反馈缺少有效的创建时间");
    if (!["rating", "low_score_reason", "product_detail_click"].includes(eventType)) throw new Error("未知的反馈类型");
    const out = { ...base, eventType, createdAt };
    if (eventType === "rating") out.rating = score(row.rating);
    if (eventType === "low_score_reason") {
      out.reason = clean(row.reason, fields.reason);
      if (!out.reason) throw new Error("缺少低分原因");
    }
    if (packed) {
      if (typeof row.eventHash !== "string" || !hex.test(row.eventHash)) throw new Error("反馈标识无效");
      out.eventHash = row.eventHash;
    } else {
      out.eventHash = await digest(JSON.stringify([id, eventType,
        row.eventId || [createdAt, row.productId || "", out.rating, out.reason]]));
    }
    return out;
  }

  const startedAt = iso(row.startedAt);
  const userInput = clean(row.userInput, fields.userInput);
  if (!startedAt || !userInput) throw new Error("缺少有效的提问时间或需求内容");
  const products = Array.isArray(row.recommendations) ? row.recommendations : [];
  const recommendations = products.slice(0, 30).map(p => clean(typeof p === "string" ? p : p?.name, fields.name)).filter(Boolean);
  const rating = row.feedback?.rating ?? row.rating;
  const sessionHash = packed
    ? (typeof row.sessionHash === "string" && hex.test(row.sessionHash) ? row.sessionHash : null)
    : await digest(JSON.stringify([(row.user || "").toLowerCase(), row.sessionId]));
  const out = {
    ...base, sessionHash, source: live ? (row.client?.userAgent === "node" ? "test" : "live") : sourceFor(row, startedAt),
    startedAt, mode: clean(row.mode, fields.mode),
    status: row.status === "error" ? "error" : "completed",
    userInput, assistantText: clean(row.assistantText, fields.assistantText),
    recommendations, recommendationCount: Number.isSafeInteger(row.recommendationCount)
      && row.recommendationCount >= 0 ? Math.min(row.recommendationCount, 1000) : products.length,
    rating: rating == null ? null : score(rating),
    ratingSubmittedAt: iso(row.feedback?.ratingSubmittedAt ?? row.ratingSubmittedAt),
    reason: clean(row.feedback?.lowScoreReason ?? row.reason, fields.reason),
    reasonAt: iso(row.feedback?.lowScoreReasonSubmittedAt ?? row.reasonAt)
  };
  if (live) out.user = clean(row.user, 40) || null;
  const clicks = row.interactionSummary?.productDetailClickCount ?? row.embeddedClicks;
  const events = Array.isArray(row.interactionEvents) ? row.interactionEvents : [];
  const clickIds = packed ? row.clickHashes : await Promise.all(events.slice(0, 500)
    .filter(e => e?.eventType === "product_detail_click" && typeof e.eventId === "string" && e.eventId)
    .map(e => digest(JSON.stringify([id, "product_detail_click", e.eventId]))));
  out.clickHashes = Array.isArray(clickIds) ? [...new Set(clickIds.slice(0, 500).filter(s => typeof s === "string" && hex.test(s)))] : [];
  out.embeddedClicks = Math.max(out.clickHashes.length, Number.isSafeInteger(clicks) && clicks >= 0 ? Math.min(100000, clicks) : 0);
  return out;
}

export function parseArchive(text) {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("文件为空");
  if (trimmed.startsWith("[")) {
    let rows;
    try { rows = JSON.parse(trimmed); } catch { throw new Error("JSON 数组格式不正确"); }
    if (!Array.isArray(rows)) throw new Error("需要 JSON 数组");
    return rows;
  }
  if (trimmed.startsWith("{")) {
    try { return [JSON.parse(trimmed)]; } catch { /* JSONL */ }
  }
  return trimmed.split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line.trim())]; }
    catch { throw new Error("第 " + (i + 1) + " 行的 JSON 格式不正确"); }
  });
}

export async function prepareArchive(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > IMPORT_ROWS) {
    throw new Error("每次请选择 1 至 " + IMPORT_ROWS + " 条对话或反馈记录");
  }
  const result = [];
  for (let i = 0; i < rows.length; i += 64) {
    const batch = await Promise.all(rows.slice(i, i + 64).map(async (row, index) => {
      try { return await compactChat(row); }
      catch (error) {
        const reason = error instanceof SyntaxError ? "JSON 格式不正确" : error.message;
        throw new Error("第 " + (i + index + 1) + " 条记录有误，" + reason + "。");
      }
    }));
    result.push(...batch);
  }
  return result;
}
