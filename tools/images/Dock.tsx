// 窗口下面那条：这件活能调的，最右边是动手的按钮和做完的结果。
import { accent, Act, fade, files as dialogs, page, perform, say, Segments, Symbol, Toggle } from "atlas-sdk";
import { type JSX, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Device } from "../shared/Device";
import { nameOf, reveal } from "../shared/files";
import { sizeText } from "../shared/units";
import { busy, cancel, convert, failed, go, job, made, mark, outs, pdf, ready, shrink, take, tally } from "./work";

const setConvert = (next: Partial<ReturnType<typeof convert>>) => void convert.set({ ...convert(), ...next });
const setShrink = (next: Partial<ReturnType<typeof shrink>>) => void shrink.set({ ...shrink(), ...next });
const setMark = (next: Partial<ReturnType<typeof mark>>) => void mark.set({ ...mark(), ...next });

function Knob(props: { label: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, color: page().sub }}>{props.label}</Text>
      <View style={{ minHeight: 28, gap: 8, flexDirection: "row", alignItems: "center" }}>{props.children}</View>
    </View>
  );
}
function Box(props: { label: string; id: string; value: string; width: number; hint?: string; onChange: (value: string) => void }) {
  return (
    <Input
      testID={props.id} accessibilityLabel={props.label} placeholder={props.hint} autoCorrect={false} autoCapitalize="none" value={props.value} onChange={({ value }) => props.onChange(value)}
      style={{ width: props.width, height: 28, paddingHorizontal: 10, borderRadius: 9, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
    />
  );
}
const Unit = (props: { children: string }) => <Text style={{ fontSize: 13, color: page().text }}>{props.children}</Text>;

export function Dock() {
  return (
    <View style={{ paddingHorizontal: 24, paddingTop: 14, paddingBottom: 16, gap: 24, flexDirection: "row", alignItems: "flex-end", borderTopWidth: 1, borderColor: page().shore, backgroundColor: page().water }}>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: 22, rowGap: 12, opacity: busy() ? 0.45 : 1, pointerEvents: busy() ? "none" : "auto" }}>
        <If when={job() === "convert"}><Converting /></If>
        <If when={job() === "shrink"}><Shrinking /></If>
        <If when={job() === "watermark"}><Marking /></If>
      </View>
      <Start />
    </View>
  );
}

function Converting() {
  return (
    <>
      <Knob label={say("转换为", "Convert to")}>
        <Segments label={say("转换为", "Convert to")} value={convert().to} options={["jpg", "png", "heic", "avif", "tiff", "pdf"].map((value) => ({ value, title: value.toUpperCase() }))} onChange={(to) => setConvert({ to })} />
      </Knob>
      <If when={convert().to !== "png" && convert().to !== "tiff"}>
        <Knob label={say("画质", "Quality")}>
          <Segments label={say("画质", "Quality")} value={convert().quality} options={[{ value: "0.95", title: say("最好", "Best") }, { value: "0.85", title: say("推荐", "Recommended") }, { value: "0.6", title: say("更小", "Smaller") }]} onChange={(quality) => setConvert({ quality })} />
        </Knob>
      </If>
      <Knob label={say("尺寸", "Size")}>
        <Device
          label={say("尺寸", "Size")} value={convert().resize}
          options={[{ value: "none", title: say("不变", "Keep") }, { value: "longest", title: say("长边不超过", "Longest side") }, { value: "percent", title: say("缩小到", "Scale to") }]}
          onChange={(resize) => setConvert({ resize, amount: resize === "percent" ? "50" : "1920" })}
        />
        <If when={convert().resize !== "none"}>
          <Box id="amount" label={say("数值", "Value")} width={66} value={convert().amount} onChange={(amount) => setConvert({ amount })} />
          <Unit>{convert().resize === "percent" ? "%" : say("像素", "px")}</Unit>
        </If>
      </Knob>
      <Knob label={say("位置和拍摄信息", "Location and camera details")}>
        <Toggle bare label={say("移除位置和拍摄信息", "Remove location and camera details")} value={convert().strip} onChange={(strip) => setConvert({ strip })} />
        <Unit>{convert().strip ? say("移除", "Remove") : say("保留", "Keep")}</Unit>
      </Knob>
    </>
  );
}

function Shrinking() {
  return (
    <>
      <Knob label={say("画质", "Quality")}>
        <Segments label={say("画质", "Quality")} value={shrink().quality} options={[{ value: "0.85", title: say("看不出差别", "No visible difference") }, { value: "0.72", title: say("推荐", "Recommended") }, { value: "0.5", title: say("更小", "Smaller") }]} onChange={(quality) => setShrink({ quality })} />
      </Knob>
      <Knob label={say("每张不超过", "Keep each under")}>
        <Box id="limit" label={say("每张大小上限（KB），留空则不限制", "Size limit per image in KB. Leave empty for no limit.")} width={76} hint={say("不限", "Any")} value={shrink().limit} onChange={(limit) => setShrink({ limit })} />
        <Unit>KB</Unit>
      </Knob>
      <Knob label={say("原图", "Originals")}>
        <Toggle bare label={say("替换原图", "Replace the originals")} value={shrink().replace} onChange={(replace) => setShrink({ replace })} />
        <Unit>{shrink().replace ? say("替换，原图移到废纸篓", "Replace and move to Trash") : say("保留，另存一份", "Keep and save a copy")}</Unit>
      </Knob>
    </>
  );
}

const PLACES: [string, string, string][] = [["top-left", "左上", "Top left"], ["top", "顶部居中", "Top center"], ["top-right", "右上", "Top right"], ["left", "左侧居中", "Left"], ["center", "正中", "Center"], ["right", "右侧居中", "Right"], ["bottom-left", "左下", "Bottom left"], ["bottom", "底部居中", "Bottom center"], ["bottom-right", "右下", "Bottom right"]];
/** 放在哪：一张缩小的图，点哪格就放哪。 */
function Spots() {
  const Cell = (props: { id: string; name: string }) => {
    const on = () => mark().place === props.id;
    return (
      <View role="radio" accessibilityLabel={props.name} accessibilityState={{ checked: on() }} onPress={() => setMark({ place: props.id })} hoverStyle={{ backgroundColor: fade(accent(), 0.22) }} style={{ width: 27, height: 19, alignItems: "center", justifyContent: "center", borderRadius: 4 }}>
        <View style={{ width: on() ? 17 : 5, height: on() ? 8 : 5, borderRadius: on() ? 3 : 3, backgroundColor: on() ? accent() : fade(page().sub, 0.55) }} />
      </View>
    );
  };
  return (
    <View role="radiogroup" accessibilityLabel={say("位置", "Position")} style={{ width: 89, padding: 3, borderRadius: 9, flexDirection: "row", flexWrap: "wrap", backgroundColor: page().selected }}>
      <Each of={PLACES}>{(p) => <Cell id={p()[0]} name={say(p()[1], p()[2])} />}</Each>
    </View>
  );
}
const INKS: [string, string, string][] = [["#FFFFFF", "白", "White"], ["#000000", "黑", "Black"], ["#E5484D", "红", "Red"]];
function Marking() {
  const logo = () => perform(async () => {
    const [path] = await dialogs.pick({ types: ["png", "jpg", "jpeg", "heic", "webp", "tiff"] });
    if (path) setMark({ logo: path });
  });
  return (
    <>
      <Knob label={say("位置", "Position")}>
        <View style={{ gap: 6 }}>
          <Spots />
          <Act title={say("平铺", "Tile")} on={mark().place === "tile"} onPress={() => setMark({ place: mark().place === "tile" ? "bottom-right" : "tile" })} />
        </View>
      </Knob>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: 22, rowGap: 12 }}>
        <Knob label={say("类型", "Type")}>
          <Segments label={say("类型", "Type")} value={mark().kind} options={[{ value: "text", title: say("文字", "Text") }, { value: "image", title: say("图片", "Image") }]} onChange={(kind) => setMark({ kind })} />
          <If when={mark().kind === "text"} else={<Act title={mark().logo ? nameOf(mark().logo) : say("选择图片…", "Choose an image…")} symbol="photo" onPress={logo} />}>
            <Box id="text" label={say("水印文字", "Watermark text")} hint={say("水印文字", "Watermark text")} width={136} value={mark().text} onChange={(text) => setMark({ text })} />
            <View role="radiogroup" accessibilityLabel={say("颜色", "Color")} style={{ gap: 7, flexDirection: "row" }}>
              <Each of={INKS}>
                {(ink) => {
                  const on = () => mark().color === ink()[0];
                  return <View role="radio" accessibilityLabel={say(ink()[1], ink()[2])} accessibilityState={{ checked: on() }} onPress={() => setMark({ color: ink()[0] })} style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: ink()[0], boxShadow: on() ? `0 0 0 2px ${page().water}, 0 0 0 4px ${accent()}` : `0 0 0 1px ${fade(page().text, 0.3)}` }} />;
                }}
              </Each>
            </View>
          </If>
        </Knob>
        <Knob label={say("宽度占比", "Width")}>
          <Segments label={say("宽度占比", "Width")} value={mark().size} options={[["0.1", "10%"], ["0.2", "20%"], ["0.35", "35%"], ["0.6", "60%"]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={(size) => setMark({ size })} />
        </Knob>
        <Knob label={say("不透明度", "Opacity")}>
          <Segments label={say("不透明度", "Opacity")} value={mark().alpha} options={[{ value: "0.25", title: say("淡", "Faint") }, { value: "0.6", title: say("中", "Medium") }, { value: "1", title: say("不透明", "Solid") }]} onChange={(alpha) => setMark({ alpha })} />
        </Knob>
      </View>
    </>
  );
}

const images = (n: number) => `${n} image${n === 1 ? "" : "s"}`;
/** 动手、进度、结果。 */
function Start() {
  const n = () => ready().length;
  const title = () => pdf() ? say("合成一个 PDF", "Make one PDF") : job() === "convert" ? say(`转换 ${n()} 张`, `Convert ${images(n())}`) : job() === "shrink" ? say(`压缩 ${n()} 张`, `Compress ${images(n())}`) : say(`为 ${n()} 张添加水印`, `Watermark ${images(n())}`);
  const result = () => {
    const { good, bad, spared } = tally();
    const lost = bad ? say(`\n${bad} 张失败`, `\n${bad} failed`) : "";
    if (pdf()) return say(`PDF 已生成，共 ${made().length} 页`, `PDF created, ${made().length} page${made().length === 1 ? "" : "s"}`);
    if (!good) return bad ? say(`${bad} 张全部失败`, `${bad} failed`) : say("图片已经够小，未处理", "Already small enough, left unchanged");
    return say(`已完成 ${good} 张`, `${good} done`) + (spared > 0 && job() !== "watermark" ? say(`，节省 ${sizeText(spared)}`, `, ${sizeText(spared)} saved`) : "") + lost;
  };
  return (
    <View style={{ width: 184, gap: 9, alignItems: "flex-end" }}>
      <If when={busy()} else={
        <>
          <If when={failed() || made().length}><Text accessibilityLiveRegion="polite" style={{ fontSize: 13, lineHeight: 18, textAlign: "right", color: page().text }}>{failed() || result()}</Text></If>
          <If when={made().length} else={<Act strong title={title()} disabled={!n()} onPress={() => void go()} />}>
            <If when={outs().length}>
              <Act strong title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => reveal(undefined, outs()))} />
              <If when={!pdf()}><Act title={say("继续处理这些图片", "Continue with these")} onPress={() => take(outs(), true)} /></If>
            </If>
          </If>
        </>
      }>
        {(now) => (
          <>
            <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{[now().text, now().left].filter(Boolean).join("  ")}</Text>
            <View role="progressbar" accessibilityLabel={title()} accessibilityValue={{ now: Math.floor(now().at * 100), min: 0, max: 100 }} style={{ width: "100%", height: 6, borderRadius: 3, overflow: "hidden", backgroundColor: page().selected }}>
              <View style={{ height: 6, width: `${now().at * 100}%`, backgroundColor: accent() }} />
            </View>
            <Act title={say("取消", "Cancel")} onPress={cancel} />
          </>
        )}
      </If>
    </View>
  );
}
