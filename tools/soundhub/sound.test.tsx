import { expect, open, test } from "nsh/test";

const DEVICES = {
  out: [{ id: "spk", name: "内建扬声器", kind: "built-in", now: true, muted: false, canMute: true, volume: 0.4 }, { id: "bt", name: "耳机", kind: "bluetooth", now: false, muted: false, canMute: true, volume: 0.6 }, { id: "agg", name: "多路输出", kind: "aggregate", now: false, muted: false, canMute: false }],
  in: [{ id: "mic", name: "内建麦克风", kind: "built-in", now: true, muted: false, canMute: true, volume: 0.7 }],
};
const APPS = [{ id: "a.music", name: "音乐", icon: "", playing: true }, { id: "a.call", name: "会议", icon: "", playing: false }];
/** 假的 Atlas 和数据库：不碰真的声音。`opened` 是接上时说的，`sent` 是后来又说的。 */
async function start(saved: Record<string, unknown> = {}, command?: string, handlers: object = {}, mixes = true, os = "macos") {
  const [opened, sent, cards]: [Record<string, any>, any[], any[]] = [{}, [], []];
  const name = (id: string) => Object.keys(opened).find((one) => opened[one].job === id)!;
  const app = await open("./App.tsx", { platform: os, locale: "zh-CN", width: 1000, height: 700, host: { handlers: {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.window": null, "ui.key": null, "ui.toast": null, "settings.all": {}, "commands.hotkeyList": [], "widget.set": async (data: unknown) => void cards.push(data),
    "db.run": async (steps: any) => steps.map(({ sql, params }: any) => { if (sql.startsWith("INSERT")) saved[params[0]] = JSON.parse(params[1]); return sql.startsWith("SELECT") && params[0] in saved ? [{ value: JSON.stringify(saved[params[0]]) }] : []; }),
    "audio.onDevices": async (data: any) => { opened.devices = data; return null; }, "audio.mixer": async (data: any) => { opened.mixer = data; return null; },
    "audio.setDevice": async ({ job, ...data }: any) => { sent.push(data); return true; },
    "job.tell": async ({ id, data, keep }: any) => (sent.push({ to: name(id), keep, ...data }), true),
    ...handlers,
  } } } as never);
  const say = (to: string, what: object) => app.host.send("job", { id: opened[to]!.job, what: { say: what } } as never);
  await app.waitUntil(() => Boolean(opened.devices && (opened.mixer || !mixes)));
  if (command) await app.host.send("run", { command, input: null });
  await say("devices", { devices: DEVICES });
  if (opened.mixer) await say("mixer", { apps: APPS });
  await app.wait(80);
  return { app, opened, sent, cards, say, saved };
}

test("没调过应用就什么都不接，开着窗口才勤快地看", async () => {
  const { app, opened, sent } = await start({}, "show");
  expect([opened.devices.now, opened.mixer.now.wants]).toEqual([{ order: { out: [], in: [] }, lock: "", soft: -1 }, {}]);
  expect(sent).toEqual([{ to: "mixer", keep: true, looking: true }]);
  await app.window("desk-show").pressClose();
  await app.wait(80);
  expect(sent.at(-1)).toEqual({ to: "mixer", keep: true, looking: false });
});
test("调一个应用只说应用的；调回原样就不再记它", async () => {
  const { app, sent, saved } = await start({}, "show");
  await app.press("label:静音 音乐");
  await app.wait(50);
  expect(sent.at(-1).wants).toEqual({ "a.music": { volume: 1, muted: true, device: "", name: "音乐" } });
  await app.press("label:取消静音 音乐");
  await app.wait(50);
  expect([sent.at(-1).wants, saved.wants]).toEqual([{}, {}]);
});
test("记着的先后、固定的麦克风、应用音量，一打开工具就说；换设备直接去换", async () => {
  const wants = { "a.music": { volume: 0.5, muted: false, device: "" } };
  const { app, opened, sent } = await start({ wants, options: { order: { out: ["bt", "spk"], in: [] }, lock: "mic", names: {}, soft: 0.3 } }, "show");
  expect([opened.devices.now, opened.mixer.now.wants]).toEqual([{ order: { out: ["bt", "spk"], in: [] }, lock: "mic", soft: 0.3 }, wants]);
  await app.press("label:静音 耳机");
  await app.wait(50);
  expect(sent.at(-1)).toEqual({ way: "out", id: "bt", mute: true });
});
test("没答应看各应用，设备照样能用；没调成的写成话", async () => {
  const refused = await start({}, "show", { "audio.mixer": async () => { throw new Error("denied:audio.mix"); } }, false);
  await refused.app.waitFor("正在通过“内建扬声器”播放");
  const { app, say } = await start({}, "show");
  await say("mixer", { apps: [{ ...APPS[0]!, failed: "unsupported:macos 14.2" }] });
  await app.waitFor("调节失败");
  expect(app.count("label:需要 macOS 14.2 或更高版本")).toBe(1);
});
test("往前排、固定麦克风；首页卡片有设备也有在出声的应用", async () => {
  const { app, sent, cards } = await start({}, "show");
  await app.press("label:上移 耳机");
  await app.wait(50);
  expect(sent.at(-1).order.out).toEqual(["bt", "spk", "agg"]);
  await app.press("label:固定使用 内建麦克风，连接耳机时也不切换");
  await app.wait(50);
  expect(sent.at(-1)).toEqual({ to: "devices", keep: true, lock: "mic" });
  expect(cards.at(-1).rows.map((row: any) => [row.id, row.note])).toEqual([["show", "40%"], ["mic", "麦克风已打开"], ["a.music", "100%"]]);
});
test("Windows 上推子到头是原来的音量，不能单独换设备", async () => {
  const { app, sent } = await start({ wants: { "a.music": { volume: 0.5, muted: false, device: "" } } }, "show", {}, true, "windows");
  await app.waitFor("50%");
  expect(app.shows("label:音乐 的输出设备")).toBe(false);
  await app.press("label:静音 音乐");
  await app.wait(50);
  expect(sent.at(-1).wants["a.music"]).toMatchObject({ volume: 0.5, muted: true });
});
