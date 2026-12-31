import { expect, open, test } from "nsh/test";

const NOW = Date.now();
/** 全是假的：不碰真的 Claude、Codex，也不碰终端。`say` 是钩子写了新的。 */
async function start(settings: Record<string, unknown> = {}) {
  const did: string[] = [];
  const heard: Record<string, string> = {};
  const link = { claude: { installed: true, on: false, old: false, version: "2.1.335" }, codex: { installed: false, on: false, old: false, version: "" } };
  const world = { front: "", procs: [{ pid: 30, parent: 20, name: "claude", path: "/bin/claude", started: "1", at: 0, tty: "/dev/ttys001" }] as object[] };
  const stays = (name: string) => async ({ job }: any) => { heard[name] = job; did.push(name); return null; };
  const handlers = {
    "tool.ready": null, "tool.left": null, "ui.set": null, "ui.key": null, "ui.toast": async ({ text }: any) => void did.push(text), "widget.set": null, "activity.set": null, "notify.close": null, "settings.all": settings, "db.run": async (steps: any) => steps.map(() => []),
    "notify.show": async ({ title }: any) => (did.push(title), null),
    "agents.onSessions": stays("agents.onSessions"), "apps.onChange": stays("apps.onChange"), "system.onBattery": stays("system.onBattery"), "system.awake": async (data: any) => { await stays("system.awake")(data); void app.host.send("job", { id: data.job, what: { say: true } }); return null; },
    "job.stop": async ({ id }: any) => void did.push(`stop ${Object.entries(heard).find(([, job]) => job === id)?.[0]}`),
    "agents.look": async ({ who }: any) => ({ ...link[who as "claude"] }), "agents.connect": async ({ who }: any) => { did.push(`connect ${who}`); link[who as "claude"].on = true; return null; }, "agents.disconnect": async ({ who }: any) => (did.push(`disconnect ${who ?? "all"}`), null),
    "agents.forget": async ({ id }: any) => (did.push(`forget ${id}`), null),
    "processes.list": async () => world.procs, "apps.inTerminal": async ({ pid }: any) => (pid ? world.front : ""), "apps.focusTerminal": async ({ pid }: any) => (did.push(`focus ${pid}`), { tab: true, app: "终端" }),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 480, host: { handlers } } as never);
  await app.wait(100);
  const say = async (name: string, what: unknown) => { await app.host.send("job", { id: heard[name], what: { say: what } }); await app.wait(100); };
  const note = (event: string, at: number) => say("agents.onSessions", [{ id: "s", who: "claude", event, kind: "", pid: 30, folder: "/w/shop", at: NOW + at, tmux: "", wezterm: "", kitty: "" }]);
  return { app, did, world, say, note };
}

test("没有会话就不听别的；做完了说一声，点一下就过去", async () => {
  const { app, did, say, note } = await start();
  await say("agents.onSessions", []);
  expect(did).toEqual(["agents.onSessions"]);
  await note("UserPromptSubmit", 1000);
  await note("Stop", 2000);
  expect(did).toContain("Claude Code 做完了");
  expect(did).toContain("apps.onChange");
  await app.host.send("run", { command: "go", input: null });
  await app.wait(100);
  expect(did).toContain("focus 30");
});
test("正看着的不提醒；进程没了就收走，也不再听", async () => {
  const { did, world, say, note } = await start();
  await note("UserPromptSubmit", 1000);
  world.front = "tab";
  await note("Stop", 2000);
  expect(did).not.toContain("Claude Code 做完了");
  world.procs = [];
  await say("apps.onChange", { what: "front", app: {} });
  expect(did).toContain("forget s");
  expect(did.at(-1)).toBe("stop apps.onChange");
});
test("在忙才不让睡，忙完就放开；没打开这项就不碰", async () => {
  const { did, say, note } = await start({ awake: true });
  await note("UserPromptSubmit", 1000);
  await say("system.onBattery", { percent: 80, plugged: true, charging: false });
  expect(did).toContain("system.awake");
  await note("Stop", 2000);
  expect(did).toContain("stop system.awake");
  expect(did).toContain("stop system.onBattery");
  const off = await start();
  await off.note("UserPromptSubmit", 1000);
  expect(off.did).toEqual(["agents.onSessions"]);
});
test("连接、停用以前去掉", async () => {
  const { app, did } = await start();
  await app.host.send("run", { command: "setup", input: null });
  await app.wait(100);
  expect(app.shows("text:这台电脑上没装")).toBe(true);
  await app.press("label:连接");
  await app.wait(100);
  expect(did).toContain("connect claude");
  await app.waitFor("已连上");
  await app.host.send("leave", null);
  await app.wait(100);
  expect(did).toContain("disconnect all");
});
