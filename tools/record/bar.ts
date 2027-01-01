// 菜单栏：平时是图标，点一下摆出开录前那条；录着时写着时间，点一下停。右键菜单跟着换。
import { type BarContent, type BarItem, menuBar, perform, say } from "atlas-sdk";
import { effect, signal } from "nsh";
import { clock } from "../shared/units";
import { change, choices, type Devices, devices, FACES, live, made, type Options, options } from "./recorder";

export function menuOf(o: Options, found: Devices | undefined, recording: boolean): BarItem[] {
  if (recording) return [
    { command: "stop", symbol: "stop.circle" }, { command: "pause", symbol: "playpause" }, { command: "mark", symbol: "bookmark" }, "-",
    { command: "restart", symbol: "arrow.counterclockwise" }, { command: "drop", symbol: "trash" }, "-",
    { command: "studio", symbol: "film.stack" },
  ];
  const pick = (what: "mic" | "camera", title: string, none: string, [off, on]: [string, string], all?: { id: string; name: string }[]): BarItem => ({
    title, symbol: o[what] ? on : off,
    items: choices(all, none, o[what]).map((one) => ({ title: one.title, symbol: one.value ? on : off, on: one.value === o[what], id: `${what} ${one.value}` })),
  });
  return [
    { command: "area", symbol: "rectangle.dashed" }, { command: "window", symbol: "macwindow" }, { command: "screen", symbol: "display" }, { command: "again", symbol: "arrow.counterclockwise" }, "-",
    pick("mic", say("麦克风", "Microphone"), say("不录麦克风", "No microphone"), ["mic.slash", "mic"], found?.mics),
    ...(FACES ? [pick("camera", say("摄像头", "Camera"), say("不录摄像头", "No camera"), ["person.crop.circle", "web.camera"], found?.cameras)] : []),
    { title: say("录制电脑的声音", "Record computer audio"), symbol: o.sound ? "speaker.wave.2" : "speaker.slash", on: o.sound, id: "sound" }, "-",
    { command: "studio", symbol: "film.stack" }, { command: "edit", symbol: "slider.horizontal.below.rectangle" },
  ];
}
export function barNow(now: number): BarContent {
  const on = live();
  if (!on) return { tip: say("录屏。点击选择录制范围，点击右键显示更多选项。", "Screen recorder. Click to choose what to record, right-click for more options.") };
  const text = clock(on.held ?? Math.max(0, now - on.since) / 1000);
  if (on.making) return { tip: say("录制完成，正在合成摄像头画面", "Finished. Adding the camera to the video."), parts: [{ symbol: "person.crop.circle" }, { text }] };
  return { alert: on.held === null, tip: say(`已录制 ${text}，点击以停止`, `Recorded ${text}. Click to stop.`), parts: [{ symbol: on.held === null ? "stop.circle" : "pause.circle" }, { text, wide: text.replace(/\d/g, "0") }] };
}
/** 图标没放出来就什么都不算。 */
export function keepBar(): void {
  const found = signal<Devices | undefined>(undefined);
  menuBar.onItem((id) => {
    const [what, ...rest] = id.split(" ");
    if (what === "sound") change({ sound: !options().sound });
    else if (what === "mic" || what === "camera") change({ [what]: rest.join(" ") });
  });
  effect(() => {
    if (!menuBar.on()) return;
    made(); // 录完一段再找一次，中间可能插了新的
    void perform(async () => found.set(await devices()));
  });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(options(), found(), live() !== null)); });
  effect(() => {
    if (!menuBar.on()) return;
    menuBar.set(barNow(Date.now()));
    if (!live() || live()!.held !== null) return;
    const timer = setInterval(() => menuBar.set(barNow(Date.now())), 1000);
    return () => clearInterval(timer);
  });
}
