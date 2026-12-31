import { expect, open, test } from "nsh/test";

const page = (n: number, more: object = {}) => ({ title: `假书签 ${n}`, url: `https://b${n}.test/`, site: `b${n}.test`, folder: "夹", at: 0, browser: "Chrome", ...more });
/** 全是假的：不读浏览器，也不打开网页。 */
async function start(command: string, answer: (words: string) => unknown) {
  const did: [string, any][] = [];
  const note = (name: string, run: (data: any) => unknown = () => true) => ({ [name]: async ({ job, ...data }: any) => { did.push([name, data]); return run(data); } });
  const handlers = {
    "tool.ready": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "job.stop": null,
    ...note("ui.set"), ...note("browser.bookmarks", ({ words }) => answer(words)), ...note("browser.history", ({ words }) => answer(words)), ...note("browser.open"), ...note("system.guide"),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 460, host: { handlers } } as never);
  await app.wait(50);
  await app.host.send("run", { command, input: null });
  await app.wait(80);
  return { app, of: (name: string) => did.filter((one) => one[0] === name).map((one) => one[1]) };
}
const all = (pages: object[], more: object = {}) => ({ pages, total: 3000, failed: [], ...more });

test("打字就去搜，只要搜到的；图标只要一次；慢的旧结果不盖掉新的", async () => {
  let slow = () => {};
  const { app, of } = await start("find", (words) => (words === "慢" ? new Promise((go) => (slow = () => go(all([page(9)])))) : all([page(words ? 2 : 1)], words ? {} : { icons: {} })));
  expect(app.shows("text:假书签 1")).toBe(true);
  await app.host.send("query", { text: "慢" });
  await app.wait(30);
  await app.host.send("query", { text: "快" });
  await app.wait(50);
  slow();
  await app.wait(50);
  expect(of("browser.bookmarks")).toEqual([{ words: "", icons: true }, { words: "慢", icons: false }, { words: "快", icons: false }]);
  expect([app.shows("text:假书签 2"), app.shows("text:假书签 9")]).toEqual([true, false]);
  expect(of("browser.history")).toEqual([]);
});
test("Safari 没权限：说清楚，别的照样给", async () => {
  const { app } = await start("history", () => all([page(1, { at: 1 })], { failed: [{ browser: "Safari", why: "system:disk" }] }));
  expect(app.shows("text:假书签 1")).toBe(true);
  await app.waitFor("没读 Safari 的：要在系统设置的“完全磁盘访问权限”里允许 Atlas。按 ⌘K 可以直接打开那一页");
});
