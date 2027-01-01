// 挑一条别的工具的命令，按键时替用户运行。鼠标和键盘共用。
// 按下去的时候多半没开着窗口，所以用不了一定要说清楚是哪个键、哪条命令。
import { accent, Act, AtlasError, fade, inkOn, look, openInAtlas, type OtherCommand, page, perform, say, SettingRow, Symbol, toast, tools } from "atlas-sdk";
import { computed, effect, keymap, List, type ListRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { windowState } from "nsh/desktop";

/** 用户挑好的一条。名字也记着：工具卸了以后，还说得出是哪一条。 */
export interface Chosen { command: string; title: string; tool: string }
export type Why = "empty" | "gone" | "broken" | "denied" | "failed";

/** 按了没做成时说的话。`key` 是哪个键，例如“中键”。 */
export function excuse(key: string, one: Chosen | null | undefined, why: Why): string {
  if (!one) return say(`${key}尚未设置命令，请在 Atlas 里选择`, `${key} has no command yet. Choose one in Atlas.`);
  const [what, whose] = [say(`${key}未能运行“${one.title}”`, `${key} couldn’t run “${one.title}”`), one.tool];
  switch (why) {
    case "gone": return say(`${what}：“${whose}”未安装或已关闭，也可能不再提供这条命令`, `${what}. ${whose} isn’t installed, is turned off, or no longer has this command.`);
    case "broken": return say(`${what}：“${whose}”已停止运行，请在 Atlas 的“工具”页重新启动`, `${what}. ${whose} has stopped. Restart it on the Tools page in Atlas.`);
    case "denied": return say(`${what}：尚未允许运行其他工具的命令，请在 Atlas 的“工具”页允许`, `${what}. Running other tools’ commands isn’t allowed yet. Allow it on the Tools page in Atlas.`);
    default: return say(`${what}，请再按一次`, `${what}. Try again.`);
  }
}
const denied = (error: unknown) => error instanceof AtlasError && error.code === "denied";
/** 按下去了，运行它。 */
export async function fire(key: string, one: Chosen | null | undefined): Promise<void> {
  if (!one) return toast(excuse(key, one, "empty"), true);
  try {
    if (await tools.run(one.command)) return;
    // 列得出来却没运行，是那个工具自己停住了
    const there = (await tools.list()).some((c) => c.id === one.command);
    toast(excuse(key, one, there ? "broken" : "gone"), true);
  } catch (error) {
    console.warn(String(error));
    toast(excuse(key, one, denied(error) ? "denied" : "failed"), true);
  }
}

/** 每个词都要出现在命令或工具的名字里，命令名开头对上的排前面。 */
export function search(all: OtherCommand[], text: string): OtherCommand[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  const score = (c: OtherCommand) => {
    const title = c.title.toLowerCase();
    if (!words.every((w) => `${title} ${c.tool.toLowerCase()}`.includes(w))) return 0;
    return title.startsWith(words[0]!) ? 3 : words.every((w) => title.includes(w)) ? 2 : 1;
  };
  return all.map((c) => ({ c, s: score(c) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => x.c);
}

const all = signal<OtherCommand[] | null>(null);
const refused = signal(false);
const load = () => tools.list().then((found) => { all.set(found); refused.set(false); }, (error: unknown) => { console.warn(String(error)); refused.set(denied(error)); });
/** `need` 是真的时候才去问有哪些命令：没用到的人不会被问权限。装了、关了工具再回到窗口，马上看得到。 */
export const follow = (need: () => boolean) => effect(() => { if (need() && windowState()?.focused !== false) untracked(() => void load()); });
/** 选好的这条现在用不了。还没读到时不下结论。 */
export const missing = (one: Chosen | null | undefined) => Boolean(one && all() && !all()!.some((c) => c.id === one.command));
/** 工具改了名字、换了语言，跟着新的写。 */
const titleOf = (one: Chosen) => all()?.find((c) => c.id === one.command)?.title ?? one.title;

/** 设置里的一行：这个键运行哪条，点一下换。 */
export function RunRow(props: { title: string; one: Chosen | null | undefined; choose: () => void }) {
  const note = () => (!props.one ? say("尚未选择命令，按下时只会提醒你选择", "No command chosen yet. Pressing it only reminds you to choose one.")
    : refused() ? say("尚未允许运行其他工具的命令，按下不会生效", "Running other tools’ commands isn’t allowed yet, so it has no effect")
    : missing(props.one) ? say(`暂不可用，“${props.one.tool}”未安装或已关闭`, `Not available. ${props.one.tool} isn’t installed or is turned off.`) : props.one.tool);
  return (
    <SettingRow title={props.title} note={note()}>
      <If when={refused() || missing(props.one)}><Symbol name="exclamationmark.triangle.fill" size={13} color={accent()} /></If>
      <If when={refused()}><Act title={say("允许…", "Allow…")} onPress={openInAtlas} /></If>
      <View style={{ maxWidth: 210 }}><Act title={props.one ? titleOf(props.one) : say("选择命令…", "Choose command…")} onPress={props.choose} /></View>
    </SettingRow>
  );
}

type Row = { key: string; head: string } | { key: string; one: OtherCommand; n: number };
/** 盖在窗口上的一张单子，打字就找。`now` 是现在选着的。 */
export function Picker(props: { title: string; now?: string; pick: (one: Chosen) => Promise<unknown>; close: () => void }) {
  const text = signal("");
  /** 键盘走到第几条。没打字时不预选。 */
  const at = signal(-1);
  let list: ListRef | undefined;
  const found = computed(() => search(all() ?? [], text()));
  const rows = computed<Row[]>(() => found().flatMap((one, n): Row[] => [
    ...(!text().trim() && found()[n - 1]?.tool !== one.tool ? [{ key: `# ${one.id}`, head: one.tool }] : []),
    { key: one.id, one, n },
  ]));
  const pick = (one: OtherCommand | undefined) => one && void perform(async () => { await props.pick({ command: one.id, title: one.title, tool: one.tool }); props.close(); });
  const step = (by: number) => {
    if (!found().length) return;
    at.set(Math.max(0, Math.min(found().length - 1, at() + by)));
    list?.scrollToIndex({ index: rows().findIndex((r) => "one" in r && r.n === at()), viewPosition: 0.5, animated: false });
  };
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("escape", props.close, here);
  keymap.bind("down", () => step(1), { ...here, repeat: true });
  keymap.bind("up", () => step(-1), { ...here, repeat: true });
  return (
    <View class={look().font} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, padding: 24, alignItems: "center", justifyContent: "center" }}>
      <View role="button" accessibilityLabel={say("取消", "Cancel")} onPress={props.close} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0, 0, 0, 0.28)" }} />
      <View role="dialog" accessibilityLabel={props.title} style={{ width: 460, height: 470, maxHeight: "100%", borderRadius: 18, overflow: "hidden", backgroundColor: page().water, boxShadow: "0 18px 50px rgba(0, 0, 0, 0.3)" }}>
        <View style={{ paddingTop: 16, paddingHorizontal: 20, paddingBottom: 10, gap: 6, borderBottomWidth: 1, borderColor: fade(page().text, 0.1) }}>
          <Text role="header" style={{ fontSize: 12, numberOfLines: 1, color: page().sub }}>{props.title}</Text>
          <Input testID="command" autoFocus autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("查找命令", "Find a command")} placeholder={say("查找命令或工具", "Find a command or tool")} value={text()} onChange={({ value }) => { text.set(value); at.set(value.trim() ? 0 : -1); list?.scrollToOffset({ offset: 0, animated: false }); }} onSubmit={() => pick(found()[at()])} style={{ height: 30, fontSize: 17, fontWeight: 600, color: page().text, placeholderColor: page().sub, outlineWidth: 0 }} />
        </View>
        <If when={rows().length} else={<Empty text={text()} />}>
          <List ref={(node) => (list = node)} each={rows()} keyExtractor={(row) => row.key} estimatedItemSize={36} contentStyle={{ paddingTop: text().trim() ? 8 : 0, paddingBottom: 8 }} style={{ flex: 1 }}>
            {(row) => {
              const one = () => { const r = row(); return "one" in r ? r : undefined; };
              const lit = () => one()?.n === at();
              const ink = () => (lit() ? inkOn(accent()) : page().text);
              return (
                <If when={one()} else={<Text style={{ paddingTop: 14, paddingBottom: 5, paddingHorizontal: 20, fontSize: 12, lineHeight: 16, fontWeight: 600, color: page().sub }}>{(row() as { head?: string }).head ?? ""}</Text>}>
                  <View role="button" accessibilityLabel={`${one()?.one.title ?? ""}${say("，", ", ")}${one()?.one.tool ?? ""}`} onPress={() => pick(one()?.one)} hoverStyle={lit() ? undefined : { backgroundColor: page().selected }} style={{ height: 34, marginHorizontal: 8, paddingHorizontal: 12, gap: 12, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: lit() ? accent() : "transparent" }}>
                    <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: ink() }}>{one()?.one.title ?? ""}</Text>
                    <If when={text().trim()}><Text style={{ maxWidth: 150, fontSize: 12, numberOfLines: 1, color: lit() ? ink() : page().sub }}>{one()?.one.tool ?? ""}</Text></If>
                    <If when={one()?.one.id === props.now}><Symbol name="checkmark" size={11} color={ink()} /></If>
                  </View>
                </If>
              );
            }}
          </List>
        </If>
        <Text style={{ paddingVertical: 11, paddingHorizontal: 20, fontSize: 12, lineHeight: 17, color: page().sub, borderTopWidth: 1, borderColor: fade(page().text, 0.1) }}>{say("需要在搜索面板里继续操作的命令无法用按键运行，因此未列出", "Commands that continue in the search panel can’t run from a button or key, so they aren’t listed")}</Text>
      </View>
    </View>
  );
}
function Empty(props: { text: string }) {
  const words = () => (refused() ? say("尚未允许运行其他工具的命令。允许后，可选的命令会显示在这里。", "Running other tools’ commands isn’t allowed yet. Once it is, the commands you can choose appear here.")
    : !all() ? say("Atlas 会先询问你一次，允许后命令会显示在这里", "Atlas asks you once. After you allow it, commands appear here.")
    : props.text.trim() ? say("没有找到命令，请换个词再试", "No commands found. Try another word.") : say("其他工具都没有可以这样运行的命令，请到应用市场安装", "No other tool has a command that can run this way. Install one from the market."));
  return (
    <View style={{ flex: 1, padding: 32, gap: 14, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ maxWidth: 320, fontSize: 13, lineHeight: 20, textAlign: "center", color: page().sub }}>{words()}</Text>
      <If when={refused()}><Act strong title={say("允许…", "Allow…")} onPress={openInAtlas} /></If>
    </View>
  );
}
