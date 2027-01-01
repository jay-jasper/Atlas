import { fake } from "atlas-sdk/test";
import { expect, open, test } from "nsh/test";
import manifest from "./atlas.json";
import { barNow, menuOf } from "./bar";
import type { Session, State } from "./flow";

const PLACE = { icon: { x: 900, y: 0, width: 60, height: 24 }, screen: { x: 0, y: 0, width: 1440, height: 900 } };
const ICON = { icon: "assets/bar.svg" };
const one = (state: State, id: string, at = 1): Session => ({ id, who: "claude", state, folder: "/w/shop", at, front: "" });
/** 全是假的：不碰真的会话和终端。 */
async function start(placed = true) {
  const jobs: Record<string, string> = {};
  const stays = (name: string) => (data: any) => { jobs[name] = data.job; return null; };
  const atlas = fake({
    manifest, "agents.onSessions": stays("agents.onSessions"), "apps.onChange": stays("apps.onChange"), "apps.inTerminal": "", "apps.focusTerminal": { tab: true, app: "终端" }, "notify.show": true, "ui.open": null,
    "processes.list": [{ pid: 30, parent: 20, name: "claude", path: "/bin/claude", started: "1", at: 0, tty: "/dev/ttys001" }],
  });
  const app = await open("./App.tsx", { platform: "macos", width: 800, height: 440, host: atlas.host });
  await app.host.send("look", { chinese: true, bar: placed } as never);
  await app.wait(100);
  const send = async (name: string, data: object) => { await app.host.send(name, data as never); await app.wait(100); };
  const note = (event: string) => send("job", { id: jobs["agents.onSessions"], what: { say: [{ id: "s", who: "claude", event, kind: "", pid: 30, folder: "/w/shop", at: Date.now(), tmux: "", wezterm: "", kitty: "" }] } });
  return { app, atlas, send, note, end: () => send("job", { id: jobs["agents.onSessions"], what: { ended: "failed:stopped" } }), bar: () => atlas.calls("menuBar.set").at(-1) };
}

test("没放到菜单栏：有会话在等也不画", async () => {
  const { atlas, note } = await start(false);
  await note("PermissionRequest");
  expect([atlas.calls("menuBar.set"), atlas.calls("menuBar.menu")]).toEqual([[], []]);
});
test("等你的橙、出错的红、做完没看的绿；看过的和在忙的不写数字", () => {
  const all = [one("waiting", "a"), one("waiting", "b"), one("failed", "c"), one("done", "d"), one("done", "e", 5), one("working", "f")];
  const shown = barNow(all, { e: 5 });
  expect([shown.parts, shown.small]).toEqual([[ICON, { text: "2", color: "orange" }, { text: "1", color: "red" }, { text: "1", color: "green" }], { text: "2", color: "orange" }]);
  expect(shown.tip).toBe("AI 会话\n2 个正在等待你\n1 个出错\n1 个已完成，未查看\n1 个运行中");
  expect([barNow([one("working", "a")], {}).parts, barNow([], {}).tip]).toEqual([undefined, "没有打开的 AI 会话"]);
});
test("中键去最该看的那个，去了就不再算；读不到时说明原因", async () => {
  const { atlas, send, note, end, bar } = await start();
  await send("barMiddle", {});
  expect(atlas.calls("apps.focusTerminal")).toEqual([]);
  await note("UserPromptSubmit");
  await note("Stop");
  expect(bar().parts[1]).toEqual({ text: "1", color: "green" });
  await send("barMiddle", {});
  expect([atlas.calls("apps.focusTerminal").length, bar().parts]).toEqual([1, undefined]);
  await end();
  expect(bar().parts[1]).toEqual({ symbol: "exclamationmark.triangle" });
});
test("小窗列出会话，点一个回到它的终端；右键能开防止睡眠", async () => {
  const { app, atlas, send, note } = await start();
  await send("bar", PLACE);
  expect(app.shows("role:button[连接…]")).toBe(true);
  await note("PermissionRequest");
  await app.press("role:button[shop Claude Code 正在等待你]");
  await app.wait(100);
  expect(atlas.calls("apps.focusTerminal").length).toBe(1);
  await send("barItem", { id: "awake" });
  expect(atlas.calls("settings.set")).toEqual([{ id: "awake", value: true }]);
  expect(menuOf(true, false).filter((one) => typeof one !== "string" && !one.symbol)).toEqual([]);
});
