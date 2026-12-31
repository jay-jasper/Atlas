// 在 Claude Code 的设置里加、去掉状态行。官方文档：code.claude.com/docs/en/statusline 的 `rate_limits`。不碰登录信息，也不多发请求。
// 只算要改哪一项；别的项由 Atlas 盖着，这里看不到，改的时候一个字符都不动。
export const SETTINGS = "~/.claude/settings.json";
/** 脚本和它记下的数放在这里。 */
export const FOLDER = "~/.claude/atlas";
export const SCRIPT_AT = `${FOLDER}/claude-line.sh`;
export const LIMITS_AT = `${FOLDER}/claude-limits`;
/** 状态行的命令由 shell 跑，所以能写 `$HOME`。 */
const RUN = '/bin/sh "$HOME/.claude/atlas/claude-line.sh"';

export interface Settings {
  statusLine?: unknown;
  disableAllHooks?: unknown;
}
export type Now = "none" | "ours" | "theirs" | "odd";
/** 改哪一项；没有 `value` 是去掉。 */
export interface Change {
  at: string[];
  value?: unknown;
}
const quote = (text: string) => `'${text.replace(/'/g, "'\\''")}'`;
const commandOf = ({ statusLine: line }: Settings): string | undefined => {
  const command = typeof line === "object" && line !== null ? (line as { command?: unknown }).command : undefined;
  return typeof command === "string" && command.trim() ? command : undefined;
};
export function lineOf(settings: Settings): Now {
  if (settings.statusLine === undefined) return "none";
  const command = commandOf(settings);
  return command === undefined ? "odd" : command.startsWith(RUN) ? "ours" : "theirs";
}
/** 钩子全关了的，状态行也不会跑。 */
export const blocked = (settings: Settings) => settings.disableAllHooks === true;

/** 接上。已有状态行的只换命令那一项：我们的脚本先记数字，再把同样的内容交给原来的命令。 */
export function connect(settings: Settings): Change | null {
  const now = lineOf(settings);
  if (now === "none") return { at: ["statusLine"], value: { type: "command", command: RUN } };
  return now === "theirs" ? { at: ["statusLine", "command"], value: `${RUN} ${quote(commandOf(settings)!)}` } : null;
}
/** 去掉。不是我们的就不动；后来自己换掉的也不动。 */
export function disconnect(settings: Settings): Change | null {
  if (lineOf(settings) !== "ours") return null;
  const rest = commandOf(settings)!.slice(RUN.length).trim();
  return rest ? { at: ["statusLine", "command"], value: rest.slice(1, -1).replace(/'\\''/g, "'") } : { at: ["statusLine"] };
}

/** 用了多少、几点重置、什么时候记的。时间是毫秒。 */
export function limitsIn(text: string): { minutes: number; used: number; resets: number; at: number }[] {
  return text.split("\n").flatMap((line) => {
    const all = line.split(" ").map(Number);
    const [minutes, used, resets, at] = all;
    return line && all.length === 4 && all.every(Number.isFinite) ? [{ minutes: minutes!, used: used!, resets: resets! * 1000, at: at! * 1000 }] : [];
  });
}

/**
 * 只留四个数和时间，写在脚本旁边。用户原来的状态行命令是第一个参数，拿到同样的内容，输出原样送回。
 * 几个会话轮着跑，闲着的那个手里是旧数：同一段时间里用量只会涨，变小的不收，除非半小时没人更新了。
 * 用 `claude-line.test.sh` 试。
 */
export const SCRIPT = String.raw`#!/bin/sh
# Atlas：记下 Claude 的额度用了多少、几点重置，别的都不留。原来的状态行照样显示。
D=$(/bin/cat)
(
  F="$(/usr/bin/dirname "$0")/claude-limits"
  g() { printf %s "$D" | /usr/bin/plutil -extract "rate_limits.$1" raw -o - - 2>/dev/null; }
  w() {
    U=$(g "$2.used_percentage"); R=$(g "$2.resets_at"); O=$(/usr/bin/grep "^$1 " "$F" 2>/dev/null)
    printf '%s\n' "$O" | LC_ALL=C /usr/bin/awk -v m="$1" -v u="$U" -v r="$R" -v n="$(/bin/date +%s)" '
      NR == 1 {
        good = u ~ /^[0-9.]+$/ && r ~ /^[0-9.]+$/
        if (NF == 4 && (!good || $3 > r + 600 || ($3 > r - 600 && u + 0 < $2 + 0 && n - $4 < 1800))) print
        else if (good) printf "%s %s %d %d\n", m, u, r, n
      }'
  }
  { w 300 five_hour; w 10080 seven_day; } > "$F.$$" && if [ -s "$F.$$" ]; then /bin/mv -f "$F.$$" "$F"; else /bin/rm -f "$F.$$"; fi
) > /dev/null 2>&1 < /dev/null &
[ -n "$1" ] || exit 0
printf '%s\n' "$D" | /bin/sh -c "$1"
`;
