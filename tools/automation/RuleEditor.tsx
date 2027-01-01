// 改一条自动化：左边挑“当什么”，右边把“就做什么”一步步接下去，下面能先试跑。
import { accent, Act, Choices, commands, fade, files, inkOn, page, perform, say, Sheet, type Shortcut, shortcuts as listShortcuts, Symbol, tools, type OtherCommand } from "atlas-sdk";
import { type JSX, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { here } from "../shared/paths";
import { situation } from "./ears";
import { app, byId, calendar, change, now, remove, standing } from "./engine";
import { DAYS, type Only } from "./only";
import { appOptions, Apps, Head, Network, Pick, Small, Write } from "./parts";
import { type Kind, KINDS } from "./scenes";
import { gives, lacks, offered, type Rule, sayWhen, type Then, THENS, type ThenKind, type When, type WhenKind } from "./rules";

export const WHEN_SYMBOLS: Record<WhenKind, string> = { time: "clock", launch: "arrow.up.forward.app", quit: "xmark.app", front: "macwindow", unused: "moon.zzz", display: "display", power: "powerplug", battery: "battery.25", network: "wifi", folder: "folder", wake: "lock.open", clipboard: "doc.on.clipboard", idle: "hourglass", sound: "headphones", event: "calendar" };
export const THEN_SYMBOLS: Record<ThenKind, string> = { open: "arrow.up.forward.app", quit: "xmark.app", hide: "eye.slash", url: "link", tool: "command", shortcut: "square.stack.3d.up", script: "terminal", notify: "bell", wait: "hourglass", move: "folder", sort: "tray.2", unzip: "archivebox", clean: "scissors" };

// 窗口关了再开，改到一半的还在
const rule = signal<Rule | null>(null);
let first = "";
const shown = signal<{ ok: boolean; lines: string[] } | null>(null);
export function editRule(next?: Partial<Rule>): void {
  const one: Rule = { id: `rule-${Date.now().toString(36)}`, name: "", on: true, when: { kind: "launch" }, then: [], ...next };
  first = JSON.stringify(one);
  rule.set(one);
  shown.set(null);
}
export const ruleOpen = () => rule() !== null;
/** 改过还没存。 */
export const ruleChanged = () => rule() !== null && JSON.stringify(rule()) !== first;
export const closeRule = () => rule.set(null);

/** 里面读到的变了，就跟着变。 */
const Fresh = (props: { make: () => JSX.Element }) => <View>{props.make()}</View>;

export function RuleEditor(props: { done: () => void }) {
  const one = () => rule()!;
  const others = resource(() => tools.list().catch((): OtherCommand[] => []));
  const shortcuts = resource(() => (here.windows ? Promise.resolve([]) : listShortcuts.list()).catch((): Shortcut[] => []));
  const set = (next: Partial<Rule>) => { rule.set({ ...one(), ...next }); shown.set(null); };
  // 选屏幕时才要知道接着哪些
  const state = resource(() => situation(["power", "display", "network", "front", "running"]));
  const only = () => one().only ?? [];
  const limit = (n: number, next: Partial<Only>) => set({ only: only().map((c, i) => (i === n ? { ...c, ...next } : c)) });
  const when = (next: Partial<When>) => set({ when: { ...one().when, ...next } });
  const then = (n: number, next: Partial<Then>) => set({ then: one().then.map((step, i) => (i === n ? { ...step, ...next } : step)) });
  const close = () => { closeRule(); props.done(); };
  const save = () => perform(async () => {
    const why = lacks(one());
    if (why) throw new Error(why);
    const next = { ...one(), name: one().name.trim() || sayWhen(one().when, app) };
    await change(next);
    // 也能在 Atlas 里直接搜到，手动做一次
    await commands.save({ id: next.id, title: next.name, icon: "assets/list.svg" });
    close();
  });
  const test = async () => {
    const why = lacks(one());
    if (why) return shown.set({ ok: false, lines: [why] });
    try { shown.set({ ok: true, lines: [...(await now(one(), true)), ...(await standing(one()))] }); } catch (error) { shown.set({ ok: false, lines: [(error as Error).message] }); }
  };
  const w = () => one().when;
  const minutes = (label: string, all: number[]) => <Choices label={label} value={String(w().minutes ?? all[0])} options={all.map((n) => ({ value: String(n), title: n < 60 ? say(`${n} 分钟`, `${n} minutes`) : say(`${n / 60} 小时`, `${n / 60} h`) }))} onChange={(v) => when({ minutes: Number(v) })} />;
  const folder = (path: string | undefined, choose: (path: string) => void) => (
    <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: path ? page().text : page().sub }}>{path || say("未选择", "Not chosen")}</Text>
      <Act title={say("选择文件夹…", "Choose folder…")} onPress={() => files.pick({ folders: true, files: false }).then(([next]) => next && choose(next))} />
    </View>
  );
  const which = () => {
    switch (w().kind) {
      case "time": return (
        <View style={{ gap: 10 }}>
          <Write testID="at" label={say("时间", "Time")} value={w().at ?? ""} placeholder="09:00" onChange={(at) => when({ at })} />
          <Choices label={say("日期", "Days")} value={w().days ?? "all"} options={[{ value: "all", title: say("每天", "Every day") }, { value: "work", title: say("工作日", "Weekdays") }, { value: "rest", title: say("周末", "Weekends") }]} onChange={(days) => when({ days: days as When["days"] })} />
          <Small>{say("如果届时电脑处于睡眠状态，则跳过", "Skipped if the Mac is asleep then")}</Small>
        </View>
      );
      case "launch": case "quit": case "front": return <Choices label={say("应用", "App")} value={w().apps?.[0] ?? ""} options={appOptions(say("选择应用", "Choose an app"))} onChange={(id) => when({ apps: id ? [id] : [] })} />;
      case "unused": return (
        <View style={{ gap: 10 }}>
          {minutes(say("未使用时长", "Unused for"), [15, 30, 60, 120, 240])}
          <Apps label={say("排除的应用", "Excluded apps")} add={say("添加排除的应用", "Add app to exclude")} ids={w().apps ?? []} onChange={(ids) => when({ apps: ids })} />
          <Small>{say("正在播放声音或使用麦克风的应用不计入", "Apps playing sound or using the microphone don’t count")}</Small>
        </View>
      );
      case "display": return <Choices label={say("连接或断开", "Connect or disconnect")} value={w().on === false ? "off" : "on"} options={[{ value: "on", title: say("连接", "Connects") }, { value: "off", title: say("断开", "Disconnects") }]} onChange={(v) => when({ on: v === "on" })} />;
      case "power": return <Choices label={say("接通或断开电源", "Plugged in or out")} value={w().on === false ? "off" : "on"} options={[{ value: "on", title: say("接通电源", "Plugged in") }, { value: "off", title: say("断开电源", "Unplugged") }]} onChange={(v) => when({ on: v === "on" })} />;
      case "battery": return <Choices label={say("低于", "Below")} value={String(w().percent ?? 20)} options={[50, 30, 20, 10].map((n) => ({ value: String(n), title: say(`低于 ${n}%`, `Below ${n}%`) }))} onChange={(v) => when({ percent: Number(v) })} />;
      case "idle": return minutes(say("无操作时长", "Idle for"), [5, 10, 20, 30, 60]);
      case "network": return <Network name={w().networkName ?? ""} known={Boolean(w().network)} onName={(networkName) => when({ networkName })} onPick={(network) => when({ network })} />;
      case "folder": return (
        <View style={{ gap: 10 }}>
          {folder(w().folder, (next) => when({ folder: next }))}
          <Write testID="match" label={say("文件名包含", "Name contains")} value={w().match ?? ""} placeholder={say("例如 .zip, 发票。留空表示全部", "Such as .zip, invoice. Empty means all")} onChange={(match) => when({ match })} />
        </View>
      );
      case "clipboard": return <Write testID="match" label={say("包含文字", "Contains")} value={w().match ?? ""} placeholder={say("留空表示全部", "Empty means any")} onChange={(match) => when({ match })} />;
      case "event": return (
        <View style={{ gap: 10 }}>
          <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
            <Choices label={say("触发时机", "When to run")} value={w().moment ?? "before"} options={[{ value: "before", title: say("开始前", "Before it starts") }, { value: "start", title: say("开始时", "When it starts") }, { value: "end", title: say("结束时", "When it ends") }]} onChange={(moment) => when({ moment: moment as When["moment"] })} />
            <If when={(w().moment ?? "before") === "before"}>{minutes(say("提前时间", "How long before"), [5, 1, 2, 10, 15, 30])}</If>
          </View>
          <Choices label={say("日程范围", "Which events")} value={w().guests ? "guests" : "all"} options={[{ value: "all", title: say("所有日程", "All events") }, { value: "guests", title: say("有其他参与者的日程", "With other people") }]} onChange={(v) => when({ guests: v === "guests" })} />
          <Write testID="match" label={say("名称包含", "Name contains")} value={w().match ?? ""} placeholder={say("例如“例会”。留空表示全部", "Such as stand-up. Empty means all")} onChange={(match) => when({ match })} />
          <Small>{say("不包括全天日程。日程改期或取消后会自动更新，睡眠期间错过的不会补上", "All-day events aren’t included. Moved and canceled events are updated. Skipped if the Mac is asleep then")}</Small>
          <If when={calendar() !== true}><Small>{say("需要读取日历，保存后系统会征求你的同意", "This reads your calendar. macOS asks for permission when you save")}</Small></If>
        </View>
      );
      case "sound": return <Write testID="device" label={say("名称包含", "Name contains")} value={w().device ?? ""} placeholder={say("例如 AirPods。留空表示全部", "Such as AirPods. Empty means any")} onChange={(device) => when({ device })} />;
      default: return <Small>{say("解锁或从睡眠中唤醒时", "When your Mac is unlocked or wakes from sleep")}</Small>;
    }
  };
  const what = (step: Then, n: number) => {
    switch (step.kind) {
      case "open": case "quit": case "hide": return <Choices label={say("应用", "App")} value={step.app ?? ""} options={[...appOptions(say("选择应用", "Choose an app")), ...(gives(w().kind) === "app" ? [{ value: "{app}", title: say("触发的应用", "The app that triggered it") }] : [])]} onChange={(id) => then(n, { app: id })} />;
      case "tool": return <Choices label={say("命令", "Command")} value={step.command ?? ""} options={[{ value: "", title: say("选择命令", "Choose a command") }, ...(others() ?? []).map((c) => ({ value: c.id, title: `${c.tool}  ${c.title}` })), ...(step.command && !(others() ?? []).some((c) => c.id === step.command) ? [{ value: step.command, title: say(`${step.title}（未安装）`, `${step.title} (not installed)`) }] : [])]} onChange={(id) => then(n, { command: id, title: others()?.find((c) => c.id === id)?.title })} />;
      case "shortcut": return <Choices label={say("快捷指令", "Shortcut")} value={step.text ?? ""} options={[{ value: "", title: say("选择快捷指令", "Choose a shortcut") }, ...(shortcuts() ?? []).map((one) => ({ value: one.id, title: one.name }))]} onChange={(text) => then(n, { text, title: shortcuts()?.find((one) => one.id === text)?.name })} />;
      case "url": return <Write testID={`text-${n}`} hidden label={say("网址或路径", "Link or path")} placeholder={say("网址或路径", "Link or path")} value={step.text ?? ""} onChange={(text) => then(n, { text })} />;
      case "script": return <Write testID={`text-${n}`} hidden label={say("脚本", "Script")} lines={5} value={step.text ?? ""} note={here.windows ? say("使用 PowerShell 运行。触发时的文件、应用和文字保存在 $env:ATLAS_FILE、$env:ATLAS_APP、$env:ATLAS_TEXT 中", "Runs in PowerShell. The file, app and text are in $env:ATLAS_FILE, $env:ATLAS_APP and $env:ATLAS_TEXT") : say("使用 zsh 运行。触发时的文件、应用和文字保存在 $ATLAS_FILE、$ATLAS_APP、$ATLAS_TEXT 中", "Runs in zsh. The file, app and text are in $ATLAS_FILE, $ATLAS_APP and $ATLAS_TEXT")} onChange={(text) => then(n, { text })} />;
      case "notify": return <Write testID={`text-${n}`} hidden label={say("通知内容", "Message")} placeholder={say("通知内容", "Message")} value={step.text ?? ""} note={gives(w().kind) === "event" ? say("{event} 会替换为日程名称", "{event} is replaced with the event’s name") : gives(w().kind) ? say(`可以使用 {${gives(w().kind)}}`, `You can use {${gives(w().kind)}}`) : undefined} onChange={(text) => then(n, { text })} />;
      case "wait": return <Choices label={say("时长", "Duration")} value={String(step.seconds ?? 5)} options={[2, 5, 10, 30, 60, 300].map((s) => ({ value: String(s), title: s < 60 ? say(`${s} 秒`, `${s} s`) : say(`${s / 60} 分钟`, `${s / 60} min`) }))} onChange={(v) => then(n, { seconds: Number(v) })} />;
      case "move": return folder(step.text, (text) => then(n, { text }));
      default: return <View />;
    }
  };
  const yes = (label: string, n: number, on: string, off: string) => <Choices label={label} value={only()[n]?.on === false ? "off" : "on"} options={[{ value: "on", title: on }, { value: "off", title: off }]} onChange={(v) => limit(n, { on: v === "on" })} />;
  /** 接着的，加上选过但现在没接的那块。 */
  const screens = (c: Only) => {
    const here = (state()?.displays ?? []).map((d) => ({ value: d.id, title: d.name }));
    return [{ value: "", title: say("任意外接显示器", "Any external display") }, ...here, ...(c.screen && !here.some((d) => d.value === c.screen) ? [{ value: c.screen, title: say(`${c.screenName}（未连接）`, `${c.screenName} (not connected)`) }] : [])];
  };
  const condition = (c: Only, n: number): JSX.Element => {
    switch (c.kind) {
      case "power": return yes(say("电源", "Power"), n, say("已接通电源", "Plugged in"), say("使用电池", "On battery"));
      case "display": return (
        <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
          {yes(say("连接状态", "Connection"), n, say("已连接", "Connected"), say("未连接", "Not connected"))}
          <Choices label={say("显示器", "Display")} value={c.screen ?? ""} options={screens(c)} onChange={(id) => limit(n, { screen: id || undefined, screenName: screens(c).find((d) => d.value === id && id)?.title })} />
        </View>
      );
      case "front": case "running": return <Choices label={say("应用", "App")} value={c.apps?.[0] ?? ""} options={appOptions(say("选择应用", "Choose an app"))} onChange={(id) => limit(n, { apps: id ? [id] : [] })} />;
      case "network": return <Network name={c.networkName ?? ""} known={Boolean(c.network)} onName={(networkName) => limit(n, { networkName })} onPick={(network) => limit(n, { network })} />;
      case "time": return (
        <View style={{ gap: 10 }}>
          <Choices label={say("日期", "Days")} value={c.days ?? "all"} options={[{ value: "all", title: say("每天", "Every day") }, { value: "work", title: say("工作日", "Weekdays") }, { value: "rest", title: say("周末", "Weekends") }, { value: "pick", title: say("自定", "Custom") }]} onChange={(days) => limit(n, { days: days as Only["days"] })} />
          <If when={c.days === "pick"}>
            <View role="group" accessibilityLabel={say("星期几", "Days of the week")} style={{ gap: 5, flexDirection: "row", flexWrap: "wrap" }}>
              <Each of={DAYS.map((_, i) => i + 1)}>
                {(day) => {
                  const on = () => (c.week ?? []).includes(day());
                  return (
                    <View role="checkbox" accessibilityLabel={DAYS[day() - 1]} accessibilityState={{ checked: on() }} onPress={() => limit(n, { week: on() ? c.week!.filter((d) => d !== day()) : [...(c.week ?? []), day()] })} style={{ height: 28, paddingHorizontal: 9, borderRadius: 9, justifyContent: "center", backgroundColor: on() ? fade(accent(), 0.2) : page().selected }}>
                      <Text style={{ fontSize: 12, fontWeight: on() ? 600 : 400, color: page().text }}>{DAYS[day() - 1]}</Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}><Write testID={`only-from-${n}`} label={say("从", "From")} value={c.from ?? ""} placeholder="09:00" onChange={(from) => limit(n, { from })} /></View>
            <View style={{ flex: 1 }}><Write testID={`only-to-${n}`} label={say("到", "To")} value={c.to ?? ""} placeholder="18:00" onChange={(to) => limit(n, { to })} /></View>
          </View>
          <Small>{say("均留空表示全天", "Leave both empty for all day")}</Small>
        </View>
      );
    }
  };
  const addOnly = (kind: Kind) => set({ only: [...only(), kind === "time" ? { kind, days: "work", from: "09:00", to: "18:00" } : { kind }] });
  const swap = (n: number) => { const all = [...one().then]; [all[n - 1], all[n]] = [all[n]!, all[n - 1]!]; set({ then: all }); };
  /** 只列和触发对得上的动作。 */
  const possible = () => offered().thens.filter((t) => !t.needs || t.needs === gives(w().kind));
  const start = (): Then => { const last = possible().at(-1)!; return { kind: last.needs ? last.value : "open" }; };
  return (
    <If when={rule() !== null}>
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1, paddingHorizontal: 22, gap: 18, flexDirection: "row" }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingBottom: 20, gap: 10 }}>
              <Head>{say("当", "When")}</Head>
              <Sheet style={{ padding: 14 }}><Each of={[w().kind]}>{() => untracked(() => <Fresh make={which} />)}</Each></Sheet>
              <Pick label={say("触发条件", "Trigger")} value={w().kind} options={offered().whens.map((k) => ({ ...k, symbol: WHEN_SYMBOLS[k.value] }))} onChange={(kind) => kind !== w().kind && set({ when: kind === "event" ? { kind, moment: "before", minutes: 5 } : { kind } })} />
            </View>
          </Scroll>
          <Scroll style={{ flex: 1.3 }}>
            <View style={{ paddingBottom: 20 }}>
            <View style={{ marginBottom: 18, gap: 10 }}>
              <View style={{ gap: 3 }}>
                <View style={{ minHeight: 26, gap: 10, flexDirection: "row", alignItems: "center" }}>
                  <View style={{ flex: 1 }}><Head>{say("仅在满足以下条件时执行", "Only if")}</Head></View>
                  <Choices label={say("添加条件", "Add condition")} value={"" as Kind | ""} options={[{ value: "", title: say("添加条件", "Add condition") }, ...KINDS]} onChange={(kind) => kind && addOnly(kind)} />
                </View>
                <Small>{only().length > 1 ? say("需要全部满足。未执行时，可在“运行记录”中查看原因", "All of these must be met. If it’s skipped, History shows why") : say("不添加则每次都执行。未执行时，可在“运行记录”中查看原因", "Without conditions it always runs. If it’s skipped, History shows why")}</Small>
              </View>
              <Each of={only().map((_, n) => n)}>
                {(n) => (
                  <If when={only()[n()]}>
                    <Sheet style={{ padding: 14, gap: 10 }}>
                      <View style={{ gap: 8, flexDirection: "row", alignItems: "center" }}>
                        <Symbol name={KINDS.find((k) => k.value === only()[n()]?.kind)?.symbol ?? "circle"} size={13} color={accent()} />
                        <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{KINDS.find((k) => k.value === only()[n()]?.kind)?.title ?? ""}</Text>
                        <Act bare symbol="xmark" title={say(`移除第 ${n() + 1} 个条件`, `Remove condition ${n() + 1}`)} onPress={() => set({ only: only().filter((_, i) => i !== n()) })} />
                      </View>
                      <Fresh make={() => condition(only()[n()] ?? { kind: "power" }, n())} />
                    </Sheet>
                  </If>
                )}
              </Each>
            </View>
              <View style={{ marginBottom: 10 }}><Head>{say("就", "Do")}</Head></View>
              <Each of={one().then.map((_, n) => n)}>
                {(n) => (
                  <View style={{ gap: 12, flexDirection: "row" }}>
                    {/* 一步接一步的线 */}
                    <View style={{ width: 26, alignItems: "center" }}>
                      <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}><Text style={{ fontSize: 12, fontWeight: 700, color: inkOn(accent()) }}>{String(n() + 1)}</Text></View>
                      <View style={{ flex: 1, width: 2, backgroundColor: fade(accent(), 0.35) }} />
                    </View>
                    <Sheet style={{ flex: 1, marginBottom: 12, paddingVertical: 10, paddingHorizontal: 12, gap: 9 }}>
                      <View style={{ gap: 4, flexDirection: "row", alignItems: "center" }}>
                        <Symbol name={THEN_SYMBOLS[one().then[n()]?.kind ?? "open"]} size={13} color={accent()} />
                        <View style={{ flex: 1, paddingLeft: 4 }}><Choices label={say(`第 ${n() + 1} 步`, `Step ${n() + 1}`)} value={one().then[n()]?.kind ?? "open"} options={possible()} onChange={(kind) => set({ then: one().then.map((step, i) => (i === n() ? { kind: kind as ThenKind } : step)) })} /></View>
                        <If when={n() > 0}><Act bare symbol="arrow.up" title={say("上移", "Move up")} onPress={() => swap(n())} /></If>
                        <Act bare symbol="xmark" title={say("移除", "Remove")} onPress={() => set({ then: one().then.filter((_, i) => i !== n()) })} />
                      </View>
                      <If when={one().then[n()]}><Fresh make={() => what(one().then[n()] ?? { kind: "sort" }, n())} /></If>
                    </Sheet>
                  </View>
                )}
              </Each>
              <View style={{ flexDirection: "row" }}><Act symbol="plus" title={say("添加步骤", "Add step")} onPress={() => set({ then: [...one().then, start()] })} /></View>
            </View>
          </Scroll>
        </View>
        <If when={shown()}>
          {(result) => (
            <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 22, marginBottom: 12, padding: 14, gap: 4, borderRadius: 12, backgroundColor: fade(accent(), 0.12) }}>
              <Text style={{ fontSize: 12, fontWeight: 600, color: page().text }}>{result().ok ? say("将执行以下操作，目前未做任何更改", "This is what would happen. Nothing has changed yet") : say("目前无法运行", "This can’t run yet")}</Text>
              <Each of={result().lines}>{(line) => <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: 2, color: page().text }}>{line()}</Text>}</Each>
            </View>
          )}
        </If>
        <View style={{ height: 56, paddingHorizontal: 22, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
          <Act symbol="play" title={say("试运行", "Dry run")} onPress={test} />
          <If when={byId(one().id)}>{(old) => <Act symbol="trash" title={say("删除", "Delete")} onPress={() => perform(async () => { if (await remove(old())) close(); })} />}</If>
          <View style={{ flex: 1 }} />
          <Act title={say("取消", "Cancel")} onPress={close} />
          <Act strong title={say("保存", "Save")} onPress={save} />
        </View>
      </View>
    </If>
  );
}
export const ruleName = () => rule()?.name ?? "";
export const nameRule = (name: string) => rule() && rule.set({ ...rule()!, name });
export const ruleHint = () => (rule() ? sayWhen(rule()!.when, app) : "");
export const isNewRule = () => !byId(rule()?.id);
