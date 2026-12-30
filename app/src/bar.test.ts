import { expect, test } from "nsh/test";
import { giveMenu, dropMenu, itemsOf, runOf } from "./bar";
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
