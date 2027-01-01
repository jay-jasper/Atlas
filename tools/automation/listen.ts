// 自动化在听什么：哪几样有规则用到才听哪几样，轮到了就叫 `fire`。
import { apps, audio, calendar, type CalendarEvent, clipboard, files, system } from "atlas-sdk";
import { due, matches, since, whole } from "./due";
import { type Ear, every } from "./ears";
import type { Rule, When, WhenKind, With } from "./rules";

export interface Ears {
  /** 开着的、填完了的。 */
  rules: () => Rule[];
  fire: (rule: Rule, given: With) => void;
  /** 能不能读日历。 */
  onCalendar: (allowed: boolean) => void;
}
const minuteOf = (at: Date) => at.getHours() * 60 + at.getMinutes();
const onDay = (days: When["days"], at: Date) => { const rest = at.getDay() % 6 === 0; return days === "work" ? !rest : days === "rest" ? rest : true; };

export function listening({ rules, fire, onCalendar }: Ears): () => Ear[] {
  const go = (kind: WhenKind, given: With = {}, wanted: (when: When) => boolean = () => true) => { for (const rule of rules()) if (rule.when.kind === kind && wanted(rule.when)) fire(rule, given); };
  const has = (...kinds: WhenKind[]) => rules().some((rule) => kinds.includes(rule.when.kind));

  let front: string | undefined;
  /** 每个应用上次在前面是什么时候。 */
  const used = new Map<string, number>();
  const program = () => apps.onChange(({ what, app }) => {
    used.set(app.id, Date.now());
    // 一开始、能力程序重开以后会先说一次现在的，那不是切过去
    if (what === "front" && (front === undefined || front === app.id)) return void (front = app.id);
    if (what === "front") front = app.id;
    go(what === "opened" ? "launch" : what, { app: app.id, name: app.name }, (when) => (when.apps ?? []).includes(app.id));
  });

  let around: { outside: number; network?: string; speakers: string[] } | undefined;
  const connected = (ended: (why: string) => void) => system.onConnected(({ displays = [], network, speakers }) => {
    const old = around;
    // 断网时留着上一个，连回同一个不算新连上
    around = { outside: displays.filter((one) => !one.inside).length, network: network ?? old?.network, speakers };
    if (!old) return;
    if (around.outside !== old.outside) { const on = around.outside > old.outside; go("display", {}, (when) => (when.on ?? true) === on); }
    if (network && network !== old.network) go("network", {}, (when) => when.network === network);
    for (const name of speakers) if (!old.speakers.includes(name)) go("sound", { name }, (when) => matches(name, when.device));
  }, ended);

  let plugged: boolean | undefined;
  /** 已经说过电量低的。 */
  const low = new Set<string>();
  const battery = () => system.onBattery((now) => {
    if (!now) return;
    const [before, on] = [plugged, now.plugged];
    plugged = on;
    if (before !== undefined && before !== on) go("power", {}, (when) => (when.on ?? true) === on);
    for (const rule of rules()) {
      if (rule.when.kind !== "battery") continue;
      const line = rule.when.percent ?? 20;
      if (on || now.percent > line + 3) low.delete(rule.id);
      else if (now.percent < line && !low.has(rule.id)) { low.add(rule.id); fire(rule, {}); }
    }
  });

  let copied: (() => void) | undefined;
  const board = async () => {
    copied ??= clipboard.onChanged(({ text }) => { if (text) go("clipboard", { text }, (when) => matches(text, when.match)); }) as unknown as () => void;
    await clipboard.watch({ words: true, remote: true });
    return () => void clipboard.watch({ words: true, paused: true });
  };

  let minute = -1;
  const clock = every(5, () => {
    const at = new Date();
    if (minuteOf(at) === minute) return;
    minute = minuteOf(at);
    go("time", {}, (when) => { const [h, m] = (when.at ?? "").split(":").map(Number); return h! * 60 + m! === minute && onDay(when.days, at); });
  });

  /** 说过没人动的，等有人动了再算。 */
  const still = new Set<string>();
  const quiet = every(5, async () => {
    const seconds = await system.idle();
    for (const rule of rules()) {
      if (rule.when.kind !== "idle") continue;
      if (seconds < 10) still.delete(rule.id);
      else if (seconds >= (rule.when.minutes ?? 10) * 60 && !still.has(rule.id)) { still.add(rule.id); fire(rule, {}); }
    }
  });
  const unused = every(30, async () => {
    // 人不在的时候不算
    if ((await system.idle()) >= 60) return used.forEach((at, id) => used.set(id, at + 30_000));
    const [open, loud] = await Promise.all([apps.running(), audio.apps()]);
    const busy = new Set(loud.filter((app) => app.playing || app.hearing).map((app) => app.id));
    for (const { id, name, front: first } of open) {
      if (id === "com.apple.finder" || id === "explorer.exe") continue;
      const at = used.get(id);
      if (first || busy.has(id) || at === undefined) { used.set(id, Date.now()); continue; }
      for (const rule of rules()) {
        if (rule.when.kind !== "unused" || (rule.when.apps ?? []).includes(id) || Date.now() - at < (rule.when.minutes ?? 30) * 60_000) continue;
        fire(rule, { app: id, name });
        used.set(id, Date.now());
      }
    }
  });

  // 有日历规则时才碰日历
  let [events, read, seen, allowed]: [CalendarEvent[], number, number, boolean] = [[], 0, 0, false];
  const reread = async () => {
    read = Date.now();
    // 已经开始的也要，等它结束
    events = await calendar.between(read - 120_000, read + 86_400_000);
  };
  const dates = (ended: (why: string) => void) => calendar.onChanged((access) => {
    allowed = access.allowed;
    onCalendar(allowed);
    if (allowed) void reread(); else events = [];
  }, ended);
  const meetings = every(5, async () => {
    const [now, last] = [Date.now(), since(seen, Date.now())];
    seen = now;
    if (last === undefined || !allowed) return;
    const mine = () => rules().filter((rule) => rule.when.kind === "event");
    if (now - read > 300_000) await reread();
    if (!mine().some((rule) => due(rule.when, events, last, now).length)) return;
    // 轮到了再读一遍：日历刚改过，通知可能还在路上
    await reread();
    for (const rule of mine()) for (const { title } of due(rule.when, events, last, now)) fire(rule, { name: title, text: title });
  });

  /** 看着一个文件夹，来了新文件、写完整了就说。 */
  const folder = (path: string) => async (ended: (why: string) => void) => {
    const list = async () => new Map((await files.list(path)).filter((one) => whole(one.name)).map((one) => [one.name, one]));
    let known = new Set((await list()).keys());
    let sizes = new Map<string, number>();
    let [timer, looking, again, gone]: [ReturnType<typeof setTimeout> | undefined, boolean, boolean, boolean] = [undefined, false, false, false];
    const look = async (): Promise<void> => {
      if (looking) return void (again = true);
      [looking, again] = [true, false];
      clearTimeout(timer);
      try {
        const now = await list();
        if (gone) return;
        known = new Set([...known].filter((name) => now.has(name)));
        const waiting = new Map<string, number>();
        for (const [name, one] of now) {
          if (known.has(name)) continue;
          // 一秒半里大小没变，就算写完了
          if (sizes.get(name) !== one.size) { waiting.set(name, one.size); continue; }
          known.add(name);
          go("folder", { file: one.path, name }, (when) => when.folder === path && matches(name, when.match));
        }
        sizes = waiting;
        if (sizes.size) timer = setTimeout(() => void look(), 1500);
      } catch (error) {
        console.warn(String(error));
      } finally {
        looking = false;
      }
      if (again) return look();
    };
    // 正等着看大小时，又写进去的不用马上再看
    const stop = await files.watch([path], () => { if (!sizes.size) void look(); }, ended, { deep: false });
    return () => { gone = true; clearTimeout(timer); stop(); };
  };

  return () => {
    const wanted: [boolean, string, Ear["open"]][] = [
      [has("launch", "quit", "front", "unused"), "apps", program], [has("display", "network", "sound"), "around", connected], [has("power", "battery"), "battery", battery],
      [has("wake"), "wake", (ended) => system.onWake(() => go("wake"), ended)], [has("clipboard"), "clipboard", board],
      [has("time"), "time", clock], [has("idle"), "idle", quiet], [has("unused"), "unused", unused], [has("event"), "calendar", dates], [has("event"), "meetings", meetings],
    ];
    const folders = [...new Set(rules().flatMap((rule) => (rule.when.kind === "folder" ? [rule.when.folder!] : [])))];
    return [...wanted.filter(([yes]) => yes).map(([, id, open]) => ({ id, open })), ...folders.map((path) => ({ id: `folder ${path}`, open: folder(path) }))];
  };
}
