import { expect, open, test } from "nsh/test";
import { canPick, type Group, idleText, keepOldest, last, lastText, type One, spare, wanted, without } from "./data";

const DAY = 86_400_000;
const one = (path: string, more: Partial<One> = {}): One => ({ path, size: 3e8, frees: 3e8, changed: Date.now() - 400 * DAY, tied: false, shared: false, ...more });
const group = (id: number, ...files: One[]): Group => ({ id, size: 3e8, files });
test("每组至少留一份；有别的名字的不给勾；最多能腾多少", () => {
  const [a, b, c] = [one("/x/a"), one("/x/b", { changed: 5 }), one("/x/c", { tied: true, frees: 0 })];
  const pair = group(1, a, b);
  expect([canPick(pair, a, {}), canPick(pair, b, { "/x/a": true }), canPick(pair, a, { "/x/a": true }), canPick(group(1, a, c), c, {})]).toEqual([true, false, true, false]);
  expect([spare(pair), spare(group(1, a, b, c))]).toEqual([3e8, 6e8]);
  expect(keepOldest([pair, group(2, a, c), group(3, one("/y/1", { shared: true }), one("/y/2", { changed: 1 }))])).toEqual({ "/x/a": true });
  expect(without([pair], { "/x/a": true })).toEqual([]);
});
test("多久没动：写清是打开还是修改，没有记录就说不知道", () => {
  const now = Date.now();
  const opened = one("/x/看过", { opened: now - 200 * DAY });
  expect([last(opened)!.kind, last(one("/x", { added: now }))!.kind, last(one("/x", { changed: 0 }))]).toEqual(["opened", "added", null]);
  expect([lastText(opened).startsWith("上次打开 "), lastText(one("/x")).startsWith("上次修改 "), lastText(one("/x", { changed: 0 }))]).toEqual([true, true, "不知道上次什么时候用过"]);
  expect([idleText(opened, now), idleText(one("/x"), now)]).toEqual(["7 个月没动", "13 个月没动，有没有打开过不知道"]);
  const all = [opened, one("/x/大", { size: 9e9 }), one("/x/新", { changed: now }), one("/x/没记", { changed: 0 })];
  const names = (days: number, by: "size" | "idle", least = 1e8) => wanted(all, { least, days, by }, now).map((file) => file.path);
  expect([names(182, "size"), names(182, "idle"), names(0, "size").length, names(0, "size", 1e9)]).toEqual([["/x/大", "/x/看过"], ["/x/大", "/x/看过"], 4, ["/x/大"]]);
});

/** 假消息要等手上这一步完了才送得到，所以分几次等。 */
const settle = async (app: { wait: (ms: number) => Promise<void> }) => { await app.wait(50); await app.wait(250); await app.wait(50); };
/** 假的程序：不真的扫，也不真的移。 */
async function start(input: object | null, hold = false) {
  const [sent, started]: [any[], string[][]] = [[], []];
  const line = (message: unknown) => it.host.send("program.line", { id: started.length, line: JSON.stringify(message) } as never).catch(() => {});
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "files.pick": ["/x"],
    "program.start": async ({ args }: any) => started.push(args), "program.stop": null,
    "program.write": async ({ text }: any) => {
      const m = JSON.parse(text);
      sent.push(m);
      // 一起送的几条先后不定，都到了再送最后那句
      const tell = (all: object[], last?: object) => Promise.all(all.map(line)).then(() => { if (last) void line(last); });
      setTimeout(() => {
        if (m.find === "twins") void tell([{ step: { seen: 9, cloud: 1, packages: 0, blocked: 0, read: 1, all: 2 } }, { group: group(0, one("/x/甲.mov"), one("/x/里/甲.mov", { changed: 5 })) }], hold ? undefined : { done: true, stopped: false });
        if (m.find === "large") void tell([{ large: one("/x/旧.zip", { changed: 5, opened: Date.now() - 800 * DAY }) }], { done: true, stopped: false });
        if (m.stop) void tell([], { done: true, stopped: true });
        if (m.trash) void tell([{ moved: { path: m.trash[0], frees: 3e8 } }], { tidied: true, stopped: false });
      }, 5);
      return true;
    },
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 940, height: 680, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command: "desk", input } as never);
  await settle(it);
  return { app: it, sent, started };
}
test("不选文件夹不扫；默认不勾；一组勾了一份，剩下的勾不上；点头才移", async () => {
  const { app, sent, started } = await start(null);
  expect(started).toEqual([]);
  await app.press("label:选文件夹");
  await settle(app);
  await app.waitFor("1 组一模一样的，最多能腾出 300 MB");
  await app.waitFor("勾上要移走的");
  await app.press("label:甲.mov，/x");
  await app.waitFor("留着这一份");
  await app.press("label:甲.mov，/x/里").catch(() => {});
  await app.waitFor("勾了 1 个，能腾出 300 MB");
  app.onDialog(() => null);
  await app.press("label:移到废纸篓");
  await app.wait(50);
  expect(sent).toEqual([{ find: "twins", path: "/x" }]);
  app.onDialog(() => "移到废纸篓");
  await app.press("label:移到废纸篓");
  await settle(app);
  await app.waitFor("1 个进了废纸篓，清空以后腾出 300 MB");
  expect(sent[1]).toEqual({ trash: ["/x/甲.mov"] });
});
test("能停，找到的留着；另一页要自己点了才找", async () => {
  const { app, sent } = await start({ files: ["/x"] }, true);
  await app.waitFor("大小一样的正在比内容，比了 50%");
  await app.press("label:停下");
  await settle(app);
  await app.waitFor("1 组一模一样的，最多能腾出 300 MB");
  await app.press("role:radio[很久没动的]");
  await app.wait(50);
  expect(sent.length).toBe(2);
  await app.press("label:在“x”里找");
  await settle(app);
  await app.waitFor("1 个大文件，一共 300 MB");
  await app.waitFor("2 年没动");
});
