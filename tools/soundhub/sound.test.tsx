import { expect, open, test } from "nsh/test";

const DEVICES = {
  out: [{ id: "spk", name: "内建扬声器", kind: "built-in", now: true, muted: false, canMute: true, volume: 0.4 }, { id: "bt", name: "耳机", kind: "bluetooth", now: false, muted: false, canMute: true, volume: 0.6 }, { id: "agg", name: "多路输出", kind: "aggregate", now: false, muted: false, canMute: false }],
  in: [{ id: "mic", name: "内建麦克风", kind: "built-in", now: true, muted: false, canMute: true, volume: 0.7 }],
};
const APPS = [{ id: "a.music", name: "音乐", icon: "", playing: true }, { id: "a.call", name: "会议", icon: "", playing: false }];
/** 假的程序和数据库：不碰真的声音。 */
async function start(saved: Record<string, unknown> = {}, command?: string) {
  const [programs, sent, cards]: [string[], any[], any[]] = [[], [], []];
  const handlers = {
    "tool.ready": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "widget.set": async (data: unknown) => void cards.push(data),
    "db.run": async (steps: any) => steps.map(({ sql, params }: any) => { if (sql.startsWith("INSERT")) saved[params[0]] = JSON.parse(params[1]); return sql.startsWith("SELECT") && params[0] in saved ? [{ value: JSON.stringify(saved[params[0]]) }] : []; }),
    "program.start": async ({ name }: any) => (programs.push(name), programs.length),
    "program.write": async ({ id, text }: any) => (sent.push({ to: id, ...JSON.parse(text) }), true),
    "program.stop": null,
  };
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 1000, height: 700, host: { handlers } } as never);
  const line = (message: unknown, id = 1) => app.host.send("program.line", { id, line: JSON.stringify(message) } as never);
  await app.wait(80);
  await line({ ready: true });
  await app.wait(50);
  if (command) await app.host.send("run", { command, input: null });
  await line({ devices: DEVICES });
  await line({ apps: APPS });
  await app.wait(80);
  return { app, programs, sent, cards, line, saved };
}

test("只有一个后台程序；没调过应用就什么都不接，开着窗口才勤快地看", async () => {
  const { app, programs, sent } = await start({}, "show");
  expect(programs).toEqual(["soundhub"]);
  expect(sent).toEqual([{ to: 1, order: { out: [], in: [] }, lock: "", soft: -1, wants: {}, look: false }, { to: 1, look: true }]);
  await app.window("desk-show").pressClose();
  await app.wait(80);
  expect(sent.at(-1)).toEqual({ to: 1, look: false });
});
test("调一个应用只说那一个；调回原样就不再记它", async () => {
  const { app, sent, saved } = await start({}, "show");
  await app.press("label:静音 音乐");
  await app.wait(50);
  expect(sent.at(-1).wants).toEqual({ "a.music": { volume: 1, muted: true, device: "", name: "音乐" } });
  await app.press("label:打开 音乐 的声音");
  await app.wait(50);
  expect([sent.at(-1).wants, saved.wants]).toEqual([{}, {}]);
});
test("程序意外重启以后，先后、固定的麦克风、应用音量都再说一遍", async () => {
  const wants = { "a.music": { volume: 0.5, muted: false, device: "" } };
  const { app, sent, line } = await start({ wants, options: { order: { out: ["bt", "spk"], in: [] }, lock: "mic", names: {}, soft: 0.3 } });
  await app.host.send("program.end", { id: 1, code: 1, err: "" });
  await app.wait(80);
  await line({ ready: true }, 2);
  await app.wait(50);
  expect(sent.at(-1)).toEqual({ to: 2, order: { out: ["bt", "spk"], in: [] }, lock: "mic", soft: 0.3, wants, look: false });
});
test("往前排、固定麦克风；首页卡片有设备也有在出声的应用", async () => {
  const { app, sent, cards } = await start({}, "show");
  await app.press("label:耳机 往前排");
  await app.wait(50);
  expect(sent.at(-1).order.out).toEqual(["bt", "spk", "agg"]);
  await app.press("label:一直用 内建麦克风，耳机连上也不换");
  await app.wait(50);
  expect(sent.at(-1)).toEqual({ to: 1, lock: "mic" });
  expect(cards.at(-1).rows.map((row: any) => [row.id, row.note])).toEqual([["show", "40%"], ["mic", "麦克风开着"], ["a.music", "100%"]]);
});
