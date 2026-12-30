import { host } from "nsh";
import { expect, test } from "nsh/test";
import { add, clear, extra, lasting, receive, trim } from "./history";

const DAY = 86_400_000;
const now = new Date(2026, 11, 30).getTime();
const MB = 1_048_576;
const make = (id: string, days: number, more = {}) => ({ id, at: now - days * DAY, size: MB, pinned: 0, group: "", name: "", ...more });
/** 每样留着的理由各一条，都很旧；`old` 和 `new` 没有理由。 */
const all = () => [make("pin", 400, { pinned: 1 }), make("group", 400, { group: "g" }), make("name", 400, { name: "发票抬头" }), make("old", 400), make("new", 1)];

/** 假的数据库：照 SQL 里真写着的条件来挑，条件少写一样，那一条就会被删。 */
function start(items = all()) {
  let left = items;
  const added: string[] = [];
  const kept = (sql: string, one: (typeof items)[number]) =>
    Boolean((sql.includes("pinned = 1 OR") && one.pinned) || (sql.includes("group_id != ''") && one.group) || (sql.includes("name != ''") && one.name));
  (host as { call: unknown }).call = async (name: string, data: unknown) => {
    if (name !== "db.run") return null;
    return (data as { sql: string; params?: unknown[] }[]).map(({ sql, params = [] }) => {
      if (sql.includes("sum(size) OVER")) {
        let total = 0;
        return [...left].sort((a, b) => Number(kept(sql, b)) - Number(kept(sql, a)) || b.at - a.at)
          .filter((one) => ((total += one.size), !kept(sql, one) && (one.at < Number(params[0]) || total > Number(params[1])))).map(({ id }) => ({ id }));
      }
      if (sql.startsWith("SELECT id FROM items WHERE at >=")) return left.filter((one) => one.at >= Number(params[0]) && !(sql.includes("AND NOT") && kept(sql, one))).map(({ id }) => ({ id }));
      if (sql.startsWith("DELETE FROM items")) left = left.filter((one) => !(JSON.parse(String(params[0])) as string[]).includes(one.id));
      if (sql.startsWith("INSERT INTO items")) added.push(String(params[0]));
      return [];
    });
  };
  return { ids: () => left.map((one) => one.id).join(" "), added };
}

test("到期了：置顶的、分组里的、起了名字的都留着", async () => {
  const { ids } = start();
  await trim(now);
  expect(ids()).toBe("pin group name new");
});

test("放不下了：先删没理由留的，从最旧的删起", async () => {
  const { ids } = start();
  expect(await extra(0, 4, now)).toEqual(["old"]);
  expect(await extra(0, 1, now)).toEqual(["new", "old"]);
  expect(await extra(0, 100, now)).toEqual([]);
  expect(ids()).toBe("pin group name old new"); // 只是问一下，不删
});

test("新复制一条会顺手清理，起了名字的不受影响", async () => {
  const { ids } = start();
  await add({ id: "x", kind: "text", text: "a", files: [], rich: false, size: 1, width: null, height: null, source: "s", sourceName: "S" }, now);
  expect(ids()).toBe("pin group name new");
});

test("清空：平时留下特意留着的，选“一条不留”才全删；刚用过的也一样", async () => {
  const one = start();
  expect(await clear(null, false, now)).toBe(2);
  expect(one.ids()).toBe("pin group name");
  const two = start();
  expect(await clear(null, true, now)).toBe(5);
  expect(two.ids()).toBe("");
  const three = start([make("name", 0, { name: "地址" }), make("new", 0), make("old", 9)]);
  expect(await clear(5, false, now)).toBe(1);
  expect(three.ids()).toBe("name old");
});

test("别的电脑传来的旧条目：起了名字的收下，没名字的过期了不收", async () => {
  const { added } = start([]);
  const value = { kind: "text", text: "a", name: "", source: "s", sourceName: "S", pinned: 0, size: 1, width: null, height: null };
  const change = (key: string, more = {}) => ({ key, value: { ...value, ...more }, deleted: false, made: now - 400 * DAY });
  await receive([change("plain"), change("name", { name: "地址" }), change("pin", { pinned: 1 }), change("group", { group: "g" })] as never, now);
  expect(added).toEqual(["name", "pin", "group"]);
  expect([lasting({ pinned: 0, name: "" }), lasting({ pinned: 0, name: "地址" })]).toEqual([false, true]);
});
