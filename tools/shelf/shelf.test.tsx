import { expect, open, test } from "nsh/test";

const stage = async (more: object = {}) => {
  const did: [string, any][] = [];
  const note = (name: string, answer: unknown = true) => ({ [name]: (data: any) => { did.push([name, data]); return answer; } });
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", host: { handlers: {
    "tool.ready": null, "tool.alive": null, "ui.set": null, "ui.close": null, "db.run": (steps: any) => steps.map(() => []),
    "settings.all": { shake: true, keep: false }, ...note("shelf.open", null), ...note("shelf.toggle"), ...note("shelf.add"), ...note("shelf.clear"), ...note("job.tell"), ...note("widget.set", null), ...note("ui.toast", null), ...note("tool.problem", null),
    "selection.current": { text: "", files: [] }, ...more,
  } as never } } as never);
  await app.wait(60);
  const send = async (name: string, data: unknown) => { await app.host.send(name, data as never); await app.wait(40); };
  const of = (name: string) => did.filter(([one]) => one === name).map(([, data]) => data);
  return { of, send, run: (command: string, input: unknown = null) => send("run", { command, input }), says: (what: object) => send("job", { id: of("shelf.open").at(-1).job, what }) };
};

test("一启动就开着听晃动，改了设置马上说；不会自己弹出来", async () => {
  const one = await stage();
  expect([one.of("shelf.open").map((data) => data.now), one.of("shelf.toggle").length]).toEqual([[{ shake: true, keep: false }], 0]);
  await one.send("settings", { shake: false, keep: true });
  expect(one.of("job.tell").at(-1)).toEqual({ id: one.of("shelf.open")[0].job, keep: true, data: { shake: false, keep: true } });
  expect(one.of("shelf.open").length).toBe(1);
});
test("有几件写在卡片上，点了就打开", async () => {
  const one = await stage();
  await one.says({ say: { count: 2, handed: ["/tmp/a"] } });
  expect(one.of("widget.set").at(-1).rows).toEqual([{ id: "show", title: "架子上有 2 件" }]);
  await one.send("widget", { id: "show" });
  expect(one.of("shelf.toggle").length).toBe(1);
  await one.says({ say: { count: 0 } });
  expect(one.of("widget.set").at(-1).rows).toEqual([]);
});
test("交来的文件和文字放上去，什么都没选就说一声", async () => {
  const one = await stage();
  await one.run("add", { files: ["/tmp/a"], text: "/tmp/a" });
  await one.run("add", { text: "一句话" });
  expect(one.of("shelf.add")).toEqual([{ paths: ["/tmp/a"], text: "" }, { paths: [], text: "一句话" }]);
  await one.run("add");
  expect([one.of("shelf.add").length, one.of("ui.toast").at(-1)]).toEqual([2, { text: "请先选中文件或文字", failed: true }]);
  await one.run("clear");
  expect(one.of("shelf.clear").length).toBe(1);
});
test("读不出上次的内容要说；断了以后用到再开", async () => {
  const one = await stage();
  await one.says({ say: { problem: "failed:shelf" } });
  expect(one.of("tool.problem").at(-1).text).toContain("无法读取");
  await one.says({ ended: "failed:restarted" });
  await one.run("show");
  expect([one.of("shelf.open").length, one.of("shelf.toggle").length, one.of("tool.problem").at(-1)]).toEqual([2, 1, { text: null }]);
});
