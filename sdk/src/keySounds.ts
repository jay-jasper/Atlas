// 按键音：打字时放工具给的声音。接在 `sounds.keys` 上，要 `input.sound`。
// 听键盘、挑声音、放声音都由 Atlas 做，工具收不到任何按键，也不知道用户什么时候在打字。密码框里不响。
import { listen, type Showing, tellJob } from "./job";
import { heardAccess } from "./program";

/** 一组声音文件，写路径：包里的写 `assets/…`，别处的要能读。MP3、WAV、M4A 都行，每个最长 5 秒；开头的空白会去掉。 */
export interface KeySoundFiles {
  /** 普通键的，没有单独写的都用它。 */
  usual: string;
  space?: string;
  enter?: string;
  /** 两个删除键。 */
  backspace?: string;
  /** 键盘上从上往下四排各一个：数字和 F 键、Tab、大写锁定、Shift 开头的那排。 */
  rows?: string[];
}
export interface KeySoundOptions {
  press: KeySoundFiles;
  /** 抬起时的，不写就不响。 */
  release?: KeySoundFiles;
  /** 0 到 1，默认 0.6。 */
  volume?: number;
  /** 抬起时也响，默认是。 */
  up?: boolean;
  /** 默认是。`false` 先不听键盘，只能 `sample`。 */
  on?: boolean;
}
/** 开着的。叫它就停下，`set` 换音量和开关；换一套声音要停下重开。 */
export interface KeySounding extends Showing<Pick<KeySoundOptions, "volume" | "up" | "on">> {
  /** 响一下给用户听，和按键没关系。 */
  sample: () => void;
}

const named = (part: string, { rows = [], ...files }: KeySoundFiles): [string, string][] => [
  ...(["usual", "space", "enter", "backspace"] as const).flatMap((one): [string, string][] => (files[one] ? [[`${part}/${one}`, files[one]!]] : [])),
  ...rows.slice(0, 4).map((path, n): [string, string] => [`${part}/row${n}`, path]),
];
/**
 * 打字时有声音，按住不放只响一声。全电脑同时只有一份，后来的工具换掉先来的，先来的 `onEnd` 收到 `failed:replaced`。
 * 系统要给“辅助功能”权限，没给会带用户去开，开了自己接上。文件打不开也从 `onEnd` 说，用 `why` 写成话。
 */
export async function keySounds({ press, release, volume, up, on }: KeySoundOptions, onEnd?: (why: string) => void): Promise<KeySounding> {
  const all = [...named("press", press), ...(release ? named("release", release) : [])];
  const one = await listen<{ access: boolean }>("sounds.keys", { names: all.map(([name]) => name), paths: all.map(([, path]) => path), volume, up, on }, heardAccess, onEnd);
  return Object.assign(() => one(), { set: (next: Pick<KeySoundOptions, "volume" | "up" | "on">) => one.set(next), sample: () => tellJob(one.id, { do: "sample" }) });
}
