// 往 Claude Code 和 Codex 的设置里加、去掉自己那几行。别的内容和顺序都不动。
export type Who = "claude" | "codex";
interface Group {
  matcher?: string;
  hooks?: { type: string; command?: string; timeout?: number }[];
}
const EVENTS: Record<Who, string[]> = {
  claude: ["SessionStart", "UserPromptSubmit", "PostToolUse", "Notification", "PermissionRequest", "Stop", "SessionEnd"],
  codex: ["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "SessionEnd"],
};
const ours = (group: Group, hook: string) => group.hooks?.some((h) => h.command?.includes(hook)) ?? false;
export const has = (text: string, hook: string) => text.includes(JSON.stringify(hook).slice(1, -1));

/** 改好的整个文件。读不懂就抛错，不碰它。 */
export function change(text: string, who: Who, hook: string, on: boolean): string {
  const all = (text.trim() ? JSON.parse(text) : {}) as { hooks?: Record<string, Group[]> };
  if (typeof all !== "object" || all === null || Array.isArray(all) || (all.hooks !== undefined && (typeof all.hooks !== "object" || Array.isArray(all.hooks)))) throw new Error("unexpected settings");
  const hooks = { ...all.hooks };
  for (const [event, groups] of Object.entries(hooks)) {
    const rest = groups.filter((g) => !ours(g, hook));
    if (rest.length || !groups.length) hooks[event] = rest;
    else delete hooks[event];
  }
  if (on) for (const event of EVENTS[who]) hooks[event] = [...(hooks[event] ?? []), { hooks: [{ type: "command", command: `'${hook.replace(/'/g, "'\\''")}' ${who}`, timeout: 5 }] }];
  const next: Record<string, unknown> = { ...all, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
  return `${JSON.stringify(next, null, indent)}${text === "" || text.endsWith("\n") ? "\n" : ""}`;
}
