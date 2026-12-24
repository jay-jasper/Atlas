// 用户用这个工具做的命令，和清单里的一样能搜到、设快捷键、放上小地图。只在用户刚用过工具以后能改。
import { call } from "./host";

export interface CustomCommand {
  /** 小写字母、数字和 `-`，不能和清单里的重复。 */
  id: string;
  title: string;
  keywords?: string[];
  /** 包里的图标，例如 `assets/custom.svg`。 */
  icon?: string;
  /** 移动窗口的命令会落在哪，用屏幕的比例写。 */
  preview?: { frame: [number, number, number, number] };
}

export const commands = {
  /** 编号相同就换掉。存不了返回 `false`，一个工具最多 100 条。 */
  save: (command: CustomCommand) => call<boolean>("commands.save", command),
  delete: (id: string) => call<boolean>("commands.delete", { id }),
  /** 换掉几条命令的快捷键，例如导入别的软件的设置。Atlas 会先问用户，不答应返回 `false`。 */
  setHotkeys: (keys: Record<string, string>) => call<boolean>("commands.hotkeys", { keys }),
};
