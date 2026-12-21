import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// 应用数据存储层：配置了 DATABASE_URL 就写 Postgres，否则退回本地 JSON 文件。
// 数据量很小（作品上限 500、用户为课程场景），所以按文档整体读写：
// 表结构简单，读写路径和原来的 JSON 文件一致，不容易出现漏写或字段丢失。

const TABLE = "app_state";

function createFileStorage(dataDir) {
  let pendingSignal = Promise.resolve();
  const pendingPatches = new Map();
  // Local imports and streamed replies share one atomic file, including feedback.
  let chatWrite = Promise.resolve();
  const chatFile = "chat-records-v1";
  return {
    kind: "file",
    async readChatRows() {
      await chatWrite;
      const doc = await this.read(chatFile, { strict: true });
      return Object.entries(doc || {}).map(([name, doc]) => ({ name, doc }));
    },
    async addChatRows(rows) {
      const next = chatWrite.then(async () => {
        const doc = (await this.read(chatFile, { strict: true })) || {};
        const added = [];
        for (const row of rows) {
          if (Object.hasOwn(doc, row.name)) continue;
          doc[row.name] = row.doc;
          added.push(row.name);
        }
        if (added.length) await this.write(chatFile, doc);
        return added;
      });
      chatWrite = next.catch(() => {});
      return next;
    },
    async patchExisting(name, changes) {
      const previous = pendingPatches.get(name) || Promise.resolve();
      const next = previous.catch(() => {}).then(async () => {
        const doc = await this.read(name, { strict: true });
        if (doc === null) return false;
        await this.write(name, { ...doc, ...changes });
        return true;
      });
      pendingPatches.set(name, next);
      try {
        return await next;
      } finally {
        if (pendingPatches.get(name) === next) pendingPatches.delete(name);
      }
    },
    async addDayFlag(name, key) {
      const next = pendingSignal.then(async () => {
        const file = path.join(dataDir, name + ".json");
        let flags = {};
        try {
          flags = JSON.parse(await readFile(file, "utf8"));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        if (!flags || typeof flags !== "object" || Array.isArray(flags)) throw new Error("日期行为文档格式无效");
        if (Object.hasOwn(flags, key)) {
          if (flags[key] !== true) throw new Error("日期行为标志无效");
          return;
        }
        flags[key] = true;
        await this.write(name, flags);
      });
      pendingSignal = next.catch(() => {});
      return next;
    },
    async readDays(first, last) {
      await pendingSignal;
      let files;
      try {
        files = await readdir(dataDir);
      } catch (error) {
        if (error.code === "ENOENT") return [];
        throw error;
      }
      const names = files.filter(file => file.endsWith(".json"))
        .map(file => file.slice(0, -5)).filter(name => name >= first && name <= last);
      return Promise.all(names.map(async name => ({
        name, doc: JSON.parse(await readFile(path.join(dataDir, name + ".json"), "utf8"))
      })));
    },
    async read(name, { strict = false } = {}) {
      try {
        const doc = JSON.parse(await readFile(path.join(dataDir, `${name}.json`), "utf8"));
        if (strict && (!doc || typeof doc !== "object" || Array.isArray(doc))) throw new Error("数据文档格式无效");
        return doc;
      } catch (error) {
        if (strict && error.code !== "ENOENT") throw error;
        return null;
      }
    },
    async write(name, doc) {
      await mkdir(dataDir, { recursive: true });
      const file = path.join(dataDir, `${name}.json`);
      const tmp = `${file}.tmp`;
      // 先写临时文件再改名，避免写入中断留下半个文件。
      await writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
      await rename(tmp, file);
    }
  };
}

function createPostgresStorage(connectionString) {
  let ready = null;

  function pool() {
    if (!ready) {
      ready = (async () => {
        const { default: pg } = await import("pg");
        const created = new pg.Pool({
          connectionString,
          max: 4,
          // Neon 要求 SSL；连接串里显式写了 sslmode=disable 时才关闭。
          ssl: /sslmode=disable/.test(connectionString) ? false : { rejectUnauthorized: false }
        });
        created.on("error", (error) => console.error("[db] Postgres 连接出错：", error.message));
        try {
          await created.query(
            `create table if not exists ${TABLE} (
               name text primary key,
               doc jsonb not null,
               updated_at timestamptz not null default now()
             )`
          );
        } catch (error) {
          // 连接失败时不缓存这个失败的 Promise，下次请求可以重新尝试。
          created.end().catch(() => {});
          ready = null;
          throw error;
        }
        return created;
      })();
    }
    return ready;
  }

  return {
    kind: "postgres",
    async readChatRows() {
      const db = await pool();
      return (await db.query(`select name, doc from ${TABLE} where name like 'chat-v1-%'`)).rows;
    },
    async addChatRows(rows) {
      if (!rows.length) return [];
      const db = await pool();
      // One statement per import. Concurrent uploads cannot replace a live answer.
      const result = await db.query(
        `insert into ${TABLE} (name, doc)
         select name, doc from jsonb_to_recordset($1::jsonb) as incoming(name text, doc jsonb)
         order by name on conflict (name) do nothing returning name`,
        [JSON.stringify(rows)]
      );
      return result.rows.map(row => row.name);
    },
    async patchExisting(name, changes) {
      const db = await pool();
      const result = await db.query(
        `update ${TABLE} set doc = doc || $2::jsonb, updated_at = now() where name = $1`,
        [name, changes]
      );
      return result.rowCount > 0;
    },
    async addDayFlag(name, key) {
      const db = await pool();
      await db.query(
        `insert into ${TABLE} (name, doc) values ($1, jsonb_build_object($2::text, true))
         on conflict (name) do update set doc = ${TABLE}.doc || excluded.doc, updated_at = now()
         where not (${TABLE}.doc ? $2::text)`, [name, key]
      );
    },
    async readDays(first, last) {
      const db = await pool();
      return (await db.query(`select name, doc from ${TABLE} where name between $1 and $2`, [first, last])).rows;
    },
    async read(name) {
      const db = await pool();
      const result = await db.query(`select doc from ${TABLE} where name = $1`, [name]);
      return result.rows[0]?.doc ?? null;
    },
    async write(name, doc) {
      const db = await pool();
      await db.query(
        `insert into ${TABLE} (name, doc, updated_at) values ($1, $2, now())
         on conflict (name) do update set doc = excluded.doc, updated_at = now()`,
        [name, doc]
      );
    }
  };
}

/** 按环境变量选择存储后端；未配置 DATABASE_URL 时本地文件仍然可用。 */
export function createAppStorage({ dataDir, databaseUrl = process.env.DATABASE_URL } = {}) {
  if (databaseUrl) {
    console.log("[db] 已配置 DATABASE_URL，数据写入 Postgres。");
    return createPostgresStorage(databaseUrl);
  }
  console.log("[db] 未配置 DATABASE_URL，数据暂存本地 data/ 目录（重新部署会丢失）。");
  return createFileStorage(dataDir);
}
