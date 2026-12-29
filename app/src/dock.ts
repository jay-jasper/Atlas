// 有大窗口开着时，程序坞里才有 Atlas 的图标：主界面，或者工具自己的窗口。
import { Shell } from "atlas-native";

const open = new Set<string>();
export function onDock(id: string, on: boolean): void {
  const had = open.size > 0;
  if (on) open.add(id);
  else open.delete(id);
  if (had !== open.size > 0) Shell.dockIcon(open.size > 0);
}
