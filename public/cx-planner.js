import { escapeHtml, money, toast } from "./cx-common.js";
import { readPlan, suggestions, extraId, totalCents, planQuestion, sweets } from "./cx-plan.js";

const sessionKey = "tianxuan.plan.current";
const savedKey = "tianxuan.plan.saved";
const find = id => document.getElementById(id);
const yuan = cents => money(cents / 100);
function stored(key, type) {
  try { return JSON.parse(window[type].getItem(key)); } catch { return null; }
}

function packLine(option, unit) {
  return option.items.map(item => item.size + unit + "装 × " + item.qty).join(" ＋ ");
}

export function initPlanner(products, onApply, onChange) {
  const root = find("planner");
  const remember = find("planRemember");
  const people = find("planPeople");
  const budget = find("planBudget");
  const extras = find("planExtra");
  const apple = find("planApple");
  const extra = products.find(p => p.productId === extraId && p.price > 0);
  const add = find("planAdd");
  const ask = find("planAsk");
  const prior = stored(savedKey, "localStorage");
  const current = stored(sessionKey, "sessionStorage");
  const plan = readPlan(current || prior);
  let applied = Boolean(current?.applied || prior);
  remember.checked = !!prior;
  people.value = plan.people;
  budget.value = plan.budget;
  let picked = [];
  let valid = true;
  root.hidden = false;

  function persist() {
    try { sessionStorage.setItem(sessionKey, JSON.stringify({ ...plan, applied })); } catch { /* 当前页面可继续使用 */ }
    try {
      if (remember.checked) localStorage.setItem(savedKey, JSON.stringify(plan));
      else localStorage.removeItem(savedKey);
    } catch {
      if (remember.checked) {
        remember.checked = false;
        toast("浏览器限制了保存，本页仍可试算。");
      }
    }
  }

  function render() {
    const share = plan.scene === "share";
    find("peopleControl").hidden = !share;
    root.querySelectorAll("[data-scene]").forEach(button =>
      button.setAttribute("aria-pressed", String(button.dataset.scene === plan.scene)));
    valid = (!share || people.validity.valid) && budget.validity.valid;
    const error = find("planError");
    ask.href = "index.html";
    find("peopleMinus").disabled = people.valueAsNumber <= 1;
    find("peoplePlus").disabled = people.valueAsNumber >= 20;
    error.hidden = valid;
    find("planOptions").hidden = !valid;
    if (!valid) {
      error.textContent = share && !people.validity.valid ? "请填写 1 到 20 之间的整数人数。" : "总预算可填 1 到 9999 元，最多两位小数。";
      find("planQuote").textContent = "填好人数和预算就能看到试算结果。";
      find("planCost").textContent = "";
      onChange(null);
      extras.hidden = true;
      add.textContent = "请检查输入";
      add.disabled = true;
      picked = [];
      return;
    }
    if (share) plan.people = people.valueAsNumber;
    plan.budget = budget.valueAsNumber;
    const choices = suggestions(products, plan);
    const key = share ? "sweet" : "gift";
    const choice = choices.find(item => item.key === plan[key]) || choices[0];
    if (choice) plan[key] = choice.key;
    const options = find("planOptions");
    const active = options.contains(document.activeElement) && document.activeElement.dataset.option;
    options.innerHTML = choices.map(item => {
      const label = item.balance < 0 ? "超 " + yuan(-item.balance) : yuan(item.cents);
      return '<button type="button" data-option="' + item.key + '" aria-pressed="' + (choice === item) + '">' +
        '<span>' + escapeHtml(item.title) + '</span><small>' + label + '</small></button>';
    }).join("");
    if (active) options.querySelector('[data-option="' + active + '"]')?.focus({ preventScroll:true });
    persist();
    onChange(applied ? plan : null);
    if (!choice) {
      find("planQuote").textContent = "暂时没有可试算的商品，去货架看看其他选择。";
      find("planCost").textContent = "";
      extras.hidden = true;
      add.textContent = "暂无方案";
      add.disabled = true;
      picked = [];
      return;
    }
    const { comparison, unit, units, items } = choice;
    const image = items[0].image;
    const display = image ? '<img src="' + escapeHtml(image) + '" alt="" />' : "";
    const quantity = share
      ? packLine(choice, unit) + "，共 " + units + " " + unit
      : choice.note;
    const left = units - plan.people;
    const split = share ? '每人 1 ' + unit + (left ? '，还剩 ' + left + ' ' + unit : '，刚好分完') : "价格按一份礼物计算";
    let reason = "";
    if (comparison && comparison.cents > choice.cents) {
      reason = '比买' + packLine(comparison, unit) + '（' + yuan(comparison.cents) + '）省 <b>' + yuan(comparison.cents - choice.cents) + '</b>';
    } else if (items.some(item => item.fulfillment === "frozen")) {
      reason = "冷冻甜品，进店后请核对配送范围。";
    } else {
      reason = "可直接带清单进店，也可以换包装拼礼盒。";
    }
    find("planQuote").innerHTML =
      '<div class="plan-product">' + display + '<div><h3>' + escapeHtml(choice.title) + '</h3>' +
      '<p>' + escapeHtml(quantity) + '</p><p>' + split + '</p></div></div><p class="plan-reason">' + reason + '</p>';
    extras.hidden = !share || !extra || Math.round(extra.price * 100) > choice.balance;
    if (extras.hidden) apple.checked = false;
    else extras.querySelector("span").textContent = "再带一袋" + extra.name + "（" + extra.specLabel + "）＋" + money(extra.price);
    picked = apple.checked ? [...items, { ...extra, qty: 1 }] : items;
    const total = totalCents(picked);
    const balance = Math.round(plan.budget * 100) - total;
    const cost = find("planCost");
    cost.classList.toggle("plan-over", balance < 0);
    const average = share ? " · 人均约 " + yuan(Math.round(total / plan.people)) : "";
    cost.innerHTML = '<strong>' + yuan(total) + '</strong>' + average +
      '<small>' + (balance < 0 ? "超预算 " + yuan(-balance) : "预算还剩 " + yuan(balance)) + " · 未含运费</small>";
    const cheaper = choices.find(item => item.balance >= 0);
    add.disabled = balance < 0 && !cheaper;
    add.textContent = balance < 0 ? (cheaper ? "换成" + cheaper.title : "暂无预算内方案") : "加入清单";
    add.dataset.switchTo = balance < 0 && cheaper ? cheaper.key : "";
    const question = planQuestion(plan, choice, apple.checked && !extras.hidden);
    ask.href = "index.html?" + new URLSearchParams({ q: question });
  }

  function applyPreferences() {
    if (!valid) return;
    applied = true;
    persist();
    onChange(plan);
  }
  for (const input of [people, budget]) input.addEventListener("input", () => {
    applied = true;
    render();
  });
  for (const [id, direction] of [["peopleMinus", -1], ["peoplePlus", 1]]) {
    find(id).addEventListener("click", () => {
      const current = people.validity.valid ? people.valueAsNumber : plan.people;
      people.value = Math.max(1, Math.min(20, current + direction));
      applied = true;
      render();
    });
  }
  root.addEventListener("click", event => {
    const button = event.target.closest("button[data-scene],button[data-option]");
    if (!button) return;
    applied = true;
    const scene = button.dataset.scene;
    if (scene && scene !== plan.scene) {
      plan.scene = scene;
    }
    if (button.dataset.option) plan[plan.scene === "share" ? "sweet" : "gift"] = button.dataset.option;
    apple.checked = false;
    render();
  });
  apple.addEventListener("change", () => { applied = true; render(); });
  ask.addEventListener("click", applyPreferences);
  remember.addEventListener("change", () => {
    if (valid) applyPreferences();
    else if (!remember.checked) persist();
  });
  add.addEventListener("click", () => {
    applyPreferences();
    if (add.dataset.switchTo) {
      plan[plan.scene === "share" ? "sweet" : "gift"] = add.dataset.switchTo;
      render();
    } else if (valid && picked.length && totalCents(picked) <= Math.round(plan.budget * 100)) {
      onApply(picked);
    }
  });
  render();
  return function selectFeatured(id) {
    const sweet = sweets.find(item => item.packs.some(([packId]) => packId === id));
    if (!sweet) return;
    plan.scene = "share";
    plan.sweet = sweet.key;
    apple.checked = false;
    applied = true;
    render();
  };
}
