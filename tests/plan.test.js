import assert from "node:assert/strict";
import { test } from "node:test";
import {
  sweets, defaultPlan, extraId, readPlan, packOptions, suggestions, parseSelection, selectionItems, selectionLink,
  totalCents, includeItems, planQuestion, parsePlanQuestion
} from "../public/cx-plan.js";
import { planRecommendation } from "../src/plan-recommendation.js";

const catalog = [
  ["5034906", 34.50], ["5034909", 18.50], ["5034828", 41], ["5034829", 70], ["5034830", 88],
  [extraId, 8.50], ["5034910", 79], ["5034857", 97]
].map(([productId, price]) => ({ productId, price, name: "测试商品" + productId }));
const cheese = sweets[0];
const question = (plan, extra = false) => planQuestion(plan,
  suggestions(catalog, plan).find(row => row.key === (plan.scene === "share" ? plan.sweet : plan.gift)), extra);

test("按相同份量比较，5 人买 8 枚节省 2.50 元，苹果干加购后为 43 元", () => {
  const [best, puff] = suggestions(catalog, defaultPlan);
  assert.equal(best.cents, 3450);
  assert.equal(best.units, 8);
  assert.equal(best.comparison.units, best.units);
  assert.equal(best.comparison.cents - best.cents, 250);
  assert.equal(puff.cents, 8200);
  assert.equal(puff.balance, -3200);
  const withApple = [...best.items, { ...catalog.find(p => p.productId === extraId), qty: 1 }];
  assert.equal(totalCents(withApple), 4300);
  assert.equal(Math.round(totalCents(withApple) / 5), 860);
});

test("1 到 20 人逐一核对最小花费，9 人适合大小混搭，价格变化后重新求解", () => {
  for (const price of [12, 34.5, 38, 52.01]) {
    const changed = catalog.map((p, i) => i ? p : { ...p, price });
    for (let n = 1; n <= 20; n++) {
      const [best] = packOptions(changed, cheese, n);
      let min = Infinity;
      for (let big = 0; big <= 4; big++) for (let small = 0; small <= 6; small++) {
        if (big * 8 + small * 4 >= n) min = Math.min(min, big * Math.round(price * 100) + small * 1850);
      }
      assert.ok(best.units >= n);
      assert.equal(best.cents, min);
      assert.equal(totalCents(best.items), min);
    }
  }
  assert.deepEqual([4,5,9,12,13,20].map(n => packOptions(catalog, cheese, n)[0].cents), [1850,3450,5300,5300,6900,8750]);
  assert.equal(packOptions(catalog, cheese, 9)[0].items.length, 2);
  assert.deepEqual(packOptions(catalog, cheese, 0), []);
  assert.deepEqual(packOptions(catalog, cheese, 21), []);
});

test("不猜测已下架的包装，缺货或无效价格时不生成该款建议", () => {
  const smallOnly = catalog.slice(1);
  assert.equal(packOptions(smallOnly, cheese, 5)[0].cents, 3700);
  assert.equal(suggestions(smallOnly.slice(1), defaultPlan)[0].key, "puff");
  assert.deepEqual(suggestions([{ productId: "5034906", price: 0 }], defaultPlan), []);
  assert.deepEqual(suggestions([], { ...defaultPlan, scene: "gift" }), []);
  assert.deepEqual(readPlan({ people: 2.5, scene: "all", budget: -4, sweet: "fake", gift: "fake" }), defaultPlan);
});

test("清单按商品编号转移，用货架原价，合并旧版清单和重复项，重复点方案不翻倍", () => {
  const selected = parseSelection(["5034906","5034909","deleted"], catalog);
  assert.deepEqual([...selected], [["5034906",1],["5034909",1]]);
  assert.equal(includeItems(selected, packOptions(catalog, cheese, 9)[0].items), false);
  assert.equal(includeItems(selected, packOptions(catalog, cheese, 13)[0].items), true);
  const items = selectionItems(selected, catalog);
  assert.equal(totalCents(items), 8750);
  const params = new URL(selectionLink("box.html", items, 13), "https://example.test").searchParams;
  assert.equal(params.get("people"), "13");
  assert.deepEqual(parseSelection(params.get("items"), catalog), selected);
  assert.deepEqual(parseSelection(JSON.parse(JSON.stringify([...selected])), catalog), selected);
  assert.deepEqual([...parseSelection("5034906:0,5034909:1.5,unknown:4,5034828:2,5034828:19,5034830:-5", catalog)], [["5034828",20]]);
});

test("导购按完整试算方案计算，合计含苹果干，输入改写后仍走普通导购", () => {
  const mixed = { ...defaultPlan, people: 9, budget: 61.50 };
  const query = question(mixed, true);
  assert.deepEqual(parsePlanQuestion(query), { plan: mixed, extra: true });
  assert.equal(parsePlanQuestion(query + "只想看无糖的。"), null);
  assert.equal(planRecommendation("我想买榴莲泡芙", catalog), null);
  const result = planRecommendation(query, catalog);
  assert.equal(result.recommendations.length, 3);
  assert.equal(totalCents(result.recommendations), 6150);
  assert.match(result.text, /61.50 元/);
  assert.match(result.text, /人均约 6.83 元/);
  assert.deepEqual(planRecommendation(query, catalog.filter(p => p.productId !== extraId)).recommendations, []);
});

test("不推荐超支方案，清晰交代替代选择及没有合适选项的情况", () => {
  const change = planRecommendation(question({ ...defaultPlan, sweet: "puff" }), catalog);
  assert.match(change.text, /超出预算 32 元/);
  assert.equal(change.recommendations[0].productId, "5034906");
  assert.equal(planRecommendation(question({ ...defaultPlan, budget: 34.49 }), catalog).recommendations.length, 0);
  const gift = { ...defaultPlan, scene: "gift", gift: "5034910", budget: 80 };
  const reply = planRecommendation(question(gift), catalog);
  assert.equal(reply.recommendations[0].productId, gift.gift);
  assert.match(reply.text, /榴莲芝士酥/);
  assert.doesNotMatch(reply.text, /三只松鼠|人均/);
});
