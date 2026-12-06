import { mkdir, readFile, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";

// 《天选共创社》数据层：活动、作品（含版本快照）、支持、购买意向、评论、草稿。
// 作品的价格与商品清单随版本一起保存，才能回看用户当时支持的是哪一份方案。

const DEFAULT_ACTIVITY = {
  title: "冬日心意礼盒共创季",
  theme: "挑选天选好物，为你在意的人设计一份冬日心意礼盒。",
  deadline: "2027-01-15T23:59",
  howTo: "登录后在「设计我的礼盒」里挑商品、选包装风格，生成文案后提交到共创广场。"
};
const LEGACY_DEFAULT_DEADLINE = "2026-01-15T23:59";

export const STYLE_META = {
  cream: { key: "cream", label: "奶油金", image: "/images/pack-cream.jpg", accent: "#c8a35a" },
  floral: { key: "floral", label: "花漾粉", image: "/images/pack-floral.jpg", accent: "#e0a0b6" },
  green: { key: "green", label: "榴莲绿", image: "/images/pack-green.jpg", accent: "#7c8f4e" }
};

const DEFAULT_STYLE = "cream";
const MAX_ITEM_QTY = 20;
const MAX_WORKS = 500;

function nowIso() {
  return new Date().toISOString();
}

function shortId(prefix) {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function clampText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function themeOf(items) {
  const themes = new Set(items.map((item) => item.theme).filter(Boolean));
  if (themes.size === 1) return [...themes][0];
  if (themes.size === 0) return "mixed";
  return "mixed";
}

function styleMetaOf(key) {
  return STYLE_META[key] || STYLE_META[DEFAULT_STYLE];
}

export function createCommunityStore({ dataDir, resolveProduct, nickname = (user) => user }) {
  const filePath = path.join(dataDir, "community.json");
  let cache = null;

  function normalize(raw) {
    const activity = raw?.activity && typeof raw.activity === "object" ? raw.activity : {};
    return {
      version: 1,
      updatedAt: raw?.updatedAt || null,
      activity: {
        ...DEFAULT_ACTIVITY,
        ...activity,
        deadline: activity.deadline === LEGACY_DEFAULT_DEADLINE
          ? DEFAULT_ACTIVITY.deadline
          : activity.deadline || DEFAULT_ACTIVITY.deadline
      },
      works: Array.isArray(raw?.works) ? raw.works : [],
      supports: Array.isArray(raw?.supports) ? raw.supports : [],
      intents: Array.isArray(raw?.intents) ? raw.intents : [],
      comments: Array.isArray(raw?.comments) ? raw.comments : [],
      drafts: raw?.drafts && typeof raw.drafts === "object" ? raw.drafts : {}
    };
  }

  async function load() {
    if (cache) return cache;
    try {
      cache = normalize(JSON.parse(await readFile(filePath, "utf8")));
    } catch {
      cache = normalize({});
    }
    return cache;
  }

  async function persist() {
    const data = await load();
    data.updatedAt = nowIso();
    await mkdir(dataDir, { recursive: true });
    await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }

  function findWork(data, workId) {
    return data.works.find((work) => work.workId === workId) || null;
  }

  function currentVersionOf(work) {
    return work.versions[work.versions.length - 1] || null;
  }

  function versionOf(work, version) {
    if (!version) return currentVersionOf(work);
    return work.versions.find((item) => item.version === Number(version)) || null;
  }

  /** 把客户端提交的商品清单（只信任 productId 与数量）解析成完整快照。 */
  function resolveItems(rawItems) {
    const list = Array.isArray(rawItems) ? rawItems : [];
    const merged = new Map();
    for (const entry of list) {
      const productId = String(entry?.productId || "");
      if (!productId) continue;
      const qty = Math.max(1, Math.min(MAX_ITEM_QTY, Number(entry?.qty) || 1));
      merged.set(productId, (merged.get(productId) || 0) + qty);
    }

    const items = [];
    for (const [productId, qty] of merged) {
      const product = resolveProduct(productId);
      if (!product) continue;
      items.push({
        productId: product.productId,
        name: product.name,
        brand: product.brand,
        price: product.price,
        specLabel: product.specLabel,
        image: product.image,
        emoji: product.emoji,
        theme: product.theme,
        fulfillment: product.fulfillment,
        qty: Math.min(MAX_ITEM_QTY, qty)
      });
    }
    return items;
  }

  function buildVersion(version, payload, items) {
    const style = styleMetaOf(payload?.style);
    const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);
    const itemCount = items.reduce((sum, item) => sum + item.qty, 0);
    return {
      version,
      title: clampText(payload?.title, 40) || "我的冬日心意礼盒",
      scene: clampText(payload?.scene, 40),
      style: style.key,
      styleLabel: style.label,
      cover: style.image,
      accent: style.accent,
      blessing: clampText(payload?.blessing, 200),
      posterText: clampText(payload?.posterText, 400),
      userNote: clampText(payload?.userNote, 300),
      items,
      total,
      itemCount,
      distinctCount: items.length,
      theme: themeOf(items),
      createdAt: nowIso()
    };
  }

  function countFor(data, collection, workId, version) {
    return data[collection].filter(
      (row) => row.workId === workId && (version === undefined || row.version === version)
    );
  }

  function summarize(data, work) {
    const version = currentVersionOf(work);
    return {
      workId: work.workId,
      title: version?.title || "",
      author: work.author,
      authorNick: work.authorNick,
      cover: version?.cover || "",
      style: version?.style || DEFAULT_STYLE,
      styleLabel: version?.styleLabel || "",
      theme: version?.theme || "mixed",
      itemCount: version?.itemCount || 0,
      distinctCount: version?.distinctCount || 0,
      total: version?.total || 0,
      version: work.currentVersion,
      status: work.status,
      decision: work.decision,
      sourceWorkId: work.sourceWorkId || null,
      selection: work.selection || null,
      createdAt: work.createdAt,
      updatedAt: work.updatedAt,
      supportCount: countFor(data, "supports", work.workId, work.currentVersion).length,
      intentCount: countFor(data, "intents", work.workId, work.currentVersion).length,
      commentCount: countFor(data, "comments", work.workId, work.currentVersion).length
    };
  }

  return {
    async getActivity() {
      const data = await load();
      return { ...data.activity };
    },

    async setActivity(patch) {
      const data = await load();
      data.activity = {
        ...data.activity,
        title: clampText(patch?.title, 60) || data.activity.title,
        theme: clampText(patch?.theme, 200) || data.activity.theme,
        deadline: clampText(patch?.deadline, 40) || data.activity.deadline,
        howTo: clampText(patch?.howTo, 300) || data.activity.howTo
      };
      await persist();
      return { ...data.activity };
    },

    /** 共创广场：只展示未结束的作品。sort: latest | support | dessert | wine */
    async listWorks({ sort = "latest", limit = 60 } = {}) {
      const data = await load();
      let list = data.works
        .filter((work) => work.status === "published" && work.decision !== "end")
        .map((work) => summarize(data, work));

      if (sort === "dessert") list = list.filter((work) => work.theme === "dessert" || work.theme === "mixed");
      if (sort === "wine") list = list.filter((work) => work.theme === "wine" || work.theme === "mixed");

      list.sort((a, b) => {
        if (sort === "support") return b.supportCount - a.supportCount || String(b.createdAt).localeCompare(String(a.createdAt));
        return String(b.createdAt).localeCompare(String(a.createdAt));
      });

      return list.slice(0, limit);
    },

    async listSelections() {
      const data = await load();
      return data.works
        .filter((work) => work.decision === "select" && work.selection)
        .map((work) => ({ ...summarize(data, work), selection: work.selection }))
        .sort((a, b) => String(b.selection?.publishedAt || "").localeCompare(String(a.selection?.publishedAt || "")));
    },

    /** 全部作品（店主视图，包含草稿外的所有状态）。 */
    async listAllWorks() {
      const data = await load();
      return data.works
        .map((work) => summarize(data, work))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    },

    async listMyWorks(username) {
      const data = await load();
      const key = String(username || "").toLowerCase();
      const mine = data.works.filter((work) => String(work.author || "").toLowerCase() === key);
      const works = mine
        .map((work) => summarize(data, work))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      const draft = data.drafts[key] || null;
      return { works, draft };
    },

    async getWork(workId, version, viewer) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return null;
      const target = versionOf(work, version);
      if (!target) return null;
      const key = String(viewer || "").toLowerCase();
      const comments = data.comments
        .filter((row) => row.workId === workId && row.version === target.version)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      const summary = summarize(data, work);
      return {
        work: { ...summary },
        version: target,
        versions: work.versions.map((item) => ({
          version: item.version,
          title: item.title,
          total: item.total,
          itemCount: item.itemCount,
          createdAt: item.createdAt
        })),
        comments,
        counts: {
          support: countFor(data, "supports", workId, target.version).length,
          intent: countFor(data, "intents", workId, target.version).length,
          comment: comments.length
        },
        my: {
          supported: key ? data.supports.some((row) => row.workId === workId && row.version === target.version && String(row.username).toLowerCase() === key) : false,
          intended: key ? data.intents.some((row) => row.workId === workId && row.version === target.version && String(row.username).toLowerCase() === key) : false
        },
        canEdit: key ? String(work.author || "").toLowerCase() === key : false
      };
    },

    async createWork({ user, payload }) {
      const data = await load();
      const items = resolveItems(payload?.items);
      if (!items.length) return { ok: false, error: "请先往礼盒里加入至少一件商品。" };
      const version = buildVersion(1, payload, items);
      const work = {
        workId: shortId("W"),
        author: user,
        authorNick: nickname(user),
        status: "published",
        decision: "pending",
        currentVersion: 1,
        versions: [version],
        sourceWorkId: clampText(payload?.sourceWorkId, 40) || null,
        selection: null,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      data.works.unshift(work);
      if (data.works.length > MAX_WORKS) data.works.length = MAX_WORKS;
      await persist();
      return { ok: true, work: summarize(data, work) };
    },

    /** 作者基于既有作品创建修改版：新增一个版本快照，旧版本的意向仍归属旧版本。 */
    async createVersion({ workId, user, payload }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      if (String(work.author).toLowerCase() !== String(user).toLowerCase()) {
        return { ok: false, error: "只有作者可以修改这件作品。" };
      }
      const items = resolveItems(payload?.items);
      if (!items.length) return { ok: false, error: "请先往礼盒里加入至少一件商品。" };
      const version = buildVersion(work.versions.length + 1, payload, items);
      work.versions.push(version);
      work.currentVersion = version.version;
      work.decision = "pending";
      work.updatedAt = nowIso();
      await persist();
      return { ok: true, work: summarize(data, work) };
    },

    /** 支持（点赞）：同一账号对同一作品版本只计一次，可取消。 */
    async toggleSupport({ workId, version, user }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      const target = versionOf(work, version) || currentVersionOf(work);
      const key = String(user).toLowerCase();
      const index = data.supports.findIndex(
        (row) => row.workId === workId && row.version === target.version && String(row.username).toLowerCase() === key
      );
      let supported;
      if (index === -1) {
        data.supports.push({ workId, version: target.version, username: user, createdAt: nowIso() });
        supported = true;
      } else {
        data.supports.splice(index, 1);
        supported = false;
      }
      await persist();
      return { ok: true, supported, supportCount: countFor(data, "supports", workId, target.version).length };
    },

    async addIntent({ workId, version, user }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      const target = versionOf(work, version) || currentVersionOf(work);
      const key = String(user).toLowerCase();
      const exists = data.intents.some(
        (row) => row.workId === workId && row.version === target.version && String(row.username).toLowerCase() === key
      );
      if (!exists) {
        data.intents.push({ workId, version: target.version, username: user, createdAt: nowIso() });
        await persist();
      }
      return { ok: true, intentCount: countFor(data, "intents", workId, target.version).length };
    },

    async addComment({ workId, version, user, text }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      const content = clampText(text, 300);
      if (!content) return { ok: false, error: "评论内容不能为空。" };
      const target = versionOf(work, version) || currentVersionOf(work);
      const comment = {
        commentId: crypto.randomUUID(),
        workId,
        version: target.version,
        username: user,
        userNick: nickname(user),
        text: content,
        createdAt: nowIso()
      };
      data.comments.push(comment);
      await persist();
      return { ok: true, comment };
    },

    /** 基于它设计：把某个版本的商品组合复制进当前用户的草稿。 */
    async forkToDraft({ workId, version, user }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      const target = versionOf(work, version) || currentVersionOf(work);
      const key = String(user).toLowerCase();
      data.drafts[key] = {
        scene: target.scene,
        style: target.style,
        title: target.title,
        blessing: "",
        posterText: "",
        userNote: "",
        items: target.items.map((item) => ({ productId: item.productId, qty: item.qty })),
        sourceWorkId: workId,
        updatedAt: nowIso()
      };
      await persist();
      return { ok: true, draft: data.drafts[key] };
    },

    async getDraft(user) {
      const data = await load();
      return data.drafts[String(user).toLowerCase()] || null;
    },

    async saveDraft({ user, draft }) {
      const data = await load();
      data.drafts[String(user).toLowerCase()] = {
        scene: clampText(draft?.scene, 40),
        style: styleMetaOf(draft?.style).key,
        title: clampText(draft?.title, 40),
        blessing: clampText(draft?.blessing, 200),
        posterText: clampText(draft?.posterText, 400),
        userNote: clampText(draft?.userNote, 300),
        items: (Array.isArray(draft?.items) ? draft.items : [])
          .map((item) => ({ productId: String(item?.productId || ""), qty: Math.max(1, Math.min(MAX_ITEM_QTY, Number(item?.qty) || 1)) }))
          .filter((item) => item.productId),
        sourceWorkId: clampText(draft?.sourceWorkId, 40) || null,
        updatedAt: nowIso()
      };
      await persist();
      return { ok: true, draft: data.drafts[String(user).toLowerCase()] };
    },

    /** 店主反馈分析用的原始数据：作品 + 当前版本评论。 */
    async getFeedbackData(workId) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return null;
      const version = currentVersionOf(work);
      const comments = data.comments
        .filter((row) => row.workId === workId && row.version === version.version)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      return {
        work: { ...summarize(data, work), version },
        version,
        comments,
        counts: {
          support: countFor(data, "supports", workId, version.version).length,
          intent: countFor(data, "intents", workId, version.version).length,
          comment: comments.length
        },
        intents: countFor(data, "intents", workId, version.version).length
      };
    },

    async setDecision({ workId, decision }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      if (!["pending", "revise", "select", "end"].includes(decision)) {
        return { ok: false, error: "无效的审核结论。" };
      }
      work.decision = decision;
      if (decision !== "select") work.selection = null;
      work.updatedAt = nowIso();
      await persist();
      return { ok: true, work: summarize(data, work) };
    },

    async publishSelection({ workId, shopLink, title, intro }) {
      const data = await load();
      const work = findWork(data, workId);
      if (!work) return { ok: false, error: "作品不存在。" };
      const link = clampText(shopLink, 300);
      if (!link) return { ok: false, error: "请填写对应的店铺商品或专题链接。" };
      work.decision = "select";
      work.selection = {
        shopLink: link,
        title: clampText(title, 60) || currentVersionOf(work)?.title || "",
        intro: clampText(intro, 300),
        publishedAt: nowIso()
      };
      work.updatedAt = nowIso();
      await persist();
      return { ok: true, work: summarize(data, work) };
    }
  };
}
