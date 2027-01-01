import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow } from "./bar";

const scene = (id: string, name: string) => ({ id, name, on: true, any: false, conditions: [], set: {}, open: [], close: false });
const rule = (id: string, on = true) => ({ id, name: id, on, when: { kind: "launch", apps: ["m"] }, then: [{ kind: "wait", seconds: 1 }] });
async function start(kept: Record<string, unknown>, bar = true) {
  const atlas = fake({ manifest, "apps.onChange": true, "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
    if (sql.startsWith("INSERT")) kept[params[0]!] = JSON.parse(params[1]!);
    return sql.startsWith("SELECT value") && kept[params[0]!] !== undefined ? [{ value: JSON.stringify(kept[params[0]!]) }] : [];
  }) });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 800, height: 440, host: atlas.host } as never);
  await app.host.send("look", { chinese: true, bar } as never);
  await app.wait(120);
  return { app, atlas, kept, bar: () => atlas.calls("menuBar.set").at(-1), menu: () => atlas.calls("menuBar.menu").at(-1)?.items as any[] };
}
test("写现在的场景，名字太长截断；全部暂停时有记号", () => {
  const now = barNow({ scene: "在公司接显示器的时候", why: "因为你手动选择", on: 2, paused: false });
  expect([now.parts, now.tip]).toEqual([[{ icon: "assets/bar.svg" }, { text: "在公司接显示器的…" }], "场景：在公司接显示器的时候\n因为你手动选择\n2 条自动化已启用"]);
  expect(barNow({ why: "", on: 0, paused: true }).parts).toEqual([{ icon: "assets/bar.svg" }, { symbol: "pause.fill" }]);
});
test("右键换场景，当前的打勾；没放就不画", async () => {
  const { app, kept, bar, menu } = await start({ scenes: [scene("w", "工作"), scene("h", "家")], manual: "w" });
  expect(bar().parts[1]).toEqual({ text: "工作" });
  expect(menu().filter((one) => one.on).map((one) => one.id)).toEqual(["scene w"]);
  await app.host.send("barItem", { id: "scene h" } as never);
  await app.waitUntil(() => bar().parts[1]?.text === "家");
  expect(kept.manual).toBe("h");
  await app.host.send("barItem", { id: "scene none" } as never);
  await app.waitUntil(() => bar().parts.length === 1);
  expect((await start({ scenes: [scene("w", "工作")], manual: "w" }, false)).bar()).toBe(undefined);
});
test("中键全部暂停，再点恢复原来开着的", async () => {
  const { app, kept, bar } = await start({ rules: [rule("a"), rule("b", false)] });
  await app.host.send("barMiddle", {} as never);
  await app.waitUntil(() => bar().parts[1]?.symbol === "pause.fill");
  await app.host.send("barMiddle", {} as never);
  await app.waitUntil(() => bar().parts.length === 1);
  expect((kept.rules as { on: boolean }[]).map((one) => one.on)).toEqual([true, false]);
});
test("左键：有场景就去换，没有就打开窗口", async () => {
  const click = { icon: { x: 900, y: 0, width: 30, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
  const some = await start({ scenes: [scene("w", "工作")] });
  await some.app.host.send("bar", click as never);
  await some.app.waitUntil(() => some.atlas.calls("ui.open").length === 1);
  const none = await start({});
  await none.app.host.send("bar", click as never);
  await none.app.waitUntil(() => none.atlas.calls("ui.window").length === 1);
  expect([some.atlas.calls("ui.open")[0].command, none.atlas.calls("ui.open")]).toEqual(["scenes", []]);
});
