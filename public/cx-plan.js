// 用商品编号和已核实的包装份数计算。价格、商品名、图片始终来自当前货架。
export const sweets = [
  { key: "cheese", title: "榴莲芝士酥", unit: "枚", packs: [["5034906", 8], ["5034909", 4]] },
  { key: "puff", title: "榴莲果肉泡芙", unit: "枚", packs: [["5034828", 4]] },
  { key: "crepe", title: "可丽饼冰淇淋", unit: "支", packs: [["5034829", 8]] },
  { key: "pistachio", title: "开心果冰淇淋", unit: "支", packs: [["5034830", 10]] }
];
export const gifts = [
  { id: "5034906", title: "榴莲芝士酥", note: "8 枚装，附有礼袋" },
  { id: "5034910", title: "榴莲云朵曲奇", note: "单层装 280 克，附有礼袋" },
  { id: "5034857", title: "三只松鼠坚果礼盒", note: "1243 克装，适合多人分享" }
];
export const extraId = "5069059";
export const selectionKey = "tianxuan.shop.selected";
export const maxQuantity = 20;
export const defaultPlan = { scene: "share", people: 5, budget: 50, sweet: "cheese", gift: gifts[0].id };
const priceInCents = product => Math.round(Number(product.price) * 100);

export function readPlan(raw) {
  return {
    scene: raw?.scene === "gift" ? "gift" : "share",
    people: Number.isInteger(raw?.people) && raw.people >= 1 && raw.people <= 20 ? raw.people : defaultPlan.people,
    budget: Number.isFinite(raw?.budget) && raw.budget >= 1 && raw.budget <= 9999 ? Math.round(raw.budget * 100) / 100 : defaultPlan.budget,
    sweet: sweets.some(item => item.key === raw?.sweet) ? raw.sweet : defaultPlan.sweet,
    gift: gifts.some(item => item.id === raw?.gift) ? raw.gift : defaultPlan.gift
  };
}

// 每人至少一枚（支）。枚数不同的包装可以混搭，先比合计，再比余量和件数。
export function packOptions(products, sweet, people) {
  if (!Number.isInteger(people) || people < 1 || people > 20) return [];
  const packs = sweet.packs.flatMap(([id, size]) => {
    const product = products.find(p => p.productId === id);
    return product && priceInCents(product) > 0 ? [{ product, size }] : [];
  });
  const result = [];
  function visit(index, units, cents, items) {
    if (units >= people) {
      if (items.some(item => units - item.size >= people)) return;
      result.push({ items, units, cents, qty: items.reduce((sum, item) => sum + item.qty, 0) });
      return;
    }
    if (index >= packs.length) return;
    const { product, size } = packs[index];
    for (let qty = 0; qty <= Math.ceil((people - units) / size); qty++) {
      visit(index + 1, units + size * qty, cents + priceInCents(product) * qty,
        qty ? [...items, { ...product, qty, size }] : items);
    }
  }
  visit(0, 0, 0, []);
  return result.sort((a, b) => a.cents - b.cents || a.units - b.units || a.qty - b.qty);
}

export function suggestions(products, plan) {
  const options = plan.scene === "gift"
    ? gifts.flatMap(gift => {
        const item = products.find(p => p.productId === gift.id);
        return item && priceInCents(item) > 0
          ? [{ ...gift, key: gift.id, items: [{ ...item, qty: 1 }], cents: priceInCents(item) }] : [];
      })
    : sweets.flatMap(sweet => {
        const [best, ...others] = packOptions(products, sweet, plan.people);
        if (!best) return [];
        const comparison = others.find(other => other.units === best.units);
        return [{ ...sweet, ...best, comparison }];
      });
  return options.map(option => ({ ...option, balance: Math.round(plan.budget * 100) - option.cents }));
}

export function totalCents(items) {
  return items.reduce((sum, item) => sum + priceInCents(item) * item.qty, 0);
}

export function planQuestion(plan, choice, extra = false) {
  if (plan.scene === "gift") return "想给朋友带伴手礼，总预算" + plan.budget + "元，喜欢" + choice.title + "，还有什么礼盒可以选？";
  return "我们宿舍" + plan.people + "个人，总预算" + plan.budget + "元，想吃" + choice.title +
    "，每人至少一" + choice.unit + (extra ? "，另加一袋每日草木苹果干" : "") + "，请推荐够分且不超预算的甜品。";
}

// 仅识别完整的试算问题。用户改写其他偏好后，仍由原来的通用导购处理。
export function parsePlanQuestion(message) {
  const match = String(message).match(/^(?:我们宿舍(\d{1,2})个人|想给朋友带伴手礼)，总预算(\d{1,4}(?:\.\d{1,2})?)元，/);
  if (!match) return null;
  const share = Boolean(match[1]);
  const extra = share && message.includes("另加一袋每日草木苹果干");
  for (const choice of share ? sweets : gifts) {
    const plan = readPlan({ ...defaultPlan, scene: share ? "share" : "gift", budget: Number(match[2]),
      people: Number(match[1]), [share ? "sweet" : "gift"]: choice.key || choice.id });
    if (planQuestion(plan, choice, extra) === message) return { plan, extra };
  }
  return null;
}

// 同一份方案可反复查看和添加。保留顾客自己加过的商品及更高的数量，避免重复累加。
export function includeItems(selection, items) {
  let changed = false;
  for (const item of items) {
    if ((selection.get(item.productId) || 0) < item.qty) {
      selection.set(item.productId, item.qty);
      changed = true;
    }
  }
  return changed;
}

// 兼容原来只保存编号的清单和 box.html 的 id:qty 参数。链接里不接受价格、标题或外部地址。
export function parseSelection(value, products) {
  const byId = new Map(products.map(item => [item.productId, item]));
  const result = new Map();
  const pairs = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  for (const pair of pairs) {
    const [id, qty] = Array.isArray(pair) ? pair : String(pair).split(":");
    const count = Number(qty ?? 1);
    if (!byId.has(id) || !Number.isInteger(count) || count < 1) continue;
    result.set(id, Math.min(maxQuantity, (result.get(id) || 0) + count));
  }
  return result;
}
export function selectionItems(selection, products) {
  const byId = new Map(products.map(item => [item.productId, item]));
  return Array.from(selection, ([id, qty]) => byId.has(id) ? { ...byId.get(id), qty } : null).filter(Boolean);
}
export function selectionLink(path, items, people) {
  const params = new URLSearchParams({ items: items.map(item => item.productId + ":" + item.qty).join(",") });
  if (people) params.set("people", String(people));
  return path + "?" + params;
}
export function loadSelection(products) {
  try { return parseSelection(JSON.parse(sessionStorage.getItem(selectionKey)), products); }
  catch { return new Map(); }
}
export function saveSelection(selection) {
  try { sessionStorage.setItem(selectionKey, JSON.stringify([...selection])); return true; }
  catch { return false; }
}
