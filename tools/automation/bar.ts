// 菜单栏图标：旁边写现在是哪个场景，暂停时有记号。点击切换场景，中键暂停或恢复全部自动化，右键两样都能做。
import { type BarContent, type BarItem, menuBar, openCommand, openWindow, say } from "atlas-sdk";
import { effect } from "nsh";
import { because, choose, current, manual, sceneOf, scenes } from "./director";
import { isPaused, pauseAll, rules } from "./engine";

const ICON = { icon: "assets/bar.svg" };
const LONG = 8;
const brief = (name: string) => ([...name].length > LONG ? `${[...name].slice(0, LONG).join("")}…` : name);

/** `scene` 是正在用的场景叫什么，`why` 是为什么用它，`on` 是开着几条自动化。 */
export function barNow({ scene, why, on, paused }: { scene?: string; why: string; on: number; paused: boolean }): BarContent {
  const tip = [
    ...(scene ? [say(`场景：${scene}`, `Scene: ${scene}`), why] : []),
    paused ? say("自动化已全部暂停", "All automations are paused") : say(`${on} 条自动化已启用`, on === 1 ? "1 automation is on" : `${on} automations are on`),
  ].join("\n");
  return { tip, parts: [ICON, ...(scene ? [{ text: brief(scene) }] : []), ...(paused ? [{ symbol: "pause.fill" }] : [])] };
}
/** `chosen` 是用户怎么选的：空的是自动，`none` 是不用场景，别的是挑好的那个。 */
export function menuOf(all: { id: string; name: string }[], now: string, chosen: string, rules: number, on: number): BarItem[] {
  return [
    ...(all.length ? [
      { title: say("场景", "Scenes") },
      ...all.map((one) => ({ id: `scene ${one.id}`, title: one.name, symbol: one.id === now ? "checkmark.circle.fill" : "circle", on: one.id === now })), "-" as const,
      { id: "scene ", title: say("自动切换", "Switch automatically"), symbol: "arrow.triangle.2.circlepath", on: chosen === "" },
      { id: "scene none", title: say("不使用场景", "Use no scene"), symbol: "xmark.circle", on: chosen === "none" }, "-" as const,
    ] : []),
    ...(rules ? [{ command: "pause", title: on ? say("暂停全部自动化", "Pause all automations") : say("恢复自动化", "Resume automations"), symbol: on ? "pause" : "play" }, "-" as const] : []),
    { command: "desk", symbol: "macwindow" }, { command: "log", symbol: "list.bullet" },
  ];
}
export function keepBar(): void {
  const on = () => rules().filter((rule) => rule.on).length;
  menuBar.onPress(() => (scenes().length ? openCommand("scenes") : openWindow("desk")));
  menuBar.onMiddle(pauseAll);
  menuBar.onItem((id) => choose(id.slice("scene ".length)));
  void Promise.all([rules.ready, scenes.ready, manual.ready]).then(() => {
    effect(() => { if (menuBar.on()) void menuBar.set(barNow({ scene: sceneOf(current().id)?.name, why: because(), on: on(), paused: isPaused() })); });
    effect(() => { if (menuBar.on()) menuBar.menu(menuOf(scenes(), current().id, manual(), rules().length, on())); });
  }, (error: unknown) => console.warn(String(error)));
}
