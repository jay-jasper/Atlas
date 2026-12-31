// 摄像头画面的小窗。画面由 Atlas 画在屏幕上，不给工具，也不存。要 `camera`，只有 Mac。
import { call } from "./host";
import { closed, listen, type Showing } from "./job";

export interface CameraLook {
  /** `list` 里的 `id`；空着用系统默认的。 */
  camera?: string;
  /** 圆的；`false` 是 16:9。 */
  round?: boolean;
  /** 多宽，100 到 900，默认 260。 */
  size?: number;
}
export const camera = {
  list: () => call<{ id: string; name: string }[]>("camera.list"),
  /**
   * 打开小窗：能拖，滚轮改大小，双击换形状，右键或 `Esc` 关掉。只有用户刚用过这个工具才行。
   * 用 `set` 换样子，只有换了 `camera` 才重开。叫返回的那个就关掉，放开摄像头。`onClose` 没有 `why` 就是用户关的。
   */
  show: (look: CameraLook = {}, onClose?: (why?: string) => void): Promise<Showing<CameraLook>> => listen("camera.show", look, () => {}, closed(onClose)),
};
