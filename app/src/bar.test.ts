import { expect, test } from "nsh/test";
import { addBars, barsOf, giveMenu, dropMenu, inBar, itemsOf, moreInBar, runOf, showInBar } from "./bar";
import type { Tool } from "./tools";

const command = (id: string, more = {}) => ({ id: `a.b/${id}`, title: id.toUpperCase(), icon: "", keywords: [], ...more });
const tool = (menu?: unknown[]) => ({ id: "a.b", name: "一", folder: "/包", enabled: true, commands: [command("one", { hotkey: "mod+shift+1" }), command("two")], settings: [], menuBar: { menu } }) as unknown as Tool;
const said = (items: ReturnType<typeof itemsOf>): unknown[] => items.map((one) => (one.items ? [one.title, said(one.items)] : one.title || "-"));

test("没排菜单就列命令；排了用工具的，Atlas 的几项一直在最下面", () => {
  const ours = said(itemsOf(tool())).slice(-2);
  expect(said(itemsOf(tool()))).toEqual(["ONE", "TWO", "-", ...ours]);
  const own = itemsOf(tool([{}, { command: "two" }, {}, { command: "别的系统才有" }, {}, { title: "更多", items: [{ command: "one", text: "5\n6", title: "五" }, {}] }, { title: "空的", items: [{ command: "没有" }] }]));
  expect(said(own)).toEqual(["TWO", "-", ["更多", ["五"]], "-", ...ours]);
  expect(runOf(own[2]!.items![0]!.id)).toEqual({ command: "a.b/one", text: "5\n6" });
});

test("运行时给的换掉清单里的，停了就回去；快捷键跟着用户设的", () => {
  const one = tool([{ command: "one" }]);
  expect(itemsOf(one)[0]!.keys).toBe("mod+shift+1");
  giveMenu("a.b", [{ id: "atlas", title: "冒充" }]);
  // 工具的编号都带前缀，不会当成 Atlas 自己的
  expect(itemsOf(one)[0]).toMatchObject({ id: "own:atlas", title: "冒充" });
  dropMenu("a.b");
  expect(said(itemsOf(one))[0]).toBe("ONE");
});

test("每一项都有图标：没写的用命令自己的，写了系统符号的不换", () => {
  const one = { ...tool([{ command: "one" }, { command: "two", symbol: "timer" }, {}]), commands: [command("one", { icon: "/包/assets/one.svg" }), command("two", { icon: "/包/assets/two.svg" })] } as Tool;
  expect(itemsOf(one)[0]!.icon).toBe("/包/assets/one.svg");
  expect(itemsOf(one)[1]!.symbol).toBe("timer");
  expect(itemsOf(one).filter((row) => row.id && !row.icon && !row.symbol)).toEqual([]);
});

test("几个图标各放各的；运行时加的停了就没有，放没放还记着", () => {
  const one = { ...tool([{ command: "one" }]) } as Tool;
  one.menuBar = { ...one.menuBar, more: [{ id: "net", title: "网速", command: "two", menu: [{ command: "two" }] }] };
  addBars("a.b", [{ id: "net", title: "重名的不要" }, { id: "btc", title: "比特币" }]);
  expect(barsOf(one).map((bar) => [bar.which, bar.title])).toEqual([["", "一"], ["net", "网速"], ["btc", "比特币"]]);
  showInBar("a.b", true, "btc");
  expect([inBar("a.b"), inBar("a.b", "btc"), moreInBar(one)]).toEqual([false, true, ["btc"]]);
  giveMenu("a.b", [{ id: "x", title: "只给这一个" }], "btc");
  expect([said(itemsOf(one))[0], said(itemsOf(one, "net"))[0], said(itemsOf(one, "btc"))[0]]).toEqual(["ONE", "TWO", "只给这一个"]);
  dropMenu("a.b");
  expect([barsOf(one).length, moreInBar(one), inBar("a.b", "btc")]).toEqual([2, [], true]);
  showInBar("a.b", false, "btc");
});

test("菜单能套好几层；彩色图不被命令的图标换掉", () => {
  const one = { ...tool([{ title: "外", items: [{ title: "中", items: [{ command: "one", image: "a.png" }] }] }]), commands: [command("one", { icon: "/包/one.svg" })] } as Tool;
  const inner = itemsOf(one)[0]!.items![0]!.items![0]!;
  expect([inner.id, inner.image, inner.icon]).toEqual(["run:a.b/one", "a.png", undefined]);
});
