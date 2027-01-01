import { expect, open, test } from "nsh/test";

const FILES = ["/照片/IMG 1.jpg", "/照片/IMG 2.jpg", "/照片/说明.txt"];
/** 全是假的：不碰文件。 */
async function start(refuse = "") {
  const did: [string, any][] = [];
  const note = (name: string, run: (data: any) => unknown = () => true) => ({ [name]: async (data: any) => { did.push([name, data]); return run(data); } });
  const handlers = {
    "tool.ready": null, "ui.key": null, "ui.set": null, "settings.all": {},
    ...note("files.info", ({ paths }) => paths.map((path: string) => ({ path, made: new Date(2026, 0, 5).getTime(), ...(path.endsWith("1.jpg") ? { taken: "2019-03-04" } : {}) }))),
    ...note("files.rename", ({ plan }) => { if (refuse) throw new Error(refuse); return plan.map((one: any) => `/照片/${one.name}`); }),
    ...note("files.undoRename", () => 2), ...note("files.reveal"), ...note("ui.toast"),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 700, host: { handlers } } as never);
  await app.wait(50);
  const of = (name: string) => did.filter((one) => one[0] === name).map((one) => one[1]);
  const run = async (command: string, input: object | null = null) => { await app.host.send("run", { command, input }); await app.wait(100); };
  const act = async (title: string) => { await app.host.send("act", { title }); await app.wait(80); };
  return { app, of, run, act };
}

test("先看结果再改：照片用拍摄那天，别的用创建那天；只交出名字变了的", async () => {
  const { app, of, run, act } = await start();
  await run("names", { files: FILES });
  expect([of("files.info")[0].paths, of("files.info")[0].taken]).toEqual([FILES, true]);
  await app.type("id:find", "IMG");
  await app.type("id:to", "{日期}");
  await app.wait(50);
  expect(app.shows("text:2019-03-04 1.jpg") && app.shows("text:2026-01-05 2.jpg") && app.shows("text:不变")).toBe(true);
  await act("重新命名 2 个");
  expect(of("files.rename")[0].plan).toEqual([{ from: FILES[0], name: "2019-03-04 1.jpg" }, { from: FILES[1], name: "2026-01-05 2.jpg" }]);
  expect(app.shows("text:未更改")).toBe(true);
  await act("在访达中显示");
  expect(of("files.reveal")).toEqual([{ paths: ["/照片/2019-03-04 1.jpg", "/照片/2026-01-05 2.jpg"] }]);
});
test("有一个不成就说清楚，什么都没改；撤销说改回了几个", async () => {
  const { app, of, run, act } = await start("failed:taken 新.jpg");
  await run("names", { files: [FILES[0]] });
  await app.type("id:to", "新");
  await app.wait(50);
  await act("重新命名 1 个");
  expect(app.shows("text:新.jpg 已存在，没有重命名任何文件")).toBe(true);
  await run("undo");
  expect([of("files.undoRename").length, of("ui.toast").at(-1).text]).toEqual([1, "已恢复 2 个文件的原名称"]);
});
