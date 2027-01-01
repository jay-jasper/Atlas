// 稿纸上的零件：横线、段落的底色、语言名下面的小窗、页边的批注。
import { accent, Act, AiTrouble, Button, colors, fade, openWindow, page, say, Symbol } from "atlas-sdk";
import { signal, Text, View, Scroll } from "nsh";
import { Input, Popover } from "nsh/base";
import { type Answer, type More, narrow, offered, usual } from "./engine";
import { type Language, search, sorted } from "./tongues";

/** 稿纸一行多高，字、横线都按它来。 */
export const LINE = 32;
export const EDGE = 30;
const SIZE = 17;

/** 横线。用一条条细线，重复的渐变在有的行会画丢。只画看得见的和上下各一页，几万字也不卡。 */
export function Lines(props: { top: number; height: number; y: number; view: number }) {
  const all = () => Math.max(0, Math.floor((props.height - props.top) / LINE));
  const shown = () => {
    const near = Math.ceil(props.view / LINE);
    // 一页一页地换，不是滚一下换一次
    const first = Math.max(0, (Math.floor(props.y / LINE / Math.max(1, near)) - 1) * near);
    return Array.from({ length: Math.max(0, Math.min(all(), first + near * 4) - first) }, (_, i) => first + i);
  };
  return (
    <View style={{ pointerEvents: "none", position: "absolute", left: EDGE, right: EDGE, top: props.top }}>
      <Each of={shown()} key={(i) => i}>{(i) => <View style={{ position: "absolute", left: 0, right: 0, top: (i() + 1) * LINE - 1, height: 1, backgroundColor: fade(accent(), 0.22) }} />}</Each>
    </View>
  );
}

export interface Part {
  text: string;
  gap: number;
}
/** 量每一段在哪，给停着的那段垫个底色。字是透明的，和盖在上面的一样宽、一样大，所以位置对得上。 */
export function Marks(props: { parts: Part[]; top: number; on: (n: number) => boolean; tops: (tops: number[]) => void }) {
  const at: number[] = [];
  let telling = false;
  const put = (n: number, y: number) => {
    at[n] = y + props.top;
    if (telling) return;
    telling = true;
    setTimeout(() => {
      telling = false;
      props.tops(at.slice(0, props.parts.length));
    }, 0);
  };
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ pointerEvents: "none", position: "absolute", left: EDGE, right: EDGE, top: props.top }}>
      <Each of={props.parts} key="index">
        {(part, n) => (
          <View onLayout={({ bounds }) => put(n(), bounds.origin.y)} style={{ marginBottom: part().gap * LINE }}>
            <View style={{ position: "absolute", left: -10, right: -10, top: 0, bottom: 0, borderRadius: 8, backgroundColor: props.on(n()) ? fade(accent(), 0.13) : "transparent" }} />
            <Text style={{ fontSize: SIZE, lineHeight: LINE, color: "transparent", userSelect: "none" }}>{part().text}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}
export const ink = { fontSize: SIZE, lineHeight: LINE } as const;

/** 圆头的语言名，小窗和设置里用。 */
export function Pill(props: { label: string; title: string; open: boolean; press?: () => void }) {
  return (
    <View
      role="button" accessibilityLabel={`${props.label}，${props.title}`} accessibilityState={{ expanded: props.open }} onPress={props.press}
      style={{ maxWidth: 210, height: 28, paddingLeft: 12, paddingRight: 9, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}
    >
      <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: 500, numberOfLines: 1, color: page().text }}>{props.title}</Text>
      <Symbol name="chevron.up.chevron.down" size={9} color={page().sub} />
    </View>
  );
}
/** 语言名，点开从名字下面弹出一张表，译文还看得见。 */
export function Tongue(props: { label: string; title: string; note?: string; value: string; /** 不写就没有“自动”。 */ auto?: string; /** 不能选的那种。 */ without?: string; /** 选的是原文的语言。 */ from?: boolean; pill?: boolean; open: boolean; toggle: (open: boolean) => void; choose: (language: string) => void }) {
  /** 名字下面还有多高，窗口矮时表自己滚。 */
  const room = signal(600);
  return (
    <Popover
      open={props.open}
      onOpenChange={(event) => props.toggle(event.open)}
      placement="bottom"
      align={props.pill ? "end" : "start"}
      onPosition={({ available }) => room.set(available.height)}
      offset={6}
      margin={12}
      popupStyle={{ width: 340, borderRadius: 16, overflow: "hidden", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}, 0 16px 44px rgba(0, 0, 0, 0.28)` }}
      trigger={props.pill ? <Pill label={props.label} title={props.title} open={props.open} /> :
        <View
          role="button"
          accessibilityLabel={`${props.label}，${props.title}`}
          accessibilityState={{ expanded: props.open }}
          hoverStyle={{ backgroundColor: page().selected }}
          style={{ flexShrink: 1, height: 28, paddingHorizontal: 10, gap: 6, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: props.open ? page().selected : "transparent" }}
        >
          <Text style={{ flexShrink: 1, fontSize: 15, fontWeight: 600, numberOfLines: 1, color: page().text }}>{props.title}</Text>
          <If when={props.note}>{(note) => <Text style={{ flexShrink: 0, fontSize: 12, color: page().sub }}>{note()}</Text>}</If>
          <Symbol name="chevron.down" size={10} />
        </View>
      }
    >
      <Languages from={props.from} label={props.label} auto={props.auto} without={props.without} value={props.value} most={room() - 12} choose={(language) => { props.toggle(false); props.choose(language); }} />
    </Popover>
  );
}
const FIND = 44;
/** 二十种语言一眼看全，常用的在最上面，也能打字找。`panel` 是画在小窗里，颜色跟着小窗。 */
export function Languages(props: { label: string; from?: boolean; auto?: string; without?: string; value: string; /** 最多多高。 */ most?: number; panel?: boolean; choose: (language: string) => void }) {
  const query = signal("");
  const ink = () => (props.panel ? colors() : page());
  const some = (all: Language[]) => all.filter((one) => one.value !== props.without && offered(one.value, props.from));
  const often = () => some(usual());
  const rest = () => some(sorted(usual())).slice(often().length);
  const found = () => search(some(sorted(usual())), query());
  const Row = (row: { language: Language; whole?: boolean }) => {
    const on = () => props.value === row.language.value;
    return (
      <View
        role="radio"
        accessibilityLabel={row.language.title}
        accessibilityState={{ checked: on() }}
        onPress={() => props.choose(row.language.value)}
        hoverStyle={{ backgroundColor: ink().selected }}
        style={{ width: row.whole ? "100%" : "50%", height: 32, paddingHorizontal: 10, borderRadius: 9, flexDirection: "row", alignItems: "center" }}
      >
        <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, textAlign: "left", color: ink().text }}>{row.language.title}</Text>
        <If when={on()}><Symbol name="checkmark" size={11} color={accent()} /></If>
      </View>
    );
  };
  const Group = (group: { of: Language[] }) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}><Each of={group.of} key={(one) => one.value}>{(one) => <Row language={one()} />}</Each></View>
  );
  const line = () => <View style={{ height: 1, marginHorizontal: 10, marginVertical: 6, backgroundColor: ink().selected }} />;
  return (
    <View style={{ flexShrink: 1 }}>
      <View style={{ height: FIND, paddingHorizontal: 18, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <Symbol name="magnifyingglass" size={12} color={ink().sub} />
        <Input
          testID="find-language" autoFocus autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("搜索语言", "Search languages")} placeholder={say("搜索语言，支持拼音", "Search languages")}
          value={query()} onChange={({ value }) => query.set(value)} onSubmit={() => { const [one] = found(); if (query().trim() && one) props.choose(one.value); }}
          style={{ flex: 1, height: 28, fontSize: 13, color: ink().text, placeholderColor: ink().sub, outlineWidth: 0 }}
        />
      </View>
      <View style={{ height: 1, backgroundColor: ink().selected }} />
      <Scroll style={{ flexShrink: 1, maxHeight: props.most === undefined ? undefined : Math.max(120, props.most - FIND - 1) }}>
        <View role="radiogroup" accessibilityLabel={props.label} style={{ padding: 8 }}>
          <If when={!query().trim()} else={
            <If when={found().length} else={<Text style={{ padding: 10, fontSize: 13, color: ink().sub }}>{say("没有找到语言", "No languages found")}</Text>}><Group of={found()} /></If>
          }>
            <If when={props.auto}>{(auto) => <Row whole language={{ value: "", title: auto() }} />}</If>
            <Text style={{ paddingHorizontal: 10, paddingTop: 6, paddingBottom: 2, fontSize: 12, color: ink().sub }}>{say("常用", "Frequently used")}</Text>
            <Group of={often()} />
            <If when={rest().length}>{line()}<Group of={rest()} /></If>
            <If when={narrow()}>
              {line()}
              <View style={{ paddingHorizontal: 10, paddingVertical: 4, gap: 8, alignItems: "flex-start" }}>
                <Text style={{ fontSize: 12, lineHeight: 17, color: ink().sub }}>{say("离线翻译目前只支持中文和英文互译。翻译其他语言，请开启 DeepL 或 AI。", "Offline translation only supports Chinese and English for now. For other languages, turn on DeepL or AI.")}</Text>
                <If when={props.panel} else={<Act title={say("更换引擎", "Change engine")} onPress={() => openWindow("prefs")} />}><Button title={say("更换引擎", "Change engine")} onPress={() => openWindow("prefs")} /></If>
              </View>
            </If>
          </If>
        </View>
      </Scroll>
    </View>
  );
}

export interface Ways {
  again: (more?: Pick<More, "link" | "download">) => void;
  /** 去填密钥、换引擎。 */
  setup: () => void;
  /** 打开原文或译文的语言表。小窗里没有。 */
  pick?: (which: "from" | "to") => void;
}
/** 出错时最该点的那个。小窗里语言就在上面，不用再给按钮。 */
export function remedy(why: string, ways: Ways): { title: string; run: () => void } | undefined {
  if (why === "download") return { title: say("下载", "Download"), run: () => ways.again({ download: true }) };
  if (why === "key") return { title: say("输入密钥", "Add key"), run: ways.setup };
  if (["quota", "never", "old"].includes(why)) return { title: say("更换引擎", "Change engine"), run: ways.setup };
  const { pick } = ways;
  if (why === "unknown") return pick && { title: say("选择原文语言", "Choose original language"), run: () => pick("from") };
  if (why === "same") return pick && { title: say("更换语言", "Change language"), run: () => pick("to") };
  return { title: say("重试", "Try again"), run: () => ways.again() };
}
/** 写在页边的批注：没翻成、没翻完。和译文分得开，不会当成翻出来的。底色盖住横线，字不会像被划掉。`panel` 是画在小窗里。 */
export function Margin(props: { answer: Answer; ways: Ways; panel?: boolean }) {
  const trouble = () => props.answer.trouble;
  const stopped = () => props.answer.state === "stopped";
  const way = () => (stopped() ? { title: say("继续翻译", "Continue"), run: () => props.ways.again() } : remedy(trouble()?.why ?? "", props.ways));
  const ink = () => (props.panel ? colors() : page());
  return (
    <View role="alert" testID="note" style={{ marginTop: props.panel ? 0 : LINE / 2, paddingLeft: props.panel ? 12 : 14, paddingVertical: props.panel ? 0 : 4, gap: props.panel ? 8 : 9, alignItems: "flex-start", backgroundColor: props.panel ? "transparent" : page().water }}>
      <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, borderRadius: 2, backgroundColor: accent() }} />
      <If when={trouble()?.ai} else={
        <>
          <Text style={{ fontSize: 13, lineHeight: 19, color: ink().text }}>{stopped() ? say("已停止，翻译未完成", "Stopped before finishing") : trouble()?.message}</Text>
          <If when={way()}>{(one) => (props.panel ? <Button title={one().title} onPress={() => one().run()} /> : <Act title={one().title} onPress={() => one().run()} />)}</If>
        </>
      }>
        {(error) => <AiTrouble panel={props.panel} error={error()} again={(link) => props.ways.again({ link })} />}
      </If>
      <If when={!stopped() && props.answer.kept}><Text style={{ fontSize: 12, lineHeight: 17, color: ink().sub }}>{say("已完成的部分会保留，重试时仅翻译剩余部分", "Finished parts are kept. Trying again translates only the rest")}</Text></If>
    </View>
  );
}
