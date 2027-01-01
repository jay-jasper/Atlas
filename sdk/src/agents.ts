// Claude Code 和 Codex 的会话现在怎样。要 `agents.hooks`，去掉自己加的不用。
// 做法是在它们的设置里加几行钩子，加哪几行由 Atlas 定，工具看不到设置里的内容。Atlas 没开时钩子照样正常，不会报错。
import { call } from "./host";
import { listen } from "./job";

export type AgentKind = "claude" | "codex";
export interface AgentLink {
  installed: boolean;
  /** 连着。 */
  on: boolean;
  /** 它升级以后能多认出几样，再 `connect` 一次就用上。 */
  old: boolean;
  /** 装的是哪一版，看不出来是空的。 */
  version: string;
}
/** 一个会话最近一次说了什么。只有这些，没有对话内容。 */
export interface AgentNote {
  id: string;
  who: AgentKind;
  /** 钩子的名字，例如 `PermissionRequest`、`Stop`；是 `Notification` 时，`kind` 是哪一种。 */
  event: string;
  kind: string;
  /** 运行钩子的那个进程，会话在它上面几级（Windows 上就是会话自己），用 `processes.list({ near })` 往上找。 */
  pid: number;
  folder: string;
  /** 什么时候，毫秒。 */
  at: number;
  /** 终端自己的联系地址，原样交给 `apps.focusTerminal`；没有是空的。 */
  tmux: string;
  wezterm: string;
  kitty: string;
}

export const agents = {
  /** 接上没有，和会改哪个文件。 */
  look: (who: AgentKind) => call<AgentLink>("agents.look", { who }),
  /** 加上钩子，先备份。新开的会话才会用上；Codex 会问用户信不信任。 */
  connect: (who: AgentKind) => call<null>("agents.connect", { who }),
  /** 去掉自己加的那几行，别的一个字符都不动。不写 `who` 是两家都去掉。停用工具以前要做，见 `beforeLeaving`。 */
  disconnect: (who?: AgentKind) => call<null>("agents.disconnect", { who }),
  /** 有变化马上说一次全部，新的在前；一开始先说一次。结束了的不在里面。 */
  onSessions: (heard: (all: AgentNote[]) => void, onEnd?: (why: string) => void) => listen("agents.onSessions", {}, heard, onEnd),
  /** 进程已经没了，不用再列它。 */
  forget: (id: string) => call<null>("agents.forget", { id }),
};
