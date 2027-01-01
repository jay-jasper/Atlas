import { expect, open, test } from "nsh/test";
import { dayOf } from "./logs";

const RUN = '/bin/sh "$HOME/.claude/atlas/claude-line.sh"';
interface World { settings?: any; saved?: Record<string, unknown>; lines?: (from: number) => unknown; list?: (path: string) => unknown }
/** 全是假的：不读记录，不碰 Claude Code 的设置，数据库只记下问了什么。 */
async function start(command: string | null, world: World = {}) {
  const did: [string, any][] = [];
  const saved: Record<string, unknown> = { pricedAt: Date.now(), ...world.saved };
  let settings = world.settings;
  const note = (name: string, run: (data: any) => unknown = () => true) => ({ [name]: async ({ job, ...data }: any) => { did.push([name, data]); return run(data); } });
  const query = ({ sql, params = [] }: { sql: string; params?: any[] }): unknown[] => {
    if (sql.startsWith("SELECT value FROM saved")) return params[0] in saved ? [{ value: JSON.stringify(saved[params[0]]) }] : [];
    if (sql.startsWith("INSERT OR REPLACE INTO saved")) saved[params[0]] = JSON.parse(params[1]);
    if (sql.startsWith("SELECT day")) return [{ day: dayOf(new Date()), model: "claude-x", fresh: 1000, write: 0, long: 0, read: 0, out: 500 }];
    if (sql.startsWith("SELECT model, price")) return [{ model: "claude-x", price: '{"input":0.001,"output":0.002}' }];
    return [];
  };
  const handlers = {
    "tool.ready": null, "tool.left": null, "ui.key": null, "ui.toast": null, "ui.set": null, "settings.all": { low: true }, "widget.set": null, "notify.show": null, "job.stop": null,
    "db.run": async (steps: any[]) => { did.push(["db.run", steps]); return steps.map(query); },
    ...note("files.list", ({ path }) => world.list?.(path) ?? []), ...note("files.lines", ({ from }) => world.lines?.(from)),
    ...note("files.read", ({ path }) => ({ text: path.endsWith("claude-limits") ? `300 85 ${Math.round(Date.now() / 1000) + 3600} ${Math.round(Date.now() / 1000)}\n` : "旧的脚本" })),
    ...note("files.makeDir"), ...note("files.write"), ...note("files.trash", () => ({ undo: null, done: [], failed: [] })),
    ...note("files.json", () => { if (settings === undefined) throw new Error("gone:"); return { values: settings, sha256: "x" }; }),
    ...note("files.setJson", ({ at, value, ...rest }) => {
      if (!rest.try) { settings = JSON.parse(JSON.stringify(settings)); if (at.length > 1) settings.statusLine.command = value; else if (value === undefined) delete settings.statusLine; else settings.statusLine = value; }
      return { minus: [], plus: ["+一行"], ...(rest.try ? { backup: "/假的/backups" } : {}) };
    }),
  };
  const app: any = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 680, height: 700, host: { handlers } } as never);
  await app.wait(150);
  if (command) { await app.host.send("run", { command, input: null }); await app.wait(150); }
  return { app, saved, of: (name: string) => did.filter((one) => one[0] === name).map((one) => one[1]), order: () => did.map((one) => one[0]), settings: () => settings };
}

test("接着上次读，读到的数和读到哪了一起存", async () => {
  const row = { type: "assistant", timestamp: new Date().toISOString(), requestId: "r", "message.id": "m", "message.model": "claude-x", "message.usage.input_tokens": 3, "message.usage.output_tokens": 7 };
  const { app, of } = await start("show", { list: (path) => (path === "~/.claude/projects" ? [{ path: "/假的/a.jsonl", size: 100 }] : []), lines: (from) => (from === 0 ? { rows: [row], next: 60, more: true } : { rows: [], next: 100, more: false }) });
  expect(of("files.lines").slice(0, 2).map((one) => [one.path, one.from, one.has])).toEqual([["/假的/a.jsonl", 0, ['"usage"']], ["/假的/a.jsonl", 60, ['"usage"']]]);
  const [first, second] = of("db.run").filter((steps) => steps.some((one: any) => one.sql.includes("INTO files")));
  expect([first.length, first[1].params.slice(0, 2), second.length, second[0].params.slice(0, 2)]).toEqual([2, ["/假的/a.jsonl", 60], 1, ["/假的/a.jsonl", 100]]);
  expect(JSON.parse(first[0].params[0])).toEqual([["m r", dayOf(new Date()), "claude-x", 3, 0, 0, 0, 7]]);
  expect(app.shows("text:$2.00")).toBe(true);
  // 没连状态行，就不碰那几个文件
  expect([of("files.read"), of("files.json"), of("files.write")]).toEqual([[], [], []]);
});
test("一处都不让读：说清楚，不一遍遍地问", async () => {
  const { app, of } = await start("show", { list: () => { throw new Error("denied:files.read:~/.claude/projects"); } });
  expect(of("files.list").length).toBe(4);
  await app.host.send("run", { command: "show", input: null });
  await app.wait(100);
  expect(of("files.list").length).toBe(4);
  await app.host.send("act", { title: "刷新" });
  await app.wait(100);
  expect(of("files.list").length).toBe(8);
});
test("连上：先给看，点了才写；先放脚本再改设置；还原时反过来", async () => {
  const { app, of, order, saved, settings } = await start("claude", { settings: { statusLine: { type: "command", command: "mine 'x'" } } });
  expect([app.shows("text:+一行"), app.shows("text:备份位置：/假的/backups"), of("files.write").length]).toEqual([true, true, 0]);
  await app.press("label:应用更改");
  await app.wait(150);
  expect(settings().statusLine.command).toBe(`${RUN} 'mine '\\''x'\\'''`);
  expect(saved.linked).toBe(true);
  const did = order().filter((name) => name === "files.write" || name === "files.setJson");
  expect(did.slice(0, 3)).toEqual(["files.setJson", "files.write", "files.setJson"]);
  await app.host.send("leave", null);
  await app.wait(150);
  expect([settings().statusLine.command, saved.linked, of("files.trash")]).toEqual(["mine 'x'", false, [{ paths: ["~/.claude/atlas"] }]]);
});
test("连着的：读额度，脚本旧了就换", async () => {
  const { app, of } = await start("show", { saved: { linked: true } });
  expect(of("files.write").map((one) => one.path)).toContain("~/.claude/atlas/claude-line.sh");
  expect(app.shows("text:剩余 15%")).toBe(true);
});
test("没装 Claude Code", async () => {
  const { app } = await start("claude");
  expect(app.shows("text:这台 Mac 上未安装 Claude Code")).toBe(true);
});
