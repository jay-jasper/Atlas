import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";

async function start() {
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: fake({ manifest, settings: { loud: true } }).host });
  await app.host.send("run", { command: "fruit", input: null });
  return app;
}
type App = Awaited<ReturnType<typeof start>>;
const calls = (app: App, name: string) => app.host.calls().filter((c) => c.name === name).map((c) => c.data as Record<string, any>);
const said = (app: App) => calls(app, "ui.toast").map((d) => d.text);
const actions = (app: App) => calls(app, "ui.set").filter((d) => d.actions).at(-1)?.actions.map((a: { title: string }) => a.title);
const key = (app: App, name: string) => app.host.send("key", { key: name });

test("刚打开没有选中项，回车什么都不做", async () => {
  const app = await start();
  expect(actions(app)).toEqual([]);
  await key(app, "enter");
  expect(said(app)).toEqual([]);
});

test("打字后选中第一条，回车执行它", async () => {
  const app = await start();
  await app.host.send("query", { text: "香" });
  expect(actions(app)).toEqual(["吃掉", "只说名字"]);
  expect(app.shows("这是香蕉")).toBe(true);
  await key(app, "enter");
  expect(said(app)).toEqual(["吃了香蕉"]);
  expect(calls(app, "ui.close").length).toBe(1);
});

test("⌘ 加上下键选多条，普通方向键回到一条", async () => {
  const app = await start();
  await key(app, "down");
  await key(app, "mod+down");
  await key(app, "mod+down");
  await key(app, "enter");
  await key(app, "down");
  await key(app, "enter");
  expect(said(app)).toEqual(["吃了苹果、香蕉、梨", "吃了葡萄"]);
});

test("⌘ 加数字直接执行，⌘K 里的事按名字执行", async () => {
  const app = await start();
  await key(app, "mod+3");
  await key(app, "down");
  await app.host.send("act", { title: "只说名字" });
  expect(said(app)).toEqual(["吃了梨", "苹果"]);
});

test("只执行的命令能读到设置，问它还在不在会回答", async () => {
  const app = await start();
  await app.host.send("run", { command: "hello", input: null });
  await app.host.send("settings", { loud: false });
  await app.host.send("run", { command: "hello", input: null });
  expect(said(app)).toEqual(["你好！！", "你好"]);
  await app.host.send("ping", null);
  expect(calls(app, "tool.alive").length).toBe(1);
});

test("没写设置界面的，也有一个现成的设置窗口", async () => {
  const atlas = fake({
    manifest, settings: { loud: true },
    "settings.list": [{ id: "loud", type: "switch", title: "大声", options: [], value: true }], "commands.hotkeyList": [{ id: "fruit", title: "水果", keys: "", problem: null }],
  });
  const app = await open("./App.tsx", { platform: "macos", width: 580, height: 640, host: atlas.host });
  await app.host.send("configure", null as never);
  await app.waitFor("role:switch[大声]");
  expect(app.shows("label:水果的快捷键")).toBe(true);
  await app.press("role:switch[大声]");
  expect(atlas.calls("settings.set")).toEqual([{ id: "loud", value: false }]);
});

test("假的 Atlas 照权限拦，没写回答的说缺哪一个", async () => {
  const atlas = fake({ permissions: ["files.read:~/Notes", "network:*.example.com"], handed: ["/tmp/给的"], "files.read": { text: "内容" }, "net.page": { url: "" }, "files.pick": ["/挑的"] });
  const ask = (name: string, data: unknown) => atlas.host.handlers[name]!(data).then(() => "好", (error: Error) => error.message);
  expect(await ask("files.read", { path: "/Users/x/Notes/a.txt" })).toBe("好");
  expect(await ask("files.read", { path: "/tmp/给的/a" })).toBe("好");
  expect(await ask("files.read", { path: "~/Notes2/a" })).toBe("denied:files.read:~/Notes2/a");
  expect(await ask("files.write", { path: "~/Notes/a" })).toBe("denied:files.write:~/Notes/a");
  expect(await ask("files.read", { path: "/挑的/a" })).toBe("denied:files.read:/挑的/a");
  await ask("files.pick", {});
  expect(await ask("files.read", { path: "/挑的/a" })).toBe("好");
  expect(await ask("clipboard.current", null)).toBe("denied:clipboard.read");
  expect([await ask("net.page", { url: "https://a.example.com/x" }), await ask("net.page", { url: "https://example.com.evil.com" })]).toEqual(["好", "denied:network:https://example.com.evil.com"]);
  expect(await ask("image.info", { path: "~/Notes/a.png" })).toBe('failed:fake() 里没写 "image.info" 怎么回答');
  atlas.answer("image.info", { width: 1 });
  expect(await ask("image.info", { path: "~/Notes/a.png" })).toBe("好");
  expect(atlas.calls("files.read").length).toBe(5);
});
