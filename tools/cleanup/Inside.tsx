// “系统数据里有什么”：最上面一条长带是全部，按能不能动分颜色；下面一类一段，点一行在原地展开。这一页什么都不删。
import { accent, Act, copyText, fade, files, Nothing, page, perform, say, SearchBox, Symbol } from "atlas-sdk";
import { computed, type InputRef, keymap, Scroll, signal, Text, View } from "nsh";
import { sizeText } from "../shared/units";
import { ago, clockOf, type Found, type Group, groups, type Kind, type Side, sideOf, SIDES, sum, tilde, windows } from "./data";
import { found, openData, scan, stopScan, unpacker } from "./store";

const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
export const kinds: Record<Kind, () => [string, string]> = {
  cache: () => ["shippingbox", say("缓存", "Caches")],
  logs: () => ["doc.plaintext", say("日志", "Logs")],
  system: () => ["gearshape", say("系统自身", "macOS itself")],
  sim: () => ["iphone", say("模拟器", "Simulators")],
  dev: () => ["hammer", say("开发工具", "Developer tools")],
  pkg: () => ["cube", say("包管理器", "Package managers")],
  vm: () => ["server.rack", say("容器和虚拟机", "Containers and virtual machines")],
  model: () => ["brain", say("本地 AI 模型", "Local AI models")],
  backup: () => ["externaldrive", say("手机备份", "Phone backups")],
  app: () => ["square.grid.2x2", say("应用的数据", "App data")],
  other: () => ["questionmark.folder", say("未识别（大于 500 MB）", "Unrecognized, over 500 MB")],
};
const sides: Record<Side, () => { title: string; symbol: string; color: string }> = {
  free: () => ({ title: say("可安全清理", "Safe to clear"), symbol: "checkmark.circle.fill", color: accent() }),
  judge: () => ({ title: say("需要你判断", "Up to you"), symbol: "questionmark.circle", color: fade(accent(), 0.45) }),
  keep: () => ({ title: say("请勿删除", "Leave alone"), symbol: "lock", color: fade(page().text, 0.42) }),
  unknown: () => ({ title: say("未识别", "Unrecognized"), symbol: "questionmark.folder", color: fade(page().text, 0.2) }),
};

export function Inside(props: { toClean: (id: string) => void; /** 从“什么变大了”过来，只看这一项。 */ only?: Found }) {
  const side = signal<Side | undefined>(undefined);
  const text = signal(props.only?.name ?? "");
  const open = signal<string | null>(props.only?.id ?? null);
  let box: InputRef | undefined;
  openData();
  const now = () => scan();
  const going = () => now()?.state === "going";
  const parts = computed(() => groups(found(), { side: side(), text: text(), done: now()?.state === "done" }));
  const biggest = computed(() => Math.max(1, ...found().map((one) => one.size ?? 0)));
  const blind = computed(() => found().filter((one) => one.size === undefined));
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+r", () => { if (!going()) unpacker.start(); }, here);
  keymap.bind("escape", () => (open() ? open.set(null) : text() ? text.set("") : side.set(undefined)), here);
  return (
    <If when={found().length} else={
      <If when={now()?.state !== "stopped"} else={<Nothing symbol="exclamationmark.triangle" title={say("无法计算大小", "Couldn’t measure")} note={now()?.problem}><Act title={say("重试", "Try again")} onPress={unpacker.start} /></Nothing>}>
        <Nothing symbol="square.3.layers.3d" title={say("正在分析…", "Analyzing…")} note={say("只计算大小，不读取内容，也不更改任何文件", "Only sizes are measured. No contents are read and nothing is changed")}><Act title={say("停止", "Stop")} onPress={stopScan} /></Nothing>
      </If>
    }>
      <View style={{ flex: 1 }}>
        <Top box={(node) => (box = node)} text={text()} setText={text.set} side={side()} setSide={side.set} />
        <Scroll style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }}>
          <View style={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: 26 }}>
            <Each of={parts()} key={(part) => part.kind}>
              {(part) => <Section part={part()} biggest={biggest()} open={open()} toggle={(id) => open.set(open() === id ? null : id)} toClean={props.toClean} />}
            </Each>
            <If when={!parts().length}><Text style={{ paddingVertical: 48, textAlign: "center", fontSize: 13, color: page().sub }}>{text() ? say(`未找到“${text()}”`, `No results for “${text()}”`) : going() ? say("此类尚未计算", "None measured yet") : say("没有此类项目", "Nothing here")}</Text></If>
            <If when={blind().length && !side() && !text()}><Blind items={blind()} /></If>
            <If when={!going()}>
              <Text style={{ paddingHorizontal: 12, paddingTop: 22, ...small() }}>{windows() ? say("结果与“设置”中“存储”显示的数值不会完全一致：共用的内容可能被重复计算，需要管理员权限的位置无法查看。桌面和文档中是你自己的文件，不计入此处。", "This won’t match Storage in Settings exactly. Shared content may be counted twice, and places only administrators can see are left out. Files on your desktop and in Documents are yours, so they aren’t part of this.") : say("结果与“储存空间”显示的数值不会完全一致：系统不提供快照的大小，共用的内容可能被重复计算。桌面和文稿中是你自己的文件，不计入此处。", "This won’t match Storage settings exactly. macOS doesn’t say how big snapshots are, and shared content may be counted twice. Files on your desktop and in Documents are yours, so they aren’t part of this.")}</Text>
            </If>
          </View>
        </Scroll>
      </View>
    </If>
  );
}

/** 一句话，一条长带。带子下面的四个名字点了就是只看那一种。 */
function Top(props: { box: (node: InputRef) => void; text: string; setText: (text: string) => void; side?: Side; setSide: (side?: Side) => void }) {
  const of = (side: Side) => sum(found().filter((one) => sideOf(one) === side));
  const all = () => sum(found());
  const now = () => scan()!;
  const going = () => now().state === "going";
  const note = () => {
    if (going()) return now().count ? say(`已检查 ${now().steps} 处，共 ${now().count} 处`, `${now().steps} of ${now().count} places checked`) : say("正在查找要检查的位置", "Finding places to check");
    const left = now().disk ? say(`，此磁盘剩余 ${sizeText(now().disk!.free)}`, `. ${sizeText(now().disk!.free)} free on this disk`) : "";
    if (now().state === "stopped") return now().problem || say(`已检查 ${now().steps} 处后停止，共 ${now().count} 处`, `Stopped after ${now().steps} of ${now().count} places`);
    return say(`计算时间：${clockOf(now().at!)}${left}`, `Measured at ${clockOf(now().at!)}${left}`);
  };
  return (
    <View style={{ paddingHorizontal: 26, paddingTop: 4, paddingBottom: 14, gap: 14 }}>
      <View style={{ gap: 14, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text role="header" style={{ fontSize: 22, lineHeight: 28, fontWeight: 700, numberOfLines: 1, color: page().text }}>{going() ? say(`已识别 ${sizeText(all())}`, `${sizeText(all())} so far`) : say(`共 ${sizeText(all())}，其中 ${sizeText(of("free"))} 可安全清理`, `${sizeText(all())} found, ${sizeText(of("free"))} safe to clear`)}</Text>
          <Text accessibilityLiveRegion="polite" style={{ ...small(), numberOfLines: 1, fontVariant: ["tabular-nums"] }}>{note()}</Text>
        </View>
        <SearchBox handle={props.box} label={say("搜索项目", "Search items")} width={150} value={props.text} onChange={props.setText} />
        <If when={going()} else={<Act symbol="arrow.clockwise" title={say("重新计算", "Measure again")} onPress={unpacker.start} />}><Act symbol="stop.fill" title={say("停止", "Stop")} onPress={stopScan} /></If>
      </View>
      <View accessibilityLabel={SIDES.map((side) => `${sides[side]().title} ${sizeText(of(side))}`).join(say("，", ", "))} style={{ height: 20, gap: 2, borderRadius: 10, overflow: "hidden", flexDirection: "row" }}>
        <Each of={SIDES.filter((side) => of(side) > 0)} key={(side) => side}>
          {(side) => <View onPress={() => props.setSide(props.side === side() ? undefined : side())} style={{ flexGrow: of(side()) / Math.max(1, all()), flexBasis: 0, minWidth: 4, height: 20, backgroundColor: sides[side()]().color, opacity: props.side && props.side !== side() ? 0.25 : 1, transitionProperty: "opacity", transitionDuration: 150 }} />}
        </Each>
      </View>
      <View style={{ marginLeft: -10, gap: 6, flexDirection: "row" }}>
        <Each of={SIDES} key={(side) => side}>
          {(side) => (
            <View role="button" accessibilityLabel={say(`仅显示：${sides[side()]().title}`, `Show only: ${sides[side()]().title}`)} accessibilityState={{ pressed: props.side === side() }} onPress={() => props.setSide(props.side === side() ? undefined : side())} hoverStyle={{ backgroundColor: page().selected }} style={{ height: 26, paddingHorizontal: 10, gap: 7, borderRadius: 13, flexDirection: "row", alignItems: "center", backgroundColor: props.side === side() ? page().selected : "transparent" }}>
              <View style={{ width: 9, height: 9, borderRadius: 3, backgroundColor: sides[side()]().color }} />
              <Text style={{ fontSize: 12, fontWeight: props.side === side() ? 600 : 400, color: page().text }}>{sides[side()]().title}</Text>
              <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{sizeText(of(side()))}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

function Section(props: { part: Group; biggest: number; open: string | null; toggle: (id: string) => void; toClean: (id: string) => void }) {
  const words = () => kinds[props.part.kind]();
  return (
    <View>
      <View style={{ height: 40, paddingHorizontal: 12, gap: 9, marginTop: 6, flexDirection: "row", alignItems: "center" }}>
        <View style={{ width: 18, alignItems: "center" }}><Symbol name={words()[0]} size={14} color={accent()} /></View>
        <Text role="header" style={{ flex: 1, fontSize: 14, fontWeight: 700, color: page().text }}>{words()[1]}</Text>
        <Text style={{ fontSize: 13, fontWeight: 600, fontVariant: ["tabular-nums"], color: page().text }}>{sizeText(props.part.size)}</Text>
      </View>
      <Each of={props.part.items} key={(one) => one.id}>
        {(one) => <Row item={one()} biggest={props.biggest} open={props.open === one().id} toggle={() => props.toggle(one().id)} toClean={props.toClean} />}
      </Each>
    </View>
  );
}

function Row(props: { item: Found; biggest: number; open: boolean; toggle: () => void; toClean: (id: string) => void }) {
  const one = () => props.item;
  const side = () => sides[one().level]();
  const size = () => (one().more ? say(`至少 ${sizeText(one().size!)}`, `${sizeText(one().size!)} or more`) : sizeText(one().size!));
  return (
    <View style={{ borderRadius: 12, backgroundColor: props.open ? page().water : "transparent" }}>
      <View role="button" accessibilityLabel={`${one().name} ${size()}`} accessibilityState={{ expanded: props.open }} onPress={props.toggle} hoverStyle={props.open ? undefined : { backgroundColor: fade(page().text, 0.05) }} style={{ minHeight: 48, paddingLeft: 39, paddingRight: 12, gap: 14, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 500, numberOfLines: 1, color: page().text }}>{one().name}</Text>
          <Text style={{ ...small(), numberOfLines: 1 }}>{one().what}</Text>
        </View>
        <View style={{ width: 104, gap: 6, flexDirection: "row", alignItems: "center" }}>
          <Symbol name={side().symbol} size={12} color={one().level === "free" ? accent() : page().sub} />
          <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: one().level === "free" ? accent() : page().sub }}>{side().title}</Text>
        </View>
        <View style={{ width: 72, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(3, (100 * one().size!) / props.biggest)}%`, borderRadius: 3, backgroundColor: accent() }} /></View>
        <Text style={{ width: 104, fontSize: 12, numberOfLines: 1, textAlign: "right", fontVariant: ["tabular-nums"], color: page().text }}>{size()}</Text>
        <Symbol name={props.open ? "chevron.up" : "chevron.down"} size={9} />
      </View>
      <If when={props.open}><More item={one()} toClean={props.toClean} /></If>
    </View>
  );
}

function More(props: { item: Found; toClean: (id: string) => void }) {
  const one = () => props.item;
  const parts = () => (one().parts ?? []).filter((part) => !one().paths.includes(part.path));
  return (
    <View style={{ paddingLeft: 39, paddingRight: 16, paddingBottom: 14, gap: 12 }}>
      <View style={{ gap: 3 }}>
        <Text style={{ fontSize: 13, lineHeight: 19, color: page().text }}>{one().how}</Text>
        <Text style={small()}>{[one().touched ? ago(one().touched!) : "", ...one().paths.slice(0, 3).map(tilde)].filter(Boolean).join(say("，", ", "))}</Text>
      </View>
      <If when={parts().length > 1}>
        <View style={{ gap: 5 }}>
          <Text style={{ fontSize: 12, fontWeight: 600, color: page().text }}>{say("其中最大的", "Largest inside")}</Text>
          <Each of={parts()} key={(part) => part.path}>
            {(part) => (
              <View role="button" accessibilityLabel={say(`在访达中显示 ${part().path}`, `Show ${part().path} in Finder`)} onPress={() => perform(() => files.reveal(part().path))} hoverStyle={{ opacity: 0.65 }} style={{ gap: 12, flexDirection: "row" }}>
                <Text style={{ flex: 1, ...small(), numberOfLines: 1 }}>{tilde(part().path)}</Text>
                <Text style={{ ...small(), fontVariant: ["tabular-nums"] }}>{sizeText(part().size)}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={one().command}>{(command) => <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: "ui-monospace", userSelect: "text", color: page().text }}>{command()}</Text>}</If>
      <If when={one().clean || one().command || one().paths.length}>
        <View style={{ gap: 8, flexDirection: "row", flexWrap: "wrap" }}>
          <If when={one().clean}>{(id) => <Act strong symbol="sparkles" title={say("前往清理", "Go to cleanup")} onPress={() => props.toClean(id())} />}</If>
          <If when={one().command}>{(command) => <Act symbol="doc.on.doc" title={say("复制命令", "Copy command")} onPress={() => perform(() => copyText(command()))} />}</If>
          <If when={one().paths[0]}>{(path) => <Act symbol="folder" title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => files.reveal(path()))} />}</If>
        </View>
      </If>
    </View>
  );
}

/** 量不到的照实写，不催用户给权限。 */
function Blind(props: { items: Found[] }) {
  return (
    <View>
      <View style={{ height: 40, paddingHorizontal: 12, gap: 9, marginTop: 6, flexDirection: "row", alignItems: "center" }}>
        <View style={{ width: 18, alignItems: "center" }}><Symbol name="eye.slash" size={14} /></View>
        <Text role="header" style={{ fontSize: 14, fontWeight: 700, color: page().text }}>{say("无法计算的项目", "Can’t be measured")}</Text>
        <Text style={{ flex: 1, ...small(), numberOfLines: 1 }}>{say("未计入上面的总数，不影响其他结果", "Not included in the total above. Other results aren’t affected")}</Text>
      </View>
      <Each of={props.items} key={(one) => one.id}>
        {(one) => (
          <View style={{ minHeight: 44, paddingLeft: 39, paddingRight: 12, gap: 14, flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 13, lineHeight: 18, numberOfLines: 1, color: page().text }}>{one().name}</Text>
              <Text style={{ ...small(), numberOfLines: 1 }}>{one().what}</Text>
            </View>
            <Text style={{ flexShrink: 0, ...small() }}>{one().why}</Text>
            <If when={one().command}>{(command) => <Act bare symbol="doc.on.doc" title={say(`复制命令 ${command()}`, `Copy ${command()}`)} onPress={() => perform(() => copyText(command()))} />}</If>
          </View>
        )}
      </Each>
    </View>
  );
}
