// 和 OBS 连着没有、在不在录和播。面板、小窗、菜单栏图标都看这一份；没人看就不连。
import { addAddress, ask, say, secrets, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import { type Link, open, type Output, type State } from "./link";

const HERE = "127.0.0.1";
export const PASSWORD = "password";
export const where = saved("where", { host: HERE, port: "4455" });
export const host = () => { const typed = where().host.trim().toLowerCase(); return typed === "" || typed === "localhost" ? HERE : typed; };
/** `at` 是什么时候听到的，录了多久照它往后数，不用一直问。 */
export const now = signal<State & { at: number }>({ state: "idle", at: 0 });
/** 用户上次用它是什么时候。 */
export const used = signal(Date.now());
export const touch = () => used.set(Date.now());
let link: Link | undefined;
let again: ReturnType<typeof setTimeout> | undefined;
/** 有几处正看着。有人看着才隔一秒问一次、断了再连。 */
let eyes = 0;
export const watched = () => eyes > 0;
const hear = (next: State) => now.set({ ...next, at: Date.now() });
export const why = (s: State["state"]) =>
  ({
    idle: "",
    connecting: say("正在连接 OBS", "Connecting to OBS"),
    connected: "",
    none: say("无法连接。请确认 OBS 已打开，并在 OBS 的“工具 › WebSocket 服务器设置”中开启服务器", "Can’t connect. Make sure OBS is open and the server is turned on in Tools › WebSocket Server Settings"),
    password: say("密码错误或未填写。更改地址后需要重新输入密码", "The password is wrong or missing. Enter it again if you changed the address"),
    address: say("地址无效", "The address isn’t valid"),
    denied: say("未获准连接此地址", "Connecting to this address wasn’t allowed"),
  })[s];
export async function connect(anew = false): Promise<void> {
  await where.ready;
  if (["connecting", "connected"].includes(now().state) && !anew) return;
  link?.close();
  clearTimeout(again);
  hear({ state: "connecting" });
  const at = host();
  if (!/^[a-z0-9.-]+$/.test(at)) return hear({ state: "address" });
  if (at !== HERE && !(await addAddress(at))) return hear({ state: "denied" });
  try {
    link = open(`ws://${at}:${Number(where().port) || 4455}`, (salt, challenge) => secrets.answer(PASSWORD, { for: at, salt, challenge }), (next) => {
      hear(next);
      // 密码不对就不再试，等用户改
      if (next.state === "none" && watched()) again = setTimeout(() => void connect(), 3000);
    }, (reason) => toast(say("OBS 未能执行：", "OBS couldn’t do that: ") + reason, true));
  } catch {
    hear({ state: "none" });
  }
}
/** 不用了：断开，不再去问。 */
export function leave(): void {
  link?.close();
  link = undefined;
  hear({ state: "idle" });
}
/** 开始看着，返回不看了时叫的。 */
export function watch(): () => void {
  eyes++;
  touch();
  void connect();
  const timer = setInterval(() => link?.poll(), 1000);
  return () => { eyes--; clearInterval(timer); if (!eyes) clearTimeout(again); };
}
/** 不开界面也能用：等到连上，或者知道为什么连不上。 */
async function ready(): Promise<State> {
  touch();
  await connect();
  for (let i = 0; i < 60 && (now().state === "connecting" || (now().state === "connected" && !now().stream)); i++) await new Promise((done) => setTimeout(done, 100));
  if (now().state !== "connected") throw new Error(why(now().state) || why("none"));
  return now();
}
export async function record(): Promise<void> {
  const on = (await ready()).record?.on;
  link?.ask("ToggleRecord");
  toast(on ? say("OBS 已停止录制", "OBS stopped recording") : say("OBS 已开始录制", "OBS started recording"));
}
export const holdRecord = () => void link?.ask("ToggleRecordPause");
/** 开播别人马上看得到，停播会断掉观众，都先问。 */
export async function stream(): Promise<void> {
  const on = (await ready()).stream?.on;
  const go = on ? say("停止直播", "Stop streaming") : say("开始直播", "Go live");
  if ((await ask(on ? say("停止直播？观众将断开连接", "Stop streaming? Viewers will be disconnected") : say("开始直播？观众将立即看到画面", "Go live? Viewers will see it right away"), [go, say("取消", "Cancel")])) !== 0) return;
  await ready(); // 问的时候可能断过
  link?.ask("ToggleStream");
}
export async function show(sceneName: string): Promise<void> {
  await ready();
  link?.ask("SetCurrentProgramScene", { sceneName });
}
/** 现在录到、播到第几秒。 */
export const seconds = (one: Output, heard: number, at: number) => one.seconds + (one.paused ? 0 : Math.max(0, at - heard) / 1000);
