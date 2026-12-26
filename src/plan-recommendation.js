import { extraId, parsePlanQuestion, suggestions, totalCents } from "../public/cx-plan.js";

function yuan(cents) {
  return (cents / 100).toFixed(2).replace(/\.00$/, "") + " 元";
}

// 使用与网页相同的包装算法和当前货架价。用户输入中不读取单价、件数或跳转地址。
export function planRecommendation(message, products) {
  const parsed = parsePlanQuestion(message);
  if (!parsed) return null;
  const { plan, extra } = parsed;
  const share = plan.scene === "share";
  const addOn = extra && products.find(p => p.productId === extraId && p.price > 0);
  if (extra && !addOn) {
    return { recommendations: [], text: "苹果干暂时不在货架上，请回到合购试算取消加购，再核对总价。" };
  }
  const choices = suggestions(products, plan).map(option => {
    const items = addOn ? [...option.items, { ...addOn, qty: 1 }] : option.items;
    const cents = totalCents(items);
    return { ...option, items, cents, balance: Math.round(plan.budget * 100) - cents };
  });
  const requested = choices.find(option => option.key === (share ? plan.sweet : plan.gift));
  const options = choices.filter(item => item.balance >= 0).sort((a,b) => a.cents - b.cents);
  const best = requested?.balance >= 0 ? requested : options[0];
  const parts = [];
  const note = extra ? "和一袋苹果干" : "";
  if (!requested) parts.push("这款商品暂时没有可核对的包装。");
  else if (requested.balance < 0) {
    parts.push(requested.title + note + "需要 " + yuan(requested.cents) + "，超出预算 " + yuan(-requested.balance) + "。");
  }
  if (!best) {
    parts.push(share ? "目前可试算的几款甜品里，没有同时够分又在预算内的搭配。" : "目前可试算的伴手礼都超出预算。");
    parts.push("可以回到首页调整预算，或到货架挑选其他商品。");
    return { recommendations: [], text: parts.join("\n\n") };
  }
  const packs = share ? best.items.filter(item => item.size)
    .map(item => item.size + best.unit + "装 × " + item.qty).join("、") : best.note;
  const split = share ? "共 " + best.units + " " + best.unit + "，" + plan.people + " 人分，人均约 " +
    yuan(Math.round(best.cents / plan.people)) + "。" : "";
  parts.push("**" + best.title + "**（" + packs + "）" + note + "合计 **" + yuan(best.cents) + "**。" + split +
    "预算剩余 " + yuan(best.balance) + "，未含运费。");
  const difference = best.comparison ? best.comparison.cents - totalCents(best.items.filter(item => item.size)) : 0;
  if (difference > 0) {
    parts.push("同样买 " + best.units + " " + best.unit + "，比另一种包装组合节省 " + yuan(difference) + "。");
  }
  const alternatives = options.filter(item => item !== best);
  if (alternatives.length) {
    parts.push("想换口味，也可以单独选" + alternatives.map(item => item.title + "（" + yuan(item.cents) + "）").join("、") +
      (extra ? "，各方案都已计入一袋苹果干" : "") + "。");
  }
  const recommendations = best.items.map(item => ({
    ...item, suggestedQty: item.qty, angle: share ? "合购试算" : "伴手礼试算", scanPrompt: "扫码查看",
    reason: "选 " + item.qty + " 件，小计 " + yuan(totalCents([item])) + (best.items.length > 1 ? "。与其余推荐商品一起加入。" : "。")
  }));
  return { recommendations, text: parts.join("\n\n") };
}
