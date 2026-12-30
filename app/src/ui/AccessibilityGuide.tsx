// 带用户去系统设置里允许"控制其他应用"。先说清楚谁要用；点了打开，就变成一张跟着系统设置窗口走的卡片；允许了自己收起来。
import { Shell } from "atlas-native";
import { cleanup, Image, type JSX, reduceMotion, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import icon from "../../assets/icon.svg";
import { pref } from "../prefs";
import { t } from "../text";
import { pageColors } from "../state";
import { alpha } from "../theme";
import { type Tool, tools } from "../tools";
import { Act, Acts, BARE, Close, Dialog } from "./Dialog";
import { accent, onAccent, Symbol } from "./parts";
import { besides, displayAt, opensAt } from "./place";
import { Badge } from "./RowIcon";

/** 要先让 Atlas 控制其他应用的权限。 */
export const NEEDS = ["windows.control", "text.insert", "text.triggers"];
type Access = "all" | "some" | "none";
const ASK = 460;
const GUIDE = 560;
/** 允许以后留多久再自己关。 */
const DONE_MS = 2600;
/** 多久看一次系统设置的窗口挪到哪了。 */
const FOLLOW_MS = 120;

let guideWindow: WindowRef | undefined;

export function openGuide(): void {
  if (guideWindow?.state()) return void guideWindow.focus();
  const opened = Window.open(() => <Guide close={() => guideWindow?.close()} follow={follow} />, {
    id: "accessibility", kind: "panel", title: t("guide.title"), level: "floating", sizeToContent: true, ...BARE,
    defaultSize: { width: ASK, height: 420 }, defaultPosition: opensAt({ width: ASK, height: 420 }), closeOnBlur: false,
  });
  guideWindow = opened;
}

let last = "";
/** 贴着系统设置的窗口。它没开，或者没动过，就不管。 */
function follow(): void {
  const at = Shell.settingsWindow();
  const now = guideWindow?.state();
  if (!at || !now) return;
  const [x, y, width, height] = at as [number, number, number, number];
  const beside = { origin: { x, y }, size: { width, height } };
  const size = now.bounds.size;
  const area = displayAt({ x: x + width / 2, y: y + height / 2 })?.visibleBounds;
  const key = [...at, size.width, size.height].join();
  if (!area || key === last) return;
  last = key;
  guideWindow?.setBounds({ origin: besides(beside, size, area) });
}

export function Guide(props: { close: () => void; follow: () => void }) {
  const access = signal(Shell.accessibility() as Access);
  const opened = signal(false);
  const looking = setInterval(() => access.set(Shell.accessibility() as Access), 500);
  let following: ReturnType<typeof setInterval> | undefined;
  let leaving: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    clearInterval(looking);
    clearInterval(following);
    clearTimeout(leaving);
  });
  const go = () => {
    opened.set(true);
    last = "";
    void Shell.askAccessibility();
    following ??= setInterval(props.follow, FOLLOW_MS);
  };
  const Done = () => {
    leaving ??= setTimeout(props.close, DONE_MS);
    return <Allowed close={props.close} />;
  };
  return (
    <If when={access() !== "all"} else={<Done />}>
      <If when={opened()} else={<Why go={go} later={props.close} />}>
        <How partly={access() === "some"} close={props.close} again={go} />
      </If>
    </If>
  );
}

/** 谁要用它，拿来做什么。 */
const wanting = () => tools().filter((tool) => tool.enabled && tool.permissions?.some((p) => NEEDS.includes(p.name)));
const reason = (tool: Tool) => tool.permissions?.find((p) => NEEDS.includes(p.name))?.why ?? "";
const SHOWN = 4;

function Who() {
  const rest = () => wanting().length - SHOWN;
  return (
    <View style={{ gap: 12 }}>
      <Each of={wanting().slice(0, SHOWN)} key={(tool) => tool.id}>
        {(tool) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Badge size={32} color={tool()} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 13, fontWeight: 600, color: pageColors().text }}>{tool().name}</Text>
              <Text style={{ fontSize: 12, numberOfLines: 2, color: pageColors().sub }}>{reason(tool())}</Text>
            </View>
          </View>
        )}
      </Each>
      <If when={rest() > 0}><Text style={{ paddingLeft: 44, fontSize: 12, color: pageColors().sub }}>{t("guide.more", { count: rest() })}</Text></If>
    </View>
  );
}

function Why(props: { go: () => void; later: () => void }) {
  return (
    <Dialog width={ASK}>
      <Scene />
      <View style={{ padding: 24, gap: 18 }}>
        <View style={{ gap: 6 }}>
          <Text role="header" style={{ fontSize: 20, fontWeight: 700, color: pageColors().text }}>{t("guide.head")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: pageColors().sub }}>{t("guide.promise")}</Text>
        </View>
        <If when={wanting().length}><Who /></If>
        <Acts>
          <Act colors={pageColors()} title={t("guide.later")} onPress={props.later} />
          <Act colors={pageColors()} title={t("guide.open")} strong onPress={props.go} />
        </Acts>
      </View>
    </Dialog>
  );
}

/** 画的是它做的事：Atlas 在挪别的应用的窗口。 */
function Scene() {
  const c = pageColors;
  const pane = (at: { left: number; top: number; width: number; height: number }, strength: number) => (
    <View style={{ position: "absolute", ...at, borderRadius: 10, padding: 8, gap: 6, backgroundColor: c().panel, opacity: strength, boxShadow: `0 0 0 0.5px ${alpha(c().text, 0.2)}, 0 8px 22px rgba(0, 0, 0, 0.14)` }}>
      <View style={{ flexDirection: "row", gap: 4 }}><Each of={["#FF5F57", "#FEBC2E", "#28C840"]}>{(color) => <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color() }} />}</Each></View>
      <Each of={[0.7, 0.5, 0.6]} key="index">{(part) => <View style={{ height: 5, width: `${part() * 100}%`, borderRadius: 2.5, backgroundColor: alpha(c().text, 0.13) }} />}</Each>
    </View>
  );
  return (
    <View accessible={false} style={{ height: 156, overflow: "hidden", backgroundImage: `linear-gradient(135deg, ${alpha(accent(), 0.12)}, ${alpha(accent(), 0.34)})` }}>
      {pane({ left: 48, top: 34, width: 132, height: 84 }, 0.75)}
      {pane({ left: 280, top: 48, width: 132, height: 84 }, 1)}
      <Image src={icon} style={{ position: "absolute", left: 176, top: 26, width: 108, height: 108 }} />
    </View>
  );
}

/** 系统设置开着时贴在它旁边。能拖进列表的系统给一个图标；27.3 起不收拖进去的，画出要点哪三处。 */
function How(props: { partly: boolean; close: () => void; again: () => void }) {
  const c = pageColors;
  return (
    <Dialog width={GUIDE}>
      <View style={{ padding: 18, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Image src={icon} style={{ width: 30, height: 30 }} />
          <Text role="header" style={{ flex: 1, fontSize: 15, fontWeight: 700, color: c().text }}>{t(props.partly ? "guide.partly" : Shell.takesDrop() ? "guide.dragHead" : "guide.head3")}</Text>
          <Close label={t("guide.later")} onPress={props.close} />
        </View>
        <If when={Shell.takesDrop()} else={<Steps partly={props.partly} />}><Drag /></If>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text role="status" accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, lineHeight: 17, color: c().sub }}>{t(props.partly ? "guide.is.some" : Shell.takesDrop() ? "guide.dragNote" : "guide.warning")}</Text>
          <View role="button" onPress={props.again} hoverStyle={{ opacity: 0.7 }} style={{ height: 26, justifyContent: "center" }}>
            <Text style={{ fontSize: 12, fontWeight: 600, color: accent() }}>{t("guide.again")}</Text>
          </View>
        </View>
      </View>
    </Dialog>
  );
}

const moves = () => pref("motion") && !reduceMotion();
/** 一拍一拍往下数，给演示用；关了动画就不数。 */
function beats(ms: number): () => number {
  const beat = signal(0);
  const timer = setInterval(() => moves() && beat.set(beat() + 1), ms);
  cleanup(() => clearInterval(timer));
  return beat;
}
const EASE = "cubic-bezier(0.3, 0.7, 0.2, 1)";

/** 拖的时候演示先让开，过一会儿再接着演。系统的拖动开始以后，这边收不到松手。 */
const HELD_MS = 4000;
/** 按住图标拖进系统设置的列表里。没拖的时候，演一遍图标怎么飞过去。 */
function Drag() {
  const c = pageColors;
  const beat = beats(900);
  const held = signal(false);
  let letGo: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(letGo));
  const grab = () => {
    Shell.carryAtlas();
    held.set(true);
    clearTimeout(letGo);
    letGo = setTimeout(() => held.set(false), HELD_MS);
  };
  /** 0 停着，1 飞过去，2 进了列表，3 收回来。不动时画成已经进去的。 */
  const phase = () => (!moves() ? 2 : held() ? 0 : beat() % 4);
  const line = (width: number) => <View style={{ height: 5, width, borderRadius: 2.5, backgroundColor: alpha(c().text, 0.15) }} />;
  return (
    <View style={{ height: 124, gap: 74, flexDirection: "row" }}>
      <View
        accessibilityLabel={t("guide.dragHead")}
        onTouchStart={grab}
        desktop={{ windowDrag: false }}
        hoverStyle={{ backgroundColor: alpha(accent(), 0.16) }}
        style={{ width: 190, gap: 6, borderRadius: 16, alignItems: "center", justifyContent: "center", cursor: "grab", borderWidth: 1.5, borderStyle: "dashed", borderColor: accent(), backgroundColor: alpha(accent(), 0.09) }}
      >
        <Image src={icon} style={{ width: 64, height: 64 }} />
        <Text style={{ fontSize: 13, fontWeight: 600, color: c().text }}>Atlas</Text>
      </View>
      <View accessible={false} style={{ flex: 1, paddingHorizontal: 12, gap: 5, justifyContent: "center", borderRadius: 12, backgroundColor: c().water, boxShadow: `0 0 0 0.5px ${alpha(c().text, 0.14)}` }}>
        <Each of={[92, 70]} key="index">{(width) => <View style={{ height: 24, paddingHorizontal: 8, gap: 8, flexDirection: "row", alignItems: "center" }}>{dot(c().selected)}{line(width())}</View>}</Each>
        <View style={{ height: 30, paddingHorizontal: 8, gap: 8, borderRadius: 7, flexDirection: "row", alignItems: "center", backgroundColor: alpha(accent(), phase() === 1 ? 0.2 : phase() === 2 ? 0.12 : 0.05), transitionProperty: "background-color", transitionDuration: 250 }}>
          <View style={{ flex: 1, gap: 8, flexDirection: "row", alignItems: "center", opacity: phase() === 2 ? 1 : 0 }}>
            <Image src={icon} style={{ width: 18, height: 18 }} />
            <Text style={{ flex: 1, fontSize: 11, fontWeight: 600, color: c().text }}>Atlas</Text>
            <View style={{ width: 24, height: 14, padding: 2, borderRadius: 7, alignItems: "flex-end", backgroundColor: accent() }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: onAccent() }} /></View>
          </View>
        </View>
      </View>
      <If when={moves()}>
        <View accessible={false} style={{ position: "absolute", left: 63, top: 18, width: 64, height: 64, pointerEvents: "none", opacity: phase() === 1 ? 0.85 : 0, transform: [{ translateX: phase() === 1 || phase() === 2 ? 198 : 0 }, { translateY: phase() === 1 || phase() === 2 ? 42 : 0 }, { scale: phase() === 1 || phase() === 2 ? 0.4 : 1 }], transitionProperty: "transform, opacity", transitionDuration: phase() === 1 ? 750 : 0, transitionTimingFunction: EASE }}>
          <Image src={icon} style={{ width: 64, height: 64 }} />
        </View>
      </If>
    </View>
  );
}

function Steps(props: { partly: boolean }) {
  const c = pageColors;
  const line = (width: number) => <View style={{ height: 5, width, borderRadius: 2.5, backgroundColor: alpha(c().text, 0.15) }} />;
  const row = (inner: JSX.Element, on = false) => <View style={{ height: 20, paddingHorizontal: 7, gap: 6, borderRadius: 6, flexDirection: "row", alignItems: "center", backgroundColor: on ? accent() : "transparent" }}>{inner}</View>;
  const ink = () => onAccent();
  const beat = beats(850);
  /** 鼠标停在哪一步，就反复演哪一步。 */
  const over = signal<number | null>(null);
  const now = () => over() ?? Math.floor(beat() / 2) % 3;
  const step = (n: number, x: number, y: number) => ({ n: n + 1, on: moves() && now() === n, press: beat() % 2 === 1, x, y, hover: (on: boolean) => (on ? over.set(n) : over() === n && over.set(null)) });
  return (
    <View role="list" style={{ flexDirection: "row", gap: 10 }}>
      <Step {...step(0, props.partly ? 51 : 21, 72)} title={t(props.partly ? "guide.do.remove" : "guide.do.add")}>
        <View style={{ gap: 3 }}>
          {row(<>{dot(c().selected)}{line(52)}</>)}
          {row(<>{dot(c().selected)}{line(38)}</>)}
          <View style={{ marginTop: 3, paddingTop: 7, paddingLeft: 7, gap: 8, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: alpha(c().text, 0.12) }}>
            <Pointed on={!props.partly}><Symbol name="plus" size={11} color={props.partly ? c().sub : ink()} or="+" /></Pointed>
            <Pointed on={props.partly}><Symbol name="minus" size={11} color={props.partly ? ink() : c().sub} or="−" /></Pointed>
          </View>
        </View>
      </Step>
      <Step {...step(1, 96, 48)} title={t("guide.do.pick")}>
        <View style={{ gap: 3 }}>
          <View style={{ paddingLeft: 7, paddingBottom: 3 }}><Text style={{ fontSize: 9, fontWeight: 600, color: c().sub }}>{t("guide.recent")}</Text></View>
          {row(<><Image src={icon} style={{ width: 15, height: 15 }} /><Text style={{ fontSize: 11, fontWeight: 600, color: ink() }}>Atlas</Text></>, true)}
          {row(<>{dot(c().selected)}{line(44)}</>)}
        </View>
      </Step>
      <Step {...step(2, 104, 78)} title={t("guide.do.confirm")}>
        <View style={{ gap: 5 }}>
          <Each of={[62, 50]} key="index">
            {(width) => <View style={{ height: 16, paddingHorizontal: 7, gap: 6, borderRadius: 5, flexDirection: "row", alignItems: "center", backgroundColor: "rgba(224, 62, 52, 0.14)" }}>{dot("#E03E34")}{line(width())}</View>}
          </Each>
          <View style={{ height: 24, marginTop: 3, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: accent() }}><Text style={{ fontSize: 10, fontWeight: 600, numberOfLines: 1, color: ink() }}>{t("guide.override")}</Text></View>
        </View>
      </Step>
    </View>
  );
}
const dot = (color: string) => <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: color }} />;
const Pointed = (props: { on: boolean; children?: JSX.Element }) => (
  <View style={{ width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: props.on ? accent() : "transparent", boxShadow: props.on ? `0 0 0 4px ${alpha(accent(), 0.22)}` : "none" }}>{props.children}</View>
);

/** `x`、`y` 是要点的地方，演示的指针停在那里；`press` 是正按下去。 */
function Step(props: { n: number; title: string; on: boolean; press: boolean; x: number; y: number; hover: (on: boolean) => void; children?: JSX.Element }) {
  const c = pageColors;
  const move = { transitionProperty: "transform, opacity", transitionDuration: 450, transitionTimingFunction: EASE } as const;
  return (
    <View accessible accessibilityLabel={`${props.n}. ${props.title}`} onMouseEnter={() => props.hover(true)} onMouseLeave={() => props.hover(false)} style={{ flex: 1, gap: 9 }}>
      <View style={{ height: 96, paddingHorizontal: 10, justifyContent: "center", overflow: "hidden", borderRadius: 12, backgroundColor: c().water, boxShadow: props.on ? `0 0 0 1.5px ${accent()}` : `0 0 0 0.5px ${alpha(c().text, 0.14)}` }}>
        {props.children}
        <View accessible={false} style={{ position: "absolute", left: props.x - 14, top: props.y - 14, width: 28, height: 28, borderRadius: 14, pointerEvents: "none", backgroundColor: alpha(c().text, 0.22), opacity: props.on && props.press ? 1 : 0, transform: [{ scale: props.on && props.press ? 1 : 0.3 }], ...move, transitionDuration: 220 }} />
        <View accessible={false} style={{ position: "absolute", left: props.x + 1, top: props.y + 1, pointerEvents: "none", opacity: props.on ? 1 : 0, transform: [{ translateX: props.on ? 0 : 34 }, { translateY: props.on ? 0 : 22 }, { scale: props.on && props.press ? 0.86 : 1 }], ...move }}>
          <Symbol name="cursorarrow" size={17} color={c().text} or="➤" />
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 7 }}>
        <View style={{ width: 17, height: 17, borderRadius: 8.5, alignItems: "center", justifyContent: "center", backgroundColor: props.on ? accent() : c().selected }}><Text style={{ fontSize: 10, fontWeight: 700, color: props.on ? onAccent() : c().text }}>{String(props.n)}</Text></View>
        <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: c().text }}>{props.title}</Text>
      </View>
    </View>
  );
}

function Allowed(props: { close: () => void }) {
  const names = () => wanting().slice(0, SHOWN).map((tool) => tool.name).join(t("guide.and"));
  return (
    <Dialog width={ASK}>
      <View style={{ padding: 24, gap: 18 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
          <View style={{ width: 56, height: 56 }}>
            <Image src={icon} style={{ width: 56, height: 56 }} />
            <View style={{ position: "absolute", right: -5, bottom: -5, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#248A3D", borderWidth: 2, borderColor: pageColors().panel }}><Symbol name="checkmark" size={10} color="#FFFFFF" or="✓" /></View>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text role="status" accessibilityLiveRegion="polite" style={{ fontSize: 17, fontWeight: 700, color: pageColors().text }}>{t("guide.is.all")}</Text>
            <If when={wanting().length}><Text style={{ fontSize: 13, lineHeight: 19, color: pageColors().sub }}>{t("guide.ready", { tools: names() })}</Text></If>
          </View>
        </View>
        <Acts><Act colors={pageColors()} title={t("install.close")} onPress={props.close} /></Acts>
      </View>
    </Dialog>
  );
}
