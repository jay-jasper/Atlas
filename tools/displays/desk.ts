// 现在有哪几块屏、各是多少，和怎么调它们。一直开着：压暗、跟随、按键都要有人管着，停了就恢复。
import { type Display, type DisplayControl, type DisplayOptions, displays, type DisplayValues, perform, say, setting, toast, why } from "atlas-sdk";
import { cleanup, effect, signal, untracked } from "nsh";
import { saved } from "../shared/saved";
import { move, type Trip, where } from "./together";

/** 还没找到、断了是 `null`。 */
export const all = signal<Display[] | null>(null);
/** 为什么用不了。 */
export const trouble = signal("");
/** 用户调过的，重启后也还是这样。软件调暗的开发包不给，免得一打开就是暗的。 */
const chosen = saved<Record<string, DisplayValues>>("chosen", {});
/** 单独调的那几块，不跟着别的一起变，也不跟内建屏。 */
export const apart = saved<string[]>("apart", []);
/** 开着几个界面。有人看着才盯内建屏的亮度。 */
const seen = signal(0);
export function watch(): void {
  seen.update((n) => n + 1);
  cleanup(() => seen.update((n) => n - 1));
  wake();
}
const wishes = (): DisplayOptions => ({ watch: seen() > 0, keys: setting<boolean>("keys") ?? false, volume: setting<boolean>("volume") ?? false, follow: setting<boolean>("follow") ?? false, apart: apart() });

let control: Promise<DisplayControl> | undefined;
/** 滚轮叫的，没做成也不弹提示。 */
let quiet = false;
function lost(text: string): void {
  control = undefined;
  all.set(null);
  trouble.set(text || say("显示器控制已停止，请重新查找", "Display control stopped. Look for your displays again"));
}
async function begin(): Promise<DisplayControl> {
  await Promise.all([chosen.ready, apart.ready]);
  trouble.set(""); // 上次为什么断的，不用再写着
  return displays.open({ remembered: chosen(), ...untracked(wishes) }, {
    changed: (now) => { all.set(now); trouble.set(""); },
    remember: (now) => void perform(() => chosen.set(now)),
    problem: (text) => { if (!quiet) toast(text, true); },
    end: (code) => lost(why(code)),
  });
}
/** 没开着就开起来。没开成的记在 `trouble` 里，下次用到时再试。 */
export function connect(): Promise<DisplayControl> {
  return (control ??= begin().catch((error: unknown) => {
    lost(error instanceof Error ? error.message : String(error));
    throw error;
  }));
}
/** 打开界面时用：原因已经写在界面里，不用再弹。 */
export const wake = () => void connect().catch(() => {});
/** 一启动就连上，设置变了跟着变。 */
export function keep(): void {
  wake();
  effect(() => {
    wishes();
    // 发的时候再取一遍：记着的可能刚读出来
    void untracked(() => control)?.then((one) => one.set(untracked(wishes))).catch(() => {});
  });
}

/** 鼠标所在的那块走一格。 */
export async function nudge(up: boolean, rolled = false): Promise<void> {
  const one = await connect();
  quiet = rolled;
  one.nudge(up);
}
export const restore = async () => (await connect()).restore();
export const look = async () => (await connect()).look();

/** 先改界面上的再发：自己调的，开发包不会再说一遍。 */
function put(next: Record<string, DisplayValues>): void {
  all.set((all() ?? []).map((d) => {
    if (!next[d.key]) return d;
    const values = { ...d.values, ...next[d.key] };
    // 亮度离了底，压暗就收掉，那边也是这样算的
    if (values.dark !== undefined && (values.light ?? 1) > d.low) values.dark = 0;
    return { ...d, values };
  }));
  void connect().then((one) => one.adjust(next)).catch(() => {});
}
export type What = keyof DisplayValues;
export const change = (d: Display, what: What, value: number) => put({ [d.key]: { [what]: what === "light" ? Math.max(value, d.bottom) : value } });

const trip = signal<Trip | null>(null);
/** 一起调的那几块。 */
export const group = () => (all() ?? []).filter((d) => !apart().includes(d.key));
const parts = () => group().map((d) => ({ key: d.key, light: d.values.light ?? 1, bottom: d.bottom }));
export const level = () => where(trip(), parts());
export function together(at: number): void {
  const next = move(trip(), parts(), at);
  trip.set(next);
  put(Object.fromEntries(Object.entries(next.out).map(([key, light]) => [key, { light }])));
}
export async function join(d: Display, on: boolean): Promise<void> {
  trip.set(null);
  await apart.set(on ? apart().filter((one) => one !== d.key) : [...apart(), d.key]);
}

/** 到底了的、已经压着的，才有“额外调暗”。只能软件调的那种，一根滑块就到最暗。 */
export const deep = ({ values, low }: Display) => values.dark !== undefined && ((values.light ?? 1) <= low || values.dark > 0);
/** 画面被软件压着。 */
export const dimmed = ({ how, values }: Display) => (values.dark ?? 0) > 0 || (how === "soft" && (values.light ?? 1) < 1);
export const percent = (value: number) => `${Math.round(value * 100)}%`;
export const nameOf = (what: What) =>
  ({ light: say("亮度", "Brightness"), dark: say("额外调暗", "Extra dim"), contrast: say("对比度", "Contrast"), volume: say("音量", "Volume") })[what];
