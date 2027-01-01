// 场景怎么跑：听着用得到的变化，稳下来再换；改以前先记下原来的样子。没有场景就什么都不听。
import { apps, ask, audio, beforeLeaving, commands, say, setProblem, system, toast } from "atlas-sdk";
import { signal } from "nsh";
import { appName } from "../shared/appList";
import { saved } from "../shared/saved";
import { every, follow, situation } from "./ears";
import { alike, type Kept, NONE, pick, plan } from "./plan";
import type { Kind, Scene } from "./scenes";

export const scenes = saved<Scene[]>("scenes", []);
export const manual = saved("manual", "");
const kept = saved<Kept>("scene-now", NONE);
export const current = signal<{ id: string; why: string[] }>({ id: "", why: [] });
export const sceneOf = (id?: string) => scenes().find((scene) => scene.id === id);
/** 现在是哪个，为什么。 */
export const because = () => {
  const one = sceneOf(current().id);
  if (one) return say(`因为${current().why.join("，且")}`, `Because ${current().why.join(" and ")}`);
  return manual() === "none" ? say("场景已停用，使用原有设置", "Scenes are off. Your original settings are in use") : say("当前没有符合条件的场景，使用原有设置", "No scene matches. Your original settings are in use");
};

// MARK: 能改的东西，值都写成文字
async function read(keys: string[]): Promise<Record<string, string | undefined>> {
  const now: Record<string, string | undefined> = {};
  if (keys.includes("volume")) now.volume = (await audio.volume().catch(() => null))?.toString();
  if (keys.includes("wallpaper")) now.wallpaper = (await system.wallpaper().catch(() => null))?.join("\n");
  if (keys.some((key) => key !== "volume" && key !== "wallpaper")) for (const one of await system.switches().catch(() => [])) now[one.id] = one.on ? "on" : "off";
  return now;
}
const write = (key: string, value: string): Promise<unknown> => (key === "volume" ? audio.setVolume(Number(value)) : key === "wallpaper" ? system.setWallpaper(value.split("\n")) : system.setSwitch(key, value === "on"));

async function move(scene?: Scene): Promise<void> {
  const old = kept();
  const wanted = scene?.set ?? {};
  const { change, was, skipped } = plan(old, wanted, await read([...new Set([...Object.keys(old.was), ...Object.keys(wanted)])]));
  const next: Kept = { scene: scene?.id ?? "", was, put: Object.fromEntries(Object.entries(wanted).filter(([key]) => was[key] !== undefined)), opened: [], close: scene?.close ?? false, asked: wanted };
  // 先记下来再动手：中途断了也知道原来是什么，下次再来一遍
  await kept.set({ ...next, scene: "?", was: { ...old.was, ...was }, put: { ...old.put, ...next.put }, opened: old.opened });
  const failed: string[] = [];
  for (const [key, value] of Object.entries(change).sort(([a], [b]) => a.localeCompare(b))) {
    try {
      await write(key, value);
    } catch (error) {
      failed.push((error as Error).message);
      delete next.was[key];
      delete next.put[key];
    }
  }
  for (const key of skipped) {
    if (wanted[key] === undefined) continue;
    failed.push(key === "wallpaper" ? say("当前使用的是动态墙纸，更换后无法恢复，因此未更改", "Your wallpaper is dynamic and couldn’t be restored later, so it wasn’t changed") : key === "volume" ? say("此设备的音量无法调节，因此未更改", "This device’s volume can’t be adjusted, so it wasn’t changed") : say("有一个开关的状态无法读取，因此未更改", "One switch couldn’t be read, so it wasn’t changed"));
  }
  if (old.close) for (const id of old.opened) if (!scene?.open.includes(id)) await apps.quit(id).catch((error: Error) => failed.push(error.message));
  if (scene?.open.length) {
    const open = new Set((await apps.running({ all: true })).map((app) => app.id));
    for (const id of scene.open) {
      // 本来就开着的不算我们打开的，离开时不关它
      if (open.has(id)) { if (old.opened.includes(id)) next.opened.push(id); continue; }
      if (await apps.open(id, { quiet: true }).catch(() => false)) next.opened.push(id);
      else failed.push(say(`无法打开 ${appName(id)}，可能未安装`, `Couldn’t open ${appName(id)}. It may not be installed`));
    }
  }
  await kept.set(next);
  if (failed.length) toast(failed.join(say("；", "; ")), true);
}

// MARK: 听
const automatic = () => (manual() ? [] : scenes().filter((scene) => scene.on));
const has = (...kinds: Kind[]) => automatic().some((scene) => scene.conditions.some((c) => kinds.includes(c.kind)));
let wait: ReturnType<typeof setTimeout> | undefined;
let last: Promise<void> = Promise.resolve();
/** 一次只换一个，后来的排着。 */
function look(): Promise<void> {
  clearTimeout(wait);
  const next = last.then(async () => {
    const state = await situation(automatic().flatMap((scene) => scene.conditions.map((c) => c.kind)));
    const found = pick(scenes(), manual(), state, new Date(), appName);
    // 场景没换，但是内容改过了，也要重来
    if ((found?.scene.id ?? "") !== kept().scene || (found && !alike(found.scene.set, kept().asked))) await move(found?.scene);
    current.set({ id: found?.scene.id ?? "", why: found?.why ?? [] });
  });
  last = next.catch((error: Error) => setProblem(error.message));
  return next;
}
/** 等两秒稳下来再换，切应用时不来回跳。 */
const soon = () => { clearTimeout(wait); wait = setTimeout(() => void look().catch(() => {}), 2000); };
const tune = follow(() => {
  const ears = [
    has("front", "running") && { id: "apps", open: () => apps.onChange(soon) },
    has("display", "network") && { id: "around", open: (ended: (why: string) => void) => system.onConnected(soon, ended) },
    has("power") && { id: "power", open: () => system.onBattery(soon) },
    has("time") && { id: "time", open: every(20, soon) },
  ];
  return ears.filter((ear) => ear !== false);
}, setProblem);
const refresh = () => { tune(); return look(); };

export const update = async (all: Scene[]) => { await scenes.set(all); await refresh(); };
/** 空的是自动，`none` 是不用场景，别的是挑好的那个。 */
export const choose = async (id: string) => { await manual.set(id); await refresh(); };
export const save = async (scene: Scene) => {
  await update(sceneOf(scene.id) ? scenes().map((s) => (s.id === scene.id ? scene : s)) : [...scenes(), scene]);
  await commands.save({ id: scene.id, title: say(`场景：${scene.name}`, `Scene: ${scene.name}`), icon: "assets/scene-list.svg" });
};
/** 排得越靠前越优先。 */
export const raise = (scene: Scene) => { const all = [...scenes()]; const at = all.findIndex((s) => s.id === scene.id); all.splice(at, 1); all.splice(Math.max(0, at - 1), 0, scene); return update(all); };
export async function removeScene(scene: Scene): Promise<boolean> {
  if ((await ask(say(`删除“${scene.name}”？`, `Delete “${scene.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return false;
  if (manual() === scene.id) await manual.set("");
  await update(scenes().filter((s) => s.id !== scene.id));
  await commands.delete(scene.id);
  return true;
}
/** Atlas 退出、工具停用以前，先把改过的还原。 */
beforeLeaving(() => { clearTimeout(wait); return last.then(() => (kept().scene ? move() : undefined)); });
/** 上次没来得及还原的，这时接着还原。 */
export const startScenes = () => Promise.all([scenes.ready, manual.ready, kept.ready]).then(() => (scenes().length || kept().scene ? refresh() : undefined));
