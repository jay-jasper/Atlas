// 别的应用在菜单栏、托盘里的图标：看有哪些，替用户点开。配了快捷键或别名的记在 `things.ts` 里，编号就是下面的 `trayId`。
import { Tools } from "atlas-native";
import { signal } from "nsh";
import { t } from "./text";

export interface TrayIcon {
  pid: number;
  /** 这个应用的第几个。 */
  n: number;
  /** 应用的编号，重开以后还认得出。没有的配不了快捷键。 */
  app: string;
  /** 应用的名字；图标自己另有名字的，跟在后面。 */
  titles: string[];
  icon: string;
}

const found = signal<TrayIcon[] | null>(null);
const wrong = signal("");
/** 还没读过是空的。 */
export const trays = () => found();
/** 为什么没读到，空的是读到了。 */
export const traysTrouble = () => wrong();
export async function loadTrays(): Promise<void> {
  try {
    const { icons } = (await Tools.trays()) as unknown as { icons: TrayIcon[] };
    found.set(icons);
    wrong.set("");
  } catch (error) {
    found.set([]);
    wrong.set(String(error));
  }
}

const HEAD = "tray:";
/** 图标自己的名字，只有应用名字的是空的。 */
const ownName = (one: TrayIcon) => one.titles[1] ?? "";
export const trayTitle = (one: TrayIcon) => one.titles.join(" · ");
export const trayId = (one: TrayIcon) => `${HEAD}${JSON.stringify([one.app, one.n, ownName(one)])}`;
/** 记住的编号里写着哪一个。坏了的是空的。 */
export function trayOf(id: string): { app: string; n: number; name: string } | undefined {
  try {
    const [app, n, name] = JSON.parse(id.slice(HEAD.length)) as unknown[];
    return id.startsWith(HEAD) && typeof app === "string" && app && Number.isInteger(n) && typeof name === "string" ? { app, n: n as number, name } : undefined;
  } catch {
    return undefined;
  }
}
/** 点开记住的一个。 */
export async function pressTray(id: string): Promise<void> {
  const one = trayOf(id);
  if (!one) throw new Error("gone:icon");
  await Tools.pressTray(one as never);
}
export const openTray = (one: TrayIcon) => Tools.pressTray({ pid: one.pid, n: one.n, ...(one.app && { app: one.app }), name: ownName(one) } as never);

/** 点不开时怎么说。 */
export const trayTrouble = (error: unknown, name: string) =>
  String(error).includes("system:accessibility") ? t("bar.needs") : String(error).includes("gone:") ? t("bar.gone", { name }) : t("bar.stuck", { name });
