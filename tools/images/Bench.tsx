// 图片处理的窗口：中间是看片台，拖中间的线比原图和处理后的；左边是这一批；下面是这件活能调的。
import { accent, Act, Desk, DeskBar, fade, files as dialogs, inkOn, look, Nothing, page, perform, say, Segments, Symbol } from "atlas-sdk";
import { cleanup, effect, Image, keymap, List, PanResponder, signal, Text, untracked, View } from "nsh";
import { nameOf, pathOf, reveal } from "../shared/files";
import { sizeText } from "../shared/units";
import { Dock } from "./Dock";
import { follow, spot, trial, trying, views } from "./trial";
import { again, busy, cancel, clear, convert, current, drop, failed, fits, go, type Job, job, made, madeOf, mark, move, options, outs, pdf, type Pic, picked, pics, problem, take, turn, TYPES } from "./work";

const JOBS: () => { value: Job; title: string }[] = () => [
  { value: "convert", title: say("转换", "Convert") }, { value: "shrink", title: say("压缩", "Compress") }, { value: "watermark", title: say("水印", "Watermark") },
];
const wrong = () => (look().dark ? "#ff8a80" : "#b3261e");
export const pick = () => perform(async () => take(await dialogs.pick({ types: TYPES, many: true })));
/** 小了百分之几。 */
export function change(old: number, now: number): string {
  const part = Math.round(100 * (1 - now / Math.max(old, 1)));
  return part > 0 ? say(`减少 ${part}%`, `${part}% smaller`) : part < 0 ? say(`增加 ${-part}%`, `${-part}% larger`) : say("大小相近", "About the same size");
}

export function Bench() {
  const over = signal(false);
  follow();
  cleanup(clear);
  // 选项一变，上一轮的结果就不算数了
  let first = true;
  effect(() => {
    options();
    if (first) return void (first = false);
    untracked(again);
  });
  const step = (by: number) => {
    const at = pics().findIndex((p) => p === current());
    const next = pics()[at + by];
    if (next) picked.set(next.path);
  };
  const quiet = { scope: "window", when: "notEditing" } as const;
  keymap.bind("up", () => step(-1), quiet);
  keymap.bind("down", () => step(1), quiet);
  keymap.bind("backspace", () => { const one = picked(); if (one) drop(one); }, quiet);
  keymap.bind("escape", () => spot.set(null), quiet);
  const always = { scope: "window", when: "always" } as const;
  keymap.bind("mod+enter", () => void go(), always);
  keymap.bind("mod+.", () => cancel(), always);
  keymap.bind("mod+o", () => void pick(), always);
  keymap.bind("mod+shift+f", () => { if (outs().length) void perform(() => reveal(undefined, outs())); }, always);

  return (
    <Desk>
      <DeskBar clear title={say("图片处理", "Image tools")} note={pics().length === 1 ? nameOf(pics()[0]!.path) : pics().length ? say(`${pics().length} 张图片`, `${pics().length} images`) : ""}>
        <If when={!busy()}><Segments label={say("任务", "Task")} value={job()} options={JOBS()} onChange={turn} /></If>
        <If when={pics().length > 0 && !busy()}>
          <Act bare title={say("添加图片…", "Add images…")} symbol="plus" onPress={pick} />
          <Act title={say("清空", "Clear")} onPress={clear} />
        </If>
      </DeskBar>
      <View
        style={{ flex: 1, minHeight: 0 }}
        onFileDragEnter={() => over.set(true)}
        onFileDragLeave={() => over.set(false)}
        onFileDrop={({ uris }) => { over.set(false); take(uris.map(pathOf)); }}
      >
        <If when={pics().length} else={
          <View style={{ flex: 1, margin: 20, marginTop: 4, borderRadius: 18, borderWidth: 1.5, borderStyle: "dashed", borderColor: over() ? accent() : fade(page().sub, 0.4), backgroundColor: over() ? fade(accent(), 0.08) : "transparent" }}>
            <Nothing
              symbol={job() === "convert" ? "arrow.triangle.2.circlepath" : job() === "shrink" ? "arrow.down.right.and.arrow.up.left" : "signature"}
              title={say("将图片拖到这里", "Drop images here")}
              note={failed() || (job() === "convert" ? say("转换格式、调整尺寸、移除拍摄位置，或合成一个 PDF", "Change the format or size, remove the location, or make one PDF") : job() === "shrink" ? say("处理前就能看到减小多少、画面有何变化", "See how much smaller it gets, and what changes, before you start") : say("为一批图片统一添加文字或图标，原图不变", "Add text or a logo to a whole batch and keep the originals as they are"))}
            >
              <Act strong title={say("选择图片…", "Choose images…")} onPress={pick} />
            </Nothing>
          </View>
        }>
          <View style={{ flex: 1, minHeight: 0, flexDirection: "row", paddingHorizontal: 20, gap: 16 }}>
            <If when={pics().length > 1}><Batch /></If>
            <Stage over={over()} />
          </View>
          <Dock />
        </If>
      </View>
    </Desk>
  );
}

/** 这一批。做完以后每张写着省了多少、为什么没成。 */
function Batch() {
  const line = (p: Pic): { text: string; bad?: boolean } => {
    const m = madeOf(p.path);
    const why = p.failed ?? m?.failed;
    if (why) return { text: why, bad: true };
    if (!fits(p.path)) return { text: say("不支持此操作", "Not supported for this task") };
    if (m) return { text: m.out && m.size && p.size && job() !== "watermark" && !pdf() ? `${sizeText(m.size)}${say("，", ", ")}${change(p.size, m.size)}` : (m.note ?? "") };
    return { text: p.size ? sizeText(p.size) : "" };
  };
  const Small = (one: { title: string; symbol: string; onPress: () => void }) => (
    <View role="button" accessibilityLabel={one.title} onPress={one.onPress} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name={one.symbol} size={9} /></View>
  );
  return (
    <List each={pics()} estimatedItemSize={54} style={{ width: 236 }}>
      {(p) => (
        <View
          role="option"
          accessibilityLabel={nameOf(p().path)}
          accessibilityState={{ selected: picked() === p().path }}
          onPress={() => picked.set(p().path)}
          hoverStyle={picked() === p().path ? undefined : { backgroundColor: page().selected }}
          style={{ height: 52, marginBottom: 2, paddingHorizontal: 7, gap: 10, borderRadius: 11, flexDirection: "row", alignItems: "center", backgroundColor: picked() === p().path ? fade(accent(), 0.18) : "transparent" }}
        >
          <View style={{ width: 38, height: 38, borderRadius: 7, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: page().selected }}>
            <If when={p().image} else={<Symbol name={p().failed ? "exclamationmark.triangle" : "photo"} size={14} />}>{(src) => <Image src={src()} style={{ width: 38, height: 38, objectFit: "cover" }} />}</If>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 13, numberOfLines: 1, color: page().text }}>{nameOf(p().path)}</Text>
            <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: line(p()).bad ? wrong() : page().sub }}>{line(p()).text}</Text>
          </View>
          <If when={!busy() && !made().length}>
            <View style={{ flexDirection: "row" }}>
              <If when={pdf()}>
                <Small title={say(`前移 ${nameOf(p().path)}`, `Move ${nameOf(p().path)} up`)} symbol="chevron.up" onPress={() => move(p().path, -1)} />
                <Small title={say(`后移 ${nameOf(p().path)}`, `Move ${nameOf(p().path)} down`)} symbol="chevron.down" onPress={() => move(p().path, 1)} />
              </If>
              <Small title={say(`移除 ${nameOf(p().path)}`, `Remove ${nameOf(p().path)}`)} symbol="xmark" onPress={() => drop(p().path)} />
            </View>
          </If>
        </View>
      )}
    </List>
  );
}

/** 看片台：左半边是原图，右半边是处理后的，按住中间拖。点图放大到原图像素。 */
function Stage(props: { over: boolean }) {
  const room = signal({ width: 0, height: 0 });
  const split = signal(0.5);
  const pic = () => current()!;
  const shown = () => (views()?.path === pic().path ? views() : null);
  const now = () => (trial()?.path === pic().path ? trial() : null);
  /** 水印看成品就好；换掉了原图的，也没有原图可比。 */
  const compare = () => job() !== "watermark" && now()?.file !== undefined && now()?.file !== pic().path;
  /** 图画多大：放得下，不放大。 */
  const box = () => {
    const [w, h] = [pic().width ?? 1, pic().height ?? 1];
    const [wide, tall] = shown()?.spot ? [Math.min(w, 1200), Math.min(h, 800)] : [w, h];
    const scale = Math.min((room().width - 24) / wide, (room().height - 24) / tall, 1);
    return { width: Math.max(1, wide * scale), height: Math.max(1, tall * scale) };
  };
  let from = 0;
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => void (from = split()),
    onPanResponderMove: (_, { dx }) => split.set(Math.min(1, Math.max(0, from + dx / box().width))),
  }).panHandlers;
  const press = ({ position, clickCount }: { position: { x: number; y: number }; clickCount: number }) => spot.set(spot() ? null : clickCount ? [position.x / box().width, position.y / box().height] : [0.5, 0.5]);
  const Tag = (one: { text: string; right?: boolean }) => (
    <View style={{ position: "absolute", top: 10, ...(one.right ? { right: 10 } : { left: 10 }), height: 22, paddingHorizontal: 9, borderRadius: 11, justifyContent: "center", pointerEvents: "none", backgroundColor: "#000000a6" }}><Text style={{ fontSize: 12, color: "#ffffff" }}>{one.text}</Text></View>
  );
  /** 省了多少，写得最大。 */
  const big = () => {
    const t = now();
    if (!t?.size || !pic().size || job() === "watermark") return "";
    return change(pic().size!, t.size);
  };
  const said = () => {
    const [t, p] = [now(), pic()];
    const old = p.size ? `${sizeText(p.size)}${say("，", ", ")}${p.width} × ${p.height}` : "";
    const why = madeOf(p.path)?.failed ?? p.failed ?? t?.failed ?? (fits(p.path) ? problem() : say("此操作不支持这种格式，请先在“转换”中转换格式", "This task doesn’t support this format. Use Convert first."));
    if (why) return { old, now: why };
    if (!t) return { old, now: "" };
    if (!t.file) return { old, now: t.note ?? "" };
    return { old, now: say("处理后 ", "Result ") + (job() === "watermark" ? (t.note ?? "") : `${sizeText(t.size ?? 0)}${t.width ? `${say("，", ", ")}${t.width} × ${t.height}` : ""}${pdf() ? say("，PDF 中的一页", ", one page of the PDF") : ""}`) };
  };
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View onLayout={({ bounds }) => room.set(bounds.size)} style={{ flex: 1, minHeight: 0, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: props.over ? accent() : "transparent", backgroundColor: page().selected }}>
        <If when={room().width > 0 ? shown() : null} else={<If when={pic().failed}><Nothing symbol="exclamationmark.triangle" title={say("无法打开这张图片", "Can’t open this image")} note={pic().failed} /></If>}>
          {(v) => (
            <View style={{ ...box(), borderRadius: 4, overflow: "hidden" }}>
              <View role="button" accessibilityLabel={spot() ? say("查看整张", "Show the whole image") : say("放大查看细节", "Zoom in on the details")} onPress={press} style={{ width: box().width, height: box().height, cursor: spot() ? "zoom-out" : "zoom-in" }}>
                <Image src={compare() ? v().before : v().after} fadeDuration={0} style={{ ...box(), objectFit: "fill", pointerEvents: "none" }} />
                <If when={compare()}>
                  <View style={{ position: "absolute", top: 0, bottom: 0, left: split() * box().width, right: 0, overflow: "hidden", pointerEvents: "none" }}>
                    <Image src={v().after} fadeDuration={0} style={{ position: "absolute", top: 0, left: -split() * box().width, ...box(), objectFit: "fill" }} />
                  </View>
                </If>
              </View>
              <If when={compare()}>
                <If when={split() > 0.16}><Tag text={say("原图", "Original")} /></If>
                <If when={split() < 0.84}><Tag right text={say("处理后", "Result")} /></If>
                <View
                  {...pan}
                  role="adjustable"
                  accessibilityLabel={say("拖动以对比原图和处理后的图片", "Drag to compare the original and the result")}
                  accessibilityValue={{ now: Math.round(split() * 100), min: 0, max: 100 }}
                  accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
                  onAccessibilityAction={(e: { actionName: string }) => split.set(Math.min(1, Math.max(0, split() + (e.actionName === "increment" ? 0.1 : -0.1))))}
                  style={{ position: "absolute", top: 0, bottom: 0, left: split() * box().width - 17, width: 34, alignItems: "center", justifyContent: "center", cursor: "ew-resize" }}
                >
                  <View style={{ position: "absolute", top: 0, bottom: 0, left: 16, width: 2, backgroundColor: "#ffffff", boxShadow: "0 0 4px rgba(0, 0, 0, 0.5)" }} />
                  <View style={{ width: 30, height: 30, borderRadius: 15, flexDirection: "row", gap: 3, alignItems: "center", justifyContent: "center", backgroundColor: "#ffffff", boxShadow: "0 1px 6px rgba(0, 0, 0, 0.4)" }}>
                    <View style={{ width: 2, height: 11, borderRadius: 1, backgroundColor: "#55555a" }} />
                    <View style={{ width: 2, height: 11, borderRadius: 1, backgroundColor: "#55555a" }} />
                  </View>
                </View>
              </If>
            </View>
          )}
        </If>
        <If when={trying()}>
          <View style={{ position: "absolute", bottom: 10, height: 24, paddingHorizontal: 11, borderRadius: 12, justifyContent: "center", pointerEvents: "none", backgroundColor: "#000000a6" }}><Text accessibilityLiveRegion="polite" style={{ fontSize: 12, color: "#ffffff" }}>{say("正在生成预览…", "Generating preview…")}</Text></View>
        </If>
      </View>
      <View style={{ minHeight: 54, paddingVertical: 8, paddingHorizontal: 4, gap: 16, flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{said().old ? say(`原图 ${said().old}`, `Original ${said().old}`) : ""}</Text>
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, numberOfLines: 2, fontVariant: ["tabular-nums"], color: page().text }}>{said().now}</Text>
        </View>
        <Text style={{ fontSize: 24, fontWeight: 700, numberOfLines: 1, fontVariant: ["tabular-nums"], color: accent() }}>{big()}</Text>
        <If when={shown()}><Act title={spot() ? say("查看整张", "Whole image") : say("查看细节", "Details")} symbol={spot() ? "arrow.down.right.and.arrow.up.left" : "plus.magnifyingglass"} on={spot() !== null} onPress={() => spot.set(spot() ? null : [0.5, 0.5])} /></If>
      </View>
    </View>
  );
}
