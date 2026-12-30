// 声音的事都在这里：设备、各应用的音量、和本地程序说话。只有一个本地程序，没调过的应用它完全不碰。
import { program, type Running, say, setProblem, toast, widget } from "atlas-sdk";
import { cleanup, signal } from "nsh";
import { saved } from "../shared/saved";

export interface Device {
  id: string;
  name: string;
  kind: string;
  now: boolean;
  muted: boolean;
  canMute: boolean;
  /** 0 到 1；调不了就没有。 */
  volume?: number;
}
export type Way = "out" | "in";
export interface App { id: string; name: string; icon: string; playing: boolean; failed?: string }
/** `volume` 1 是原来的音量，最大 2。`device` 空着就跟着系统。 */
export interface Want { volume: number; muted: boolean; device: string; name?: string }
interface Message { ready?: boolean; devices?: Record<Way, Device[]>; apps?: App[]; old?: boolean; mic?: boolean; some?: boolean; lock?: string }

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
let helper: Promise<Running> | undefined;
export function connect(): Promise<Running> {
  helper ??= Promise.all([options.ready, wants.ready]).then(() =>
    program.start<Message>("soundhub", ["stay"], {
      message: hear,
      end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
      keep: true,
    }));
  helper.catch(() => { helper = undefined; });
  return helper;
}
export const send = async (message: object) => void (await (await connect()).send(message));

function hear(m: Message): void {
  // 刚启动，或者意外退出后重新启动：它什么都不知道，全说一遍。等一下再发，重启后的编号才换好
  if (m.ready) return void setTimeout(() => void send({ order: options().order, lock: options().lock, soft: soft(), wants: wants(), look: eyes > 0 }));
  if (m.devices) found.set(m.devices);
  if (m.apps) { sounding.set(m.apps); old.set(m.old === true); }
  if (m.lock) void options.set({ ...options(), lock: m.lock });
  if (m.mic !== undefined) toast(m.mic ? (m.some ? say("麦克风静音了，有的设备不让关", "Microphone muted. Some devices don’t allow it") : say("麦克风静音了", "Microphone muted")) : say("麦克风打开了", "Microphone on"));
  show();
}
/** 界面开着时叫一次：看着的时候才勤快地查谁在出声。 */
export function watchApps(): void {
  if (eyes++ === 0) void send({ look: true });
  cleanup(() => { if (--eyes === 0) void send({ look: false }); });
}

export const toggleMic = () => send({ mic: true });
export const setDevice = (way: Way, id: string, change: { use?: true; volume?: number; mute?: boolean }) => send({ way, id, ...change });
/** 一直用这个麦克风；空的是不固定。 */
export async function setLock(id: string): Promise<void> {
  await options.set({ ...options(), lock: id });
  await send({ lock: id });
}
/** 耳机断开时把外放压到多少；-1 是不管。 */
export async function setSoft(to: number): Promise<void> {
  await options.set({ ...options(), soft: to });
  await send({ soft: to });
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
  await send({ order: options().order });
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
  await send({ wants: all });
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
      ...(mic ? [{ id: "mic", title: mic.name, note: mic.muted ? say("麦克风静音了", "Mic muted") : say("麦克风开着", "Mic on") }] : []),
      ...loud.map((a) => ({ id: a.id, title: a.name, image: a.icon || undefined, note: of(a.id).muted ? say("静音", "Muted") : percent(of(a.id).volume) })),
    ].slice(0, 5),
    empty: say("没有声音设备", "No sound devices"),
  });
}
