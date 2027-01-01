// 桌面空间（调度中心里的那几个桌面）：有哪几个、现在在哪个、切过去。要 `windows.control`，只有 Mac。
// 苹果没有公开的接口，用的是系统内部的，每一步都核对。系统大更新以后可能用不了，那时抛 `unsupported`。
// 几块屏各有各的桌面，说的、切的都是鼠标所在的那块。
import { call } from "./host";
import { listen } from "./job";

export interface Space {
  /** 切过去用它，重启以后会变。 */
  id: number;
  /** 重启以后也不变，给它起名字、记东西用这个。 */
  key: string;
  /** 和调度中心里写的编号一样，几块屏连着数；全屏的应用没有编号，是 0。 */
  number: number;
  /** 全屏的应用占一个，`app` 是它的名字。别的是空的。 */
  full: boolean;
  app: string;
}
export interface SpacesNow {
  /** 现在这个的 `id`。 */
  now: number;
  /** 上一个的 `id`；还没有切过是 `null`。开着 `onChanged` 才准，不然不知道用户自己切过哪里。 */
  before: number | null;
  /** 从左到右。 */
  spaces: Space[];
}

export const spaces = {
  /** 鼠标所在的那块屏上有哪几个。 */
  list: () => call<SpacesNow>("spaces.list"),
  /**
   * 切过去，几乎没有动画，到了才答，返回切完的样子。写 `id`，或者 `left`、`right` 旁边的、`back` 上一个；到头了、已经在那里就不动。
   * 系统要给“辅助功能”权限。切不动会退回系统自己的快捷键，用户把它关了就抛 `failed`。
   */
  go: (to: number | "left" | "right" | "back") => call<SpacesNow>("spaces.go", { to }),
  /** 一开始说一遍，切了、多了、少了再说。返回停下用的。 */
  onChanged: (heard: (now: SpacesNow) => void, onEnd?: (why: string) => void): Promise<() => void> => listen("spaces.onChanged", {}, heard, onEnd),
};
