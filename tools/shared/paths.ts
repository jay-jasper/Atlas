// 文件路径怎么拆。Mac 的文件名里能有反斜杠，Windows 用它分文件夹，所以要看在哪边。
import { platform } from "nsh";

export function pathsOn(windows: boolean) {
  const nameOf = (path: string) => path.replace(windows ? /[\\/]+$/ : /\/+$/, "").split(windows ? /[\\/]/ : "/").at(-1)!;
  return {
    windows,
    nameOf,
    /** 在哪个文件夹里，末尾没有斜杠。 */
    folderOf: (path: string) => path.slice(0, -nameOf(path).length - 1),
    /** 拖进来的是 `file:` 网址。 */
    pathOf(uri: string): string {
      if (!windows) return decodeURIComponent(uri.replace(/^file:\/\/[^/]*/, ""));
      const path = decodeURIComponent(uri.replace(/^file:\/\//, "")).replaceAll("/", "\\");
      return path.startsWith("\\") ? path.slice(1) : `\\\\${path}`;
    },
  };
}
export const here = pathsOn(platform.os === "windows");
