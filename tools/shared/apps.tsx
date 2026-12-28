// 挑应用：按应用停用、按应用设规则的工具都用。
import { program } from "atlas-sdk";
import { signal } from "nsh";

export interface App {
  id: string;
  name: string;
  icon: string;
}
const all = signal<App[]>([]);
let loaded = "";
/** 装了的应用，正在运行的排前面。`name` 是带着 `Apps.swift` 的程序。 */
export function apps(name: string): App[] {
  if (loaded !== name) {
    loaded = name;
    void program.json<App[]>(name, ["apps"], { seconds: 20 }).then((found) => all.set(found), (error: unknown) => console.warn(String(error)));
  }
  return all();
}
export const appName = (name: string, id: string) => apps(name).find((app) => app.id === id)?.name ?? id;
