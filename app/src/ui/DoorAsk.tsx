// AI 要用一项要问的能力，或者第一次来连，在这个小窗里等用户点头。写的都是真的内容，不是 AI 的说法。
import { Door } from "atlas-native";
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { abilityAt, abilityOf, answerDoor, CHAINS, type Choice, type DoorAsk, doorAsks, offered, ownerName, shownInput } from "../abilities";
import { chains, nativeAbility } from "../chains";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { toolOf } from "../tools";
import { Act, Acts, BARE, Dialog } from "./Dialog";
import { Symbol } from "./parts";
import { Asking } from "./Permissions";
import { opensAt } from "./place";

const WIDE = 460;
/** 刚弹出来时，手上正点着别处的那一下不算。 */
const BLINK_MS = 600;
/** 超过这么多字先收着。 */
const LONG = 240;
let opened: WindowRef | undefined;

/** 有要问的就开窗，问完就关；“连着做”改了就把能交给 AI 的那几条告诉原生那边。 */
export function startDoorAsk(): void {
  effect(() => {
    if (!doorAsks().length) return void opened?.close();
    untracked(() => {
      if (opened?.state()) return;
      opened = Window.open(() => <DoorAskWindow />, {
        id: "door", kind: "panel", title: t("door.window"), ...BARE, defaultSize: { width: WIDE, height: 220 }, sizeToContent: "height",
        defaultPosition: opensAt({ width: WIDE, height: 220 }),
      });
      // 直接关掉，等于都不允许
      opened.on("close", () => { opened = undefined; doorAsks().forEach((one) => answerDoor(one, "no")); });
    });
  });
  let told = "[]";
  let telling: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    chains();
    const all = offered().map(nativeAbility);
    const now = JSON.stringify(all);
    if (now === told) return;
    told = now;
    // 说明是一个字一个字打的，停下来再存
    clearTimeout(telling);
    telling = setTimeout(() => void Door.setChains(all as never).catch((error: unknown) => console.warn(String(error))), 800);
  });
}

export function DoorAskWindow() {
  return <Dialog width={WIDE} tint={toolOf(doorAsks()[0]?.tool ?? "")}><Each of={doorAsks().slice(0, 1)} key={(one) => `${one.ask} ${one.who}`}>{(one) => <One ask={one()} />}</Each></Dialog>;
}

function One(props: { ask: DoorAsk }) {
  const c = pageColors;
  const ask = props.ask;
  const shownAt = Date.now();
  const choose = (choice: Choice) => void (Date.now() - shownAt >= BLINK_MS && answerDoor(ask, choice));
  const one = abilityAt(ask.tool, ask.ability);
  const all = shownInput(one, ask.input);
  const open = signal(!ask.label);
  const small = { fontSize: 12, lineHeight: 18, color: c().sub };
  return (
    <View role="group" style={{ padding: 22, gap: 16 }}>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Asking tool={toolOf(ask.tool)} colors={c()} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={{ fontSize: 13, color: c().sub }}>{ask.tool ? t("door.wants", { guest: ask.guest, tool: ownerName(ask.tool) }) : t("door.new")}</Text>
          <Text role="header" style={{ fontSize: 15, lineHeight: 21, fontWeight: 700, color: c().text }}>{ask.tool ? (one?.title ?? ask.ability) : t("door.hello", { guest: ask.guest })}</Text>
          <If when={!ask.tool} else={<Text style={small}>{t(`effect.${one?.effect ?? "change"}`)}</Text>}><Text style={small}>{t("door.helloNote")}</Text></If>
        </View>
      </View>
      <If when={ask.label || all.length || ask.files.length}>
        <Scroll style={{ maxHeight: 320, borderRadius: 12, backgroundColor: c().water }}>
          <View style={{ padding: 14, gap: 12 }}>
            <If when={ask.label}>{(label) => <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: 600, userSelect: "text", color: c().text }}>{label()}</Text>}</If>
            <If when={ask.label && all.length}>
              <View role="button" accessibilityLabel={t("door.details")} accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Symbol name={open() ? "chevron.down" : "chevron.right"} size={9} color={c().sub} />
                <Text style={small}>{t("door.details")}</Text>
              </View>
            </If>
            <If when={open()}><Each of={all} key={(row) => row.id}>{(row) => <Row title={row().title} value={row().value} />}</Each></If>
            <If when={ask.files.length}><Row title={t("door.files")} value={ask.files.join("\n")} /></If>
          </View>
        </Scroll>
      </If>
      <If when={ask.read.length}>
        <Text style={{ fontSize: 13, lineHeight: 19, fontWeight: 600, color: c().text }}>{t("door.read", { names: ask.read.map((key) => abilityOf(key)?.title ?? key).join(t("guide.and")) })}</Text>
      </If>
      {/* 哪个都不预选：按回车不会误点 */}
      <Acts note={ask.tool && ask.tool !== CHAINS && toolOf(ask.tool)?.source !== "official" ? t("door.byOthers") : undefined}>
        <Act colors={c()} title={t("ask.deny")} onPress={() => choose("no")} />
        <If when={ask.quiet}><Act colors={c()} title={t("door.always")} onPress={() => choose("always")} /></If>
        <Act colors={c()} title={t("ask.allow")} onPress={() => choose("yes")} />
      </Acts>
    </View>
  );
}

/** 一格内容。长的先收着，能看全。 */
function Row(props: { title: string; value: string }) {
  const c = pageColors;
  const open = signal(false);
  const long = () => props.value.length > LONG || props.value.split("\n").length > 6;
  return (
    <View style={{ gap: 3 }}>
      <Text style={{ fontSize: 12, color: c().sub }}>{props.title}</Text>
      <Text style={{ fontSize: 13, lineHeight: 19, numberOfLines: long() && !open() ? 5 : undefined, userSelect: "text", color: c().text }}>{props.value}</Text>
      <If when={long()}>
        <View role="button" accessibilityLabel={`${t(open() ? "door.less" : "door.more")}，${props.title}`} onPress={() => open.set(!open())} hoverStyle={{ backgroundColor: alpha(c().text, 0.06) }} style={{ alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 2, marginLeft: -6, borderRadius: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: 600, color: c().text }}>{open() ? t("door.less") : t("door.moreCount", { count: props.value.length })}</Text>
        </View>
      </If>
    </View>
  );
}
