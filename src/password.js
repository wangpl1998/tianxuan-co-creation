/**
 * 密码哈希工具 —— 仅使用 Web Crypto（PBKDF2-SHA256），
 * 同时兼容 Node.js 19+ 与 Cloudflare Workers。
 *
 * 存储格式：pbkdf2$<迭代次数>$<盐值hex>$<派生密钥hex>
 */

const DEFAULT_ITERATIONS = 120_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const ALGO = "PBKDF2";

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex) {
  const pairs = String(hex).match(/.{1,2}/g) || [];
  return new Uint8Array(pairs.map((pair) => parseInt(pair, 16)));
}

/** 常量时间比较两个十六进制字符串，避免计时侧信道。 */
function timingSafeEqualHex(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveBits(password, salt, iterations) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    ALGO,
    false,
    ["deriveBits"]
  );
  return crypto.subtle.deriveBits(
    { name: ALGO, salt, iterations, hash: "SHA-256" },
    key,
    KEY_BITS
  );
}

export async function hashPassword(password, { iterations = DEFAULT_ITERATIONS } = {}) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const bits = await deriveBits(String(password), salt, iterations);
  return `pbkdf2$${iterations}$${toHex(salt)}$${toHex(bits)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations <= 0) return false;
  let salt;
  try {
    salt = fromHex(parts[2]);
  } catch {
    return false;
  }
  const bits = await deriveBits(String(password), salt, iterations);
  return timingSafeEqualHex(toHex(bits), parts[3]);
}
