// “一小时内别提醒”。存着，重开 Atlas 也算数。
import { signal } from "nsh";
import { saved } from "../shared/saved";

const until = saved("quiet", 0);
/** 到点了菜单要自己变回来。 */
const tick = signal(0);
let timer: ReturnType<typeof setTimeout> | undefined;
export const quiet = (now = Date.now()) => (tick(), until() > now);
/** 到几点，没在安静就是 `null`。 */
export const quietText = () => (quiet() ? new Date(until()).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : null);
function wake(): void {
  clearTimeout(timer);
  if (quiet()) timer = setTimeout(() => tick.update((n) => n + 1), until() - Date.now() + 50);
}
export async function toggleQuiet(): Promise<void> {
  await until.set(quiet() ? 0 : Date.now() + 60 * 60_000);
  wake();
}
void until.ready.then(wake, () => {});
