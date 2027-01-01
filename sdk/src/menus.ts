// 访达右键菜单里的几项，在“快速操作”或“服务”里；Windows 上是文件资源管理器的，Windows 11 在“显示更多选项”里。
import { call } from "./host";

export type MenuTarget = "any" | "image" | "movie" | "pdf" | "archive";
/** 点了做什么，只有这几种。 */
export type MenuAction =
  /** 叫醒 Atlas 的一条命令，`工具/命令`，选中的文件交给它。只能是有界面的命令。 */
  | { command: string }
  /** 用一个应用打开选中的，Windows 上写 `code.exe` 这样的程序名；`folder` 是打开它们在的文件夹，例如终端。 */
  | { open: string; folder?: boolean }
  /** 复制路径或者文件名，选了几个就一行一个。 */
  | { copy: "path" | "name" }
  /** 在旁边新建一个空文件，`create` 是扩展名，`name` 是文件名。有同名的就加编号。 */
  | { create: string; name: string };
export interface MenuItem {
  /** 只用字母、数字和 `.` `-` `_`。 */
  id: string;
  /** 最多 60 个字。 */
  title: string;
  /** 系统自带的图，名字是 `NS…Template`。Windows 上不用。 */
  icon?: string;
  /** 选中哪种文件才出现，默认什么都行。 */
  on?: MenuTarget;
  action: MenuAction;
}

export const menus = {
  /** 自己放着的，按编号。用户在系统设置里删掉的就不在了。 */
  list: () => call<string[]>("menus.list"),
  /**
   * 右键菜单里自己的那几项换成这些：没有的加上，变了的重写，没写在里面的去掉。返回真的放着的编号，应用没装的那条不放。
   * 要 `menus.finder`。系统要过几秒才显示。
   */
  install: (items: MenuItem[]) => call<string[]>("menus.install", { items }),
  /** 全部去掉。不用权限。停用工具以前要做，见 `beforeLeaving`。 */
  clear: () => call<null>("menus.clear"),
};
