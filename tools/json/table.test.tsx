// 大窗口走一遍。读表格的小程序是假的，它自己的对错在 rust/ 里测。
import { expect, open, test } from "nsh/test";
import { looksTable, widthOf } from "./sheet";

type Ask = { id: number; do: string } & Record<string, any>;
const ROWS = Array.from({ length: 1000 }, (_, i) => [`${i}0000000000000000001`, i % 2 ? "北京" : "上海"]);
async function shown(input: object | null, answers: Record<string, (ask: Ask) => unknown> = {}) {
  const asked: Ask[] = [];
  const copied: string[] = [];
  const note = () => null;
  const quiet = Object.fromEntries(["tool.ready", "tool.alive", "tool.problem", "ui.set", "ui.window", "ui.open", "ui.toast", "ui.key", "ui.close", "results.set", "program.stop"].map((name) => [name, note]));
  const all: Record<string, (ask: Ask) => unknown> = {
    open: ({ path }) => ({ kind: "table", name: path?.split("/").at(-1) ?? "", rows: ROWS.length, columns: [{ name: "编号", number: true }, { name: "城市", number: false }], json: false, tree: false, base: "", encoding: "GBK", delimiter: ",", odd: 0, openQuote: null }),
    rows: ({ from, to }) => ROWS.slice(from, to).map((row, i) => [String(from + i + 1), ...row]),
    view: ({ filters }) => (filters.length ? 500 : 1000), find: () => [[3, 1]], cell: ({ row, column }) => ({ text: ROWS[row]![column], path: "", row: row + 1, missing: false }),
    copy: () => "一\t二", export: () => ({ name: "单子 2.json", path: "/tmp/单子 2.json" }), ...answers,
  };
  const app = await open("./App.tsx", {
    platform: "macos", locale: "zh-CN", width: 900, height: 600,
    host: { handlers: {
      ...quiet, "settings.all": {}, "settings.list": [], "commands.hotkeyList": [], "selection.current": {}, "files.pick": ["/tmp"], "program.start": 1,
      "clipboard.write": ({ text }: { text: string }) => { copied.push(text); return null; },
      "program.write": ({ text }: { text: string }) => {
        const ask = JSON.parse(text) as Ask;
        asked.push(ask);
        let said: object;
        try { said = { value: all[ask.do]!(ask) }; } catch (error) { said = { error: (error as Error).message }; }
        setTimeout(() => void app.host.send("program.line", { id: 1, line: JSON.stringify({ id: ask.id, ...said }) } as never), 0);
        return true;
      },
    } as never },
  } as never);
  await app.host.send("look", { chinese: true } as never);
  await app.host.send("run", { command: "look", input } as never);
  await app.wait(300);
  return { app, asked, copied, last: (what: string) => asked.filter((ask) => ask.do === what).at(-1) };
}

test("粘贴的一段像不像表格", () => {
  expect(["a,b\n1,2", "名\t城\n张\t京\n", "\"x, y\",1\n\"z\",2", "a;b;c\n1;2;3"].map(looksTable)).toEqual([true, true, true, true]);
  expect(["[1,2]", '{\n"a":1,\n"b":2}', "一句话", "第一行，有逗号\n第二行", "a,b\n只有一格", '"a",'].map(looksTable)).toEqual([false, false, false, false, false, false]);
  expect([widthOf("a", [["1", "x"]], 1), widthOf("a", [["1", "很".repeat(500)]], 1)]).toEqual([64, 320]);
});
test("打开就是表，只要看得见的几行；拖进来换一个文件", async () => {
  const { app, asked, last } = await shown({ files: ["/tmp/单子.csv"] });
  expect([app.shows("text:单子.csv"), app.shows("text:1,000 行，2 列，GBK，逗号"), app.shows("text:00000000000000000001")]).toEqual([true, true, true]);
  expect(last("rows")!.to < 400).toBe(true);
  await app.dropFiles("text:单子.csv", ["file:///tmp/%E5%8F%A6%E4%B8%80%E4%B8%AA.csv"]);
  await app.wait(300);
  expect([asked.filter((ask) => ask.do === "open").at(-1)!.path, app.shows("text:另一个.csv")]).toEqual(["/tmp/另一个.csv", true]);
});
test("点一格看全文，⌘C 复制的是全文，不是截短的", async () => {
  const long = "很长".repeat(400);
  const { app, copied } = await shown({ files: ["/tmp/a.csv"] }, { cell: () => ({ text: long, path: "", row: 1, missing: false }) });
  expect(app.shows("role:button[复制这一格]")).toBe(false);
  await app.press("text:上海 >> nth=0");
  await app.wait(200);
  expect(app.shows("text:第 1 行，城市")).toBe(true);
  await app.keyboard.press("mod+c");
  await app.wait(200);
  expect(copied).toEqual([long]);
});
test("点标题排序：小到大、大到小、还原；筛选、找、导出", async () => {
  const { app, last } = await shown({ files: ["/tmp/a.csv"] });
  const sorts = [];
  for (let i = 0; i < 3; i++) { await app.press("text:城市 >> nth=0"); await app.wait(200); sorts.push(last("view")!.sort); }
  expect(sorts).toEqual([{ column: 1, down: false }, { column: 1, down: true }, null]);
  await app.type("label:在表里找", "北");
  await app.wait(500);
  expect([last("find")!.text, app.shows("text:1 / 1")]).toEqual(["北", true]);
  await app.press("role:button[筛选]");
  await app.type("id:filter", "京");
  await app.wait(600);
  expect([last("view")!.filters, app.shows("text:筛出 500 行")]).toEqual([[{ column: 0, how: "has", text: "京" }], true]);
  await app.press("role:button[去掉这条筛选]");
  await app.wait(300);
  expect(last("view")!.filters).toEqual([]);
});
test("打不开就说为什么，还能再选；排不成表的按层看", async () => {
  const bad = await shown({ files: ["/tmp/a.xlsx"] }, { open: () => { throw new Error("看不了这种文件"); } });
  expect([bad.app.shows("text:看不了这种文件"), bad.app.shows("role:button[选文件]")]).toEqual([true, true]);
  const tree = await shown({ text: '{"a":{"b":1}}' }, { open: ({ text }) => ({ kind: "tree", name: "", text }) });
  expect(tree.app.shows("label:a.b 1")).toBe(true);
  await tree.app.press("role:button[复制路径 a.b]");
  await tree.app.wait(100);
  expect(tree.copied).toEqual(["a.b"]);
});
test("筛过以后去按层看，再回来是整张表", async () => {
  const tree = { kind: "table", name: "a.json", rows: 1000, columns: [{ name: "编号", number: true }, { name: "城市", number: false }], json: true, tree: true, base: "", encoding: "UTF-8", delimiter: ",", odd: 0, openQuote: null };
  const { app, last } = await shown({ files: ["/tmp/a.json"] }, { open: () => tree, text: () => '[{"编号":1}]' });
  await app.press("role:button[筛选]");
  await app.type("id:filter", "京");
  await app.wait(600);
  expect(last("view")!.filters.length).toBe(1);
  await app.press("role:radio[按层看]");
  await app.wait(300);
  await app.press("role:radio[表格]");
  await app.wait(300);
  expect([last("view")!.filters, last("view")!.sort, app.shows("id:filter")]).toEqual([[], null, false]);
});
test("打开窗口时没有选中的，也没有焦点", async () => {
  const { app } = await shown(null);
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  expect([app.shows("text:把文件拖进来"), flat(app.accessibility()).filter((n) => n.selected || (n as { focused?: boolean }).focused).length]).toEqual([true, 0]);
});
