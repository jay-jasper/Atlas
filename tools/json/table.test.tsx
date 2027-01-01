// 大窗口走一遍。Atlas 是假的；读表、筛选、导出的对错在 `app/work/src/table/` 里测。
import { AtlasError } from "atlas-sdk";
import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { looksTable, whyNot, widthOf } from "./sheet";

type Ask = { do: string } & Record<string, any>;
const ROWS = Array.from({ length: 1000 }, (_, i) => [`${i}0000000000000000001`, i % 2 ? "北京" : "上海"]);
const ABOUT = { kind: "table", name: "", rows: ROWS.length, columns: [{ name: "编号", number: true }, { name: "城市", number: false }], json: false, tree: false, base: "", encoding: "GBK", delimiter: ",", odd: 0, openQuote: null, wrong: null };
/** `about` 是打开以后说的；写成字就是打不开，例如 `failed:table.excel`。 */
async function shown(input: object | null, answers: Record<string, (ask: Ask) => unknown> = {}, about: object | string = {}) {
  const all: Record<string, (ask: Ask) => unknown> = {
    rows: ({ from, to }) => ROWS.slice(from, to).map((row, i) => [String(from + i + 1), ...row]),
    view: ({ view }) => (view.filters.length ? 500 : 1000), find: () => [[3, 1]], cell: ({ row, column }) => ({ text: ROWS[row]![column], path: "", row: row + 1, missing: false }),
    copy: () => "一\t二", export: () => ({ name: "单子 2.json", path: "/tmp/out/单子 2.json" }), ...answers,
  };
  let job = "";
  const tell = (what: object, id = job) => app.host.send("job", { id, what } as never);
  const atlas = fake({
    manifest, handed: ["/tmp/in"], "files.pick": ["/tmp/out"],
    "table.open": (data: { job: string; path?: string }) => {
      job = data.job;
      setTimeout(() => void tell(typeof about === "string" ? { ended: about } : { say: { about: { ...ABOUT, name: data.path?.split("/").at(-1) ?? "", ...about } } }, data.job), 0);
    },
    "table.ask": (ask: Ask) => all[ask.do]!(ask),
  });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 900, height: 600, host: atlas.host } as never);
  await app.host.send("run", { command: "look", input } as never);
  await app.wait(300);
  const asked = (what: string) => atlas.calls<Ask>("table.ask").filter((ask) => ask.do === what);
  return { app, atlas, tell, asked, last: (what: string) => asked(what).at(-1), copied: () => atlas.calls("clipboard.write").map((one) => one.text) };
}

test("粘贴的一段像不像表格", () => {
  expect(["a,b\n1,2", "名\t城\n张\t京\n", "\"x, y\",1\n\"z\",2", "a;b;c\n1;2;3"].map(looksTable)).toEqual([true, true, true, true]);
  expect(["[1,2]", '{\n"a":1,\n"b":2}', "一句话", "第一行，有逗号\n第二行", "a,b\n只有一格", '"a",'].map(looksTable)).toEqual([false, false, false, false, false, false]);
  expect([widthOf("a", [["1", "x"]], 1), widthOf("a", [["1", "很".repeat(500)]], 1)]).toEqual([64, 320]);
});
test("打开就是表，只要看得见的几行；拖进来换一个文件", async () => {
  const { app, atlas, last } = await shown({ files: ["/tmp/in/单子.csv"] });
  expect([app.shows("text:单子.csv"), app.shows("text:1,000 行，2 列，GBK，逗号"), app.shows("text:00000000000000000001")]).toEqual([true, true, true]);
  expect(last("rows")!.to < 400).toBe(true);
  await app.dropFiles("text:单子.csv", ["file:///tmp/in/%E5%8F%A6%E4%B8%80%E4%B8%AA.csv"]);
  await app.wait(300);
  expect([atlas.calls("table.open").map((one) => one.path), app.shows("text:另一个.csv")]).toEqual([["/tmp/in/单子.csv", "/tmp/in/另一个.csv"], true]);
  expect(atlas.calls("job.stop").length).toBe(1); // 前一张放掉了
});
test("点一格看全文，⌘C 复制的是全文，不是截短的", async () => {
  const long = "很长".repeat(400);
  const { app, copied } = await shown({ files: ["/tmp/in/a.csv"] }, { cell: () => ({ text: long, path: "", row: 1, missing: false }) });
  expect(app.shows("role:button[复制单元格]")).toBe(false);
  await app.press("text:上海 >> nth=0");
  await app.wait(200);
  expect(app.shows("text:第 1 行，城市")).toBe(true);
  await app.keyboard.press("mod+c");
  await app.wait(200);
  expect(copied()).toEqual([long]);
});
test("点标题排序：小到大、大到小、还原；筛选、找", async () => {
  const { app, last } = await shown({ files: ["/tmp/in/a.csv"] });
  const sorts = [];
  for (let i = 0; i < 3; i++) { await app.press("text:城市 >> nth=0"); await app.wait(200); sorts.push(last("view")!.view.sort); }
  expect(sorts).toEqual([{ column: 1, down: false }, { column: 1, down: true }, null]);
  await app.type("label:在表格中查找", "北");
  await app.wait(500);
  expect([last("find")!.text, app.shows("text:1 / 1")]).toEqual(["北", true]);
  await app.press("role:button[筛选]");
  await app.type("id:filter", "京");
  await app.wait(600);
  expect([last("view")!.view.filters, app.shows("text:500 行符合条件")]).toEqual([[{ column: 0, how: "has", text: "京" }], true]);
  await app.press("role:button[移除筛选条件]");
  await app.wait(300);
  expect(last("view")!.view.filters).toEqual([]);
});
test("打不开就说为什么，还能再选；排不成表的按层看", async () => {
  const bad = await shown({ files: ["/tmp/in/a.xlsx"] }, {}, "failed:table.excel");
  expect([bad.app.shows("text:不支持此类文件。支持 CSV、TSV 和 JSON，Excel 表格请先另存为 CSV"), bad.app.shows("role:button[选择文件…]")]).toEqual([true, true]);
  const why = ([["limit", "314572800"], ["failed", "line 7"], ["failed", "table.empty"]] as const).map(([code, detail]) => whyNot(new AtlasError(code, detail)));
  expect(why).toEqual(["文件过大，最大支持 300 MB", "第 7 行附近有错误，不是有效的 JSON", "文件中没有内容"]);
  const tree = await shown({ text: '{"a":{"b":1}}' }, { text: () => '{"a":{"b":1}}' }, { kind: "tree", rows: 0, columns: [], json: true, tree: true });
  expect([tree.app.shows("label:a.b 1"), tree.atlas.calls("job.stop").length]).toEqual([true, 1]);
  await tree.app.press("role:button[复制路径 a.b]");
  await tree.app.wait(100);
  expect(tree.copied()).toEqual(["a.b"]);
});
test("换编码和标题行会按新的重新读；写错了的提示", async () => {
  const { app, atlas } = await shown({ files: ["/tmp/in/a.csv"] }, {}, { odd: 2 });
  expect(app.shows("text:2 行的列数与标题不一致")).toBe(true);
  await app.press("role:button[读取方式]");
  await app.chooseMenuItem("第一行是标题");
  await app.wait(300);
  await app.press("role:button[读取方式]");
  await app.chooseMenuItem("编码 > Big5");
  await app.wait(300);
  expect(atlas.calls("table.open")).toEqual([{ path: "/tmp/in/a.csv" }, { path: "/tmp/in/a.csv", headless: true }, { path: "/tmp/in/a.csv", headless: true, encoding: "Big5" }]);
});
test("导出到选的文件夹；太多了不能复制，请用导出", async () => {
  const { app, atlas, last } = await shown({ files: ["/tmp/in/a.csv"] }, { copy: () => { throw new Error("limit:16777216"); } });
  await app.press("role:button[导出]");
  await app.chooseMenuItem("JSON");
  await app.wait(200);
  expect([last("export")!.as, last("export")!.folder, app.shows("text:已保存：单子 2.json")]).toEqual(["json", "/tmp/out", true]);
  await app.press("text:上海 >> nth=0");
  await app.wait(200);
  await app.press("role:button[复制整行]");
  await app.wait(200);
  expect(atlas.toasts()).toEqual(["所选内容过多，无法复制。请使用“导出”保存为文件"]);
});
test("程序断了自己重读：筛选和选中的都还在；列变了从头来，救不回来就请用户重新打开", async () => {
  const { app, tell, asked, last } = await shown({ files: ["/tmp/in/a.csv"] });
  await app.press("role:button[筛选]");
  await app.type("id:filter", "京");
  await app.wait(600);
  await app.press("text:上海 >> nth=0");
  await app.wait(200);
  const before = ["view", "rows", "cell"].map((what) => asked(what).length);
  await tell({ say: { about: { ...ABOUT, name: "a.csv", rows: 1200 } } });
  await app.wait(300);
  expect(["view", "rows", "cell"].map((what, i) => asked(what).length > before[i]!)).toEqual([true, true, true]);
  expect([last("view")!.view.filters.length, app.shows("text:1,200 行，2 列，GBK，逗号"), app.shows("id:filter"), app.shows("text:第 1 行，城市")]).toEqual([1, true, true, true]);
  await tell({ say: { about: { ...ABOUT, name: "a.csv", columns: [{ name: "别的", number: false }] } } });
  await app.wait(400);
  expect([last("view")!.view.filters, app.shows("id:filter")]).toEqual([[], false]);
  await tell({ ended: "failed:restarted" });
  await app.wait(100);
  expect([app.shows("text:读取程序已停止，请重新打开文件"), app.shows("role:button[选择文件…]")]).toEqual([true, true]);
});
test("筛过以后去按层看，再回来是整张表", async () => {
  const { app, last } = await shown({ files: ["/tmp/in/a.json"] }, { text: () => '[{"编号":1}]' }, { json: true, tree: true });
  await app.press("role:button[筛选]");
  await app.type("id:filter", "京");
  await app.wait(600);
  expect(last("view")!.view.filters.length).toBe(1);
  await app.press("role:radio[层级]");
  await app.wait(300);
  await app.press("role:radio[表格]");
  await app.wait(300);
  expect([last("view")!.view.filters, last("view")!.view.sort, app.shows("id:filter")]).toEqual([[], null, false]);
});
test("打开窗口时没有选中的，也没有焦点", async () => {
  const { app } = await shown(null);
  type Node = NonNullable<ReturnType<typeof app.accessibility>>;
  const flat = (node: Node | null): Node[] => (node ? [node, ...(node.children ?? []).flatMap(flat)] : []);
  expect([app.shows("text:将文件拖到这里"), flat(app.accessibility()).filter((n) => n.selected || (n as { focused?: boolean }).focused).length]).toEqual([true, 0]);
});
