// 《天选共创社》AI 能力：礼盒文案生成、店主反馈归纳。
// 设计原则：商品名称、价格、规格一律由程序提供，模型只负责主题表达与建议归纳。

function modelRequestBody(config, body) {
  const requestBody = { ...body };
  let isOpenAI = false;
  try {
    isOpenAI = /(^|\.)openai\.com$/i.test(new URL(config.baseUrl).hostname);
  } catch {
    isOpenAI = false;
  }
  if (config.disableThinking && !isOpenAI) {
    requestBody.enable_thinking = false;
    requestBody.thinking = { type: "disabled" };
  }
  return requestBody;
}

async function callModelJson(config, { system, user, temperature = 0.6 }) {
  const { apiKey, baseUrl, model } = config;
  if (!apiKey) return null;
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(
      modelRequestBody(config, {
        model,
        temperature,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user }
        ]
      })
    )
  });
  if (!response.ok) throw new Error(`Model request failed with ${response.status}`);
  const data = await response.json();
  return extractJson(data?.choices?.[0]?.message?.content);
}

function extractJson(text) {
  const trimmed = String(text || "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function sanitizeText(value, max) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .trim()
    .slice(0, max);
}

function productBrief(item) {
  return {
    name: item.name,
    brand: item.brand,
    price: item.price,
    spec: item.specLabel,
    theme: item.theme === "wine" ? "酒饮" : "甜品",
    qty: item.qty
  };
}

function fallbackCopy({ items, scene, styleLabel }) {
  const names = items.map((item) => item.name.split(/\s+/).pop()).join("、");
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const count = items.reduce((sum, item) => sum + item.qty, 0);
  const sceneWord = scene ? scene : "重要的人";
  return {
    title: `${sceneWord}·${styleLabel}心意礼盒`,
    blessing: "把想说的话装进这一盒，愿收到它的人被这份心意轻轻接住。",
    posterText: `我为${sceneWord}挑了 ${names}，一共 ${count} 件，合计 ¥${total}，用「${styleLabel}」包装。`
  };
}

/** 生成礼盒文案：名称、祝福卡、分享文案。 */
export async function generateGiftBoxCopy({ config, items, scene = "", styleLabel = "", note = "" }) {
  const fallback = fallbackCopy({ items, scene, styleLabel });
  if (!items.length) return { ok: false, error: "礼盒里还没有商品。", source: "none", ...fallback };

  const system = [
    "你是「天选共创社」的礼盒设计文案助手，帮顾客把心意写成漂亮的礼盒文案。",
    "只输出严格 JSON，不要 Markdown，不要 JSON 以外的任何文字。",
    "只能使用给定的商品清单和你判断出的送礼场景；不得编造商品、价格、规格、库存或优惠。",
    "文案里不要出现具体数字价格，价格由程序另行展示。",
    "风格温暖、克制、有画面感，不要夸张营销词（如超值、必买、闭眼入）。"
  ].join("\n");

  const user = JSON.stringify({
    scene: scene || "未指定",
    style: styleLabel || "奶油金",
    userNote: note || "",
    items: items.map(productBrief),
    requiredShape: {
      title: "礼盒名称，8到14字，可带情绪或场景，例如「考完啦，甜一下」",
      blessing: "祝福卡文字，一句话，18到40字，用于印在卡片上",
      posterText: "分享文案，围绕所选商品和送礼场景写40到80字，可直接复制分享"
    }
  });

  try {
    const parsed = await callModelJson(config, { system, user, temperature: 0.7 });
    if (!parsed) return { ok: true, source: "fallback", ...fallback };
    return {
      ok: true,
      source: "llm",
      title: sanitizeText(parsed.title, 40) || fallback.title,
      blessing: sanitizeText(parsed.blessing, 200) || fallback.blessing,
      posterText: sanitizeText(parsed.posterText, 400) || fallback.posterText
    };
  } catch {
    return { ok: true, source: "fallback", ...fallback };
  }
}

// ---- 反馈归纳 --------------------------------------------------------------

const PRICE_UP = /(偏贵|有点贵|太贵|贵了|价格高|不便宜|贵)/;
const PRICE_OK = /(划算|实惠|不贵|可以接受|能接受|价格合适|价格合理|值|便宜)/;
const PACK_COLOR = /(颜色|配色|绿色|粉色|粉|金色|奶油|白|色调)/;
const PACK_STYLE = /(风格|包装|礼盒|印花|图案|设计|款式|外壳|盒子)/;
const PACK_CARD = /(卡片|祝福|文案|文字|标语|寄语)/;

function matchComments(comments, regex) {
  return comments.filter((comment) => regex.test(comment.text));
}

function productKeywords(item) {
  const tokens = new Set();
  for (const part of String(item.name || "").split(/\s+/)) {
    if (part.length >= 2) tokens.add(part);
  }
  if (item.brand) tokens.add(item.brand);
  // 常见别名，覆盖商品全名里可能被简写的情况
  const aliases = {
    泡芙: "泡芙",
    可丽饼: "可丽饼",
    冰淇淋: "冰淇淋",
    莫斯卡托: "莫斯卡托",
    起泡酒: "起泡酒",
    霞多丽: "霞多丽",
    干白: "干白",
    葡萄酒: "葡萄酒"
  };
  for (const [alias, word] of Object.entries(aliases)) {
    if (String(item.name).includes(alias)) tokens.add(word);
  }
  return [...tokens];
}

function aggregateProductFocus(items, comments) {
  return items
    .map((item) => {
      const keywords = productKeywords(item);
      const hits = comments.filter((comment) => keywords.some((word) => comment.text.includes(word)));
      return {
        productId: item.productId,
        name: item.name,
        count: hits.length,
        quotes: hits.slice(0, 5).map((comment) => ({ user: comment.userNick || comment.username, text: comment.text }))
      };
    })
    .sort((a, b) => b.count - a.count);
}

function aggregateByRegex(comments, regex, labeler) {
  return comments
    .filter((comment) => regex.test(comment.text))
    .map((comment) => ({ label: labeler(comment.text), comment }));
}

function aggregatePrice(comments) {
  const expensive = aggregateByRegex(comments, PRICE_UP, () => "偏贵");
  const affordable = aggregateByRegex(comments, PRICE_OK, () => "可接受");
  const groups = [
    { stance: "偏贵", rows: expensive },
    { stance: "可接受", rows: affordable }
  ]
    .filter((group) => group.rows.length)
    .map((group) => ({
      stance: group.stance,
      count: group.rows.length,
      quotes: group.rows.slice(0, 5).map((row) => ({ user: row.comment.userNick || row.comment.username, text: row.comment.text }))
    }));
  return groups;
}

function aggregatePackaging(comments) {
  const aspects = [
    { aspect: "颜色", regex: PACK_COLOR },
    { aspect: "风格", regex: PACK_STYLE },
    { aspect: "卡片文案", regex: PACK_CARD }
  ];
  return aspects
    .map(({ aspect, regex }) => {
      const rows = aggregateByRegex(comments, regex, () => aspect);
      return {
        aspect,
        count: rows.length,
        quotes: rows.slice(0, 5).map((row) => ({ user: row.comment.userNick || row.comment.username, text: row.comment.text }))
      };
    })
    .filter((group) => group.count > 0);
}

function fallbackSuggestions({ productFocus, priceFeedback, packagingFeedback }) {
  const suggestions = [];
  const wantedDessert = productFocus.find((item) => item.count > 0 && /泡芙|可丽饼|冰淇淋|榴莲|甜品|酥/.test(item.name));
  if (wantedDessert && wantedDessert.count >= 2) {
    suggestions.push({
      text: `有 ${wantedDessert.count} 位参与者提到甜品（如「${wantedDessert.name.split(/\s+/).pop()}」），可以再做一个甜品更重的版本，与当前版本并列展示。`,
      basis: `${wantedDessert.count} 条评论提及该商品`
    });
  }
  const priceUp = priceFeedback.find((group) => group.stance === "偏贵");
  if (priceUp && priceUp.count >= 2) {
    suggestions.push({
      text: `有 ${priceUp.count} 位参与者觉得价格偏高，建议增加一个减量或替换单品的更轻成本组合。`,
      basis: `${priceUp.count} 条评论表达价格偏贵`
    });
  }
  const color = packagingFeedback.find((group) => group.aspect === "颜色");
  if (color && color.count >= 1) {
    suggestions.push({
      text: `有参与者对包装颜色提出意见，可在包装风格里优先展示被提到的颜色版本。`,
      basis: `${color.count} 条评论提及包装颜色`
    });
  }
  if (!suggestions.length) {
    suggestions.push({
      text: "反馈方向较分散，建议先积累更多评论再确定改版方向。",
      basis: "现有评论未形成明确共识"
    });
  }
  return suggestions;
}

const MIN_COMMENTS = 2;

/** 店主反馈归纳：商品关注 / 价格反馈 / 包装偏好 / 改进建议。 */
export async function analyzeWorkFeedback({ config, version, comments }) {
  const items = version?.items || [];
  const safeComments = Array.isArray(comments) ? comments : [];
  const productFocus = aggregateProductFocus(items, safeComments);
  const priceFeedback = aggregatePrice(safeComments);
  const packagingFeedback = aggregatePackaging(safeComments);

  if (safeComments.length < MIN_COMMENTS) {
    return {
      ok: true,
      insufficient: true,
      sampleSize: safeComments.length,
      message: `目前反馈较少（${safeComments.length} 条），暂不生成归纳结论。可以先把评论原文作为参考。`,
      productFocus,
      priceFeedback,
      packagingFeedback,
      suggestions: [],
      summary: ""
    };
  }

  let suggestions = [];
  let summary = "";
  try {
    const parsed = await callModelJson(config, {
      system: [
        "你是店铺的反馈分析师。只输出严格 JSON，不要 Markdown。",
        "你只能依据给定的评论原文提出建议，不得编造评论中不存在的观点或数字。",
        "每条建议都要标注依据（引用评论中的说法或人数）。",
        "如果评论不足以支撑某个结论，就不要写这条建议。"
      ].join("\n"),
      user: JSON.stringify({
        workTitle: version?.title || "",
        items: items.map(productBrief),
        comments: safeComments.map((comment) => ({ user: comment.userNick || comment.username, text: comment.text })),
        autoStats: { productFocus, priceFeedback, packagingFeedback },
        requiredShape: {
          summary: "一句话总结这轮反馈的主要倾向，40字以内",
          suggestions: [
            { text: "具体改进建议", basis: "该建议依据的评论或人数" }
          ]
        }
      }),
      temperature: 0.3
    });
    summary = sanitizeText(parsed?.summary, 120);
    if (Array.isArray(parsed?.suggestions)) {
      suggestions = parsed.suggestions
        .map((item) => ({ text: sanitizeText(item?.text, 200), basis: sanitizeText(item?.basis, 120) }))
        .filter((item) => item.text);
    }
  } catch {
    suggestions = [];
  }

  if (!suggestions.length) suggestions = fallbackSuggestions({ productFocus, priceFeedback, packagingFeedback });

  return {
    ok: true,
    insufficient: false,
    sampleSize: safeComments.length,
    message: "",
    productFocus,
    priceFeedback,
    packagingFeedback,
    suggestions,
    summary
  };
}
