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
  expect([lastText(opened).startsWith("上次打开 "), lastText(one("/x")).startsWith("上次修改 "), lastText(one("/x", { changed: 0 }))]).toEqual([true, true, "上次使用时间未知"]);
  expect([idleText(opened, now), idleText(one("/x"), now)]).toEqual(["7 个月未用", "13 个月未用，无打开记录"]);
  const all = [opened, one("/x/大", { size: 9e9 }), one("/x/新", { changed: now }), one("/x/没记", { changed: 0 })];
  const names = (days: number, by: "size" | "idle", least = 1e8) => wanted(all, { least, days, by }, now).map((file) => file.path);
  expect([names(182, "size"), names(182, "idle"), names(0, "size").length, names(0, "size", 1e9)]).toEqual([["/x/大", "/x/看过"], ["/x/大", "/x/看过"], 4, ["/x/大"]]);
});

/** 假消息要等手上这一步完了才送得到，所以分几次等。 */
const settle = async (app: { wait: (ms: number) => Promise<void> }) => { await app.wait(50); await app.wait(250); await app.wait(50); };
const COUNT = { seen: 9, cloud: 1, packages: 0, blocked: 0, read: 1, all: 2 };
/** 假的 Atlas：不真的扫，也不真的移。`hold` 是一直找不完。 */
async function start(command: string, input: object | null, { hold = false, rows = [] as object[] } = {}) {
  const asked: [string, any][] = [];
  const tell = (id: string, what: object) => it.host.send("job", { id, what: { say: what } } as never).catch(() => {});
  /** 一起送的几条先后不定，都到了再送最后那句。 */
  const say = (id: string, all: object[], last?: object) => void setTimeout(() => Promise.all(all.map((what) => tell(id, what))).then(() => { if (last) void tell(id, last); }), 5);
  let going = "";
  const answer = (name: string, act: (data: any) => unknown) => ({ [name]: async (data: any) => { asked.push([name, data]); return act(data) ?? null; } });
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "ui.ask": 0, "settings.all": {}, "commands.hotkeyList": [], "files.pick": ["/x"], "files.space": { all: 1e12, free: 1e11 },
    ...answer("files.same", ({ job }) => { going = job; say(job, [{ began: true }, { step: COUNT }, { group: group(0, one("/x/甲.mov"), one("/x/里/甲.mov", { changed: 5 })) }], hold ? undefined : { step: COUNT, done: true, stopped: false }); }),
    ...answer("files.large", ({ job }) => { going = job; say(job, [{ began: true }, { large: one("/x/旧.zip", { changed: 5, opened: Date.now() - 800 * DAY }) }], { done: true, stopped: false }); }),
    ...answer("files.scan", ({ job }) => { going = job; say(job, [{ began: true }], { files: 7, size: 5e9, blocked: 0, done: !hold }); }),
    ...answer("files.inside", ({ path = "/" }) => ({ path, size: 5e9, small: 0, up: path === "/" ? null : "/", rows: path === "/" ? rows : [] })),
    ...answer("files.enough", () => { say(going, [], { done: true, stopped: true }); }),
...answer("files.tidy", ({ paths }) => [{ moved: { path: paths[0], frees: 3e8 } }]),
    ...answer("job.stop", () => {}),
  };
  const it = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 940, height: 680, host: { handlers } } as never);
  await it.wait(50);
  await it.host.send("run", { command, input } as never);
  await settle(it);
  const names = () => asked.map(([name]) => name);
  return { app: it, asked, names, tell: (what: object) => tell(going, what) };
}
test("不选文件夹不扫；默认不勾；一组勾了一份，剩下的勾不上；点头才移", async () => {
  const { app, asked, names } = await start("desk", null);
  expect(names()).toEqual([]);
  await app.press("label:选择文件夹…");
  await settle(app);
  await app.waitFor("1 组重复文件，最多可释放 300 MB");
  await app.waitFor("选择要移到废纸篓的文件");
  await app.press("label:甲.mov，/x");
  await app.waitFor("保留此份");
  await app.press("label:甲.mov，/x/里").catch(() => {});
  await app.waitFor("已选择 1 个，可释放 300 MB");
  app.onDialog(() => null);
  await app.press("label:移到废纸篓");
  await app.wait(50);
  expect([names(), asked[0]![1].path]).toEqual([["files.same"], "/x"]);
  app.onDialog(() => "移到废纸篓");
  await app.press("label:移到废纸篓");
  await settle(app);
  await app.waitFor("1 个文件已移到废纸篓，清空后可释放 300 MB");
  expect([names().at(-1), asked.at(-1)![1].paths, asked.at(-1)![1].scan === asked[0]![1].scan]).toEqual(["files.tidy", ["/x/甲.mov"], true]);
});
test("能停，找到的留着；另一页要自己点了才找", async () => {
  const { app, names } = await start("desk", { files: ["/x"] }, { hold: true });
  await app.waitFor("正在比对大小相同的文件，已完成 50%");
  await app.press("label:停止");
  await settle(app);
  await app.waitFor("1 组重复文件，最多可释放 300 MB");
  await app.press("role:radio[长期未用]");
  await app.wait(50);
  expect(names()).toEqual(["files.same", "files.enough"]);
  await app.press("label:在“x”中查找");
  await settle(app);
  await app.waitFor("1 个大文件，共 300 MB");
  await app.waitFor("2 年未用");
});
test("中途断了从头再找，以前找到的不重复列；关了窗口就放掉", async () => {
  const { app, names, tell } = await start("desk", { files: ["/x"] });
  await app.waitFor("1 组重复文件，最多可释放 300 MB");
  await tell({ began: true });
  await settle(app);
  await app.waitFor("正在查找重复文件…");
  await tell({ group: group(0, one("/x/甲.mov"), one("/x/里/甲.mov", { changed: 5 })) });
  await settle(app);
  await app.waitFor("1 组重复文件，最多可释放 300 MB");
  await app.window("desk-desk").pressClose();
  await app.wait(50);
  expect(names().at(-1)).toBe("job.stop");
});
test("看占用：一层层问，移走的先问过；断了重扫时说一声", async () => {
  const { app, asked, names, tell } = await start("show", null, { hold: true, rows: [{ name: "影片", size: 4e9, folder: true }] });
  await app.waitFor("影片");
  expect(asked[0]![1].path).toBe("/");
  await app.host.send("key", { key: "down" } as never);
  await app.host.send("act", { title: "打开" } as never);
  await settle(app);
  expect(asked.at(-1)![1].path).toBe("/影片");
  await tell({ began: true });
  await settle(app);
  await app.waitFor("扫描曾中断，正在重新扫描，已检查 0 个文件，磁盘剩余 100 GB");
  await app.host.send("back", {} as never);
  await settle(app);
  await app.host.send("key", { key: "down" } as never);
  await app.host.send("act", { title: "移到废纸篓" } as never);
  await settle(app);
  const moved = asked.find(([name]) => name === "files.tidy");
  expect([moved?.[1].paths, names().includes("job.stop")]).toEqual([["/影片"], false]);
});
