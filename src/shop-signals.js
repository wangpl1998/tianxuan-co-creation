const PREFIX = "shop-signals-";
const dayMs = 86_400_000;

export function shanghaiDay(time) {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function recordShopSignal(storage, username, action, now = Date.now()) {
  if (!username || !["ask", "list", "shop"].includes(action)) return;
  return storage.addDayFlag(PREFIX + shanghaiDay(now), action + ":" + username);
}

export async function loadShopSignals(storage, days, now = Date.now()) {
  const rows = await storage.readDays(PREFIX + shanghaiDay(now - (days - 1) * dayMs), PREFIX + shanghaiDay(now));
  const result = [];
  for (const { name, doc } of rows) {
    const date = name.slice(PREFIX.length);
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("日期行为文档格式无效");
    const accounts = new Map();
    for (const key of Object.keys(doc)) {
      const split = key.indexOf(":");
      const username = key.slice(split + 1);
      const action = key.slice(0, split);
      if (split <= 0 || !username || !["ask", "list", "shop"].includes(action) || doc[key] !== true) {
        throw new Error("日期行为标志无效");
      }
      const actions = accounts.get(username) || [];
      actions.push(action);
      accounts.set(username, actions);
    }
    for (const [username, actions] of accounts) result.push({ date, username, actions });
  }
  return result;
}
