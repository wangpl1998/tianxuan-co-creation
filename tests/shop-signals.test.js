import assert from "node:assert/strict";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppStorage } from "../src/app-storage.js";
import { loadShopSignals, recordShopSignal } from "../src/shop-signals.js";

const midnight = Date.parse("2026-12-07T16:00:00Z");
const firstFile = "shop-signals-2026-12-07.json";
const secondFile = "shop-signals-2026-12-08.json";

// 仅清理此测试明确创建的文件；不会加载项目 .env 或读取真实用户。
async function fixture(t, names) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "tianxuan-signals-"));
  t.after(async () => {
    for (const name of names) {
      await unlink(path.join(dataDir, name)).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await rmdir(dataDir);
  });
  return { dataDir, storage: createAppStorage({ dataDir, databaseUrl: "" }) };
}

test("同日并发写入保留不同账号和行为，每个组合一次，重启后按北京时间取数", async t => {
  const { dataDir, storage } = await fixture(t, [firstFile, secondFile]);
  await Promise.all([
    recordShopSignal(storage, "甲", "ask", midnight - 1),
    ...Array.from({ length: 20 }, () => recordShopSignal(storage, "甲", "list", midnight)),
    recordShopSignal(storage, "甲", "ask", midnight),
    recordShopSignal(storage, "乙", "shop", midnight)
  ]);
  const restarted = createAppStorage({ dataDir, databaseUrl: "" });
  const current = await loadShopSignals(restarted, 1, midnight);
  const records = current.map(({ date, username, actions }) => [date, username, actions.sort()]).sort();
  const expected = [["2026-12-08", "甲", ["ask", "list"]], ["2026-12-08", "乙", ["shop"]]].sort();
  assert.deepEqual(records, expected);
  assert.deepEqual(await loadShopSignals(restarted, 1, midnight - 1), [
    { date: "2026-12-07", username: "甲", actions: ["ask"] }
  ]);
  assert.equal((await loadShopSignals(restarted, 2, midnight)).length, 3);
});

test("日文件损坏会提示失败；不会被空快照覆盖，也不阻塞后续日期", async t => {
  const { storage, dataDir } = await fixture(t, [firstFile, secondFile]);
  const broken = path.join(dataDir, firstFile);
  await writeFile(broken, "{", "utf8");
  await assert.rejects(recordShopSignal(storage, "甲", "ask", midnight - 1), SyntaxError);
  assert.equal(await readFile(broken, "utf8"), "{");
  await assert.rejects(loadShopSignals(storage, 2, midnight), SyntaxError);
  await recordShopSignal(storage, "甲", "shop", midnight);
  assert.equal((await loadShopSignals(storage, 1, midnight)).length, 1);
  for (const malformed of ["[]", "null", '{"ask:甲":false}', '{"askk":true}']) {
    await writeFile(broken, malformed, "utf8");
    await assert.rejects(loadShopSignals(storage, 2, midnight));
  }
});

test("分析读取区分部署初始空库与已损坏的注册用户文档", async t => {
  const { dataDir, storage } = await fixture(t, ["users.json"]);
  assert.equal(await storage.read("users", { strict: true }), null);
  await writeFile(path.join(dataDir, "users.json"), "broken", "utf8");
  await assert.rejects(storage.read("users", { strict: true }), SyntaxError);
});
