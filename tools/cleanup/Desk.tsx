// 空间清理的大窗口，两页：能清的缓存，和“系统数据里有什么”。
import { accent, Act, Desk, DeskBar, fade, Nothing, page, perform, say, Segments, Symbol } from "atlas-sdk";
import { cleanup, keymap, Scroll, signal, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";
import { type Found, inside, windows } from "./data";
import { Grown } from "./Grown";
import { Inside } from "./Inside";
import { allRules, busy, can, chosen, clean, cleanedPart, type Cleaned, isPicked, looker, only, openTrash, pick, ready, reveal, type Rule, setOnly, stopClean, stopScan, total, trouble } from "./store";

const here = { when: "always", scope: "window" } as const;
const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;

type Page = "clean" | "data" | "grown";
export function Room(props: { at?: string }) {
  const at = signal<Page>(props.at === "data" || props.at === "grown" ? props.at : "clean");
  const only = signal<Found | undefined>(undefined);
  // 换页接着量，关了窗口才停
  cleanup(() => { setOnly(null); stopScan(); });
  const go = (to: Page) => { only.set(undefined); at.set(to); };
  keymap.bind("mod+1", () => go("clean"), here);
  keymap.bind("mod+2", () => go("data"), here);
  keymap.bind("mod+3", () => go("grown"), here);
  return (
    <Desk>
      <DeskBar clear title={say("空间清理", "Free up space")}>
        <Segments label={say("页面", "Page")} value={at()} options={[{ value: "clean" as Page, title: say("可清理的缓存", "Caches to clear") }, { value: "data" as Page, title: inside() }, { value: "grown" as Page, title: say("增长情况", "What grew") }]} onChange={go} />
      </DeskBar>
      <If when={at() === "clean"}><Clean toData={() => go("data")} /></If>
      <If when={at() === "data"}><Inside only={only()} toClean={(id) => { setOnly(id); go("clean"); }} /></If>
      <If when={at() === "grown"}><Grown open={(item) => { only.set(item); at.set("data"); }} /></If>
    </Desk>
  );
}

/** 每一类写明删了会怎样。只有最上面那个按钮会动手。 */
function Clean(props: { toData: () => void }) {
  const result = signal<Cleaned | null>(null);
  looker.enter();
  cleanup(looker.leave);
  looker.start();
  const able = () => allRules().filter((r) => !r.look);
  const watched = () => allRules().filter((r) => r.look);
  const biggest = () => Math.max(1, ...allRules().map((r) => r.size));
  const go = async () => {
    if (busy() || !ready() || !chosen().length) return;
    const { action } = await AlertDialog.show({
      title: say(`将 ${sizeText(total())} 移到废纸篓？`, `Move ${sizeText(total())} to the Trash?`), description: say(`共 ${chosen().length} 类缓存。清空废纸篓后才会释放空间，在此之前都可以恢复。`, `${chosen().length} ${chosen().length === 1 ? "group" : "groups"} of caches. Space is freed once you empty the Trash. Until then you can get everything back.`), closeOnEscape: true,
      actions: [{ id: "no", label: say("取消", "Cancel"), role: "cancel" }, { id: "yes", label: say("移到废纸篓", "Move to Trash") }],
    });
    if (action !== "yes") return;
    result.set(null);
    result.set(await clean());
  };
  keymap.bind("mod+r", () => { if (!busy()) looker.start(); }, here);
  keymap.bind("mod+enter", () => void perform(go), here);
  const carried = () => allRules().find((r) => r.id === only());
  const title = () => (busy() ? say(`正在移到废纸篓，${Math.floor(100 * cleanedPart())}%`, `Moving to the Trash, ${Math.floor(100 * cleanedPart())}%`) : !ready() ? say("正在计算…", "Measuring…") : chosen().length ? say(`可释放 ${sizeText(total())}`, `Free up ${sizeText(total())}`) : say("未选择任何项目", "Nothing is selected"));
  const note = () => (carried() ? say(`仅选择了“${carried()!.name}”`, `Only “${carried()!.name}” is selected`) : ready() ? say("这些缓存都会自动重建，不影响登录状态、密码和你的文件", "These caches rebuild themselves. Sign-ins, passwords and your files aren’t affected") : say("计算完成的项目会陆续显示", "Items appear as they’re measured"));
  return (
    <If when={!trouble()} else={<Nothing symbol="exclamationmark.triangle" title={say("无法计算大小", "Couldn’t measure")} note={trouble()}><Act title={say("重试", "Try again")} onPress={looker.start} /></Nothing>}>
      <If when={!ready() || able().length} else={
        <Nothing symbol="checkmark.seal" title={say("没有可清理的缓存", "No caches to clear")} note={windows() ? say("如果空间仍然不足，可以查看空间占用情况", "Still short on space? See what’s using it") : say("如果空间仍然不足，可以查看“系统数据”的内容", "Still short on space? See what’s in System Data")}><Act strong title={inside()} onPress={props.toData} /></Nothing>
      }>
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 26, paddingTop: 4, paddingBottom: 16, gap: 12, flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text role="header" accessibilityLiveRegion="polite" style={{ fontSize: 22, lineHeight: 28, fontWeight: 700, numberOfLines: 1, color: page().text }}>{title()}</Text>
              <Text style={{ ...small(), numberOfLines: 1 }}>{note()}</Text>
            </View>
            <If when={carried()}><Act title={say("选择所有可安全清理的项目", "Select everything safe to clear")} onPress={() => setOnly(null)} /></If>
            <If when={busy()} else={<Act strong symbol="trash" title={say("移到废纸篓", "Move to Trash")} disabled={!ready() || !chosen().length} onPress={() => perform(go)} />}><Act symbol="stop.fill" title={say("停止", "Stop")} onPress={stopClean} /></If>
          </View>
          <If when={result()}>
            {(done) => (
              <View role="alert" style={{ marginHorizontal: 14, marginBottom: 14, paddingVertical: 11, paddingLeft: 14, paddingRight: 10, gap: 12, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), 0.12) }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{done().done ? say(`${sizeText(done().freed)} 已移到废纸篓，清空后释放空间`, `${sizeText(done().freed)} is in the Trash. Empty it to free the space`) : say("未移动任何项目", "Nothing was moved")}</Text>
                  <Each of={done().skipped}>{(line) => <Text style={small()}>{line()}</Text>}</Each>
                </View>
                <If when={done().done}><Act title={say("打开废纸篓", "Open Trash")} onPress={() => perform(openTrash)} /></If>
                <Act bare symbol="xmark" title={say("知道了", "Dismiss")} onPress={() => result.set(null)} />
              </View>
            )}
          </If>
          <Scroll style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }}>
            <View style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 24 }}>
              <Each of={able()} key={(r) => r.id}>{(rule) => <Line rule={rule()} biggest={biggest()} />}</Each>
              <If when={watched().length}>
                <View style={{ height: 40, marginTop: 10, paddingHorizontal: 12, gap: 10, flexDirection: "row", alignItems: "center" }}>
                  <Text role="header" style={{ fontSize: 14, fontWeight: 700, color: page().text }}>{say("占用较大，但不在这里清理", "Large, but not cleared here")}</Text>
                  <View style={{ flex: 1 }} />
                  <Act title={windows() ? say("查看全部", "See everything") : say("查看全部系统数据", "See all of System Data")} onPress={props.toData} />
                </View>
                <Each of={watched()} key={(r) => r.id}>{(rule) => <Line rule={rule()} biggest={biggest()} />}</Each>
              </If>
            </View>
          </Scroll>
        </View>
      </If>
    </If>
  );
}

function Line(props: { rule: Rule; biggest: number }) {
  const rule = () => props.rule;
  const on = () => isPicked(rule());
  const able = () => can(rule()) && !busy();
  return (
    <View onPress={able() ? () => pick(rule().id, !on()) : undefined} hoverStyle={able() ? { backgroundColor: fade(page().text, 0.05) } : undefined} style={{ minHeight: 50, paddingHorizontal: 12, gap: 12, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 18, alignItems: "center" }}>
        <If when={!rule().look} else={<Symbol name="eye" size={13} />}><Check disabled={!able()} on={on()} label={rule().name} onChange={(to) => pick(rule().id, to)} /></If>
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 500, numberOfLines: 1, color: page().text }}>{rule().name}</Text>
        <Text style={{ ...small(), numberOfLines: 2 }}>{rule().busy ? say(`${rule().busy} 正在运行，请先退出`, `${rule().busy} is open. Quit it first`) : rule().what}</Text>
      </View>
      <View style={{ width: 72, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(rule().size ? 3 : 0, (100 * rule().size) / props.biggest)}%`, borderRadius: 3, backgroundColor: on() ? accent() : fade(page().text, 0.3) }} /></View>
      <Text style={{ width: 70, fontSize: 12, textAlign: "right", fontVariant: ["tabular-nums"], color: page().text }}>{rule().missed && !rule().size ? say("无法读取", "Unavailable") : sizeText(rule().size)}</Text>
      <Act bare symbol="folder" title={say(`在访达中显示 ${rule().name}`, `Show ${rule().name} in Finder`)} onPress={() => perform(() => reveal(rule().id))} />
    </View>
  );
}
