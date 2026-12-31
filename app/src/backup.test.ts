import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { read, resetAll, restore, startBackups, take } from "./backup";
import { type Does, runChain, saveChain } from "./chains";
import { hushed, loadPrefs, pref, resetPrefs, setPref } from "./prefs";
import { panelOrigin, spotOf } from "./ui/place";

test("设置只存改过的；坏的值不要，改回默认就不留", async () => {
  await Storage.setItem("prefs", JSON.stringify({ rows: 99, side: false, nope: 1 }));
  await loadPrefs();
  expect([pref("rows"), pref("side")]).toEqual([8, false]);
  setPref("rows", 10);
  setPref("side", true);
  expect(JSON.parse((await Storage.getItem("prefs"))!)).toEqual({ rows: 10 });
  resetPrefs("rows");
});

test("勿扰能跨过半夜", () => {
  const at = (clock: string) => hushed(new Date(`2026-01-05T${clock}:00`));
  expect(at("23:00")).toBe(false);
  setPref("hush", true);
  expect([at("23:00"), at("07:59"), at("08:00"), at("21:59")]).toEqual([true, true, false, false]);
  setPref("hushFrom", "12:00");
  setPref("hushTo", "14:00");
  expect([at("12:00"), at("14:00"), at("23:00")]).toEqual([true, false, false]);
  resetPrefs("hush", "hushFrom", "hushTo");
});

test("备份：导出再导入一样；别的文件不要；恢复默认前先留一份", async () => {
  await Storage.setItem("theme", "ink");
  await Storage.setItem("usage", "搜过什么"); // 不进备份
  const one = await take();
  expect(one.settings.theme).toBe("ink");
  expect("usage" in one.settings).toBe(false);
  expect(read(JSON.stringify({ ...one, settings: { ...one.settings, usage: "x" } }))).toEqual(one);
  expect([read("{}"), read("不是"), read(JSON.stringify({ ...one, settings: { theme: 1 } }))]).toEqual([null, null, null]);
  await startBackups();
  let restarts = 0;
  await resetAll(() => restarts++);
  expect(await Storage.getItem("theme")).toBe(null);
  expect(await Storage.getItem("usage")).toBe("搜过什么");
  await restore(one, () => restarts++);
  expect([await Storage.getItem("theme"), restarts]).toEqual(["ink", 2]);
});

test("别的系统存的备份：样子照换，快捷键和文件夹留着现在的", async () => {
  await Storage.setItem("shortcut", "现在的键");
  const one = await take();
  await restore({ ...one, system: "别的", settings: { theme: "moss", shortcut: "那边的键", folders: "[]" } }, () => {});
  expect([await Storage.getItem("theme"), await Storage.getItem("shortcut"), await Storage.getItem("folders")]).toEqual(["moss", "现在的键", null]);
  await Storage.removeItem("shortcut");
});

test("连着做：一步接一步，用不了就停在那步并说清楚", async () => {
  const did: string[] = [];
  const does: Does = { command: (id) => (did.push(id), id !== "gone/x"), settled: async () => {}, say: (text) => did.push(text) };
  const step = (value: string) => ({ kind: "command" as const, value, title: value });
  await runChain({ id: "a", name: "早上", steps: [step("a/1"), { kind: "wait", value: "0", title: "等" }, step("gone/x"), step("a/2")] }, does);
  expect(did.slice(0, 2)).toEqual(["a/1", "gone/x"]);
  expect(did[2]).toContain("3");
  expect(did.length).toBe(3);
  saveChain({ id: "a", name: "早上", steps: [step("a/1")] });
  expect(pref("chains").length).toBe(1);
});

test("面板位置：默认居中，拖过的换块屏幕也对得上，不会跑出去", () => {
  const area = { origin: { x: 100, y: 50 }, size: { width: 1000, height: 800 } };
  expect(panelOrigin(area, 600, null)).toEqual({ x: 300, y: 170 });
  const spot = spotOf(area, 600, { x: 400, y: 450 });
  expect(panelOrigin(area, 600, spot)).toEqual({ x: 400, y: 450 });
  expect(panelOrigin(area, 600, { x: 1, y: 1 })).toEqual({ x: 500, y: 762 });
});
