// 正在录的这一次。录、写进硬盘、断了找回都由 Atlas 做，这里只管开始和停。
import { activity, audio, AtlasError, notify, openCommand, type Recording, say, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

export const FOLDER = "~/Music/Atlas";
export const options = saved("options", { system: true, app: "", appName: "", mic: "", split: false });
/** 开始录了、还没存好。下次打开看到它，就去找回。 */
const open = saved("open", false);
export const now = signal<{ names: string[]; levels: number[]; at: number; paused: boolean; /** 存到哪了，0 到 1；没在存是空的。 */ saving: number | null } | null>(null);
/** 刚录好的，第一个是合在一起的。 */
export const made = signal<string[]>([]);
let running: Recording | undefined;

const busy = (at: number, paused: boolean) => activity.set({ id: "sound", title: paused ? say("录音已暂停", "Recording paused") : say("正在录音", "Recording"), since: paused ? undefined : Date.now() - at * 1000, command: "show" });
const two = (n: number) => String(n).padStart(2, "0");
const titleAt = (d: Date) => `${say("录音", "Recording")} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`;

export async function start(): Promise<void> {
  if (running) return;
  const o = await options.ready.then(() => options());
  const tracks = [
    ...(o.app ? [{ from: o.app, name: o.appName || o.app }] : o.system ? [{ from: "system", name: say("电脑声音", "Computer audio") }] : []),
    ...(o.mic ? [{ from: "mic", ...(o.mic === "usual" ? {} : { mic: o.mic }), name: say("麦克风", "Microphone") }] : []),
  ];
  if (!tracks.length) {
    openCommand("show");
    return toast(say("请先选择录制内容", "Choose what to record first"), true);
  }
  // 以前没存好的先存，免得和这次的混在一起
  await rescue();
  made.set([]);
  const change = (next: Partial<NonNullable<ReturnType<typeof now>>>) => { if (now()) now.set({ ...now()!, ...next }); };
  const mine = audio.record({
    tracks, to: FOLDER, title: titleAt(new Date()), split: o.split, mixed: say("混合", "Mixed"),
    onBegan() {
      now.set({ names: tracks.map((one) => one.name), levels: tracks.map(() => -60), at: 0, paused: false, saving: null });
      void open.set(true);
      busy(0, false);
    },
    onLevels: (levels, at) => change({ levels, at }),
    onPaused: (paused) => { change({ paused }); if (now()) busy(now()!.at, paused); },
    onSaving: (saving) => change({ saving }),
  });
  running = mine;
  try {
    const { files, because } = await mine;
    made.set(files);
    await open.set(false);
    if (because) void notify({ id: "sound", title: say(`录音已停止：${because}`, `Recording stopped: ${because}`), body: say("已录制的内容已保存", "What was recorded has been saved"), command: "show" });
    else if (files.length) toast(say("已保存到“音乐/Atlas”", "Saved to Music/Atlas"));
  } catch (error) {
    now.set(null);
    if (error instanceof AtlasError && error.detail === "restarted" && open()) await rescue(say("录音意外中断，已录制的内容已保存", "The recording was interrupted. What was recorded has been saved"));
    else toast((error as Error).message, true);
  } finally {
    running = undefined;
    now.set(null);
    activity.end("sound");
  }
}
export const recording = () => running !== undefined;
export const toggle = () => (running ? running.finish() : start());
export const pause = () => (now()?.paused ? running?.resume() : running?.pause());

/** 上次没录完的存好。没有就什么都不问。 */
export async function rescue(told = say("上次未完成的录音已保存", "Your unfinished recording has been saved")): Promise<void> {
  if (!(await open.ready.then(() => open())) || now()) return;
  const files = await audio.recover(FOLDER);
  await open.set(false);
  if (!files.length) return;
  made.set(files);
  toast(told);
}
