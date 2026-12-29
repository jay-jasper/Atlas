// 场景怎么跑：哪个对得上由程序看，改了什么、怎么还原也在程序里。没有场景就不开程序。
import { ask, beforeLeaving, commands, program, type Running, say, setProblem, toast } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";
import type { Scene } from "./scenes";

export const scenes = saved<Scene[]>("scenes", []);
export const manual = saved("manual", "");
export const current = signal<{ id: string; why: string[]; manual: string }>({ id: "", why: [], manual: "" });
export const sceneOf = (id?: string) => scenes().find((scene) => scene.id === id);
/** 现在是哪个，为什么。 */
export const because = () => {
  const one = sceneOf(current().id);
  if (one) return say(`因为${current().why.join("，而且")}`, `Because ${current().why.join(" and ")}`);
  return manual() === "none" ? say("场景关着，都是原来的样子", "Scenes are off. Everything is as it was") : say("现在没有场景对得上，都是原来的样子", "No scene matches, so everything is as it was");
};

let helper: Promise<Running> | undefined;
let bye: (() => void) | undefined;
async function send(message: object): Promise<void> {
  if (!helper) {
    helper = program.start<{ now?: { id: string; why: string[]; manual: string }; did?: string[]; failed?: string[]; problem?: string; bye?: boolean }>("scenes", ["stay"], {
      message(m) {
        if (m.now) current.set(m.now);
        if (m.failed?.length) toast(m.failed.join(say("；", "; ")), true);
        if (m.problem) toast(m.problem, true);
        if (m.bye) bye?.();
      },
      end({ err }) { helper = undefined; if (err.trim()) setProblem(err.trim()); },
      keep: true,
      first: () => ({ scenes: scenes(), manual: manual() }),
    });
  }
  await (await helper).send(message);
}
export const update = async (all: Scene[]) => { await scenes.set(all); await send({ scenes: all }); };
/** 空的是自动，`none` 是不用场景，别的是挑好的那个。 */
export const choose = async (id: string) => { await manual.set(id); if (helper || scenes().length) await send({ manual: id }); };
export const save = async (scene: Scene) => {
  await update(sceneOf(scene.id) ? scenes().map((s) => (s.id === scene.id ? scene : s)) : [...scenes(), scene]);
  await commands.save({ id: scene.id, title: say(`场景：${scene.name}`, `Scene: ${scene.name}`), icon: "assets/scene-list.svg" });
};
/** 排得越靠前越优先。 */
export const raise = (scene: Scene) => { const all = [...scenes()]; const at = all.findIndex((s) => s.id === scene.id); all.splice(at, 1); all.splice(Math.max(0, at - 1), 0, scene); return update(all); };
export async function removeScene(scene: Scene): Promise<boolean> {
  if ((await ask(say(`删除“${scene.name}”？`, `Delete “${scene.name}”?`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return false;
  if (manual() === scene.id) await choose("");
  await update(scenes().filter((s) => s.id !== scene.id));
  await commands.delete(scene.id);
  return true;
}
/** Atlas 退出、工具停用以前，先把改过的还原。 */
beforeLeaving(() => (helper ? new Promise<void>((done) => { bye = done; void send({ manual: "none", bye: true }); }) : undefined));
export const startScenes = () => Promise.all([scenes.ready, manual.ready]).then(() => (scenes().length ? send({}) : undefined));
