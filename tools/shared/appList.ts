// 挑应用：按应用停用、按应用设规则的工具都用。要 `apps.read`。
import { apps } from "atlas-sdk";
import { signal } from "nsh";

const all = signal<{ id: string; name: string; icon: string }[]>([]);
let loaded = false;
/** 装了的应用，正在运行的排前面。 */
export function appList() {
  if (!loaded) {
    loaded = true;
    void apps.all().then((found) => all.set(found), (error: unknown) => { loaded = false; console.warn(String(error)); });
  }
  return all();
}
export const appName = (id: string) => appList().find((app) => app.id === id)?.name ?? id;
