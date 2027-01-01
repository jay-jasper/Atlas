// 显示器：亮度、对比度、音量，到底以后再压暗，让键盘上的亮度键、音量键也管外接的。都要 `displays.control`。
// 压暗是软件做的，屏幕的灯不会更暗。工具停了、Atlas 退了、断了，都会自己恢复，所以要一直开着 `open` 或 `onChanged` 才能压。
// 几个工具一起用时是同一份，后说的算；要过压暗的都停了才恢复。
import { call, say } from "./host";
import { listen, type Showing, type Stop, tellJob } from "./job";
import { heardAccess } from "./program";

/** 都是 0 到 1。这块屏没有的就没有这一项。 */
export interface DisplayValues {
  light?: number;
  /** 亮度到底以后，再用软件压暗几成；亮度离了底就自己收掉。压到头也看得见字。只能软件调的屏没有，它的 `light` 一路到最暗。 */
  dark?: number;
  contrast?: number;
  volume?: number;
}
export interface Display {
  /** 拔了再插、重启以后也不变。 */
  key: string;
  name: string;
  /** 电脑自己的屏。 */
  inside: boolean;
  /** 怎么调的：`system` 系统能直接调，`channel` 走显示器自带的通道（DDC），`soft` 都不行，只能把画面调暗，每次打开都从最亮开始。 */
  how: "system" | "channel" | "soft";
  values: DisplayValues;
  /** 亮度最低能到多少；不高过 `low` 就算到底了，可以压暗。 */
  bottom: number;
  low: number;
}
export interface DisplayOptions {
  /** 上次 `remember` 给的，按 `key`。一打开就照着设，屏幕睡醒以后也再设一遍：很多显示器会忘。 */
  remembered?: Record<string, DisplayValues>;
  /** 亮度键调鼠标所在的那块外接屏，电脑自己的屏还归系统。系统要给“辅助功能”权限，没给会带用户去开。只有 Mac：Windows 收不到亮度键，写了也没用。 */
  keys?: boolean;
  /** 音量键调显示器的音量，只在声音从显示器出、系统自己调不了时才接管。也要“辅助功能”。 */
  volume?: boolean;
  /** 外接屏跟着电脑自己的屏变亮变暗，按比例。用户单独调过，就从调好的样子接着跟。 */
  follow?: boolean;
  /** 界面开着时写 `true`：系统自己调了内建屏的亮度，一秒内从 `changed` 说一遍。界面关了写回 `false`。 */
  watch?: boolean;
  /** 不跟的那几块，写 `key`。 */
  apart?: string[];
}
export interface DisplayEvents {
  /** 有变化就说一遍全部的。自己用 `adjust` 调的不再说。 */
  changed?: (all: Display[]) => void;
  /** 用户调过的，停手以后说一次全部的。存下来，下次放进 `remembered`。 */
  remember?: (all: Record<string, DisplayValues>) => void;
  /** 有一样没做成，能直接给用户看。 */
  problem?: (text: string) => void;
  /** 听不下去了。 */
  end?: (why: string) => void;
}
/** 开着的。叫它就停下，`set` 只写要换的几项。 */
export interface DisplayControl extends Showing<DisplayOptions> {
  /** 一次调几块，按 `key`，拖滑块时用它：不等显示器，只留最后一次的。 */
  adjust: (all: Record<string, DisplayValues>) => void;
  /** 鼠标所在的那块亮一格、暗一格，屏上会写现在多少。 */
  nudge: (up: boolean) => void;
  /** 压暗马上全收掉，太暗的也抬到看得清。 */
  restore: () => void;
  /** 重新找一遍，用户刚接好线、按过显示器上的按钮时用。 */
  look: () => void;
}
type Said = { access?: boolean; displays?: Display[]; remember?: Record<string, DisplayValues>; none?: true };

export const displays = {
  /** 接着哪几块，各自现在怎样。要去问显示器，慢的要几秒。 */
  list: () => call<Display[]>("displays.list"),
  /** 调一块屏，真的写进去了才答，返回现在的样子。拖滑块用 `open` 给的 `adjust`。亮度、对比度、音量工具停了也留着，压暗不留。 */
  set: (key: string, values: DisplayValues) => call<Display>("displays.set", { ...values, key }),
  /** 一开始说一遍，接上、拔掉、别处调过时再说。返回停下用的。 */
  onChanged: (heard: (all: Display[]) => void, onEnd?: (why: string) => void): Promise<() => void> => listen<Said>("displays.open", {}, (said) => { if (said.displays) heard(said.displays); }, onEnd),
  /** 一直管着：记住的、按键、跟着变，和拖滑块。都不写就只是看着，一样能 `adjust`。 */
  async open(options: DisplayOptions = {}, on: DisplayEvents = {}): Promise<DisplayControl> {
    let kept = options.remembered ?? {};
    let one: Stop | undefined;
    const keep = (more: Record<string, DisplayValues>) => {
      kept = { ...kept, ...Object.fromEntries(Object.entries(more).map(([key, values]) => [key, { ...kept[key], ...values }])) };
      // 能力程序断了重开，也照最后调的来
      void one?.set({ remembered: kept });
      on.remember?.(kept);
    };
    one = await listen<Said>("displays.open", options, (said) => {
      if (said.access !== undefined) heardAccess({ access: said.access });
      if (said.none) on.problem?.(say("未找到显示器，请几秒后重试", "No display found yet. Try again in a few seconds"));
      if (said.remember) keep(said.remember);
      if (said.displays) on.changed?.(said.displays);
    }, on.end);
    const { id, set } = one;
    const stop = one;
    return Object.assign(() => stop(), {
      set: (next: DisplayOptions) => set(next),
      adjust: (all: Record<string, DisplayValues>) => tellJob(id, { do: "change", all }),
      nudge: (up: boolean) => tellJob(id, { do: "nudge", up }),
      restore: () => tellJob(id, { do: "restore" }),
      look: () => tellJob(id, { do: "look" }),
    });
  },
};
