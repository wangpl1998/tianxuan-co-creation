import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// 应用数据存储层：配置了 DATABASE_URL 就写 Postgres，否则退回本地 JSON 文件。
// 数据量很小（作品上限 500、用户为课程场景），所以按文档整体读写：
// 表结构简单，读写路径和原来的 JSON 文件一致，不容易出现漏写或字段丢失。

const TABLE = "app_state";

function createFileStorage(dataDir) {
  return {
    kind: "file",
    async read(name) {
      try {
        return JSON.parse(await readFile(path.join(dataDir, `${name}.json`), "utf8"));
      } catch {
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
