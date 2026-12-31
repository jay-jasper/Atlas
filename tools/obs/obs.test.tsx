import { expect, open, test } from "nsh/test";
import { type State, open as link } from "./link";

/** 假的 OBS：照它的说明文档答。 */
class Fake {
  static last: Fake;
  static answer = "ok";
  readonly OPEN = 1;
  readyState = 1;
  sent: any[] = [];
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  onerror?: () => void;
  recording = false;
  constructor(readonly url: string) {
    Fake.last = this;
    setTimeout(() => this.say(0, { authentication: { salt: "s", challenge: "c" } }), 0);
  }
  say = (op: number, d: object) => this.onmessage?.({ data: JSON.stringify({ op, d }) });
  send(text: string) {
    const { op, d } = JSON.parse(text);
    this.sent.push(d);
    if (op === 1) return d.authentication === Fake.answer ? this.say(2, {}) : this.onclose?.({ code: 4009 });
    if (d.requestType === "ToggleRecord") this.recording = !this.recording;
    const back = {
      GetSceneList: { currentProgramSceneName: "一", scenes: [{ sceneName: "二" }, { sceneName: "一" }] },
      GetRecordStatus: { outputActive: this.recording, outputPaused: false, outputDuration: 61_000 },
      GetStreamStatus: { outputActive: false },
    }[d.requestType as string];
    const bad = d.requestType === "ToggleRecordPause";
    this.say(7, { requestType: d.requestType, requestStatus: bad ? { result: false, code: 501, comment: "没在录" } : { result: true }, responseData: back });
  }
  close() { this.readyState = 3; }
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("登录、读场景、开录；密码不对就说密码不对", async () => {
  const real = WebSocket;
  (globalThis as any).WebSocket = Fake;
  try {
    const heard: State[] = [], refused: string[] = [];
    const one = link("ws://127.0.0.1:4455", async (salt, challenge) => (expect([salt, challenge]).toEqual(["s", "c"]), "ok"), (now) => heard.push(now), (why) => refused.push(why));
    await wait(50);
    expect(heard.at(-1)).toEqual({ state: "connected", scenes: ["一", "二"], current: "一", record: { on: false, paused: false, seconds: 61 }, stream: { on: false, paused: false, seconds: 0 } });
    one.ask("ToggleRecord");
    expect(heard.at(-1)!.record!.on).toBe(true);
    one.ask("ToggleRecordPause");
    expect(refused).toEqual(["没在录"]);
    Fake.last.onclose!({ code: 1006 });
    expect(heard.at(-1)).toEqual({ state: "none" });

    link("ws://a", async () => "wrong", (now) => heard.push(now), () => {});
    await wait(50);
    expect(heard.at(-1)).toEqual({ state: "password" });
    link("ws://a", async () => { throw new Error("gone:secret"); }, (now) => heard.push(now), () => {});
    await wait(50);
    expect(heard.at(-1)).toEqual({ state: "password" });
  } finally {
    (globalThis as any).WebSocket = real;
  }
});

test("密码存进 Atlas，不进数据库；填好以后只说存好了", async () => {
  const kept: any[] = [], sql: any[] = [];
  const app = await open("./App.tsx", { platform: "macos", locale: "zh-CN", width: 700, height: 420, host: { handlers: {
    "tool.ready": null, "tool.problem": null, "ui.set": null, "ui.toast": null, "ui.query": null, "ui.window": null, "settings.all": {}, "network.add": false,
    "db.run": async (steps: any) => (sql.push(...steps), steps.map((one: any) => (one.sql.startsWith("SELECT value") ? [{ value: JSON.stringify({ host: "", port: "4455" }) }] : []))),
    "secrets.has": async (data: any) => kept.some((one) => one.for === data.for), "secrets.set": async (data: any) => (kept.push(data), null),
  } } } as never);
  await app.host.send("run", { command: "setup", input: null } as never);
  await app.wait(200);
  await app.type("id:host", "192.168.1.9");
  await app.type("id:password", "hunter2-hunter2");
  await app.press("role:button[连上试试]");
  await app.wait(200);
  expect(kept).toEqual([{ name: "password", value: "hunter2-hunter2", for: "192.168.1.9" }]);
  expect(JSON.stringify(sql)).not.toContain("hunter2");
  expect(app.shows("text:没有允许连这个地址")).toBe(true);
});
