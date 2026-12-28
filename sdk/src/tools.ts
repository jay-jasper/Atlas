// 把结果交给别的工具：截图交给贴图、文字交给翻译。要 `tools.open`。
// 命令写成 `工具编号/命令编号`，对方要在清单里写 `accepts`，说明愿意接 `text` 或 `files`。
import { call } from "./host";

export interface OtherCommand {
  /** `工具编号/命令编号`。 */
  id: string;
  title: string;
  /** 工具的名字。 */
  tool: string;
}
export const tools = {
  /** 这些命令里，哪些现在装着、能打开。 */
  can: (commands: string[]) => call<string[]>("tools.can", { commands }),
  /** 打开一条。没装是 `false`。 */
  open: (command: string, input: { text?: string; files?: string[] }) => call<boolean>("tools.open", { command, input }),
  /** 别的工具里不用打开界面的命令，给用户挑。要 `tools.run`。 */
  list: () => call<OtherCommand[]>("tools.list"),
  /** 运行用户挑好的一条，不打开面板。没装、停用了或者要打开界面的是 `false`。要 `tools.run`。 */
  run: (command: string) => call<boolean>("tools.run", { command }),
};
