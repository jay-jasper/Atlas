// 开着的那一份按键音：跟着设置开、关、换，停了说为什么。听键盘和放声音都由 Atlas 做，这里收不到按键。
import { type KeySounding, type KeySoundOptions, say, sounds, toast, why } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

export interface Options {
  on: boolean;
  pack: string;
  volume: number;
  /** 松开时也响。 */
  release: boolean;
}
const FIRST: Options = { on: false, pack: "mxbrown", volume: 0.6, release: true };
export const packs = () => [
  { value: "mxbrown", title: say("茶轴", "Brown switches") }, { value: "mxblue", title: say("青轴", "Blue switches") }, { value: "holypanda", title: say("熊猫轴", "Holy Panda") },
  { value: "topre", title: say("静电容", "Topre") }, { value: "buckling", title: say("老式弹簧键盘", "Buckling spring") },
];
/** 这几套没录空格、回车、删除，不写就用普通键的。 */
const PLAIN = ["mxblue"];
export function filesOf(pack: string): Pick<KeySoundOptions, "press" | "release"> {
  const file = (part: string, name: string) => `assets/sounds/${pack}/${part}/${name}.mp3`;
  const own = (part: string) => (PLAIN.includes(pack) ? {} : { space: file(part, "SPACE"), enter: file(part, "ENTER"), backspace: file(part, "BACKSPACE") });
  return {
    press: { usual: file("press", "GENERIC_R4"), rows: [0, 1, 2, 3].map((row) => file("press", `GENERIC_R${row}`)), ...own("press") },
    release: { usual: file("release", "GENERIC"), ...own("release") },
  };
}

const state = saved<Options>("options", FIRST);
export const now = (): Options => {
  const all = { ...FIRST, ...state() };
  return packs().some((one) => one.value === all.pack) ? all : { ...all, pack: FIRST.pack };
};
const wrong = signal("");
/** 为什么没有声音；好着是空的。 */
export const problem = () => wrong();

let open: { pack: string; sounding?: KeySounding } | undefined;
/** 关着时试听完多久才停：马上停会把声音切断。 */
const REST_MS = 1200;
let resting: ReturnType<typeof setTimeout> | undefined;
function close(): void {
  open?.sounding?.();
  open = undefined;
}
async function start({ on, pack, volume, release: up }: Options): Promise<void> {
  const mine: typeof open = { pack };
  open = mine;
  wrong.set("");
  try {
    mine.sounding = await sounds.keys({ ...filesOf(pack), volume, up, on }, (code) => {
      if (open !== mine) return;
      open = undefined;
      wrong.set(why(code));
      toast(why(code), true);
    });
  } catch (error) {
    if (open === mine) open = undefined;
    wrong.set((error as Error).message);
    throw error;
  }
}
/** 照现在的设置来。 */
async function follow(sample: boolean): Promise<void> {
  const all = now();
  clearTimeout(resting);
  if (!all.on && !sample) {
    wrong.set("");
    return close();
  }
  // 换音色只能停下重开；`set` 说没在做了的也重开
  if (open && (open.pack !== all.pack || !(await open.sounding?.set({ volume: all.volume, up: all.release, on: all.on })))) close();
  if (!open) await start(all);
  if (sample) open?.sounding?.sample();
  if (!all.on) resting = setTimeout(close, REST_MS);
}

/** 一件做完再做下一件：换音色是先停再开，叠在一起会留下一份没人管的。 */
let line: Promise<unknown> = Promise.resolve();
function queued(run: () => Promise<void>): Promise<void> {
  const done = line.then(() => state.ready).then(run);
  line = done.catch(() => {});
  return done;
}
/** 改设置。除了开关，改完都响一下给用户听。 */
export const change = (next: Partial<Options> | ((was: Options) => Partial<Options>)) =>
  queued(async () => {
    const to = typeof next === "function" ? next(now()) : next;
    await state.set({ ...now(), ...to });
    await follow(Object.keys(to).some((name) => name !== "on"));
  });
export const flip = () => change((was) => ({ on: !was.on }));
export const sample = () => queued(() => follow(true));
/** 停了以后再试一次，或者刚启动时接着开。 */
export const resume = () => queued(async () => { if (now().on) await follow(false); });
