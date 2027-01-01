// 菜单栏图标：在录、在播时写时间；右键换场景；点开是小窗。
// 工具不在后台，五分钟没用 Atlas 就停掉它。停以前先自己断开，图标换成问号，不留一个不再走的时间。
import { type BarContent, type BarItem, type BarPart, menuBar, say } from "atlas-sdk";
import { effect } from "nsh";
import { clock } from "../shared/units";
import type { Output, State } from "./link";
import { holdRecord, leave, now, seconds, show, touch, used, watched } from "./remote";

const ICON: BarPart = { icon: "assets/bar.svg" };
const busy = (s: State) => s.state === "connected" && Boolean(s.record?.on || s.stream?.on);
export function barNow(s: State & { at: number }, at: number): BarContent {
  if (!busy(s)) return { tip: s.state === "connected" ? say(`OBS 已连接，当前场景：${s.current || "–"}`, `OBS connected. Current scene: ${s.current || "–"}`) : say("点击查看 OBS 状态和场景", "Click to see OBS status and scenes") };
  const time = (one: Output): BarPart & { text: string } => { const text = clock(seconds(one, s.at, at)); return { text, wide: text.replace(/\d/g, "0") }; };
  const [parts, tips]: [BarPart[], string[]] = [[], []];
  let small: BarPart | undefined;
  if (s.stream?.on) {
    small = { icon: "assets/stream.svg", color: s.stream.paused ? "orange" : "red" };
    parts.push(small, time(s.stream));
    tips.push(s.stream.paused ? say("直播正在重新连接", "Stream reconnecting") : say(`正在直播 ${time(s.stream).text}`, `Streaming ${time(s.stream).text}`));
  }
  if (s.record?.on) {
    const face: BarPart = s.record.paused ? { symbol: "pause" } : { symbol: "record.circle", color: "red" };
    parts.push(face, time(s.record));
    small ??= face;
    tips.push(s.record.paused ? say(`录制已暂停 ${time(s.record).text}`, `Recording paused ${time(s.record).text}`) : say(`正在录制 ${time(s.record).text}`, `Recording ${time(s.record).text}`));
  }
  return { parts, small, tip: tips.join(say("，", ", ")) };
}
/** 断开以后不知道还录不录，照实说。 */
export const unknown = (): BarContent => ({ keep: true, parts: [ICON, { text: "?" }], small: { text: "?" }, tip: say("一段时间未使用，已断开 OBS，录制和直播可能仍在进行。点击查看当前状态", "Disconnected from OBS after a few idle minutes. It may still be recording or streaming. Click to check") });

export function menuOf(s: State): BarItem[] {
  const on = s.state === "connected";
  return [
    { command: "record", title: !on ? undefined : s.record?.on ? say("停止录制", "Stop recording") : say("开始录制", "Start recording"), symbol: "record.circle" },
    ...(on && s.record?.on ? [{ id: "hold", title: s.record.paused ? say("继续录制", "Resume recording") : say("暂停录制", "Pause recording"), symbol: s.record.paused ? "play.fill" : "pause" }] : []),
    { command: "stream", title: !on ? undefined : s.stream?.on ? say("停止直播…", "Stop streaming…") : say("开始直播…", "Go live…"), icon: "assets/stream.svg" }, "-",
    ...(on && s.scenes?.length ? [{ title: say("切换场景", "Switch scene"), symbol: "square.grid.2x2", items: s.scenes.map((name) => ({ id: `scene ${name}`, title: name, symbol: name === s.current ? "checkmark.circle.fill" : "circle", on: name === s.current })) }] : []),
    { command: "open", symbol: "macwindow" }, { command: "setup", symbol: "gearshape" },
  ];
}

/** Atlas 五分钟没用就停掉工具，赶在它前面。 */
const IDLE_MS = 4.5 * 60_000;
export const idle = (last: number, at: number) => at - last > IDLE_MS;
export function keepBar(): void {
  menuBar.onItem((id) => {
    touch();
    return id === "hold" ? holdRecord() : show(id.slice("scene ".length));
  });
  let gone = false;
  effect(() => {
    if (!menuBar.on()) return;
    const s = now();
    if (gone && s.state === "idle") return; // 刚断开的，问号留着
    gone = false;
    menuBar.set(barNow(s, Date.now()));
    if (!busy(s)) return;
    const timer = setInterval(() => {
      if (watched() || !idle(used(), Date.now())) return void menuBar.set(barNow(s, Date.now()));
      gone = true;
      menuBar.set(unknown());
      leave();
    }, 1000);
    return () => clearInterval(timer);
  });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(now())); });
}
