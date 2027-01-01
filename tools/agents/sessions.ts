// 现在开着的会话、看过哪些、怎么称呼，和回到它的终端。列表、小窗、卡片、菜单栏图标都看这一份。
import { activity, type AgentKind, apps, AtlasError, notify, say, setting, toast, widget } from "atlas-sdk";
import { effect, signal } from "nsh";
import { saved } from "../shared/saved";
import { type Look, lookOf, type Seen, type Session, sorted, step } from "./flow";
import { follow as listen, type Following } from "./live";
import type { Live } from "./state";

export const sessions = signal<Live[]>([]);
export const problem = signal("");
/** 正不让电脑睡。 */
export const awake = signal(false);
export const seen = saved<Seen>("seen", {});
export const nameOf = (who: AgentKind) => (who === "claude" ? "Claude Code" : "Codex");
export const words = (state: Look) => ({
  waiting: say("正在等待你", "Waiting for you"), working: say("运行中", "Working"), done: say("已完成，未查看", "Done, not viewed"), failed: say("出错", "Error"), stopped: say("已由你停止", "Stopped by you"),
  unsure: say("状态未知", "Unknown"), new: say("刚打开", "Just opened"), seen: say("已查看", "Viewed"),
})[state];
const told = (s: Session) => (s.state === "done" ? say("已完成", "is done") : s.state === "failed" ? say("因出错而停止", "stopped with an error") : say("正在等待你", "is waiting for you"));
/** 颜色只是帮着看，右边都有字。 */
export const tint = (state: Look) => (({ waiting: "#F08C2E", failed: "#E5484D", done: "#30A46C", working: "#3E8EF7" }) as Partial<Record<Look, string>>)[state];
export const folder = (s: Session) => s.folder.split("/").filter(Boolean).at(-1) ?? "";
export const ago = (at: number) => {
  const m = Math.floor((Date.now() - at) / 60_000);
  return m < 1 ? say("刚刚", "now") : m < 60 ? say(`${m} 分钟`, `${m} min`) : say(`${Math.floor(m / 60)} 小时`, `${Math.floor(m / 60)} h`);
};
let before: Session[] | null = null;
let memory: string[] = [];
/** 去那个终端。去了就算看过，通知也收掉；找不准标签时说一声。 */
export async function jump(id: string): Promise<void> {
  const one = sessions().find((s) => s.id === id);
  if (!one) throw new Error(say("此会话已结束", "This session has ended"));
  if (one.lost) throw new Error(say("无法确定对应的终端：同一文件夹中有多个 Codex 会话，或此会话不在终端中", "Can’t tell which terminal to open. Several Codex sessions share this folder, or this one isn’t in a terminal"));
  const { tab, app } = await apps.focusTerminal(one);
  if (!tab) toast(say(`已打开 ${app}，但无法确定是哪个标签页，请手动切换`, `Opened ${app}, but couldn’t tell which tab it’s in. Switch to it yourself`));
  await seen.set({ ...seen(), [id]: one.at });
  memory = [...memory, id];
  notify.close(id);
  card();
}
export const card = () => widget.set({ rows: sorted(sessions(), seen()).filter((s) => !["seen", "stopped"].includes(lookOf(s, seen()))).slice(0, 5).map((s) => ({ id: s.id, title: folder(s) || nameOf(s.who), note: words(lookOf(s, seen())) })), empty: sessions().length ? say("所有会话均已查看", "All caught up") : say("没有打开的 AI 会话", "No AI sessions open") });
function take(now: Live[]): void {
  const done = step(before, now, { seen: seen(), told: memory });
  for (const s of now) if (s.state === "waiting") activity.set({ id: s.id, title: `${nameOf(s.who)}  ${folder(s)}`, note: words("waiting"), waiting: true, command: "go", input: { id: s.id } });
  for (const b of before ?? []) if (b.state === "waiting" && now.find((s) => s.id === b.id)?.state !== "waiting") activity.end(b.id);
  for (const id of done.hush) notify.close(id);
  for (const s of done.tell) if (setting(s.state === "waiting" ? "waiting" : "done") !== false) void notify({ id: s.id, title: `${nameOf(s.who)} ${told(s)}`, body: folder(s), command: "go", input: { id: s.id } });
  memory = done.told;
  before = now;
  sessions.set(now);
  if (JSON.stringify(done.seen) !== JSON.stringify(seen())) void seen.set(done.seen).catch((error: unknown) => console.warn(String(error)));
  card();
}
export function follow(): void {
  card();
  const following = signal<Following | undefined>(undefined);
  void seen.ready.catch(() => undefined).then(async () => {
    following.set(await listen((now, holding) => { awake.set(holding); take(now); }, () => problem.set(say("无法获取会话状态。请关闭此工具后重新打开", "Can’t read session status. Turn this tool off and on again"))));
  }).catch((error: Error) => problem.set(error instanceof AtlasError && error.code === "denied" ? say("未获准查看会话状态。请在“工具”页的“权限”中允许", "This tool isn’t allowed to read session status. Allow it under Permissions on the Tools page") : error.message));
  effect(() => following()?.awake(setting("awake") === true));
}
