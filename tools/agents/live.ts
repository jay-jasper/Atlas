// 一直看着会话：钩子写了新的就算一遍；停下的那一刻看看用户是不是正看着；要的话让电脑先别睡。
// 没有会话就什么都不做，不定时看，也不听别的应用。
import { type AgentNote, agents, apps, processes, system } from "atlas-sdk";
import { hold, type Live, sessionsOf } from "./state";

/** 进程没了、批准的命令跑起来了，钩子都不会说，隔一会儿看一次。 */
const LOOK_MS = 5000;

export interface Following {
  /** 设置里要不要在忙的时候别睡。 */
  awake: (on: boolean) => void;
}
export function follow(heard: (all: Live[], awake: boolean) => void, onEnd: (why: string) => void): Promise<Following> {
  let notes: AgentNote[] = [];
  let all: Live[] = [];
  /** 停下的那一刻，用户是不是正看着。只在停下时和换应用时问，不一直问。 */
  let fronts: Record<string, { at: number; how: Live["front"] }> = {};
  let timer: ReturnType<typeof setInterval> | undefined;

  // 一直听着的：要的时候才开，不要了就关。开关都排着队，不会开出两份
  const keep = (open: () => Promise<() => void>) => {
    let [want, stop]: [boolean, (() => void) | undefined] = [false, undefined];
    let turn: Promise<unknown> = Promise.resolve();
    return {
      on: () => stop !== undefined,
      set(on: boolean): Promise<unknown> {
        if (on === want) return turn;
        want = on;
        return (turn = turn.then(async () => {
          if (want && !stop) stop = await open();
          else if (!want && stop) { stop(); stop = undefined; }
        }).catch((error: unknown) => { want = false; console.warn(String(error)); }));
      },
    };
  };
  const front = keep(() => apps.onChange(({ what }) => { if (what === "front") void look(true); }));
  let [wanted, battery]: [boolean, number | null] = [false, null];
  const power = keep(() => system.onBattery((now) => { battery = now && !now.plugged ? now.percent : null; void rest(); }));
  const awake = keep(() => system.awake({}, () => void awake.set(false)));
  const tell = () => heard(all, awake.on());
  async function rest(): Promise<void> {
    const states = all.map((one) => one.state);
    void power.set(hold(wanted, states, null));
    const before = awake.on();
    await awake.set(hold(wanted, states, battery));
    if (awake.on() !== before) tell();
  }

  let [looking, again]: [boolean, "" | "look" | "front"] = [false, ""];
  async function look(front_ = false): Promise<void> {
    if (looking) return void (again = front_ || again === "front" ? "front" : "look");
    looking = true;
    try {
      const codex = notes.some((note) => note.who === "codex");
      const procs = notes.length ? await processes.list({ near: [...notes.map((note) => note.pid), ...all.map((one) => one.pid)], named: codex ? ["codex"] : [], folders: codex }) : [];
      const { all: now, gone } = sessionsOf(notes, procs, Date.now());
      for (const id of gone) void agents.forget(id).catch(() => {});
      notes = notes.filter((note) => !gone.includes(note.id));
      const next: typeof fronts = {};
      await Promise.all(now.map(async (one) => {
        const old = fronts[one.id];
        const stopped = ["waiting", "done", "failed"].includes(one.state);
        if (stopped && (front_ || old?.at !== one.at)) next[one.id] = { at: one.at, how: await apps.inTerminal(one).catch(() => "" as const) };
        else if (old) next[one.id] = old;
        one.front = next[one.id]?.how ?? "";
      }));
      [all, fronts] = [now, next];
    } catch (error) {
      console.warn(String(error)); // 这一次没看成，过一会儿再看
    }
    looking = false;
    if (again) { const which = again; again = ""; return look(which === "front"); }
    void front.set(all.some((one) => ["waiting", "done", "failed"].includes(one.state)));
    if (notes.length && !timer) timer = setInterval(() => void look(), LOOK_MS);
    if (!notes.length && timer) { clearInterval(timer); timer = undefined; }
    tell();
    void rest();
  }
  // 两项权限在一页里一起问，不等第一次有会话停下时才弹出来
  void apps.inTerminal({ pid: 0 }).catch(() => {});
  return agents.onSessions((now) => { notes = now; void look(); }, onEnd).then(() => ({ awake: (on) => { wanted = on; void rest(); } }));
}
