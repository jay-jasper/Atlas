// 用户用这个工具做的命令，和清单里的一样能搜到、设快捷键、放上首页。只在用户刚用过工具以后能改。
import { call } from "./host";

/** 选中命令时，搜索框右边能直接填的一格。一条命令最多三格；没填也能运行。 */
export interface Argument {
  id: string;
  title: string;
  /** 密码：显示成圆点。 */
  secret?: boolean;
  /** 写了就是几个里选一个。 */
  options?: { value: string; title: string }[];
}
export interface CustomCommand {
  /** 小写字母、数字和 `-`，不能和清单里的重复。 */
  id: string;
  title: string;
  keywords?: string[];
  /** 包里的图标，例如 `assets/custom.svg`。 */
  icon?: string;
  /** 移动窗口的命令会落在哪，用屏幕的比例写。 */
  preview?: { frame: [number, number, number, number] };
  arguments?: Argument[];
}

/** 一条命令现在的快捷键。`keys` 空的是没设，`problem` 是为什么用不了。 */
export interface Hotkey {
  id: string;
  title: string;
  keys: string;
  problem: string | null;
}

export const commands = {
  /** 编号相同就换掉。存不了返回 `false`，一个工具最多 100 条。 */
  save: (command: CustomCommand) => call<boolean>("commands.save", command),
  /** 去掉一条用 `save` 建的。 */
  delete: (id: string) => call<boolean>("commands.delete", { id }),
  /** 换掉几条命令的快捷键，例如导入别的软件的设置。Atlas 会先问用户，不答应返回 `false`。 */
  setHotkeys: (keys: Record<string, string>) => call<boolean>("commands.hotkeys", { keys }),
  /** 这个工具的命令和它们的快捷键。 */
  hotkeys: () => call<Hotkey[]>("commands.hotkeyList", {}),
  /** 用户在你的界面里录了一个键就调它，`""` 是去掉。要带 ⌘、⌥ 或 ⌃；不是官方的工具，Atlas 会先问用户。没换成返回 `false`。 */
  setHotkey: (id: string, keys: string) => call<boolean>("commands.setHotkey", { id, keys }),
};
