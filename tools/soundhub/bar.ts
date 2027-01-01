// 菜单栏图标：看一眼音量，滚一滚就调，中键静音，右键换喇叭。
import { type BarContent, type BarItem, menuBar, say, toast } from "atlas-sdk";
import { effect } from "nsh";
import { current, type Device, devices, percent, setDevice } from "./sound";

/** 滚一格调多少。 */
const STEP = 0.02;
export const louder = (now: number, steps: number) => Math.round(Math.min(1, Math.max(0, now + steps * STEP)) * 100) / 100;

export function barNow(out: Device | undefined): BarContent {
  const loud = out?.volume;
  const symbol = !out || out.muted || loud === 0 ? "speaker.slash.fill" : loud === undefined || loud > 0.66 ? "speaker.wave.3.fill" : loud > 0.33 ? "speaker.wave.2.fill" : "speaker.wave.1.fill";
  return { parts: [{ symbol }], tip: !out ? say("没有声音设备", "No sound devices") : [out.name, ...(out.muted ? [say("静音", "Muted")] : loud === undefined ? [] : [percent(loud)])].join("  ") };
}
export const menuOf = (all: Device[]): BarItem[] => [
  ...all.map((one) => ({ id: `use ${one.id}`, title: one.name, symbol: one.now ? "speaker.wave.2.fill" : "speaker.fill", on: one.now })), "-",
  { command: "show", symbol: "macwindow" }, { command: "mic", symbol: "mic" },
];

/** 滚得快时一格接一格，照最后要去的地方算，不等设备回话。 */
let going: { id: string; to: number } | undefined;
let sending = false;
async function send(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    for (let sent: number | undefined; going && going.to !== sent; ) await setDevice("out", going.id, { volume: (sent = going.to) });
  } catch (error) {
    toast((error as Error).message, true);
  } finally {
    sending = false;
    going = undefined;
  }
}
export function keepBar(): void {
  menuBar.onScroll((steps) => {
    const out = current("out");
    if (out?.volume === undefined) return;
    going = { id: out.id, to: louder(going?.id === out.id ? going.to : out.volume, steps) };
    return send();
  });
  menuBar.onMiddle(() => {
    const out = current("out");
    return out?.canMute ? setDevice("out", out.id, { mute: !out.muted }) : undefined;
  });
  menuBar.onItem((id) => setDevice("out", id.slice("use ".length), { use: true }));
  effect(() => { if (menuBar.on()) void menuBar.set(barNow(current("out"))); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(devices("out"))); });
}
