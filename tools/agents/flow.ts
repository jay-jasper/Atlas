// 会话的先后：什么时候提醒、什么算看过、下一个该去哪。只算，不碰界面。
import type { AgentKind } from "atlas-sdk";

export type State = "waiting" | "working" | "done" | "failed" | "stopped" | "unsure" | "new";
export interface Session {
  id: string;
  who: AgentKind;
  state: State;
  folder: string;
  at: number;
  /** 停下那一刻，用户在不在看：`tab` 正看着它，`app` 只知道终端在最前，空的是没在看。 */
  front: "tab" | "app" | "";
}
/** 每个会话看到第几次停下（记那次的时间）。之后又做完一次，就又是没看。 */
export type Seen = Record<string, number>;
/** 界面上的样子：做完和出错都分看没看过。 */
export type Look = State | "seen";

const ended = (s: Session) => s.state === "done" || s.state === "failed";
export const lookOf = (s: Session, seen: Seen): Look => (ended(s) && (seen[s.id] ?? 0) >= s.at ? "seen" : s.state);
const ORDER: Look[] = ["waiting", "failed", "done", "working", "unsure", "new", "stopped", "seen"];
export const sorted = (all: Session[], seen: Seen) => [...all].sort((a, b) => ORDER.indexOf(lookOf(a, seen)) - ORDER.indexOf(lookOf(b, seen)) || b.at - a.at);

/** 该去哪一个：在等的先，再是最近做完没看的。正看着的跳过，除非只剩它。 */
export function next(all: Session[], seen: Seen): Session | undefined {
  const latest = (list: Session[]) => list.sort((a, b) => b.at - a.at)[0];
  const waiting = all.filter((s) => s.state === "waiting");
  return latest(waiting.filter((s) => s.front !== "tab")) ?? latest(all.filter((s) => ended(s) && lookOf(s, seen) !== "seen")) ?? latest(waiting);
}

export interface Step {
  seen: Seen;
  /** 这一次等你已经说过，或者已经看见了的。 */
  told: string[];
  tell: Session[];
  /** 把这几个的通知收掉。 */
  hush: string[];
}
/** 状态变了一次。`before` 空着是刚打开，旧的不弹一遍。 */
export function step(before: Session[] | null, now: Session[], old: { seen: Seen; told: string[] }): Step {
  const seen: Seen = {};
  const out: Step = { seen, told: [], tell: [], hush: (before ?? []).filter((b) => !now.some((s) => s.id === b.id)).map((b) => b.id) };
  for (const s of now) {
    const was = before?.find((b) => b.id === s.id);
    const last = old.seen[s.id];
    if (last !== undefined) seen[s.id] = last;
    if (ended(s) && s.front === "tab") seen[s.id] = s.at;
    if (s.state === "waiting") {
      const known = old.told.includes(s.id) || s.front === "tab" || !was;
      // 等你的几秒后会再来一次消息：那时已经走开了，还没说过就说
      const tell = !known && s.front === "" && was.at !== s.at;
      if (tell) out.tell.push(s);
      if (known || tell) out.told.push(s.id);
      continue;
    }
    if (was && ended(s) && lookOf(s, seen) !== "seen") {
      if (was.at !== s.at && !ended(was) && was.state !== "new" && s.front === "") out.tell.push(s);
    } else if (was && (was.state !== s.state || lookOf(was, old.seen) !== lookOf(s, seen))) out.hush.push(s.id);
  }
  return out;
}
