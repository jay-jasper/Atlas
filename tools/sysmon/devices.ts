// 耳机、鼠标、键盘还剩多少电。打开开关才读，第一次读时系统会问能不能用蓝牙。
import { notify, program, say, setting } from "atlas-sdk";
import { effect, signal, untracked } from "nsh";
import { saved } from "../shared/saved";
import { quiet } from "./quiet";

export interface Device {
  name: string;
  /** 左、右、盒各多少；普通设备只有一个，名字是空的。 */
  parts: Record<string, number>[];
  charging: boolean;
}
export interface Seen extends Device {
  at: number;
}
export const asking = () => setting("devices") === true;
const seen = saved<Seen[]>("seen", []);
export const missing = signal("");
export const loading = signal(false);

/** 半小时没有新消息就算旧的。 */
export const old = (d: Seen, now = Date.now()) => now - d.at > 30 * 60_000;
/** 充电盒不算：耳机有电就能用。 */
export const least = (d: Device) => Math.min(...d.parts.filter((p) => !Object.keys(p).some((k) => k === "盒" || k === "Case")).flatMap((p) => Object.values(p)), 100);
export const levels = (d: Device) => d.parts.map((p) => Object.entries(p).map(([k, v]) => `${k ? `${k} ` : ""}${v}%`).join("")).join("  ");
export const ago = (at: number, now = Date.now()) => {
  const m = Math.round((now - at) / 60_000);
  return m < 1 ? say("刚刚", "just now") : m < 60 ? say(`${m} 分钟前`, `${m} min ago`) : m < 1440 ? say(`${Math.round(m / 60)} 小时前`, `${Math.round(m / 60)} h ago`) : say(`${Math.round(m / 1440)} 天前`, `${Math.round(m / 1440)} d ago`);
};
/** 旧的放最后，电少的放前面。 */
export const order = (all: Seen[], now = Date.now()) => [...all].sort((a, b) => Number(old(a, now)) - Number(old(b, now)) || least(a) - least(b));
export const devices = () => order(seen());
export const forget = (name: string) => seen.set(seen().filter((d) => d.name !== name));

/** 这次该提醒哪几个。提醒过的记在 `told` 里，充上电或者回升十个点以上才重新算。 */
export function low(now: Device[], line: number, told: Set<string>): Device[] {
  return now.filter((d) => {
    const left = least(d);
    if (d.charging || left > line + 10) told.delete(d.name);
    if (d.charging || line <= 0 || left > line || told.has(d.name)) return false;
    told.add(d.name);
    return true;
  });
}
const told = new Set<string>();
export async function ask(): Promise<void> {
  if (untracked(loading)) return;
  loading.set(true);
  try {
    await seen.ready;
    const now = (await program.json<Device[]>("btbattery", [], { seconds: 30 })).map((d) => ({ ...d, at: Date.now() }));
    await seen.set([...now, ...untracked(seen).filter((s) => !now.some((d) => d.name === s.name))]);
    missing.set("");
    if (!quiet()) for (const d of low(now, Number(setting("deviceLow") ?? 20), told)) void notify({ id: `device ${d.name}`, title: say(`${d.name} 电量低`, `${d.name} is low`), body: levels(d), command: "devices" });
  } catch (error) {
    missing.set((error as Error).message);
  }
  loading.set(false);
}
export function follow(): void {
  let timer: ReturnType<typeof setInterval> | undefined;
  effect(() => {
    clearInterval(timer);
    if (!asking()) return;
    void untracked(ask);
    timer = setInterval(() => void ask(), 10 * 60_000);
  });
}
