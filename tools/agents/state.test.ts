import type { AgentNote, Process } from "atlas-sdk";
import { expect, test } from "nsh/test";
import { hold, running, sessionsOf, settle, stateOf } from "./state";

const note = (more: Partial<AgentNote> = {}): AgentNote => ({ id: "a", who: "claude", event: "Stop", kind: "", pid: 50, folder: "/x", at: 1000, tmux: "", wezterm: "", kitty: "", ...more });
const proc = (pid: number, parent: number, name: string, more: Partial<Process> = {}): Process => ({ pid, parent, name, path: `/bin/${name}`, started: "1", at: 0, tty: "/dev/ttys001", folder: "/x", ...more });

test("每种事件是什么状态", () => {
  const events = { SessionStart: "new", UserPromptSubmit: "working", PermissionRequest: "waiting", PostToolUse: "working", PostToolUseFailure: "working", Elicitation: "waiting", Stop: "done", StopFailure: "failed", Interrupt: "stopped", SessionEnd: "gone" };
  for (const [event, state] of Object.entries(events)) expect([event, stateOf(event, "")]).toEqual([event, state]);
  const kinds = { permission_prompt: "waiting", elicitation_dialog: "waiting", elicitation_url_dialog: "waiting", elicitation_complete: "working", elicitation_response: "working", agent_needs_input: "waiting", agent_completed: "done", idle_prompt: "done", quota_auto_resume_fired: "working", quota_auto_resume_stale: "waiting" };
  for (const [kind, state] of Object.entries(kinds)) expect([kind, stateOf("Notification", kind)]).toEqual([kind, state]);
});
test("批准以后还在跑的命令算在忙；太久没消息就不猜", () => {
  const ran = (name: string, start: number, now: number) => running([{ name, at: 100_000 + start }], 100_000, 100_000 + now);
  expect([ran("zsh", 3000, 20_000), ran("zsh", 3000, 6000), ran("zsh", -5000, 60_000), ran("caffeinate", 3000, 60_000)]).toEqual([true, false, false, false]);
  expect([settle("waiting", 5000, true), settle("waiting", 9e6, false), settle("working", 601_000, false), settle("working", 601_000, true)]).toEqual(["working", "waiting", "unsure", "working"]);
});
test("什么时候不让电脑睡", () => {
  expect([hold(true, ["done", "working"], null), hold(true, ["working"], 19), hold(true, ["working"], 20), hold(true, ["waiting", "unsure", "done"], null), hold(false, ["working"], null)]).toEqual([true, false, true, false, false]);
});
test("从钩子往上找到会话；进程没了就收走", () => {
  const procs = [proc(1, 0, "launchd"), proc(20, 1, "zsh"), proc(30, 20, "claude"), proc(50, 30, "sh")];
  expect(sessionsOf([note()], procs, 2000).all[0]!.pid).toBe(30);
  expect(sessionsOf([note({ pid: 20 })], procs, 2000).all[0]!.pid).toBe(20);
  expect(sessionsOf([note({ pid: 99 }), note({ id: "b", event: "SessionEnd" })], procs, 2000).gone).toEqual(["a", "b"]);
  // 它直接开的 shell 才算它的命令
  const busy = [...procs, proc(60, 30, "bash", { at: 5000 })];
  expect(sessionsOf([note({ event: "PermissionRequest" })], busy, 20_000).all[0]!.state).toBe("working");
});
test("Codex 的后台服务：按文件夹找终端里的那个，分不清就说不清", () => {
  const server = proc(50, 1, "codex", { tty: null });
  const find = (...codexes: Process[]) => { const { all, gone } = sessionsOf([note({ who: "codex" })], [server, ...codexes], 2000); return all[0] ? [all[0].pid, all[0].lost] : gone; };
  expect(find(proc(60, 1, "codex"), proc(61, 1, "codex", { folder: "/y" }))).toEqual([60, false]);
  expect(find(proc(60, 1, "codex"), proc(61, 1, "codex"))).toEqual([50, true]);
  expect(find(proc(60, 1, "codex", { folder: "/y" }))).toEqual([50, true]);
  expect(find()).toEqual(["a"]);
});
test("Windows 上钩子已经找好了会话，不再看终端", () => {
  const procs = [proc(40, 1, "codex.exe", { tty: null }), proc(30, 1, "node.exe", { tty: null }), proc(60, 30, "powershell.exe", { at: 5000, tty: null })];
  const { all, gone } = sessionsOf([note({ who: "codex", pid: 40 }), note({ id: "b", pid: 30, event: "PermissionRequest" }), note({ id: "c", pid: 99 })], procs, 20_000, true);
  expect([all.map((one) => [one.pid, one.lost, one.state]), gone]).toEqual([[[40, false, "done"], [30, false, "working"]], ["c"]]);
});
