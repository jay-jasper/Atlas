// 会话在忙、在等、做完了还是出错了：看钩子送来的事件，和它的进程还在不在。只算，不碰界面和别的应用。
import type { AgentNote, Process } from "atlas-sdk";
import { platform } from "nsh";
import type { Session, State } from "./flow";

export function stateOf(event: string, kind: string): State | "gone" {
  switch (event) {
    case "PermissionRequest": case "Elicitation": return "waiting";
    case "Notification":
      if (["permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input", "quota_auto_resume_stale"].includes(kind)) return "waiting";
      return ["elicitation_complete", "elicitation_response", "quota_auto_resume_fired"].includes(kind) ? "working" : "done";
    case "UserPromptSubmit": case "PreToolUse": case "PostToolUse": case "PostToolUseFailure": return "working";
    case "Stop": return "done";
    case "StopFailure": return "failed";
    case "Interrupt": return "stopped";
    case "SessionEnd": return "gone";
    default: return "new";
  }
}
/** 批准以后跑很久的命令，官方没有“已批准”的钩子。看它有没有新开的 shell：钩子也是 shell，但几秒就完，所以要活过 8 秒才算。 */
export const running = (children: Pick<Process, "name" | "at">[], since: number, now: number) => children.some((one) => ["sh", "bash", "zsh", "fish", "powershell", "pwsh", "cmd"].includes(one.name.replace(/\.exe$/i, "")) && one.at > since && now - one.at > 8000);
/** 在忙却十分钟没消息：命令还在跑就是在忙，不然不猜。 */
export const settle = (state: State, quiet: number, busy: boolean): State => (state === "waiting" && busy ? "working" : state === "working" && quiet > 600_000 && !busy ? "unsure" : state);
/** 电脑要不要先别睡。`battery` 是用电池时还剩百分之几，插着电是 `null`。 */
export const hold = (wanted: boolean, states: State[], battery: number | null) => wanted && states.includes("working") && (battery ?? 100) >= 20;

/** 一个会话，和它在哪个终端。 */
export interface Live extends Session {
  pid: number;
  tmux: string;
  wezterm: string;
  kitty: string;
  /** 只知道还开着，不知道是哪个进程。 */
  lost: boolean;
}
/** `gone` 是结束了、或者进程没了的。 */
export function sessionsOf(notes: AgentNote[], procs: Process[], now: number, windows = platform.os === "windows"): { all: Live[]; gone: string[] } {
  const by = new Map(procs.map((one) => [one.pid, one]));
  const above = (pid: number) => {
    const all: Process[] = [];
    for (let at = by.get(pid); at && at.pid > 1 && all.length < 20 && !all.includes(at); at = by.get(at.parent)) all.push(at);
    return all;
  };
  /** 钩子是会话的 shell 叫起来的，往上找到名字对得上的那个。 */
  const real = ({ pid, who }: AgentNote) => above(pid).slice(0, 6).find((one) => one.name.includes(who) || one.path.includes(who) || /^node(\.exe)?$/i.test(one.name))?.pid ?? (by.has(pid) ? pid : 0);
  // Codex 0.157 起，几个会话的钩子都在一个后台服务里跑，那个服务不是会话自己。按文件夹找终端里的那个 `codex`
  const codexes = procs.filter((one) => one.name.includes("codex") && one.tty);
  const all: Live[] = [];
  const gone: string[] = [];
  for (const note of notes) {
    const state = stateOf(note.event, note.kind);
    let [pid, lost] = [real(note), false];
    // Windows 不知道谁在终端里，钩子自己已经找好了
    if (note.who === "codex" && pid && !windows && !by.get(pid)?.tty && !above(pid).some((one) => one.path.includes(".app/Contents/"))) {
      const here = codexes.filter((one) => one.folder === note.folder);
      if (here.length === 1) pid = here[0]!.pid;
      // 终端里一个 codex 都没有了，会话肯定也没了；还有就不敢说
      else [pid, lost] = [codexes.length ? pid : 0, true];
    }
    if (state === "gone" || !pid) { gone.push(note.id); continue; }
    const busy = note.who === "claude" && ["waiting", "working"].includes(state) && running(procs.filter((one) => one.parent === pid), note.at, now);
    all.push({ id: note.id, who: note.who, state: settle(state, now - note.at, busy), folder: note.folder, at: note.at, front: "", pid, lost, tmux: note.tmux, wezterm: note.wezterm, kitty: note.kitty });
  }
  return { all, gone };
}
