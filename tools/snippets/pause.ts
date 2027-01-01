// 暂停展开。存着，重启后还是暂停。
import { say } from "atlas-sdk";
import { signal, Storage } from "nsh";

const KEY = "paused";
/** 停到什么时候；`0` 没停，`-1` 一直停。 */
const until = signal(0);
let timer: ReturnType<typeof setTimeout> | undefined;
export const paused = () => until() !== 0;

function set(next: number): void {
  clearTimeout(timer);
  const left = next - Date.now();
  if (next > 0 && left <= 0) next = 0;
  else if (next > 0) timer = setTimeout(() => void pause(0), left);
  until.set(next);
}
/** 停几分钟；不写是一直停，`0` 是继续展开。 */
export async function pause(minutes?: number): Promise<void> {
  set(minutes === undefined ? -1 : minutes && Date.now() + minutes * 60_000);
  await Storage.setItem(KEY, String(until()));
}
export const loadPause = async () => set(Number(await Storage.getItem(KEY)) || 0);

export const pauseNote = () => {
  const at = new Date(until());
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  return !paused() ? say("输入缩写即可展开", "Keywords expand as you type") : until() < 0 ? say("已暂停，输入缩写不会展开", "Paused. Keywords don’t expand") : say(`已暂停，${time} 自动继续`, `Paused until ${time}`);
};
