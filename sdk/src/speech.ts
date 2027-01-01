// 念文字，把声音变成字。都在这台电脑上做，不联网。Windows 上听的几样用下载到本机的模型，只认中文和英文。
import type { HearFrom } from "./audio";
import { setProblem, why } from "./host";
import type { From } from "./held";
import { type Job, job, type JobOptions, listen, type Showing, tellJob } from "./job";
import { needAccess } from "./program";

/** 切好的一句，和用哪种语言的声音念，见 `language.sentences`。 */
export interface Spoken { text: string; language: string }
export interface SayOptions {
  /** 从第几句念起。 */
  from?: number;
  /** 1 是平常的快慢，0.5 到 3。 */
  speed?: number;
  /** 正要念第几句。 */
  onLine?: (n: number) => void;
}
export interface ListenOptions extends JobOptions {
  from: HearFrom;
  /** 哪个麦克风，见 `audio.mics`。 */
  mic?: string;
  /** 例如 `zh-CN`，见 `speech.languages`。没装的会先下载，`onProgress` 是下到哪了；Windows 上约 150 MB，先看 `speech.ready`，让用户点了再来。 */
  language: string;
  /** 会出现的人名、术语，听得更准。 */
  words?: string[];
  /** 要边听边给定下来的句子；旧系统只在最后给一整段，写了它就抛 `unsupported`。 */
  steady?: boolean;
  /** 真的听上了。 */
  onBegan?: () => void;
  /** 还会变的半句。 */
  onPart?: (text: string) => void;
  /** 定下来的一句，时间是几点说的，1970 年以来的毫秒。中间暂停过、断过也对得上。 */
  onLine?: (line: { from: number; to: number; text: string }) => void;
  /** 有多响，分贝，一秒四次。 */
  onLevel?: (level: number) => void;
  onPaused?: (paused: boolean) => void;
}
/** 正在听的。等它就是等到 `finish` 以后最后一句也定下来。 */
export interface Listening extends Job<void> {
  pause: () => void;
  resume: () => void;
  finish: () => void;
}
export interface Heard {
  /** 听到的是哪种语言：编号，和写给用户看的名字。 */
  language: string;
  name: string;
  /** 一句一句的，长的切成字幕放得下的几条：从第几秒、到第几秒、字。几条接起来是整句。 */
  lines: [from: number, to: number, text: string][][];
}
export interface HearFile extends JobOptions {
  file: From;
  /** 不写就自己听出来。 */
  language?: string;
  words?: string[];
}

export interface DictateLook {
  /** 按住哪个键说话。连按两下是不用一直按着，再按一下结束。空的是只用 `toggle`。Windows 上依次是右 Alt、右 Windows 键、右 Ctrl；`fn` 系统收不到，和空的一样。 */
  key: "right-option" | "right-command" | "right-control" | "fn" | "";
  language: string;
  mic: string;
  words: string[];
  /** 听的时候浮一个小条，能看到听成了什么。 */
  pill: boolean;
  /** 小条拖到哪了，见 `onPlace`。 */
  place?: [number, number];
  /** 打出来以前先交给 `onHeard` 改。`fix` 等 2 秒，`tidy`（例如问 AI）等 14 秒，过了就照原话打。 */
  fix: boolean;
  tidy: boolean;
}
export interface DictateEvents {
  /** 开始听、不听了，按 Esc 取消的也会说。给图标用。 */
  onListen?: (on: boolean) => void;
  /** 听完了，还没打。写了 `fix` 或 `tidy` 才有，改好用 `put` 送回去。 */
  onHeard?: (text: string) => void;
  /** 打好了。`typed` 是 `false` 时只放进了剪贴板；`moved` 是用户离开了哪个应用，所以没打。 */
  onDone: (done: { text: string; typed: boolean; moved?: string }) => void;
  onPlace?: (place: [number, number]) => void;
  onTrouble?: (why: string) => void;
  /** 系统让不让听按键（“辅助功能”，Windows 上总是让）。没让时会带用户去开，开了就接着；那之前 `toggle` 照样能说。 */
  onAccess?: (allowed: boolean) => void;
  onEnd?: (why: string) => void;
}
export interface Dictating extends Showing<DictateLook> {
  /** 开始，或者结束正在说的。 */
  toggle: () => void;
  put: (text: string) => void;
}

function listenTo(options: HearFile): Job<Heard>;
function listenTo(options: ListenOptions): Listening;
function listenTo(options: HearFile | ListenOptions): Job<Heard> | Listening {
  if ("file" in options) {
    const { file, onProgress, ...rest } = options;
    return job<Heard>("speech.listen", { ...rest, path: typeof file === "string" ? file : file.path }, { onProgress });
  }
  const { onProgress, onBegan, onPart, onLine, onLevel, onPaused, ...rest } = options;
  let began = false;
  const own = job<void>("speech.listen", rest, {
    onProgress,
    onSay(said) {
      const now = said as { began?: true; part?: string; line?: { from: number; to: number; text: string }; level?: number; paused?: boolean };
      if (now.began) { began = true; onBegan?.(); }
      if (now.part !== undefined) onPart?.(now.part);
      if (now.line) onLine?.(now.line);
      if (now.level !== undefined) onLevel?.(now.level);
      if (now.paused !== undefined) onPaused?.(now.paused);
    },
  });
  // 还没听上就不等了
  return Object.assign(own, { pause: () => tellJob(own.id, { do: "pause" }), resume: () => tellJob(own.id, { do: "resume" }), finish: () => (began ? tellJob(own.id, { do: "finish" }) : own.stop()) });
}

export const speech = {
  /**
   * 念出来，用系统自带的声音。一个工具同时只念一段，再叫就换掉前一段。
   * 念完了才答；`stop()` 马上停。要一句一句跳、换快慢，就停掉再从那一句念起。
   */
  say: (what: Spoken[], { onLine, ...options }: SayOptions = {}): Job<true> => job<true>("speech.say", { lines: what, ...options }, { onSay: (said) => onLine?.((said as { at: number }).at) }),
  /** 能听懂的语言，名字跟着用户的语言。 */
  languages: () => job<{ id: string; name: string }[]>("speech.languages", {}),
  /** 准备得怎么样了，只问，不下载、不弹窗。没写 `language` 就看 `text` 是哪种。`pack` 是识别包，`mic` 是系统许没许麦克风，`ask` 是还没问过。 */
  ready: (of: { language?: string; text?: string }) => job<{ language: string; name: string; pack: "ready" | "download" | "none"; mic: "yes" | "ask" | "no" }>("speech.ready", of),
  /** 下载识别包。 */
  fetch: (language: string, options?: JobOptions) => job<void>("speech.fetch", { language }, options),
  /**
   * 听。给 `from` 是边听边给字，要 `microphone` 或 `audio.system`；给 `file` 是听完一个声音或视频文件，要能读它。
   * 单独在一个程序里做，别的工具出错不影响它。
   */
  listen: listenTo,
  /**
   * 语音输入：按住一个键说，松开就打到光标处，按键和识别都在本机当场做。密码框里不听；说话时换了应用就不打，放进剪贴板。
   * 工具只收到说完的话。要 `microphone` 和 `text.insert`，叫它就停。
   * Windows 上没下载过识别包时不会自己下载，开始说时给 `onTrouble`；先看 `speech.ready`，让用户点了再用 `speech.fetch` 下载。
   */
  dictate: async (look: DictateLook, { onListen, onHeard, onDone, onPlace, onTrouble, onAccess, onEnd }: DictateEvents): Promise<Dictating> => {
    const open = await listen<{ listening?: boolean; heard?: string; text?: string; typed?: boolean; moved?: string; place?: [number, number]; problem?: string; access?: boolean }>("speech.dictate", { now: look }, (now) => {
      if (now.listening !== undefined) onListen?.(now.listening);
      if (now.heard) onHeard?.(now.heard);
      if (now.text) onDone({ text: now.text, typed: now.typed ?? false, moved: now.moved });
      if (now.place) onPlace?.(now.place);
      if (now.problem) onTrouble?.(why(now.problem));
      if (now.access === undefined) return;
      if (now.access) setProblem(null); else needAccess();
      onAccess?.(now.access);
    }, onEnd);
    return Object.assign(() => open(), { set: open.set, toggle: () => tellJob(open.id, { do: "toggle" }), put: (text: string) => tellJob(open.id, { do: "put", text }) });
  },
};
