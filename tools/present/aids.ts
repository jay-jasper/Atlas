// 演示用得上的几样：各有一个本地程序，开着才运行。演示模式改系统的那几样另有一个，
// 只有进了演示模式才运行，所以只用按键显示的人不会被动到桌面图标和勿扰。
import { activity, closePanel, perform, program, type Running, say, setting, toast, widget } from "atlas-sdk";
import { effect, signal, untracked } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";

export type Aid = "keys" | "halo" | "spot";
export const AIDS: Aid[] = ["keys", "halo", "spot"];
export const nameOf = (aid: Aid) => ({ keys: say("按键显示", "Key display"), halo: say("光标高亮", "Pointer highlight"), spot: say("聚光灯", "Spotlight") })[aid];
/** 进演示模式时要不要一起打开，对应清单里的哪项设置。 */
export const WITH = { keys: "withKeys", halo: "withHalo", spot: "withSpot" } as const;
const join = (all: string[]) => all.join(say("，", ", "));

// MARK: 按键显示、光标高亮、聚光灯

const keys = helper<{ ready?: boolean }>("keyshow", (m) => {
  if (m.ready && !presenting()) toast(say("按的快捷键会显示在屏幕上", "Shortcuts you press now show on screen"));
});
/** 光圈和聚光灯是同一个程序，都关了才停。 */
const pointer = helper("cursorhl");
const glow = signal({ halo: false, spot: false });
export const isOn = (aid: Aid) => (aid === "keys" ? keys.on() : pointer.on() && glow()[aid]);
const keyLook = () => ({ all: setting("which") === "all", place: setting("place") });
const glowLook = () => ({ ripple: setting("ripple") !== false, size: Number(setting("size") ?? 24), color: setting("color") });

async function put(aid: Aid, on: boolean): Promise<void> {
  if (aid === "keys") return on ? keys.send(keyLook()) : keys.stop();
  glow.set({ ...(pointer.on() ? glow() : { halo: false, spot: false }), [aid]: on });
  if (!glow().halo && !glow().spot) return pointer.stop();
  closePanel();
  await pointer.send({ ...glow(), ...glowLook() });
}
export async function flip(aid: Aid): Promise<void> {
  const on = !isOn(aid);
  await put(aid, on);
  if (aid === "keys" && on) return; // 它准备好了自己会说
  toast(on ? (aid === "spot" ? say("聚光灯开了，再按一次关掉", "Spotlight is on. Run it again to turn it off") : say(`${nameOf(aid)}开了`, `${nameOf(aid)} is on`)) : say(`${nameOf(aid)}关了`, `${nameOf(aid)} is off`));
}

// MARK: 画笔

export const pen = signal<"draw" | "zoom" | null>(null);
let board: Promise<Running> | undefined;
async function putAway(): Promise<void> {
  const old = board;
  board = undefined;
  pen.set(null);
  await (await old?.catch(() => undefined))?.stop();
}
/** 再按一次就收起来，按另一条就换过去。 */
export async function draw(what: "draw" | "zoom"): Promise<void> {
  const same = pen() === what;
  await putAway();
  if (same) return;
  closePanel();
  pen.set(what);
  const mine = program.start("screendraw", [what], {
    message() {},
    end({ err }) {
      if (board === mine) { board = undefined; pen.set(null); }
      if (err.trim()) toast(err.trim(), true);
    },
  });
  board = mine;
  await mine.catch(async (error: unknown) => { await putAway(); throw error; });
}

// MARK: 演示模式

const since = signal<number | null>(null);
export const presenting = () => since() !== null;
/** 改过系统，还没还原。只有它是真的，启动时才去看有没有要还原的。 */
const changed = saved("changed", false);
const recover = () => program.json<string[]>("present", ["recover"], { seconds: 30 });
let recovered: Promise<unknown> = Promise.resolve();
let room: { send: Running["send"]; gone: Promise<void> } | undefined;
/** 进演示模式以前就开着的，结束时不关。 */
let before: Aid[] = [];

async function begin(): Promise<void> {
  const system = { awake: setting("awake") !== false, icons: setting("icons") !== false, focus: setting("focus") === true };
  before = AIDS.filter(isOn);
  const more = AIDS.filter((aid) => setting(WITH[aid]) === true && !before.includes(aid));
  const opened = more.map((aid) => say(`${nameOf(aid)}开了`, `${nameOf(aid).toLowerCase()} is on`));
  if (Object.values(system).includes(true)) await enter(system, opened);
  else toast(join([say("演示模式开了", "Presentation mode is on"), ...opened]));
  since.set(Date.now());
  for (const aid of more) await put(aid, true);
}
async function enter(system: object, opened: string[]): Promise<void> {
  await recovered;
  await changed.set(true);
  let ended: string[] | undefined;
  let leave = () => {};
  const gone = new Promise<void>((done) => (leave = done));
  const { send } = await program.start<{ done?: string[]; failed?: string[]; ended?: string[] }>("present", ["stay"], {
    message(m) {
      if (m.ended) return void (ended = m.ended);
      const failed = m.failed ?? [];
      toast([join([...(m.done ?? []), ...opened]), join(failed)].filter(Boolean).join(say("。", ". ")), failed.length > 0);
    },
    // 没说一声就退了，是它自己断了：照它记下的再还原一遍
    end: () => void perform(async () => {
      room = undefined;
      try {
        await close();
        const failed = ended ?? (await recover());
        await changed.set(false);
        toast(failed.length ? join(failed) : say("演示结束，都恢复原样了", "Presentation over. Everything is back as it was"), failed.length > 0);
      } finally { leave(); }
    }),
  });
  room = { send, gone };
  await send({ on: true, ...system });
}
/** 关掉演示模式打开的，和讲的时候又打开的。 */
async function close(): Promise<void> {
  since.set(null);
  await putAway();
  for (const aid of AIDS) if (isOn(aid) && !before.includes(aid)) await put(aid, false);
}
async function finish(): Promise<void> {
  const { send, gone } = room ?? {};
  await close();
  if (!send) return toast(say("演示结束", "Presentation over"));
  await send({ on: false });
  await gone;
}
let last: Promise<unknown> = Promise.resolve();
/** 一次做一件，连按两下不会开出两份。 */
export const toggle = () => (last = last.catch(() => {}).then(() => (presenting() ? finish() : begin())));
/** 停用、删除这个工具以前。 */
export const restore = () => last.catch(() => {}).then(() => (presenting() ? finish() : undefined));

/** 读到设置以后做一次。 */
export function follow(): void {
  recovered = changed.ready.then(async (yes) => {
    if (!yes) return;
    const failed = await recover();
    await changed.set(false);
    if (failed.length) toast(join(failed), true);
  }).catch((error: unknown) => console.warn(String(error)));
  // 开着时改了样子，马上看得到
  effect(() => { const next = keyLook(); untracked(() => keys.on() && void perform(() => keys.send(next))); });
  effect(() => { const next = glowLook(); untracked(() => pointer.on() && void perform(() => pointer.send({ ...glow(), ...next }))); });
  effect(() => {
    if (presenting()) activity.set({ id: "present", title: say("演示模式", "Presentation mode"), since: since()!, command: "toggle" });
    else activity.end("present");
  });
  effect(() => widget.set({
    rows: [...(presenting() ? [{ id: "stop", title: say("正在演示", "Presenting"), note: say("点一下结束", "Click to end") }] : []), ...AIDS.filter(isOn).map((aid) => ({ id: aid, title: nameOf(aid), note: say("点一下关掉", "Click to turn off") }))],
    empty: say("没有在演示", "Not presenting"),
  }));
}
