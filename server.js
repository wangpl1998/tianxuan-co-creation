import { createServer } from "node:http";
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createRecommendationStream,
  modelConfigFromEnv,
  sseHeaders
} from "./src/recommendation-core.js";
import { createRateLimiter } from "./src/rate-limiter.js";
import { normalizeClientLogEvent } from "./src/log-events.js";
import { hashPassword, verifyPassword } from "./src/password.js";
import { createCommunityStore, STYLE_META } from "./src/community-store.js";
import { buildAudienceReport, sevenSummary } from "./src/audience.js";
import { createRatingRecorder, ratingContext, ratingKey, readLiveRatings } from "./src/rating-analysis.js";
import { createChatRecords } from "./src/chat-records.js";
import { IMPORT_BYTES, SOURCES } from "./public/chat-archive.js";
import { createAppStorage } from "./src/app-storage.js";
import { loadShopSignals, recordShopSignal } from "./src/shop-signals.js";
import { generateGiftBoxCopy, analyzeWorkFeedback } from "./src/giftbox-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await loadLocalEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = path.join(__dirname, "public");
const QR_SOURCE_DIR = path.join(__dirname, "mini_qrcode_export");
const PRODUCTS_PATH = path.join(PUBLIC_DIR, "data", "products.json");
const LOG_DIR = path.join(__dirname, "logs");
const CHAT_LOG_PATH = path.join(LOG_DIR, "chat-conversations.jsonl");
const FEEDBACK_LOG_PATH = path.join(LOG_DIR, "chat-events.jsonl");
const DATA_DIR = path.join(__dirname, "data");
const SECRET_PATH = path.join(DATA_DIR, "auth-secret.txt");
// 用户与共创数据统一走存储层；线上配置 DATABASE_URL 后即写入 Postgres。
if (process.env.RENDER === "true" && !process.env.DATABASE_URL?.trim()) {
  throw new Error("Render 缺少 DATABASE_URL，无法使用店铺的持久数据库。");
}
const storage = createAppStorage({ dataDir: DATA_DIR });
const ratingRecorder = createRatingRecorder(storage);
const chatRecords = createChatRecords(storage, [CHAT_LOG_PATH, FEEDBACK_LOG_PATH]);
function readShopSignals(days, now) {
  return loadShopSignals(storage, days, now);
}
const products = JSON.parse(await readFile(PRODUCTS_PATH, "utf8"));
const purchaseChannels = JSON.parse(await readFile(path.join(PUBLIC_DIR, "data", "purchase-channels.json"), "utf8"));
function purchaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}
const shopCode = "/images/shop-mini-code.png";
const hasShopCode = await stat(path.join(PUBLIC_DIR, shopCode)).then((file) => file.isFile(), () => false);
const shop = {
  url: purchaseUrl(process.env.SHOP_URL) || purchaseUrl(purchaseChannels.shopUrl),
  shortLink: purchaseChannels.shopShortLink || "",
  qrCodePath: hasShopCode ? shopCode : ""
};
const productQrPaths = new Map();
for (const directory of ["mini_qrcode_export", "mini_qrcode_export_download"]) {
  try {
    for (const fileName of await readdir(path.join(PUBLIC_DIR, directory))) {
      const match = directory === "mini_qrcode_export_download"
        ? fileName.match(/^product-(\d+)\.jpg$/)
        : fileName.match(/^微信小程序码_(\d+)_/);
      if (match) productQrPaths.set(match[1], `/${directory}/${encodeURIComponent(fileName)}`);
    }
  } catch {
    // 本地开发时允许尚未配置二维码素材。
  }
}

// ---- 聚餐演示（同桌点单）----------------------------------------------------
// 课堂演示只精选 4 款商品，并给每款配一张写实图用于大屏摆盘。
const DEMO_PRODUCT_IDS = ["5034828", "5034829", "5034906", "5034836"];
const DEMO_IMAGES = {
  "5034828": "/images/puff.jpg",
  "5034829": "/images/crepe.jpg",
  "5034906": "/images/pastry.jpg",
  "5034836": "/images/wine.jpg"
};
const DEMO_EMOJI = {
  "5034828": "🍮",
  "5034829": "🍰",
  "5034906": "🥮",
  "5034836": "🍷"
};
// 商品在桌面上的落位（百分比），按点单顺序依次取用。
const TABLE_SEATS = [
  { x: 30, y: 38 },
  { x: 66, y: 33 },
  { x: 50, y: 66 },
  { x: 24, y: 64 },
  { x: 76, y: 60 },
  { x: 42, y: 20 }
];
const TABLE_ROOM_TTL = 6 * 60 * 60 * 1000;

const tableRooms = new Map();

function demoProducts() {
  return DEMO_PRODUCT_IDS.map((id) => products.find((item) => String(item.productId) === id))
    .filter(Boolean)
    .map((item) => {
      const key = String(item.productId);
      return {
        productId: key,
        name: item.name,
        brand: item.brand || "天选铺子",
        priceMin: item.priceMin,
        priceMax: item.priceMax,
        specLabel: (item.specs || []).map((spec) => spec.value).filter(Boolean).join(" / ") || "详见商品页",
        specs: item.specs || [],
        image: DEMO_IMAGES[key] || "",
        emoji: DEMO_EMOJI[key] || "🍽️",
        qrCodePath: item.qrCodePath || ""
      };
    });
}

function createRoomId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let id = "";
  do {
    id = "";
    for (let i = 0; i < 4; i += 1) {
      id += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  } while (tableRooms.has(id));
  return id;
}

function pruneRooms() {
  const now = Date.now();
  for (const [id, room] of tableRooms) {
    if (now - room.updatedAt > TABLE_ROOM_TTL) tableRooms.delete(id);
  }
}

function tableSummary(room) {
  return {
    roomId: room.roomId,
    createdAt: room.createdAt,
    items: room.items.map((item) => ({ ...item }))
  };
}

function lanHost() {
  const candidates = [];
  for (const name of Object.keys(os.networkInterfaces())) {
    for (const net of os.networkInterfaces()[name] || []) {
      if (net.family === "IPv4" && !net.internal) candidates.push(net.address);
    }
  }
  return (
    candidates.find((ip) => /^192\.168\./.test(ip)) ||
    candidates.find((ip) => /^10\./.test(ip)) ||
    candidates.find((ip) => /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) ||
    candidates[0] ||
    ""
  );
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".svg": "image/svg+xml"
};

async function loadLocalEnv(filePath) {
  let text = "";
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    return;
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (!key || process.env[key] !== undefined) continue;
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

async function readBody(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1024 * 1024) {
      throw new Error("Request body is too large.");
    }
  }
  return body ? JSON.parse(body) : {};
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function pipeWebStreamToNode(webStream, res) {
  const reader = webStream.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    res.write(value);
  }
  res.end();
}

function requestClientContext(req) {
  return { userAgent: req.headers["user-agent"] === "node" ? "node" : "browser" };
}

async function saveChatRecord(entry) {
  try {
    await chatRecords.save(entry);
  } catch {
    // A transient connection failure can occur after a successful commit.
    // Stable request and event keys make this retry safe.
    await chatRecords.save(entry);
  }
  // Keep the local JSONL export for existing course tooling. Render uses Postgres only.
  if (storage.kind !== "file") return;
  try {
    await mkdir(LOG_DIR, { recursive: true });
    const file = entry.eventType ? FEEDBACK_LOG_PATH : CHAT_LOG_PATH;
    await appendFile(file, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    console.warn("[对话] 已保存，未能写入本地日志副本。");
  }
}

// ---- 本地用户存储 ----------------------------------------------------------

let usersCache = null;
let authSecretCache = null;

async function loadUsers() {
  if (usersCache) return usersCache;
  const parsed = await storage.read("users");
  usersCache = Array.isArray(parsed?.users) ? parsed.users : [];
  return usersCache;
}

async function persistUsers() {
  const payload = { version: 1, updatedAt: new Date().toISOString(), users: usersCache || [] };
  await storage.write("users", payload);
}

function normalizeUsername(value) {
  return String(value || "").trim();
}

function usernameKey(value) {
  return normalizeUsername(value).toLowerCase();
}

function validateUsername(value) {
  const name = normalizeUsername(value);
  if (name.length < 2 || name.length > 20) return "账号长度需在 2-20 个字符之间。";
  if (!/^[\w\u4e00-\u9fa5]+$/.test(name)) return "账号只能包含中文、字母、数字或下划线。";
  return "";
}

function validatePassword(value) {
  const password = String(value || "");
  if (password.length < 6) return "密码至少 6 位。";
  if (password.length > 64) return "密码过长，请控制在 64 位以内。";
  return "";
}

function normalizeContact(value) {
  return String(value || "").trim().slice(0, 40);
}

/** 手机号与微信号都是选填，填了才校验格式，避免联系人列表混入明显无效数据。 */
function validateContact(phone, wechat) {
  if (phone && !/^1[3-9]\d{9}$/.test(phone)) return "手机号格式看起来不对，请检查后重试。";
  if (wechat && !/^[\w.@-]{2,30}$/.test(wechat)) return "微信号只能包含字母、数字、下划线、点或横线。";
  return "";
}

function publicUser(user) {
  return {
    username: user.username,
    phone: user.phone || "",
    wechat: user.wechat || "",
    createdAt: user.createdAt || null,
    lastLoginAt: user.lastLoginAt || null,
    loginCount: user.loginCount || 0
  };
}

async function findUserByUsername(username) {
  const list = await loadUsers();
  const key = usernameKey(username);
  return list.find((item) => usernameKey(item.username) === key) || null;
}

async function createUser({ username, password, phone = "", wechat = "" }) {
  const list = await loadUsers();
  const name = normalizeUsername(username);
  const now = new Date().toISOString();
  const user = {
    username: name,
    passwordHash: await hashPassword(password),
    phone: normalizeContact(phone),
    wechat: normalizeContact(wechat),
    createdAt: now,
    lastLoginAt: now,
    loginCount: 1
  };
  list.push(user);
  await persistUsers();
  return user;
}

async function recordUserLogin(user) {
  user.lastLoginAt = new Date().toISOString();
  user.loginCount = (user.loginCount || 0) + 1;
  await persistUsers();
  return user;
}

/** 会话签名密钥：优先取环境变量，否则在 data/ 下持久化生成一份。 */
async function resolveAuthSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  if (authSecretCache) return authSecretCache;
  try {
    const existing = (await readFile(SECRET_PATH, "utf8")).trim();
    if (existing) {
      authSecretCache = existing;
      return existing;
    }
  } catch {
    // 首次运行尚无密钥文件
  }
  const generated = crypto.randomBytes(32).toString("hex");
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(SECRET_PATH, `${generated}\n`, "utf8");
  authSecretCache = generated;
  return generated;
}

async function handleRecommendStream(req, res, user = null) {
  try {
    const { message, sessionId, history } = await readBody(req);
    if (!String(message || "").trim()) {
      sendJson(res, 400, { error: "请输入你的需求。" });
      return;
    }

    if (user) {
      recordShopSignal(storage, user, "ask").catch(() => console.warn("[分析] 选购咨询信号保存失败。"));
    }
    const logContext = {
      requestId: crypto.randomUUID(),
      sessionId: String(sessionId || "").trim().replace(/\s+/g, " ").slice(0, 80) || "unknown",
      user, client: requestClientContext(req)
    };
    const context = ratingContext(message);
    if (logContext.client.userAgent === "node") context.test = true;
    const finishRating = ratingRecorder.start(ratingKey(logContext), context);
    res.writeHead(200, sseHeaders());
    const stream = await createRecommendationStream({
      message,
      history: Array.isArray(history) ? history : [],
      products: GUIDE_PRODUCTS,
      config: modelConfigFromEnv(process.env),
      logContext,
      onLog(entry) {
        void finishRating(entry.status === "completed");
        return saveChatRecord(entry);
      }
    });
    await pipeWebStreamToNode(stream, res);
  } catch (error) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: error.message || "推荐服务暂时不可用。" });
      return;
    }
    res.end();
  }
}

function safeResolve(baseDir, requestPath) {
  const decoded = decodeURIComponent(requestPath);
  const normalized = path.normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(baseDir, normalized);
  if (!filePath.startsWith(baseDir)) return null;
  return filePath;
}

async function serveFile(req, res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[ext] || "application/octet-stream";
  let fileStat;
  try {
    fileStat = await stat(filePath);
    if (!fileStat.isFile()) throw new Error("Not a file");
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const headers = {
    "content-type": contentType,
    "content-length": fileStat.size,
    "cache-control": [".html", ".css", ".js", ".json"].includes(ext)
      ? "no-cache"
      : "public, max-age=3600"
  };
  let range;
  if (contentType.startsWith("video/")) {
    headers["accept-ranges"] = "bytes";
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, fileStat.size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), fileStat.size - 1) : fileStat.size - 1;
      if (start > end || start >= fileStat.size) {
        res.writeHead(416, { "content-range": `bytes */${fileStat.size}` });
        res.end();
        return;
      }
      range = { start, end };
      headers["content-range"] = `bytes ${start}-${end}/${fileStat.size}`;
      headers["content-length"] = end - start + 1;
    }
  }
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(filePath, range);
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

// ---- Auth (Node.js) --------------------------------------------------------

const COOKIE_NAME = "auth_token";
// 用户登录/注册默认开启：注册用户存放在 data/users.json。
const AUTH_ENABLED = true;
const ADMIN_COOKIE_NAME = "admin_token";

function parseCookieHeader(header) {
  const map = {};
  if (!header) return map;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = decodeURIComponent(part.slice(idx + 1).trim());
    if (name) map[name] = value;
  }
  return map;
}

function signTokenNode(payload, secret) {
  const data = JSON.stringify(payload);
  const sig = crypto.createHmac("sha256", secret).update(data).digest("hex");
  return Buffer.from(data).toString("base64") + "." + sig;
}

function verifyTokenNode(token, secret) {
  if (!token || !secret) return null;
  try {
    const dot = token.lastIndexOf(".");
    if (dot === -1) return null;
    const b64 = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const data = Buffer.from(b64, "base64").toString("utf8");
    const expected = crypto.createHmac("sha256", secret).update(data).digest("hex");
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const payload = JSON.parse(data);
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

const loginLimiter = createRateLimiter({ maxAttempts: 5, windowMs: 60_000 });
const registerLimiter = createRateLimiter({ maxAttempts: 8, windowMs: 60_000 });
const adminLoginLimiter = createRateLimiter({ maxAttempts: 5, windowMs: 60_000 });

function setCookieHeader(token, secure = true) {
  const maxAge = 7 * 24 * 60 * 60;
  const secureFlag = secure ? "; Secure" : "";
  return `${COOKIE_NAME}=${token}; HttpOnly${secureFlag}; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

/** 本地服务始终是 http（含局域网 IP 访问），只有经过 https 代理时才加 Secure。 */
function isSecureRequest(req) {
  const proto = req.headers["x-forwarded-proto"];
  if (proto) return String(proto).split(",")[0].trim() === "https";
  return false;
}

function envValue(lowerName, upperName) {
  return process.env[lowerName] || process.env[upperName] || "";
}

function adminConfigFromProcessEnv() {
  const username = envValue("admin_username", "ADMIN_USERNAME");
  const password = envValue("admin_password", "ADMIN_PASSWORD");
  const secret =
    envValue("admin_secret", "ADMIN_SECRET") ||
    process.env.AUTH_SECRET ||
    password;

  return {
    username,
    password,
    secret,
    configured: Boolean(username && password && secret)
  };
}

function setAdminCookieHeader(token) {
  const maxAge = 7 * 24 * 60 * 60;
  return `${ADMIN_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function signAdminTokenNode(username, secret) {
  return signTokenNode(
    { username, admin: true, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
    secret
  );
}

function getAdminPayload(req) {
  const config = adminConfigFromProcessEnv();
  if (!config.configured) return null;
  const cookies = parseCookieHeader(req.headers.cookie);
  const payload = verifyTokenNode(cookies[ADMIN_COOKIE_NAME], config.secret);
  return payload?.admin ? payload : null;
}

function adminGuard(req, res) {
  const config = adminConfigFromProcessEnv();
  if (!config.configured) {
    sendJson(res, 403, { error: "管理员账号未配置。" });
    return false;
  }
  if (!getAdminPayload(req)) {
    sendJson(res, 401, { error: "请先登录管理员账号。" });
    return false;
  }
  return true;
}

function clientIpOf(req) {
  return (
    req.headers["cf-connecting-ip"] ||
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "unknown"
  );
}

function rateLimited(req, res, limiter) {
  const limit = limiter.check(clientIpOf(req));
  if (limit.allowed) return false;
  res.writeHead(429, {
    "content-type": "application/json; charset=utf-8",
    "retry-after": String(limit.retryAfter)
  });
  res.end(JSON.stringify({ error: `尝试次数过多，请 ${limit.retryAfter} 秒后再试。` }));
  return true;
}

async function issueSession(req, res, username) {
  const token = signTokenNode(
    { username, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
    await resolveAuthSecret()
  );
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "set-cookie": setCookieHeader(token, isSecureRequest(req))
  });
  res.end(JSON.stringify({ ok: true, username }));
}

async function handleRegister(req, res) {
  if (rateLimited(req, res, registerLimiter)) return;

  const { username, password, phone, wechat } = await readBody(req).catch(() => ({}));
  const usernameError = validateUsername(username);
  if (usernameError) {
    sendJson(res, 400, { error: usernameError });
    return;
  }
  const passwordError = validatePassword(password);
  if (passwordError) {
    sendJson(res, 400, { error: passwordError });
    return;
  }
  const contactError = validateContact(normalizeContact(phone), normalizeContact(wechat));
  if (contactError) {
    sendJson(res, 400, { error: contactError });
    return;
  }
  if (await findUserByUsername(username)) {
    sendJson(res, 409, { error: "该账号已被注册，请直接登录。" });
    return;
  }

  const user = await createUser({ username, password, phone, wechat });
  await issueSession(req, res, user.username);
}

async function handleLogin(req, res) {
  if (rateLimited(req, res, loginLimiter)) return;

  const { username, password } = await readBody(req).catch(() => ({}));
  if (!username || !password) {
    sendJson(res, 400, { error: "请输入账号和密码。" });
    return;
  }

  const user = await findUserByUsername(username);
  if (user && (await verifyPassword(password, user.passwordHash))) {
    await recordUserLogin(user);
    await issueSession(req, res, user.username);
    return;
  }

  // 兼容 .env 中配置的固定账号（可选）
  if (
    process.env.AUTH_USERNAME &&
    username === process.env.AUTH_USERNAME &&
    password === process.env.AUTH_PASSWORD
  ) {
    await issueSession(req, res, username);
    return;
  }

  sendJson(res, 401, { error: "账号或密码错误。" });
}

function handleLogout(res) {
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "set-cookie": `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  });
  res.end(JSON.stringify({ ok: true }));
}

function handleAdminLogout(res) {
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "set-cookie": `${ADMIN_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  });
  res.end(JSON.stringify({ ok: true }));
}

async function handleCheck(req, res) {
  const payload = await getAuthPayload(req);
  sendJson(res, 200, {
    authenticated: !!payload,
    username: payload?.username || ""
  });
}

async function getAuthPayload(req) {
  if (!AUTH_ENABLED) return null;
  const cookies = parseCookieHeader(req.headers.cookie);
  return verifyTokenNode(cookies[COOKIE_NAME], await resolveAuthSecret());
}

async function authGuard(req, res) {
  if (!AUTH_ENABLED) return { ok: true, user: null };
  const payload = await getAuthPayload(req);
  if (!payload) {
    sendJson(res, 401, { error: "请先登录。" });
    return { ok: false, user: null };
  }
  return { ok: true, user: payload };
}

async function handleAdminLogin(req, res) {
  const config = adminConfigFromProcessEnv();
  if (!config.configured) {
    sendJson(res, 403, { error: "管理员账号未配置。" });
    return;
  }

  const clientIp =
    req.headers["cf-connecting-ip"] ||
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "unknown";

  const limit = adminLoginLimiter.check(clientIp);
  if (!limit.allowed) {
    res.writeHead(429, {
      "content-type": "application/json; charset=utf-8",
      "retry-after": String(limit.retryAfter)
    });
    res.end(JSON.stringify({ error: `尝试次数过多，请 ${limit.retryAfter} 秒后再试。` }));
    return;
  }

  const { username, password } = await readBody(req);
  if (String(username || "").trim() !== config.username || String(password || "") !== config.password) {
    sendJson(res, 401, { error: "管理员账号或密码错误。" });
    return;
  }

  const token = signAdminTokenNode(config.username, config.secret);
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "set-cookie": setAdminCookieHeader(token)
  });
  res.end(JSON.stringify({ ok: true }));
}

function handleAdminCheck(req, res) {
  const config = adminConfigFromProcessEnv();
  if (!config.configured) {
    sendJson(res, 403, { authenticated: false, error: "管理员账号未配置。" });
    return;
  }

  const payload = getAdminPayload(req);
  if (!payload) {
    sendJson(res, 401, { authenticated: false, error: "请先登录管理员账号。" });
    return;
  }
  sendJson(res, 200, { authenticated: true, username: payload.username || "" });
}

async function handleFeedback(req, res, user = null) {
  let event;
  try {
    const body = await readBody(req);
    event = normalizeClientLogEvent(body, {
      user,
      client: requestClientContext(req)
    });
  } catch (error) {
    return sendJson(res, 400, { error: error.message || "反馈格式无效。" });
  }
  try {
    if (event.eventType === "rating") {
      const accepted = await ratingRecorder.rate(ratingKey(event), event.rating);
      if (!accepted) return sendJson(res, 404, { error: "找不到可关联的本次回答，请刷新后重新提问。" });
      await saveChatRecord(event).catch(() => console.warn("[评分] 评分已保存，对话反馈副本写入失败。"));
      return sendJson(res, 200, { ok: true, stored: "rating" });
    }
    await saveChatRecord(event);
    return sendJson(res, 200, { ok: true, stored: "chat_event" });
  } catch {
    return sendJson(res, 503, { error: "反馈暂时未能保存，请稍后重试。" });
  }
}

async function handleAdminKv(req, res) {
  if (req.method === "GET") {
    sendJson(res, 503, {
      error: "本地开发服务没有 Cloudflare KV 绑定。部署到 Cloudflare Pages 后可管理 CHAT_LOGS。"
    });
    return;
  }

  if (req.method === "POST") {
    sendJson(res, 503, {
      error: "本地开发服务不会批量下载或删除 Cloudflare KV。请在 Cloudflare Pages 环境使用此页面。"
    });
    return;
  }

  res.writeHead(405);
  res.end("Method not allowed");
}

async function handleAdminUsers(res) {
  const users = (await loadUsers())
    .map(publicUser)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  sendJson(res, 200, { ok: true, users });
}

async function handleAdminLogs(url, res) {
  const source = url.searchParams.get("source") ?? "all";
  if (!["auto", "all", ...Object.keys(SOURCES)].includes(source)) {
    return sendJson(res, 400, { error: "请选择已有的对话来源。" });
  }
  const limit = Number(url.searchParams.get("limit") || 100);
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(offset) || offset < 0) {
    return sendJson(res, 400, { error: "分页参数无效。" });
  }
  const [report, users] = await Promise.all([
    chatRecords.list({ source, limit: Math.min(500, limit), offset }), loadUsers()
  ]);
  sendJson(res, 200, { ok: true, ...report, stats: { ...report.stats, userCount: users.length } });
}

async function handleChatImport(req, res) {
  if (req.headers["sec-fetch-site"] === "cross-site" ||
      (req.headers.origin && !["https://" + req.headers.host, "http://" + req.headers.host].includes(req.headers.origin))) {
    return sendJson(res, 403, { error: "请从当前店铺的数据后台发起导入。" });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
    return sendJson(res, 415, { error: "请选择 JSON 或 JSONL 日志文件。" });
  }
  const tooLarge = () => sendJson(res, 413, { error: "导入内容超过 8 MB，请分批上传。" });
  if (Number(req.headers["content-length"]) > IMPORT_BYTES) return tooLarge();
  let body;
  try {
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > IMPORT_BYTES) return tooLarge();
      chunks.push(chunk);
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8").trim());
  } catch {
    return sendJson(res, 400, { error: "未能解析上传的 JSON，请检查文件。" });
  }
  if (!["preview", "import"].includes(body?.action)) {
    return sendJson(res, 400, { error: "请先预览并确认导入。" });
  }
  try {
    const result = await chatRecords.importArchive(body.rows, { preview: body.action === "preview" });
    return sendJson(res, 200, { ok: true, ...result });
  } catch (error) {
    if (error.name === "ChatImportError") return sendJson(res, 400, { error: error.message });
    console.warn("[对话] 读取或保存导入记录失败", error.name);
    return sendJson(res, 503, { error: "暂时无法保存，请刷新核对后重试。重复上传会自动去重。" });
  }
}

// ---- 聚餐演示接口 ----------------------------------------------------------

function handleTableNet(req, res) {
  const host = lanHost();
  sendJson(res, 200, {
    ok: true,
    host,
    port: PORT,
    baseUrl: host ? `http://${host}:${PORT}` : ""
  });
}

function handleTableCreate(req, res) {
  pruneRooms();
  const room = {
    roomId: createRoomId(),
    createdAt: new Date().toISOString(),
    updatedAt: Date.now(),
    items: []
  };
  tableRooms.set(room.roomId, room);
  sendJson(res, 200, { ok: true, ...tableSummary(room) });
}

function handleTableGet(res, roomId) {
  pruneRooms();
  const room = tableRooms.get(roomId);
  if (!room) {
    sendJson(res, 404, { error: "房间不存在或已过期。" });
    return;
  }
  sendJson(res, 200, { ok: true, ...tableSummary(room) });
}

async function handleTableAddItem(req, res, roomId, user) {
  const room = tableRooms.get(roomId);
  if (!room) {
    sendJson(res, 404, { error: "房间不存在或已过期。" });
    return;
  }

  const { productId } = await readBody(req).catch(() => ({}));
  const product = demoProducts().find((item) => item.productId === String(productId));
  if (!product) {
    sendJson(res, 400, { error: "该商品不在本次演示清单内。" });
    return;
  }

  const seat = TABLE_SEATS[room.items.length % TABLE_SEATS.length];
  const item = {
    itemId: crypto.randomUUID(),
    productId: product.productId,
    name: product.name,
    brand: product.brand,
    priceMin: product.priceMin,
    priceMax: product.priceMax,
    specLabel: product.specLabel,
    specs: product.specs,
    image: product.image,
    emoji: product.emoji,
    qrCodePath: product.qrCodePath,
    pickedBy: user?.username || "同学",
    pickedAt: new Date().toISOString(),
    x: seat.x,
    y: seat.y
  };
  room.items.push(item);
  room.updatedAt = Date.now();
  sendJson(res, 200, { ok: true, item, ...tableSummary(room) });
}

function handleTableRemoveItem(res, roomId, itemId) {
  const room = tableRooms.get(roomId);
  if (!room) {
    sendJson(res, 404, { error: "房间不存在或已过期。" });
    return;
  }
  room.items = room.items.filter((item) => item.itemId !== itemId);
  room.updatedAt = Date.now();
  sendJson(res, 200, { ok: true, ...tableSummary(room) });
}

function handleTableReset(res, roomId) {
  const room = tableRooms.get(roomId);
  if (!room) {
    sendJson(res, 404, { error: "房间不存在或已过期。" });
    return;
  }
  room.items = [];
  room.updatedAt = Date.now();
  sendJson(res, 200, { ok: true, ...tableSummary(room) });
}

// ---- 天选共创社（顾客参与的主题礼盒设计平台）-------------------------------
// 礼盒商品取自店铺商品库，配送分组按商品类型和冷链标记维护。
const FROZEN_PRODUCT_IDS = new Set([
  "5034828",
  "5034829",
  "5034905",
  "5034830",
  "5034908",
  "5034912",
  "5121011",
  "5121012",
  "5121013",
  "5121014",
  "5121016",
  "5121017"
]);
// 商品表中这 5 款目前是 1000 元或 0.01 元的占位价，核实店铺售价前不参与礼盒试算。
const UNVERIFIED_PRICE_PRODUCT_IDS = new Set(["5034831", "5121018", "5034833", "5034832", "5069067"]);
const GIFT_IMAGES = {
  "5034828": "/images/puff.jpg",
  "5034829": "/images/crepe.jpg",
  "5034906": "/images/pastry.jpg",
  "5034926": "/images/moscato.jpg",
  "5034836": "/images/wine.jpg"
};
// 后台主图按「商品编号_名称」保存，同编号优先采用店铺原图。
try {
  const entries = await readdir(path.join(PUBLIC_DIR, "images", "products"), { withFileTypes: true });
  for (const entry of entries) {
    const match = /^(\d+)_.+\.(?:jpe?g|png|webp)$/i.exec(entry.name);
    if (entry.isFile() && match) {
      GIFT_IMAGES[match[1]] = `/images/products/${encodeURIComponent(entry.name)}`;
    }
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const GIFT_EMOJI = {
  "5034828": "🍮",
  "5034829": "🍰",
  "5034906": "🥮",
  "5034926": "🥂",
  "5034836": "🍷"
};
function giftTheme(item) {
  const id = String(item.productId);
  const category = String(item.category2 || "");
  const name = String(item.name || "");
  if (["5034828", "5034829", "5034905", "5034830", "5034906", "5034908", "5034909", "5034910", "5034911"].includes(id)) {
    return "dessert";
  }
  if (category === "酒水") return "wine";
  if (category === "休闲食品") return "snack";
  if (category.includes("生鲜") || category.includes("冻品")) return "fresh";
  if (/耳机|数码|电子/.test(category)) return "lifestyle";
  if (/冰淇淋|泡芙|芝士酥|千层|月饼|曲奇|甜品|蛋糕/.test(name)) return "dessert";
  return "other";
}

function giftFulfillment(item) {
  const id = String(item.productId);
  const category = String(item.category2 || "");
  const name = String(item.name || "");
  if (category === "酒水") return "wine";
  if (FROZEN_PRODUCT_IDS.has(id) || /冷链|冷冻|冰淇淋|冻肉|冻品/.test(name)) return "frozen";
  return "normal";
}

function giftEmoji(item) {
  const id = String(item.productId);
  if (GIFT_EMOJI[id]) return GIFT_EMOJI[id];
  const category = String(item.category2 || "");
  const name = String(item.name || "");
  if (category === "酒水") return "🍷";
  if (category === "水果&生鲜&水产&冻品") return "🥩";
  if (category === "粮油食杂") return "🍜";
  if (category === "时尚饰品") return "💎";
  if (category === "耳机") return "🎧";
  if (/坚果|瓜子/.test(name)) return "🥜";
  if (/茶|咖啡/.test(name)) return "🍵";
  if (/粽|礼篮|礼盒/.test(name)) return "🎁";
  if (/冰淇淋|泡芙|芝士酥|千层|月饼|曲奇|甜品|蛋糕/.test(name)) return "🍰";
  return "🍪";
}

const GIFT_PRODUCTS = products
  .filter((item) => !UNVERIFIED_PRICE_PRODUCT_IDS.has(String(item.productId)))
  .map((item) => {
    const specs = Array.isArray(item.specs) ? item.specs : [];
    const spec = specs.find((row) => typeof row.price === "number") || specs[0] || {};
    const productId = String(item.productId);
    return {
      productId,
      name: item.name,
      brand: item.brand || "天选铺子",
      price: typeof spec.price === "number" ? spec.price : Number(item.priceMin) || 0,
      specLabel: spec.value || "详见商品页",
      category: item.category2 || "其他商品",
      image: GIFT_IMAGES[productId] || "",
      emoji: giftEmoji(item),
      theme: giftTheme(item),
      fulfillment: giftFulfillment(item),
      purchaseUrl: purchaseUrl(purchaseChannels.productUrls?.[productId]) || purchaseUrl(item.purchaseUrl),
      qrCodePath: productQrPaths.get(productId) || ""
    };
  });

// 导购保留检索字段和多规格报价，加入清单和试算统一使用在售货架的默认规格。
const GUIDE_PRODUCTS = products.flatMap(item => {
  const current = resolveGiftProduct(item.productId);
  if (!current) return [];
  return [{
    ...item, productId: current.productId, price: current.price, specLabel: current.specLabel,
    qrCodePath: current.qrCodePath, hasQrCode: Boolean(current.qrCodePath)
  }];
});

function giftProductList() {
  return GIFT_PRODUCTS;
}

function resolveGiftProduct(productId) {
  return GIFT_PRODUCTS.find((item) => item.productId === String(productId)) || null;
}

const communityStore = createCommunityStore({
  storage,
  resolveProduct: resolveGiftProduct,
  nickname: (user) => user
});

/** 把草稿/生成请求里的 [{productId,qty}] 解析为带价格与规格的完整清单。 */
function draftItemsWithPrice(rawItems, maxQty = 20) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  const merged = new Map();
  for (const entry of list) {
    const id = String(entry?.productId || "");
    if (!id) continue;
    const qty = Math.max(1, Math.min(maxQty, Number(entry?.qty) || 1));
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  const out = [];
  for (const [id, qty] of merged) {
    const product = resolveGiftProduct(id);
    if (!product) continue;
    out.push({ ...product, qty: Math.min(maxQty, qty) });
  }
  return out;
}

async function optionalUser(req) {
  const payload = await getAuthPayload(req);
  return payload?.username || null;
}

async function handleCommunityActivity(res) {
  const activity = await communityStore.getActivity();
  sendJson(res, 200, { ok: true, activity, styles: Object.values(STYLE_META) });
}

function handleGiftProducts(res) {
  sendJson(res, 200, { ok: true, shop, products: giftProductList() });
}

async function handleCommunityWorks(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const sort = url.searchParams.get("sort") || "latest";
  const works = await communityStore.listWorks({ sort });
  sendJson(res, 200, { ok: true, works, styles: Object.values(STYLE_META) });
}

async function handleCommunitySelections(res) {
  const selections = await communityStore.listSelections();
  sendJson(res, 200, { ok: true, selections });
}

async function handleCommunityWork(req, res, workId, viewer) {
  res.setHeader("cache-control", "private, no-store");
  const url = new URL(req.url || "/", "http://localhost");
  const version = url.searchParams.get("version") || undefined;
  const data = await communityStore.getWork(workId, version, viewer);
  if (!data) {
    sendJson(res, 404, { error: "作品不存在。" });
    return;
  }
  sendJson(res, 200, { ok: true, ...data, styles: Object.values(STYLE_META) });
}

async function handleCommunityCreateWork(req, res, user) {
  const body = await readBody(req).catch(() => ({}));
  const result = await communityStore.createWork({ user, payload: body });
  if (!result.ok) {
    sendJson(res, 400, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleCommunityCreateVersion(req, res, workId, user) {
  const body = await readBody(req).catch(() => ({}));
  const result = await communityStore.createVersion({ workId, user, payload: body });
  if (!result.ok) {
    sendJson(res, 400, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleCommunitySupport(req, res, workId, user) {
  const { version } = await readBody(req).catch(() => ({}));
  const result = await communityStore.toggleSupport({ workId, version, user });
  if (!result.ok) {
    sendJson(res, 404, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleCommunityIntent(req, res, workId, user) {
  const { version } = await readBody(req).catch(() => ({}));
  const result = await communityStore.addIntent({ workId, version, user });
  if (!result.ok) {
    sendJson(res, 404, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleCommunityComment(req, res, workId, user) {
  const { version, text } = await readBody(req).catch(() => ({}));
  const result = await communityStore.addComment({ workId, version, user, text });
  if (!result.ok) {
    sendJson(res, 400, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleCommunityFork(req, res, workId, user) {
  const { version } = await readBody(req).catch(() => ({}));
  const result = await communityStore.forkToDraft({ workId, version, user });
  if (!result.ok) {
    sendJson(res, 404, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleCommunityMine(res, user) {
  const data = await communityStore.listMyWorks(user);
  sendJson(res, 200, { ok: true, ...data });
}

async function handleCommunityGetDraft(res, user) {
  res.setHeader("cache-control", "private, no-store");
  const draft = await communityStore.getDraft(user);
  sendJson(res, 200, { ok: true, draft });
}

async function handleCommunitySaveDraft(req, res, user) {
  const body = await readBody(req).catch(() => ({}));
  const result = await communityStore.saveDraft({ user, draft: body });
  sendJson(res, 200, result);
}

async function handleCommunityAiCopy(req, res) {
  const body = await readBody(req).catch(() => ({}));
  const items = draftItemsWithPrice(body?.items);
  if (!items.length) {
    sendJson(res, 400, { error: "请先往礼盒里加入至少一件商品。" });
    return;
  }
  const styleLabel = (STYLE_META[body?.style] || STYLE_META.cream).label;
  const result = await generateGiftBoxCopy({
    config: modelConfigFromEnv(process.env),
    items,
    scene: body?.scene || "",
    styleLabel,
    note: body?.note || ""
  });
  sendJson(res, 200, { ok: true, ...result });
}

// ---- 店主工作台接口 --------------------------------------------------------

async function handleOwnerWorks(res) {
  const works = await communityStore.listAllWorks();
  sendJson(res, 200, { ok: true, works });
}

async function handleOwnerFeedback(res, workId) {
  const data = await communityStore.getFeedbackData(workId);
  if (!data) {
    sendJson(res, 404, { error: "作品不存在。" });
    return;
  }
  const feedback = await analyzeWorkFeedback({
    config: modelConfigFromEnv(process.env),
    version: data.version,
    comments: data.comments
  });
  sendJson(res, 200, { ok: true, ...data, feedback });
}

async function handleOwnerDecision(req, res, workId) {
  const { decision } = await readBody(req).catch(() => ({}));
  const result = await communityStore.setDecision({ workId, decision });
  if (!result.ok) {
    sendJson(res, 400, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleOwnerReply(req, res, workId) {
  if (req.headers["sec-fetch-site"] === "cross-site" ||
    (req.headers.origin && !["https://" + req.headers.host, "http://" + req.headers.host].includes(req.headers.origin))) {
    return sendJson(res, 403, { error: "请在店主工作台回复。" });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
    return sendJson(res, 415, { error: "回复格式不正确。" });
  }
  const body = await readBody(req).catch(() => null);
  try {
    const result = await communityStore.replyToComment({
      workId, commentId: body?.commentId, version: body?.version, text: body?.text
    });
    return sendJson(res, result.ok ? 200 : 400, result);
  } catch {
    return sendJson(res, 503, { error: "回复暂未保存，请刷新后重试。" });
  }
}

async function handleOwnerSelect(req, res, workId) {
  const body = await readBody(req).catch(() => ({}));
  const result = await communityStore.publishSelection({
    workId,
    shopLink: body?.shopLink,
    title: body?.title,
    intro: body?.intro
  });
  if (!result.ok) {
    sendJson(res, 400, { error: result.error });
    return;
  }
  sendJson(res, 200, result);
}

async function handleOwnerSetActivity(req, res) {
  const body = await readBody(req).catch(() => ({}));
  const activity = await communityStore.setActivity(body);
  sendJson(res, 200, { ok: true, activity });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);

  // Auth endpoints
  if (req.method === "GET" && url.pathname === "/api/check") {
    await handleCheck(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/admin/login") {
    await handleAdminLogin(req, res);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/admin/check") {
    await handleAdminCheck(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/register") {
    await handleRegister(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/login") {
    await handleLogin(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/logout") {
    handleLogout(res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/admin/logout") {
    handleAdminLogout(res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/recommend/stream") {
    const auth = await authGuard(req, res);
    if (!auth.ok) return;
    await handleRecommendStream(req, res, auth.user?.username || null);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/feedback") {
    const auth = await authGuard(req, res);
    if (!auth.ok) return;
    await handleFeedback(req, res, auth.user?.username || null);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/shop/signal") {
    const account = await getAuthPayload(req);
    if (!account?.username) return sendJson(res, 200, { recorded: false });
    const body = await readBody(req).catch(() => null);
    if (!["list", "shop"].includes(body?.action)) return sendJson(res, 400, { error: "未知的选购行为。" });
    try {
      await recordShopSignal(storage, account.username, body.action);
      return sendJson(res, 200, { recorded: true });
    } catch {
      return sendJson(res, 503, { error: "选购行为暂未记录。" });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/admin/audience") {
    res.setHeader("cache-control", "private, no-store");
    if (!adminGuard(req, res)) return;
    const window = url.searchParams.get("days") ?? "30";
    if (!["7", "30", "90"].includes(window)) {
      return sendJson(res, 400, { ok: false, error: "统计周期可以选择 7、30 或 90 天。" });
    }
    const days = Number(window);
    const now = Date.now();
    try {
      const [accounts, community, shopDays] = await Promise.all([
        storage.read("users", { strict: true }), storage.read("community", { strict: true }), readShopSignals(days, now)
      ]);
      if (accounts !== null && !Array.isArray(accounts?.users)) throw new Error("用户文档格式无效");
      const users = accounts?.users || [];
      const report = buildAudienceReport({ users, community, shopDays, days, now });
      const dataSource = storage.kind === "postgres" ? "店铺数据库" : "本机文件数据";
      if (url.searchParams.get("summary") === "seven") {
        return sendJson(res, 200, { ok: true, dataSource, ...sevenSummary(report, community) });
      }
      return sendJson(res, 200, { ok: true, dataSource, ...report });
    } catch (error) {
      console.error("[audience] 读取用户分析失败", error.name);
      return sendJson(res, 503, { ok: false, error: "暂时无法读取用户分析数据，请稍后刷新。" });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/admin/ratings") {
    res.setHeader("cache-control", "private, no-store");
    if (!adminGuard(req, res)) return;
    const source = url.searchParams.get("source") ?? "history";
    if (!["history", "live"].includes(source)) return sendJson(res, 400, { error: "未知的评分来源。" });
    try {
      const dataset = source === "history"
        ? JSON.parse(await readFile(path.join(__dirname, "src", "data", "rating-history.json"), "utf8"))
        : await readLiveRatings(storage);
      return sendJson(res, 200, { ok: true, dataset });
    } catch {
      return sendJson(res, 503, { error: "暂时无法加载评分数据，请稍后重试。" });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/admin/users") {
    if (!adminGuard(req, res)) return;
    await handleAdminUsers(res);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/admin/logs") {
    res.setHeader("cache-control", "private, no-store");
    if (!adminGuard(req, res)) return;
    try { await handleAdminLogs(url, res); }
    catch { sendJson(res, 503, { error: "读取对话或评价数据失败。" }); }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/admin/logs/import") {
    res.setHeader("cache-control", "private, no-store");
    if (!adminGuard(req, res)) return;
    await handleChatImport(req, res);
    return;
  }

  if (url.pathname === "/api/admin/kv") {
    if (!adminGuard(req, res)) return;
    await handleAdminKv(req, res);
    return;
  }

  // 聚餐演示接口
  if (req.method === "GET" && url.pathname === "/api/table/net") {
    handleTableNet(req, res);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/table/products") {
    sendJson(res, 200, { ok: true, products: demoProducts() });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/table/room") {
    handleTableCreate(req, res);
    return;
  }

  const tableMatch = url.pathname.match(/^\/api\/table\/room\/([A-Za-z0-9]+)(\/items\/([\w-]+)|\/items|\/reset)?$/);
  if (tableMatch) {
    const roomId = tableMatch[1].toUpperCase();
    const suffix = tableMatch[2] || "";
    const itemId = tableMatch[3] || "";

    if (suffix === "" && req.method === "GET") {
      handleTableGet(res, roomId);
      return;
    }
    if (suffix === "/items" && req.method === "POST") {
      const auth = await authGuard(req, res);
      if (!auth.ok) return;
      await handleTableAddItem(req, res, roomId, auth.user);
      return;
    }
    if (suffix && itemId && req.method === "DELETE") {
      handleTableRemoveItem(res, roomId, itemId);
      return;
    }
    if (suffix === "/reset" && req.method === "POST") {
      handleTableReset(res, roomId);
      return;
    }
    res.writeHead(405);
    res.end("Method not allowed");
    return;
  }

  // ---- 天选共创社：公开接口 -------------------------------------------------
  if (url.pathname === "/api/community/activity") {
    if (req.method === "GET") {
      await handleCommunityActivity(res);
      return;
    }
    if (req.method === "POST") {
      if (!adminGuard(req, res)) return;
      await handleOwnerSetActivity(req, res);
      return;
    }
  }
  if (req.method === "GET" && url.pathname === "/api/community/products") {
    handleGiftProducts(res);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/community/works") {
    await handleCommunityWorks(req, res);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/community/selections") {
    await handleCommunitySelections(res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/community/works") {
    const auth = await authGuard(req, res);
    if (!auth.ok) return;
    await handleCommunityCreateWork(req, res, auth.user.username);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/community/mine") {
    const auth = await authGuard(req, res);
    if (!auth.ok) return;
    await handleCommunityMine(res, auth.user.username);
    return;
  }
  if (url.pathname === "/api/community/draft") {
    const auth = await authGuard(req, res);
    if (!auth.ok) return;
    if (req.method === "GET") {
      await handleCommunityGetDraft(res, auth.user.username);
      return;
    }
    if (req.method === "POST") {
      await handleCommunitySaveDraft(req, res, auth.user.username);
      return;
    }
  }
  if (req.method === "POST" && url.pathname === "/api/community/ai/copy") {
    const auth = await authGuard(req, res);
    if (!auth.ok) return;
    await handleCommunityAiCopy(req, res);
    return;
  }

  const workMatch = url.pathname.match(
    /^\/api\/community\/work\/([\w-]+)(?:\/(version|support|intent|comment|fork))?$/
  );
  if (workMatch) {
    const workId = workMatch[1];
    const action = workMatch[2] || "";
    if (!action && req.method === "GET") {
      await handleCommunityWork(req, res, workId, await optionalUser(req));
      return;
    }
    if (action && req.method === "POST") {
      const auth = await authGuard(req, res);
      if (!auth.ok) return;
      const username = auth.user.username;
      if (action === "version") return void (await handleCommunityCreateVersion(req, res, workId, username));
      if (action === "support") return void (await handleCommunitySupport(req, res, workId, username));
      if (action === "intent") return void (await handleCommunityIntent(req, res, workId, username));
      if (action === "comment") return void (await handleCommunityComment(req, res, workId, username));
      if (action === "fork") return void (await handleCommunityFork(req, res, workId, username));
    }
    res.writeHead(405);
    res.end("Method not allowed");
    return;
  }

  // ---- 天选共创社：店主工作台接口 -------------------------------------------
  if (req.method === "GET" && url.pathname === "/api/community/owner/works") {
    if (!adminGuard(req, res)) return;
    await handleOwnerWorks(res);
    return;
  }
  const ownerMatch = url.pathname.match(
    /^\/api\/community\/owner\/work\/([\w-]+)\/(feedback|decision|select|reply)$/
  );
  if (ownerMatch) {
    if (!adminGuard(req, res)) return;
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end("Method not allowed");
      return;
    }
    const workId = ownerMatch[1];
    const action = ownerMatch[2];
    if (action === "feedback") return void (await handleOwnerFeedback(res, workId));
    if (action === "reply") return void (await handleOwnerReply(req, res, workId));
    if (action === "decision") return void (await handleOwnerDecision(req, res, workId));
    if (action === "select") return void (await handleOwnerSelect(req, res, workId));
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405);
    res.end("Method not allowed");
    return;
  }

  if (url.pathname.startsWith("/mini_qrcode_export/")) {
    const relative = url.pathname.replace("/mini_qrcode_export/", "");
    const localPublicFile = safeResolve(path.join(PUBLIC_DIR, "mini_qrcode_export"), relative);
    const sourceFile = safeResolve(QR_SOURCE_DIR, relative);
    await serveFile(req, res, localPublicFile || sourceFile);
    return;
  }

  const requestPath = url.pathname === "/" ? "community.html" : url.pathname.slice(1);
  const filePath = safeResolve(PUBLIC_DIR, requestPath);
  if (!filePath) {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }
  await serveFile(req, res, filePath);
});

// 监听所有网卡，手机才能通过局域网 IP 扫码访问；可用 HOST 覆盖。
const LISTEN_HOST = process.env.HOST || "0.0.0.0";

server.listen(PORT, LISTEN_HOST, () => {
  const host = lanHost();
  console.log(`Shop agent is running at http://localhost:${PORT}`);
  if (host) console.log(`Table demo (big screen): http://${host}:${PORT}/table.html`);
});
