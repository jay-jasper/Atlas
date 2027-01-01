// 字幕开着没有、听哪里、译成什么。设置页和菜单栏图标都从这里改。
import { captions, closePanel, look, say, toast, why } from "atlas-sdk";
import { signal } from "nsh";
import { fetchAll, hearing as ears, lacking, type Need, SPEECH, translating, translator, WINDOWS } from "../shared/models";
import { saved } from "../shared/saved";

export const options = saved("options", { source: "system", language: "", to: "auto", size: 22 });
export const now = () => {
  const o = options();
  const mine = look().chinese ? "zh-Hans" : "en";
  return { ...o, language: o.language || (look().chinese ? "en-US" : "zh-CN"), to: o.to === "auto" ? mine : o.to };
};
let strip: ReturnType<typeof captions.open> | undefined;
/** 开着没有。界面和图标看这个，`strip` 是用来停的。 */
export const live = signal(false);
/** 鼠标穿过字幕。 */
export const through = signal(false);
const hold = (next: typeof strip) => { strip = next; live.set(next !== undefined); };
/** 正听着哪里、什么语言。这两样换了要重新听，别的当场换。 */
let hearing = "";
const key = () => `${now().source} ${now().language}`;
/** Windows 上译成 `to` 要的模型。两边说的都可能夹着另一种，所以不管选的是听哪种都要。 */
const needOf = (to: string): Need[] => (to ? [[translator(to), translating(to)]] : []);
/** 在看模型、在下载。这时再点一次不算。 */
let preparing = false;
/** 用户这次不下载翻译模型，所以没译成这种。换字号时不能又带上它，字幕窗会自己去下。 */
let without = "";
/** 模型没下载过的先问。字幕窗自己会直接开始下，所以一定要在打开以前问。返回这次译成什么，不开了是 `null`。 */
async function prepare(to: string): Promise<string | null> {
  if (!WINDOWS) return to;
  preparing = true;
  try {
    const missing = await lacking([[SPEECH, ears], ...needOf(to)]);
    if (!missing.length) return to;
    // 只缺翻译的，不下也能看原文
    const only = missing.every(([model]) => model !== SPEECH);
    if (await fetchAll(missing, only ? say("仅显示原文", "Show original only") : undefined)) return to;
    return only ? "" : null;
  } finally {
    preparing = false;
  }
}
async function start(): Promise<void> {
  const { source, language, size } = now();
  const to = await prepare(now().to);
  if (to === null) return;
  without = to ? "" : now().to;
  hearing = key();
  const mine = captions.open({ from: source, language }, { to, size, through: through() }, (reason) => {
    if (strip !== mine) return;
    hold(undefined);
    toast(why(reason), true);
  });
  hold(mine);
  await mine.catch((error: unknown) => { if (strip === mine) hold(undefined); throw error; });
}
async function stop(): Promise<void> {
  const old = strip;
  hold(undefined);
  (await old?.catch(() => undefined))?.();
}
export async function toggle(): Promise<void> {
  if (strip) return stop();
  if (preparing) return;
  await options.ready;
  through.set(false);
  closePanel();
  await start();
}
export async function change(next: Partial<ReturnType<typeof options>>): Promise<void> {
  await options.ready;
  if (WINDOWS && strip && next.to) {
    const missing = await lacking(needOf(next.to));
    if (missing.length && !(await fetchAll(missing))) return;
    without = "";
  }
  await options.set({ ...options(), ...next });
  if (!strip) return;
  if (hearing === key()) await (await strip).set({ to: now().to === without ? "" : now().to, size: now().size });
  else {
    await stop();
    await start();
  }
}
export async function pass(): Promise<void> {
  if (!strip) return toast(say("实时字幕未打开", "Live captions are off"), true);
  through.set(!through());
  await (await strip).set({ through: through() });
  toast(through() ? say("鼠标现在可以穿过字幕。再次运行即可恢复", "Clicks now pass through the captions. Run this again to undo") : say("现在可以拖移字幕", "You can drag the captions again"));
}
