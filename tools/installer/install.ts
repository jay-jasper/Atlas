// 装一个安装包：该不该替用户装、装、推出、按设置扔掉和打开。
import { apps, AtlasError, type ImageInside, type InstalledNow, say } from "atlas-sdk";

export interface Wishes {
  /** 装完把安装包扔进废纸篓。 */
  bin: boolean;
  /** 装完就打开。 */
  open: boolean;
}
/** 双击打开的，只认最常见的样子：一个应用，旁边是“应用程序”的替身。别的让用户自己来，不出声。 */
export const isPlain = (image: ImageInside) => !image.hidden && image.link && image.apps.length === 1;
export const appName = (path: string) => path.split("/").at(-1)!.replace(/\.app$/, "");

/** 说清楚为什么没装。Atlas 的那句是给所有工具的，这两样在这里要说得更准。 */
export function whyNot(error: unknown): string {
  const { code, detail, message } = error as AtlasError;
  if (code === "failed" && detail.startsWith("running ")) return say(`${detail.slice(8)} 正在运行。请先退出，再重新打开安装包`, `${detail.slice(8)} is running. Quit it, then open the disk image again`);
  if (code === "denied" && detail === "appManagement") return say("系统不允许 Atlas 替换旧版本。请在“系统设置 › 隐私与安全性 › App 管理”中允许 Atlas，然后重试", "macOS didn’t let Atlas replace the old version. Allow Atlas under System Settings › Privacy & Security › App Management, then try again");
  return message;
}

/** 装好了才推出；推不出来、扔不掉、打不开都不算没装成。 */
async function put(image: ImageInside, { bin, open }: Wishes): Promise<InstalledNow> {
  const done = await apps.install(image.apps[0]!);
  if (image.already || bin) await apps.eject(image.place, { trash: bin }).catch((error: unknown) => console.warn(String(error)));
  if (open) await apps.open(done.path).catch((error: unknown) => console.warn(String(error)));
  return done;
}
/** 用户双击打开的。没装成就让它开着，由用户决定。 */
export const fromOpened = put;
/** 用户点名要装的：文件还没打开就先打开。本来就开着的，没装成也不替他推出。 */
export async function fromFile(path: string, wishes: Wishes): Promise<InstalledNow> {
  const image = await apps.mount(path);
  try {
    const count = image.apps.length;
    if (!count) throw new Error(say("安装包中没有可直接安装的应用。请双击打开，按其中的说明安装", "There’s no app to copy in this disk image. Double-click it and follow its steps"));
    if (count > 1) throw new Error(say(`安装包中有 ${count} 个应用，请双击打开后自行选择`, `This disk image has ${count} apps. Double-click it to choose`));
    return await put(image, wishes);
  } finally {
    image.close();
  }
}
