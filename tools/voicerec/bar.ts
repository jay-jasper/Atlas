// 菜单栏图标：录着时红色加时间，点一下停，中键暂停；没录时点开选录什么，右键也能选。
import { audio, type BarContent, type BarItem, type BarPart, menuBar, perform, say } from "atlas-sdk";
import { effect, signal } from "nsh";
import { clock } from "../shared/units";
import { made, now, options, pause, recording } from "./session";

type Options = ReturnType<typeof options>;
type Live = NonNullable<ReturnType<typeof now>>;
interface One { id: string; name: string }
const ICON: BarPart = { icon: "assets/bar.svg" };

export function barNow(one: Live | null): BarContent {
  if (!one) return { tip: say("录音。点击选择录制内容", "Audio recorder. Click to choose what to record") };
  if (one.saving !== null) return { busy: true, tip: say(`正在保存录音，${Math.floor(one.saving * 100)}%`, `Saving the recording, ${Math.floor(one.saving * 100)}%`) };
  const text = clock(one.at);
  return {
    alert: !one.paused, parts: [one.paused ? { symbol: "pause" } : ICON, { text, wide: text.replace(/\d/g, "0") }],
    tip: one.paused ? say(`录音已暂停，已录 ${text}。点击停止并保存，中键继续`, `Paused at ${text}. Click to stop and save, middle-click to resume`) : say(`正在录音，已录 ${text}。点击停止并保存，中键暂停`, `Recording, ${text}. Click to stop and save, middle-click to pause`),
  };
}

/** 菜单最多列几个应用。 */
const MOST = 12;
/** 选什么都走隐藏的 `pick` 命令：工具没运行时，清单里那份菜单也能用。 */
export function menuOf(o: Options, one: Live | null, apps: One[], mics: One[]): BarItem[] {
  const show = { command: "show", symbol: "macwindow" };
  if (one) return [
    { command: "toggle", title: say("停止并保存", "Stop and save"), symbol: "stop.circle", off: one.saving !== null },
    { command: "pause", title: one.paused ? say("继续", "Resume") : say("暂停", "Pause"), symbol: one.paused ? "play.fill" : "pause", off: one.saving !== null }, "-", show,
  ];
  const item = (text: string, title: string, on: boolean): BarItem => ({ command: "pick", text, title, symbol: on ? "checkmark.circle.fill" : "circle", on });
  const from = o.app || (o.system ? "all" : "none");
  // 上次选的应用没在出声也列着，不悄悄换掉
  const listed = [...apps.slice(0, MOST), ...(o.app && !apps.slice(0, MOST).some((app) => app.id === o.app) ? [{ id: o.app, name: o.appName || o.app }] : [])];
  return [
    { command: "toggle", title: say("开始录音", "Start recording"), symbol: "record.circle" }, "-",
    { title: say("电脑声音", "Computer audio"), symbol: from === "none" ? "speaker.slash" : "speaker.wave.2", items: [item("from all", say("全部", "Everything"), from === "all"), item("from none", say("不录", "Off"), from === "none"), ...listed.map((app) => item(`from ${app.id}`, say(`仅 ${app.name}`, `Only ${app.name}`), from === app.id))] },
    { title: say("麦克风", "Microphone"), symbol: o.mic ? "mic" : "mic.slash", items: [item("mic", say("不录", "Off"), !o.mic), item("mic usual", say("系统默认", "System default"), o.mic === "usual"), ...mics.map((mic) => item(`mic ${mic.id}`, mic.name, o.mic === mic.id))] },
    { command: "pick", text: "split", title: say("分轨保存", "Save separate tracks"), symbol: "list.bullet", on: o.split }, "-", show,
  ];
}

/** 菜单里选了一项。录着的时候不换，这一次还照开始时的录。 */
export async function pick(text: string): Promise<void> {
  const [what = "", ...rest] = text.split(" ");
  const id = rest.join(" ");
  const o = await options.ready;
  if (what === "split") await options.set({ ...o, split: !o.split });
  if (what === "mic") await options.set({ ...o, mic: id });
  if (what !== "from") return;
  const app = id === "all" || id === "none" ? undefined : (await audio.apps().catch(() => [])).find((one) => one.id === id);
  await options.set({ ...o, system: id === "all", app: id === "all" || id === "none" ? "" : id, appName: app?.name ?? (id === o.app ? o.appName : "") });
}

export function keepBar(): void {
  const [apps, mics] = [signal<One[]>([]), signal<One[]>([])];
  menuBar.onMiddle(() => (recording() ? pause() : undefined));
  effect(() => {
    if (!menuBar.on()) return;
    made(); // 录完一段再找一次，中间可能插了新的麦克风
    void perform(async () => { mics.set(await audio.mics().catch(() => [])); apps.set(await audio.apps().catch(() => [])); });
  });
  let said = "";
  effect(() => {
    if (!menuBar.on()) return void (said = "");
    // 响度一秒来十次，字没变就不发
    const next = barNow(now());
    if (JSON.stringify(next) !== said) menuBar.set(next);
    said = JSON.stringify(next);
  });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(options(), now(), apps(), mics())); });
}
