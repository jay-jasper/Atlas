// 做得久的事：超过 300 毫秒，屏幕下方写正在做什么，能取消就有取消按钮。
import { host } from "nsh";
import { post } from "./host";

const SLOW_MS = 300;
let onCancel: (() => void) | undefined;
let listening = false;

/** 等 `job` 做完。`cancel` 是用户点了取消时做什么，不写就没有取消按钮。 */
export async function working<T>(text: string, job: Promise<T>, cancel?: () => void): Promise<T> {
  if (!listening) host.on("cancel", () => onCancel?.());
  listening = true;
  let shown = false;
  const timer = setTimeout(() => {
    shown = true;
    onCancel = cancel;
    post("ui.progress", { text, cancel: cancel !== undefined });
  }, SLOW_MS);
  try {
    return await job;
  } finally {
    clearTimeout(timer);
    if (shown) {
      onCancel = undefined;
      post("ui.progress", { text: null });
    }
  }
}
