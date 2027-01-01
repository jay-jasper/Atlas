// 开发者模式：装本地文件夹里的工具，文件变了自动重新加载。
import { Tools } from "atlas-native";
import { signal, Storage } from "nsh";
import { start, stopTool } from "./runner";
import { refreshTools, startsItself, toolOf, tools } from "./tools";

const KEY = "developer";
const POLL_MS = 1500;
const enabled = signal(false);
export const developer = () => enabled();

export async function loadDeveloper(): Promise<void> {
  enabled.set((await Storage.getItem(KEY)) === "yes");
  setInterval(() => enabled() && reloadChanged(), POLL_MS);
}

/** 关掉以后，本地装的工具停用，不删除。 */
export function setDeveloper(on: boolean): void {
  enabled.set(on);
  void Storage.setItem(KEY, on ? "yes" : "no");
  if (on) return;
  for (const tool of tools().filter((x) => ["folder", "github", "file"].includes(x.source ?? "") && x.enabled)) {
    stopTool(tool.id);
    Tools.enable(tool.id, false);
  }
  refreshTools();
}

export function reload(id: string): void {
  stopTool(id);
  Tools.reload(id);
  refreshTools();
  const tool = toolOf(id);
  if (startsItself(tool) && tool.enabled && !tool.problem) start(id);
}

function reloadChanged(): void {
  for (const id of Tools.changed()) reload(id);
}
