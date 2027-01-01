// 演示用得上的几样：都由 Atlas 画在屏幕上，开着才占东西。演示模式才改系统的那几样，
// 所以只用按键显示的人不会被动到桌面图标和勿扰。
import { activity, closePanel, input, type KeysLook, overlay, perform, type PointerLook, say, screen, setting, type Stage, system, toast, why, widget } from "atlas-sdk";
import { effect, platform, signal, untracked } from "nsh";
import { shown } from "../shared/shown";

export type Aid = "keys" | "halo" | "spot";
/** Windows 不让程序开关勿扰。 */
export const canFocus = platform.os === "macos";
export const AIDS: Aid[] = ["keys", "halo", "spot"];
export const nameOf = (aid: Aid) => ({ keys: say("按键显示", "Key display"), halo: say("光标高亮", "Pointer highlight"), spot: say("聚光灯", "Spotlight") })[aid];
/** 进演示模式时要不要一起打开，对应清单里的哪项设置。 */
export const WITH = { keys: "withKeys", halo: "withHalo", spot: "withSpot" } as const;
const join = (all: string[]) => all.join(say("，", ", "));
/** 拼成一句，英文的第一个字母大写。 */
const whole = (all: string[]) => join(all).replace(/^[a-z]/, (one) => one.toUpperCase());

// MARK: 按键显示、光标高亮、聚光灯

const keys = shown<KeysLook>((look, end) => input.show(look, { end, ready: () => { if (!presenting()) toast(say("按下的快捷键会显示在屏幕上", "Shortcuts you press now show on screen")); } }));
/** 光圈和聚光灯是同一层，都关了才收。 */
const pointer = shown<PointerLook>(overlay.pointer);
const glow = signal({ halo: false, spot: false });
export const isOn = (aid: Aid) => (aid === "keys" ? keys.on() : pointer.on() && glow()[aid]);
const keyLook = (): KeysLook => ({ all: setting("which") === "all", place: setting<KeysLook["place"]>("place") });
const glowLook = (): PointerLook => ({ ripple: setting("ripple") !== false, size: Number(setting("size") ?? 24), color: setting<PointerLook["color"]>("color") });

async function put(aid: Aid, on: boolean): Promise<void> {
  if (aid === "keys") return on ? keys.show(keyLook()) : keys.stop();
  glow.set({ ...(pointer.on() ? glow() : { halo: false, spot: false }), [aid]: on });
  if (!glow().halo && !glow().spot) return pointer.stop();
  closePanel();
  await pointer.show({ ...glow(), ...glowLook() });
}
export async function flip(aid: Aid): Promise<void> {
  const on = !isOn(aid);
  await put(aid, on);
  if (aid === "keys" && on) return; // 它准备好了自己会说
  toast(on ? (aid === "spot" ? say("聚光灯已打开，再次运行即可关闭", "Spotlight is on. Run it again to turn it off.") : say(`${nameOf(aid)}已打开`, `${nameOf(aid)} is on`)) : say(`${nameOf(aid)}已关闭`, `${nameOf(aid)} is off`));
}

// MARK: 画笔

export const pen = signal<"draw" | "zoom" | null>(null);
let board: Promise<() => void> | undefined;
async function putAway(): Promise<void> {
  const old = board;
  board = undefined;
  pen.set(null);
  (await old?.catch(() => undefined))?.();
}
/** 再按一次就收起来，按另一条就换过去。 */
export async function draw(what: "draw" | "zoom"): Promise<void> {
  const same = pen() === what;
  await putAway();
  if (same) return;
  closePanel();
  pen.set(what);
  const mine = (what === "draw" ? overlay.draw : screen.zoom)((code) => {
    if (board === mine) { board = undefined; pen.set(null); }
    if (code) toast(why(code), true);
  });
  board = mine;
  await mine.catch(async (error: unknown) => { await putAway(); throw error; });
}

// MARK: 演示模式

const since = signal<number | null>(null);
export const presenting = () => since() !== null;
/** 演示模式动了系统的哪几样。`null` 是一样都没选。 */
let room: { awake?: () => void; stage?: Stage } | null = null;
/** 进演示模式以前就开着的，结束时不关。 */
let before: Aid[] = [];

async function begin(): Promise<void> {
  before = AIDS.filter(isOn);
  const more = AIDS.filter((aid) => setting(WITH[aid]) === true && !before.includes(aid));
  since.set(Date.now());
  const [done, opened, failed]: [string[], string[], string[]] = [[], [], []];
  // 有一样没开成，不耽误别的
  for (const aid of more) await put(aid, true).then(() => opened.push(say(`${nameOf(aid)}已打开`, `${nameOf(aid).toLowerCase()} is on`)), () => failed.push(say(`${nameOf(aid)}未能打开`, `${nameOf(aid).toLowerCase()} couldn’t be turned on`)));
  const wants = { awake: setting("awake") !== false, icons: setting("icons") !== false, focus: canFocus && setting("focus") === true };
  if (Object.values(wants).includes(true)) await enter(wants, done, failed);
  else done.push(say("演示模式已打开", "presentation mode is on"));
  toast([whole([...done, ...opened]), whole(failed)].filter(Boolean).join(say("。", ". ")), failed.length > 0);
}
async function enter({ awake, ...looks }: { awake: boolean; icons: boolean; focus: boolean }, done: string[], failed: string[]): Promise<void> {
  const mine: NonNullable<typeof room> = (room = {});
  if (awake) {
    try {
      mine.awake = await system.awake({ screen: true }, () => { mine.awake = undefined; toast(say("屏幕可能会自动关闭", "The screen may turn off by itself now"), true); });
      done.push(say("屏幕保持常亮", "the screen stays on"));
    } catch { failed.push(say("未能保持屏幕常亮", "the screen couldn’t be kept on")); }
  }
  if (!looks.icons && !looks.focus) return;
  try {
    // 改了什么由 Atlas 记着，中间断了也还原得了
    mine.stage = await system.stage(looks, () => void perform(restore));
    const did = { icons: say("桌面图标已隐藏", "desktop icons are hidden"), iconsAlready: say("桌面图标原本已隐藏", "desktop icons were already hidden"), focus: say("勿扰已打开", "Do Not Disturb is on") };
    const not = { icons: say("未能隐藏桌面图标", "desktop icons couldn’t be hidden"), focus: say("未能打开勿扰", "Do Not Disturb couldn’t be turned on"), focusSetup: say("勿扰需要先设置", "Do Not Disturb needs to be set up first") };
    done.push(...mine.stage.done.map((one) => did[one]));
    failed.push(...mine.stage.failed.map((one) => not[one]));
  } catch (error) {
    console.warn(String(error));
    failed.push(looks.focus ? say("未能更改桌面图标和勿扰", "desktop icons and Do Not Disturb couldn’t be changed") : say("未能隐藏桌面图标", "desktop icons couldn’t be hidden"));
  }
}
/** 关掉演示模式打开的，和讲的时候又打开的。 */
async function close(): Promise<void> {
  since.set(null);
  await putAway();
  for (const aid of AIDS) if (isOn(aid) && !before.includes(aid)) await put(aid, false);
}
async function finish(): Promise<void> {
  const was = room;
  room = null;
  await close();
  if (!was) return toast(say("演示已结束", "Presentation ended"));
  was.awake?.();
  // 还原到一半断了的，Atlas 会照记着的接着还原
  const left = (await was.stage?.restore().catch(() => [])) ?? [];
  const words = { icons: say("未能恢复桌面图标", "desktop icons couldn’t be restored"), focus: say("未能关闭勿扰", "Do Not Disturb couldn’t be turned off") };
  toast(left.length ? whole(left.map((one) => words[one])) : say("演示已结束，所有设置已恢复原样", "Presentation ended. Everything is back as it was."), left.length > 0);
}
let last: Promise<unknown> = Promise.resolve();
/** 一次做一件，连按两下不会开出两份。 */
export const toggle = () => (last = last.catch(() => {}).then(() => (presenting() ? finish() : begin())));
/** 停用、删除这个工具以前；和 Atlas 那边保持不下去了的时候。 */
export const restore = () => (last = last.catch(() => {}).then(() => (presenting() ? finish() : undefined)));

/** 读到设置以后做一次。 */
export function follow(): void {
  // 开着时改了样子，马上看得到
  effect(() => { const next = keyLook(); untracked(() => keys.on() && void perform(() => keys.show(next))); });
  effect(() => { const next = glowLook(); untracked(() => pointer.on() && void perform(() => pointer.show({ ...glow(), ...next }))); });
  effect(() => {
    if (presenting()) activity.set({ id: "present", title: say("演示模式", "Presentation mode"), since: since()!, command: "toggle" });
    else activity.end("present");
  });
  effect(() => widget.set({
    rows: [...(presenting() ? [{ id: "stop", title: say("正在演示", "Presenting"), note: say("点击结束", "Click to end") }] : []), ...AIDS.filter(isOn).map((aid) => ({ id: aid, title: nameOf(aid), note: say("点击关闭", "Click to turn off") }))],
    empty: say("未在演示", "Not presenting"),
  }));
}
