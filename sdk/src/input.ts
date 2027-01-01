// 键盘和鼠标：输入法，把按的键显示出来，按键规则，大写锁定，鼠标，清洁锁。
// Windows 上 `⌘`、`⌃` 都是 Ctrl，超级键是 Ctrl+Alt+Shift，停掉全部规则是 Ctrl+Alt+Esc；管理员身份的窗口在最前时，规则管不到它。
// 按键放不放过去由 Atlas 当场判断，工具只交规则，收到的只有自己登记过的编号，看不到用户按了什么。
import { call, setProblem, why } from "./host";
import { type Job, job, listen, type Showing } from "./job";
import { type Combo, wireKeys } from "./keys";
import { needAccess } from "./program";

export interface KeysLook {
  /** 打的字也显示。默认只有带 ⌘ ⌃ ⌥ 的组合。 */
  all?: boolean;
  place?: "bottom" | "top";
}
export interface InputSource {
  id: string;
  name: string;
  /** 提示里写的短名字：`中`、`EN`。 */
  short: string;
}
/** `mod+q`、`cmd+shift+k`、`⌘⇧K`、`f5`，字母认打出来的；`Combo` 认键盘上的位置。 */
export type Keys = string | Combo;
type Side = "" | "-left" | "-right";
/** `cmd` 是左右都算。 */
export type Modifier = `${"cmd" | "alt" | "ctrl" | "shift"}${Side}` | /** 只有 Mac。 */ "fn";
/** 在哪些应用里管用，写系统给应用的编号；不写是全部。 */
export type InApps = { only: string[] } | { not: string[] };
export interface KeyRule {
  /** 自己起的编号，到了就告诉你这个。 */
  id: string;
  /**
   * `keys` 是一个组合；`tap` 是单独点一下某个修饰键，和别的键一起按不算；`hold` 是单独按住它 `seconds` 秒，不写是半秒；
   * `button` 是鼠标键，`2` 是中键，`3`、`4` 是侧键。
   */
  when: ({ keys: Keys } | { tap: Modifier } | { hold: Modifier; seconds?: number } | { button: number }) & { apps?: InApps };
  /**
   * `tell` 告诉你，应用收不到这个键；`send` 换成别的键；`block` 吃掉；`needs` 是要按住几秒、或者几秒里再按一次才放行，拦下时屏幕上有提示，
   * `say` 是提示里的话，`{app}` 会换成应用的名字。
   * `tap` 和 `hold` 只能 `tell`，照样放过去；`needs` 只给 `keys` 用。
   */
  then: { tell: true } | { send: Keys } | { block: true } | { needs: { hold: number } | { twice: number }; say?: string };
}
/** 没生效的一条。`taken` 是 `by` 这个工具先占着了，等它停了再登记一次；`invalid` 是写得不对。 */
export interface Refused {
  id: string;
  why: "taken" | "invalid";
  by?: string;
}
/** 听键盘、鼠标的都有这几样。 */
export interface InputEvents {
  /** 用户按了 ⌃⌥⌘⎋：你的规则已经全停了。别自己再打开，告诉用户怎么开。 */
  stopped?: () => void;
  refused?: (all: Refused[]) => void;
  /** 有一样没做成，例如别的软件也在改键。能直接给用户看。 */
  problem?: (text: string) => void;
  /** 听不下去了。 */
  end?: (why: string) => void;
}
export interface KeyboardOptions {
  /**
   * 大写锁定键当成别的键。`tap` 是单独按一下做什么，`source` 是换输入法；`hold` 是按住时当成什么，`hyper` 是 ⌃⌥⇧⌘。
   * `keys` 是按住它再按哪几个键时告诉你，写系统的键码，只有当 `hyper` 时有用。工具停了、断电了都会还原。
   */
  caps?: { tap?: "caps" | "source" | "esc" | "none"; hold?: "hyper" | "control"; keys?: number[] } | null;
  /** 旧键盘按一下出两个字：松开以后这么多毫秒里又按下的不算。0 是不滤。 */
  repeats?: number;
  /** 访达里 ⌘X 剪切文件、⌘V 移过去，和 F2 改名。文件由访达移，⌘Z 能撤销。只有 Mac。 */
  finder?: { cut?: boolean; rename?: boolean };
}
/**
 * 一个鼠标键做什么。`none` 不管它；`auto` 自动滚动；`drag` 按住拖动切换桌面；`windows`、`app` 看所有窗口、这个应用的窗口（`app` 只有 Mac）；`left`、`right` 换桌面；
 * `close` 关标签或窗口；`tell` 告诉你；`block` 吃掉；`send` 按一个快捷键。
 */
export type ButtonDoes =
  | "none" | "back" | "forward" | "auto" | "drag" | "windows" | "app" | "left" | "right" | "copy" | "paste" | "close"
  | "play" | "previous" | "next" | "louder" | "quieter" | "mute" | "tell" | "block" | { send: Keys };
export interface MouseOptions {
  /** 按系统给它的编号：`2` 中键，`3`、`4` 侧键。没写的不管。 */
  buttons?: Record<string, ButtonDoes>;
  /** 某个应用里后退前进怎么发，按应用的编号：`swipe` 像两指轻扫，`raw` 侧键原样给它，`keys` 按 ⌘[ 和 ⌘]（Windows 上是 Alt 加左右方向键）；Windows 上 `swipe` 和 `raw` 一样。没写的 Atlas 自己挑。 */
  backIn?: Record<string, "swipe" | "raw" | "keys">;
  /** 在这些应用里不管按键。 */
  skip?: string[];
  /** 等用户按一下第 5 个以后的键，按了就告诉你是第几个，那一下不给应用。只有 Mac，Windows 只认到第 5 个。 */
  learn?: boolean;
  /** 旧鼠标点一下变两下：松开以后这么多毫秒里又按下的不算。0 是不滤。 */
  bounce?: number;
  /** 指针不加速。 */
  straight?: boolean;
  /** 每只鼠标的指针快几倍，按 `mice` 给的 `key`；Windows 上系统只有一份，改的是全部。工具停了、断电了都会还原。 */
  speeds?: Record<string, number>;
  /** 滚轮。`smooth` 不写就是顺滑的；`step` 是滚一格走多少像素，默认 60；`natural` 是每只鼠标的方向，没写的跟系统。空着不管滚轮。 */
  wheel?: { smooth?: boolean; step?: number; natural?: Record<string, boolean>; skip?: string[] } | null;
}

type Said = { access?: boolean; problem?: string; refused?: Refused[]; rule?: string; up?: boolean; key?: number; button?: number; learned?: number };
/** 几样共用：系统没给权限就带用户去开，开了就接着；没做成的、没生效的、被用户停掉的都说一声。 */
function watching(name: string, data: object, on: InputEvents, heard: (said: Said) => void) {
  let waiting = false;
  return listen<Said>(name, data, (said) => {
    if (said.access === false) {
      waiting = true;
      return needAccess();
    }
    if (said.access) {
      if (waiting) setProblem(null);
      waiting = false;
    } else if (said.problem) on.problem?.(why(said.problem));
    else if (said.refused) on.refused?.(said.refused);
    else heard(said);
  }, (code) => (code === "failed:escaped" ? on.stopped?.() : on.end?.(code)));
}
const wireRule = ({ id, when, then }: KeyRule) => ({
  id,
  when: "keys" in when ? { ...when, keys: wireKeys(when.keys) } : when,
  then: "send" in then ? { send: wireKeys(then.send) } : then,
});
const wireMouse = (options: MouseOptions) => ({
  ...options,
  ...(options.buttons ? { buttons: Object.fromEntries(Object.entries(options.buttons).map(([number, does]) => [number, typeof does === "object" ? { send: wireKeys(does.send) } : does])) } : {}),
});

export const input = {
  /** 能换的有哪些。 */
  sources: () => call<InputSource[]>("input.sources"),
  /**
   * 换成这个。`in` 是只在这个应用还在最前面时才换，走开了返回 `null`。
   * `changed` 是真的换了，本来就是它的话是 `false`；`ok` 是 `false` 就是系统没换成。
   */
  use: (id: string, options: { in?: string } = {}) => call<(InputSource & { changed: boolean; ok: boolean }) | null>("input.use", { id, ...options }),
  /** 换了就说，一开始先说一次现在的。 */
  onSource: (heard: (now: InputSource) => void) => listen("input.onSource", {}, heard),
  /**
   * 把用户按的键画在屏幕上，输密码时不画。按了什么不告诉工具。用 `set` 换样子。
   * 系统还没给 Atlas“辅助功能”权限时会带用户去开，开了就接着；`ready` 是第一次能用了。
   */
  show(look: KeysLook, on: { ready?: () => void; end?: (why: string) => void } = {}): Promise<Showing<KeysLook>> {
    let [waiting, first] = [false, true];
    return listen<{ access: boolean }>("input.show", look, ({ access }) => {
      if (!access) {
        waiting = true;
        return needAccess();
      }
      if (waiting) setProblem(null);
      if (first) on.ready?.();
      waiting = first = false;
    }, on.end);
  },
  /**
   * 登记一批按键规则，对得上的第一条算。要 `input.keyboard`；有鼠标键的要 `input.mouse`。返回停下用的，要改就停下再登记。
   * `rule` 说哪一条到了；`hold` 的松开时再说一次，`up` 是 `true`。用户在输密码时全部停下，按 ⌃⌥⌘⎋ 马上停掉你的全部规则，这两条谁也改不了。
   */
  async rules(rules: KeyRule[], on: InputEvents & { rule?: (id: string, up: boolean) => void } = {}): Promise<() => void> {
    const stop = await watching("input.rules", { rules: rules.map(wireRule) }, on, ({ rule, up }) => { if (rule !== undefined) on.rule?.(rule, up === true); });
    // 不给 `set`：有没有鼠标键决定要哪项权限，开始以后不能再改
    return () => stop();
  },
  /** 大写锁定当别的键、滤重复的字、访达里的键，开了哪样才听哪样。一个工具只有一份，用 `set` 换。`key` 是按住大写锁定按了 `caps.keys` 里的哪个。 */
  keyboard: (options: KeyboardOptions, on: InputEvents & { key?: (key: number) => void } = {}): Promise<Showing<KeyboardOptions>> =>
    watching("input.keyboard", options, on, ({ key }) => { if (key !== undefined) on.key?.(key); }),
  /** 最上面一排是不是 F1 到 F12；`false` 是调亮度和音量。要 `input.keyboard`，下面一个也是，都只有 Mac。 */
  fnKeys: () => call<boolean>("input.fnKeys"),
  /** 换最上面一排的作用，和系统设置里改一样，工具停了也不还原。返回改完以后的。 */
  setFnKeys: (on: boolean) => call<boolean>("input.setFnKeys", { on }),
  /** 普通鼠标的键、滚轮、指针速度，要哪样才听哪样；触控板和妙控鼠标不受影响。一个工具只有一份，用 `set` 换。`button` 是按了 `tell` 的哪个键，`learned` 是用户按了哪个新键。 */
  async mouse(options: MouseOptions, on: InputEvents & { button?: (number: number) => void; learned?: (number: number) => void } = {}): Promise<Showing<MouseOptions>> {
    const one = await watching("input.mouse", wireMouse(options), on, ({ button, learned }) => {
      if (button !== undefined) on.button?.(button);
      if (learned !== undefined) on.learned?.(learned);
    });
    return Object.assign(() => one(), { set: (next: MouseOptions) => one.set(wireMouse(next)) });
  },
  /** 接着哪几只普通鼠标。`key` 拔了再插也不变。要 `input.mouse`。 */
  mice: () => call<{ key: string; name: string }[]>("input.mice"),
  /**
   * 擦键盘用：屏幕变黑，键盘和触控板的输入全吃掉。到 `seconds` 秒（10 到 600，默认 60）、用户按住鼠标键 3 秒、`stop()`、工具停了都会解开，解开了才算做完。
   * 要 `input.lock`，只有用户刚用过这个工具才行。Windows 上拦不住 Ctrl+Alt+Del、Win+L 和电源键。
   */
  lock: (options: { seconds?: number } = {}): Job<void> => job<void>("input.lock", options),
};
