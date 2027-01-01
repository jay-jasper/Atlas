// 声音的事都在这里：设备、各应用的音量。真的去换、去调的是 Atlas，没调过的应用它完全不碰。
import { type AppVolume, audio, type MixedApp, say, setProblem, type SoundDevice, sounds, toast, type Way, why, widget } from "atlas-sdk";
import { cleanup, platform, signal } from "nsh";
import { saved } from "../shared/saved";

export type { Way };
export type Device = SoundDevice;
export type App = MixedApp;
/** `name` 是记着给设置里看的，那个应用没开着也叫得出名字。 */
export type Want = AppVolume & { name?: string };

/** Windows 上只能往小调，也不能让单个应用换设备。 */
export const mac = platform.os !== "windows";
/** 推子推到头是几倍。 */
export const MOST = mac ? 2 : 1;
const PLAIN: Want = { volume: 1, muted: false, device: "" };
const found = signal<Record<Way, Device[]> | null>(null);
const sounding = signal<App[]>([]);
const old = signal(false);
/** 设备的先后，和一直用哪个麦克风。名字记着，没连着的也留得住位置。 */
const options = saved<{ order: Record<Way, string[]>; lock: string; names: Record<string, string>; /** 耳机断开时外放压到多少，0 到 1；没有或小于 0 是不压。 */ soft?: number }>("options", { order: { out: [], in: [] }, lock: "", names: {} });
/** 只记调过的；调回原样就删掉，那个应用完全不碰。 */
const wants = saved<Record<string, Want>>("wants", {});

export const loaded = () => found() !== null;
export const apps = () => sounding();
/** 系统太旧，看不到各应用的声音。 */
export const tooOld = () => old();
export const adjusted = () => wants();
export const of = (id: string) => wants()[id] ?? PLAIN;
export const lock = () => options().lock;
export const soft = () => options().soft ?? -1;
/** 按用户排的先后。 */
export function devices(way: Way): Device[] {
  const order = options().order[way];
  const place = (d: Device) => (order.includes(d.id) ? order.indexOf(d.id) : 999);
  return [...(found()?.[way] ?? [])].sort((a, b) => place(a) - place(b));
}
export const current = (way: Way) => found()?.[way].find((d) => d.now);
/** 能单独给一个应用用的。 */
export const outputs = () => devices("out").filter((d) => d.kind !== "aggregate");

let eyes = 0;
type Watching = Awaited<ReturnType<typeof audio.onDevices>>;
type Mixing = Awaited<ReturnType<typeof audio.mixer>>;
let watching: Promise<Watching> | undefined;
let mixing: Promise<Mixing> | undefined;
/** 听不下去了，在工具卡上写明；下次用到再接上。 */
const lost = (again: () => void) => (reason: string) => {
  again();
  setProblem(why(reason));
};
const watch = () => (watching ??= options.ready.then(() => audio.onDevices((now) => {
  found.set(now);
  setProblem(null);
  show();
}, { order: options().order, lock: options().lock, soft: soft() }, {
  // 用户亲手换了麦克风，固定的跟着换
  onLock: (lock) => void options.set({ ...options(), lock }),
  onEnd: lost(() => { watching = undefined; }),
})).catch((error: Error) => { watching = undefined; throw error; }));
const mix = () => (mixing ??= wants.ready.then(() => audio.mixer((all, tooOld) => {
  sounding.set(all);
  old.set(tooOld);
  show();
}, { wants: wants(), looking: eyes > 0 }, lost(() => { mixing = undefined; }))).catch((error: Error) => { mixing = undefined; throw error; }));
/** 一打开工具就接上：排好的先后、固定的麦克风、调过的应用，关着窗口也管用。 */
export async function connect(): Promise<void> {
  await watch();
  // 没答应看各应用的，设备照样能调
  await mix().catch((error: unknown) => console.warn(String(error)));
}

/** 界面开着时叫一次：看着的时候才勤快地查谁在出声。 */
export function watchApps(): void {
  const look = (looking: boolean) => void mix().then((now) => now.set({ looking }), (error: Error) => toast(error.message, true));
  if (eyes++ === 0) look(true);
  cleanup(() => { if (--eyes === 0) look(false); });
}

export async function toggleMic(): Promise<void> {
  const { muted, some } = await audio.muteMics();
  void sounds.play(muted ? (mac ? "Tink" : "Speech Off") : mac ? "Pop" : "Speech On").catch(() => {});
  toast(muted ? (some ? say("麦克风已静音，部分设备不支持静音", "Microphone muted. Some devices don’t support it.") : say("麦克风已静音", "Microphone muted")) : say("麦克风已取消静音", "Microphone unmuted"));
}
export const setDevice = (way: Way, id: string, change: { use?: true; volume?: number; mute?: boolean }) => audio.setDevice(way, id, change);
/** 一直用这个麦克风；空的是不固定。 */
export async function setLock(id: string): Promise<void> {
  await options.set({ ...options(), lock: id });
  await (await watch()).set({ lock: id });
}
/** 耳机断开时把外放压到多少；-1 是不管。 */
export async function setSoft(to: number): Promise<void> {
  await options.set({ ...options(), soft: to });
  await (await watch()).set({ soft: to });
}
/** 往前排一位。没连着的也留在顺序里。 */
export async function moveUp(way: Way, id: string): Promise<void> {
  const now = devices(way).map((d) => d.id);
  const at = now.indexOf(id);
  if (at < 1) return;
  const away = options().order[way].filter((x) => !now.includes(x) && options().names[x]);
  now.splice(at, 1);
  now.splice(at - 1, 0, id);
  const names = { ...options().names, ...Object.fromEntries((found()?.[way] ?? []).map((d) => [d.id, d.name])) };
  await options.set({ ...options(), names, order: { ...options().order, [way]: [...now, ...away] } });
  await (await watch()).set({ order: options().order });
}

export async function change(id: string, next: Partial<Want>): Promise<void> {
  const one: Want = { ...of(id), ...next, name: sounding().find((a) => a.id === id)?.name ?? of(id).name ?? id };
  // 拉到中间附近就当成原来的音量
  if (Math.abs(one.volume - 1) < 0.03) one.volume = 1;
  const { [id]: _, ...rest } = wants();
  await put(one.volume === 1 && !one.muted && !one.device ? rest : { ...rest, [id]: one });
}
export const resetAll = () => put({});
async function put(all: Record<string, Want>): Promise<void> {
  await wants.set(all);
  await (await mix()).set({ wants: all });
  show();
}

export const percent = (share: number) => `${Math.round(share * 100)}%`;
/** 首页卡片：正在用的喇叭和麦克风，下面是在出声的和调过的应用。 */
function show(): void {
  const [out, mic] = [current("out"), current("in")];
  const loud = sounding().filter((a) => a.playing || wants()[a.id]);
  widget.set({
    rows: [
      ...(out ? [{ id: "show", title: out.name, note: out.muted ? say("静音", "Muted") : out.volume === undefined ? "" : percent(out.volume) }] : []),
      ...(mic ? [{ id: "mic", title: mic.name, note: mic.muted ? say("麦克风已静音", "Mic muted") : say("麦克风已打开", "Mic on") }] : []),
      ...loud.map((a) => ({ id: a.id, title: a.name, image: a.icon || undefined, note: of(a.id).muted ? say("静音", "Muted") : percent(of(a.id).volume) })),
    ].slice(0, 5),
    empty: say("没有声音设备", "No sound devices"),
  });
}
