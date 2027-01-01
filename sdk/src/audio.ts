// 声音：录音、有多响、有哪些设备、每个应用各自的音量。
// Windows 上听电脑的声音、调应用音量，系统都不问用户；只录一个应用要 Windows 10 2004。
// 听麦克风要 `microphone`，听电脑或某个应用要 `audio.system`，换设备调音量要 `audio.control`，调别的应用要 `audio.mix`。前两项和最后一项第一次用时 Atlas 会问，然后系统还会再问一次。
import { call, why } from "./host";
import { type Job, job, listen, type Showing, type Stop, tellJob } from "./job";

/** `mic` 是麦克风，`system` 是电脑里的全部声音，别的是一个应用的编号：只听它，它还没出声就等着。 */
export type HearFrom = "mic" | "system" | (string & {});
export interface Track {
  from: HearFrom;
  /** 哪个麦克风，`audio.mics` 里的编号。不写用系统现在用的；那是蓝牙耳机的话用电脑自己的，免得耳机里的声音变差。 */
  mic?: string;
  /** 分开存时文件叫什么。 */
  name: string;
}
export interface RecordOptions {
  tracks: Track[];
  /** 存在哪个文件夹，要能写，例如 `files.write:~/Music/Atlas`。 */
  to: string;
  /** 文件叫什么，不带扩展名；有同名的加编号。 */
  title: string;
  /** 每条轨各存一个，再加一个合在一起的，放进叫 `title` 的文件夹。`mixed` 是合在一起的那个叫什么。 */
  split?: boolean;
  mixed?: string;
  /** 真的开始录了：权限都有了，设备打开了。 */
  onBegan?: () => void;
  /** 一秒十次：每条轨有多响（分贝，最小 -60），录到第几秒，暂停的不算。 */
  onLevels?: (levels: number[], at: number) => void;
  onPaused?: (paused: boolean) => void;
  /** 停了，正在压成 M4A，0 到 1。 */
  onSaving?: (at: number) => void;
}
export interface Recorded {
  /** 分开存时第一个是合在一起的。什么都没录到是空的。 */
  files: string[];
  /** 不是用户停的：硬盘快满了这一类，已经写成话。自己停的是空的。 */
  because: string;
}
/** 正在录的。等它就是等到存好；`stop()` 是现在就撒手，已经录的下次 `audio.recover` 能找回。 */
export interface Recording extends Job<Recorded> {
  pause: () => void;
  resume: () => void;
  /** 停下并存好。 */
  finish: () => void;
}

export interface SoundDevice {
  id: string;
  name: string;
  /** `bluetooth`、`built-in`、`usb`、`display`、`airplay`、`aggregate`（几台拼成的）、`other`。Windows 上没有 `airplay` 和 `aggregate`。 */
  kind: string;
  /** 正在用。 */
  now: boolean;
  muted: boolean;
  canMute: boolean;
  /** 0 到 1；调不了就没有。 */
  volume?: number;
}
export type Way = "out" | "in";
export interface DeviceRules {
  /** 按先后排的编号：排前面的一连上就换过去，拔掉就换回下一个。 */
  order?: Record<Way, string[]>;
  /** 不管谁来抢，麦克风一直用这个；空的是不固定。 */
  lock?: string;
  /** 耳机断开时外放压到多少，0 到 1；小于 0 是不压。 */
  soft?: number;
}
export interface MixedApp {
  id: string;
  name: string;
  icon: string;
  playing: boolean;
  /** 没调成，写成话。 */
  failed?: string;
}
/** `volume` 1 是原来的音量，最大 2。`device` 空着就跟着系统。Windows 上最大是 1，也不能换设备，写了会带着 `failed`。 */
export interface AppVolume { volume: number; muted: boolean; device: string }
/** 只给写明能换的那几样。 */
export const showing = <T extends object>(open: Stop): Showing<T> => Object.assign(() => open(), { set: (next: Partial<T>) => open.set(next) });

export const audio = {
  /** 有哪些麦克风。 */
  mics: () => job<{ id: string; name: string }[]>("audio.mics", {}),
  /** 正在用声音的应用，`playing` 是真的在出声。要 `apps.read`。 */
  apps: () => job<{ id: string; name: string; playing: boolean; hearing: boolean }[]>("audio.apps", {}),
  /** 先把麦克风的权限要好，用户和系统都答应了才是 `true`。Windows 上系统不问，只看设置里的开关。要 `microphone`。 */
  allowMic: () => job<boolean>("audio.allowMic", {}),
  /**
   * 录音。边录边写进硬盘，断电、Atlas 关了、程序崩了，已经录的都在，下次用 `recover` 找回。
   * 录音单独在一个程序里做，别的工具出错不影响它。
   */
  record({ tracks, to, title, split, mixed, onBegan, onLevels, onPaused, onSaving }: RecordOptions): Recording {
    const own = job<{ files: string[]; because: string }>("audio.record", { tracks: tracks.map(({ mic, ...one }) => ({ ...one, ...(mic ? { id: mic } : {}) })), folder: to, title, split, mixed: mixed ?? title }, {
      onSay(said) {
        const now = said as { began?: string[]; levels?: number[]; at?: number; paused?: boolean; saving?: true };
        if (now.began) onBegan?.();
        if (now.levels) onLevels?.(now.levels, now.at!);
        if (now.paused !== undefined) onPaused?.(now.paused);
        if (now.saving) onSaving?.(0);
      },
      onProgress: onSaving,
    });
    const done = own.then(({ files, because }) => ({ files, because: because && why(because) }));
    return Object.assign(done, { stop: own.stop, pause: () => tellJob(own.id, { do: "pause" }), resume: () => tellJob(own.id, { do: "resume" }), finish: () => tellJob(own.id, { do: "finish" }) });
  },
  /** 上次没录完的存好，返回存在哪；没有是空的。工具打开时叫一次，录到一半断了也叫一次。 */
  recover: (to: string) => job<string[]>("audio.recover", { folder: to }),
  /** 一直说有多响，一秒二十次：左右声道的真峰值和平均，分贝，最小 -90。不留声音。返回停下用的。 */
  levels: (from: HearFrom, heard: (now: { peak: number[]; rms: number[] }) => void, options: { mic?: string; onEnd?: (why: string) => void } = {}) =>
    listen<{ on?: true; peak?: number[]; rms?: number[] }>("audio.levels", { from, mic: options.mic }, (now) => { if (now.peak) heard({ peak: now.peak, rms: now.rms! }); }, options.onEnd),

  /** 设备有变化就说一遍，开着的时候照 `rules` 换。`onLock` 是用户亲手换了麦克风，固定的跟着换了。 */
  onDevices: async (heard: (devices: Record<Way, SoundDevice[]>) => void, rules: DeviceRules = {}, options: { onLock?: (id: string) => void; onEnd?: (why: string) => void } = {}): Promise<Showing<DeviceRules>> =>
    showing(await listen<{ devices?: Record<Way, SoundDevice[]>; lock?: string }>("audio.onDevices", { now: rules }, (now) => {
      if (now.devices) heard(now.devices);
      if (now.lock) options.onLock?.(now.lock);
    }, options.onEnd)),
  /** 换成用它、调音量（0 到 1）、静音。 */
  setDevice: (way: Way, id: string, change: { use?: true; volume?: number; mute?: boolean }) => job<true>("audio.setDevice", { way, id, ...change }),
  /** 现在这个喇叭的音量，百分之几；调不了的（多半是显示器）是 `null`。要 `audio.control`。 */
  volume: () => call<number | null>("audio.volume"),
  /** 调这个喇叭的音量，0 到 100；返回真的调到了多少。调不了会报错。要 `audio.control`。 */
  setVolume: (percent: number) => call<number | null>("audio.setVolume", { percent }),
  /** 全部麦克风一起静音；已经都静音了就全部打开。`some` 是有的设备不让关。 */
  muteMics: () => job<{ muted: boolean; some: boolean }>("audio.muteMics", {}),
  /**
   * 每个应用各自的音量。没写进 `wants` 的完全不碰；工具停了，声音马上还原。
   * `looking` 是用户正看着：看着的时候才勤快地查谁在出声。`old` 是系统太旧，看不到。
   */
  mixer: async (heard: (apps: MixedApp[], old: boolean) => void, now: { wants?: Record<string, AppVolume>; looking?: boolean } = {}, onEnd?: (why: string) => void): Promise<Showing<{ wants: Record<string, AppVolume>; looking: boolean }>> =>
    showing(await listen<{ apps: MixedApp[]; old?: boolean }>("audio.mixer", { now }, ({ apps, old }) => heard(apps.map((app) => (app.failed ? { ...app, failed: why(app.failed) } : app)), old === true), onEnd)),
  /** 打开系统设置里“麦克风”那一页。只有用户刚用过这个工具才行。 */
  openSettings: () => call<boolean>("system.guide", { what: "microphone" }),
};
