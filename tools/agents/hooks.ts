// 往 Claude Code 和 Codex 的设置里加、去掉自己那几行。别的内容和顺序都不动。
export type Who = "claude" | "codex";
interface Group {
  matcher?: string;
  hooks?: { type: string; command?: string; timeout?: number }[];
}
/**
 * Claude Code 从哪一版起认得，照官方更新说明（github.com/anthropics/claude-code 的 CHANGELOG.md）。
 * 旧版遇到不认识的名字：2.1.101 以前整份设置都不算，之后到加进来以前每次打开都弹警告
 * （code.claude.com/docs/en/hooks 的 PreSkillShellCommand 一节、settings 的 Fix a broken settings file）。所以没到那一版的不写。
 */
const CLAUDE: [event: string, since: string][] = [
  ["SessionStart", ""], ["UserPromptSubmit", ""], ["PostToolUse", ""], ["Notification", ""], ["Stop", ""],
  ["SessionEnd", "1.0.85"], ["PermissionRequest", "2.0.45"], ["StopFailure", "2.1.78"], ["PostToolUseFailure", "2.1.119"], ["Interrupt", "2.1.335"],
];
/** Codex 遇到不认识的名字会直接跳过（openai/codex 的 HookEventsToml 不拒绝多出来的），不用看版本。 */
const CODEX = ["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "SessionEnd", "Interrupt"];
/** `a` 到没到 `b` 这一版。不知道的（空的）只当最旧的。 */
export function reached(a: string, b: string): boolean {
  if (!b) return true;
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
}
export const eventsOf = (who: Who, version: string) => (who === "codex" ? CODEX : CLAUDE.filter(([, since]) => reached(version, since)).map(([event]) => event));
/** 这两个 Codex 最多给 3 秒。 */
const seconds = (who: Who, event: string) => (who === "codex" && (event === "SessionEnd" || event === "Interrupt") ? 3 : 5);
const ours = (group: Group, hook: string) => group.hooks?.some((h) => h.command?.includes(hook)) ?? false;
export const has = (text: string, hook: string) => text.includes(JSON.stringify(hook).slice(1, -1));
/** 连着，但和这一版该装的不一样：少了新的，或者装着它不认识的。版本看不出来时不催。 */
export function stale(text: string, who: Who, hook: string, version: string): boolean {
  if (!has(text, hook) || (who === "claude" && !version)) return false;
  try {
    const hooks = (JSON.parse(text) as { hooks?: Record<string, Group[]> }).hooks ?? {};
    const now = Object.keys(hooks).filter((event) => hooks[event]!.some((g) => ours(g, hook)));
    return [...now].sort().join() !== [...eventsOf(who, version)].sort().join();
  } catch {
    return false;
  }
}

/** 改好的整个文件。读不懂就抛错，不碰它。 */
export function change(text: string, who: Who, hook: string, on: boolean, version = ""): string {
  const all = (text.trim() ? JSON.parse(text) : {}) as { hooks?: Record<string, Group[]> };
  if (typeof all !== "object" || all === null || Array.isArray(all) || (all.hooks !== undefined && (typeof all.hooks !== "object" || Array.isArray(all.hooks)))) throw new Error("unexpected settings");
  const hooks = { ...all.hooks };
  for (const [event, groups] of Object.entries(hooks)) {
    const rest = groups.filter((g) => !ours(g, hook));
    if (rest.length || !groups.length) hooks[event] = rest;
    else delete hooks[event];
  }
  if (on) for (const event of eventsOf(who, version)) hooks[event] = [...(hooks[event] ?? []), { hooks: [{ type: "command", command: `'${hook.replace(/'/g, "'\\''")}' ${who}`, timeout: seconds(who, event) }] }];
  const next: Record<string, unknown> = { ...all, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
  return `${JSON.stringify(next, null, indent)}${text === "" || text.endsWith("\n") ? "\n" : ""}`;
}
