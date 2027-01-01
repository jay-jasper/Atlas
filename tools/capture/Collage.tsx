// 拼图：左边是拼好的样子，右边挑横竖、间距、背景，排先后。先看效果，再复制或者存。
import { accent, Act, Desk, DeskBar, fade, Nothing, page, perform, program, say, Segments, setting, Symbol, toast, Toggle } from "atlas-sdk";
import { effect, Image, type JSX, resource, Scroll, signal, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { Backs } from "../shared/style";
import { edit } from "./flow";
import { load, picture } from "./shots";
import { MOST, swapped } from "./wall";

const look = saved("collage", { across: true, gap: 12, around: false, back: "#FFFFFF" });

export function Collage(props: { files: string[] }) {
  const all = signal(props.files.slice(0, MOST));
  const image = signal("");
  const problem = signal("");
  const ask = <T,>(what: string) => program.json<T>("wall", [what], { input: JSON.stringify({ ...look(), files: all(), plain: setting("plain") === true }), seconds: 60 });
  const set = (next: Partial<ReturnType<typeof look>>) => void look.set({ ...look(), ...next });
  let round = 0;
  let later: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    look();
    const enough = all().length > 1;
    const mine = ++round;
    clearTimeout(later);
    if (!enough) return;
    // 拖间距时不用每一格都画一遍
    later = setTimeout(() => ask<string>("collage").then((made) => mine === round && (image.set(made), problem.set("")), (error: Error) => mine === round && problem.set(error.message)), 60);
  });
  const ready = () => all().length > 1 && !problem();
  return (
    <Desk>
      <DeskBar clear title={say("拼成一张", "Combine")} note={say(`${all().length} 张`, `${all().length} images`)}>
        <Act disabled={!ready()} title={say("标注", "Annotate")} symbol="pencil.tip.crop.circle" onPress={() => perform(async () => edit(await ask<string>("collage-save")))} />
        <Act disabled={!ready()} title={say("保存", "Save")} symbol="square.and.arrow.down" onPress={() => perform(async () => (await ask("collage-save"), toast(say("已保存到截图墙", "Saved to the capture wall")), await load()))} />
        <Act strong disabled={!ready()} title={say("复制", "Copy")} symbol="doc.on.doc" onPress={() => perform(async () => (await ask("collage-copy"), toast(say("已复制", "Copied"))))} />
      </DeskBar>
      <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
        <View style={{ flex: 1, padding: 26 }}>
          <If when={all().length > 1} else={<Nothing symbol="rectangle.split.2x1" title={say("请至少选择两张图片", "Choose at least two images")} note={say("返回截图墙，按住 ⌘ 可选择多张", "On the capture wall, hold ⌘ to select more")} />}>
            <If when={!problem()} else={<Nothing symbol="exclamationmark.triangle" title={say("无法拼合", "Couldn’t combine these images")} note={problem()} />}>
              <If when={image()}>{(src) => <Image src={src()} accessibilityLabel={say("预览", "Preview")} style={{ flex: 1, objectFit: "contain" }} />}</If>
            </If>
          </If>
        </View>
        <View style={{ width: 268, borderLeftWidth: 1, borderColor: page().shore }}>
          <Scroll style={{ flex: 1 }}>
            <View style={{ padding: 20, gap: 20 }}>
              <Part title={say("排列方式", "Layout")}>
                <View style={{ flexDirection: "row" }}>
                  <Segments label={say("排列方式", "Layout")} value={look().across ? "across" : "down"} options={[{ value: "across", title: say("横排", "Side by side") }, { value: "down", title: say("竖排", "Stacked") }]} onChange={(way) => set({ across: way === "across" })} />
                </View>
              </Part>
              <Part title={say("间距", "Spacing")} value={String(look().gap)}>
                <Slider
                  accessibilityLabel={say("间距", "Spacing")}
                  min={0} max={60} step={2} value={look().gap}
                  onChange={({ value }) => set({ gap: value as number })}
                  trackStyle={{ height: 20, justifyContent: "center" }}
                  indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: page().shore }}
                  rangeStyle={{ borderRadius: 2, backgroundColor: accent() }}
                  thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: page().land, boxShadow: `0 0 0 1px ${fade(page().text, 0.2)}, 0 1px 3px rgba(0, 0, 0, 0.2)` }}
                />
                <Toggle label={say("四周留边", "Add space around edges")} value={look().around} onChange={(around) => set({ around })} />
              </Part>
              <Part title={say("背景", "Background")}><Backs image value={look().back} onChange={(back) => set({ back })} /></Part>
              <Part title={say("顺序", "Order")}>
                <View role="group" accessibilityLabel={say("顺序", "Order")} style={{ gap: 4 }}>
                  <Each of={all()} key={(path) => path}>
                    {(path, at) => (
                      <View role="group" accessibilityLabel={nameOf(path())} style={{ height: 46, gap: 4, flexDirection: "row", alignItems: "center" }}>
                        <Text style={{ width: 18, fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{String(at() + 1)}</Text>
                        <Small path={path()} />
                        <View style={{ flex: 1 }} />
                        <Act bare disabled={at() === 0} title={say("前移", "Move earlier")} symbol="chevron.up" onPress={() => all.set(swapped(all(), at(), -1))} />
                        <Act bare disabled={at() === all().length - 1} title={say("后移", "Move later")} symbol="chevron.down" onPress={() => all.set(swapped(all(), at(), 1))} />
                        <Act bare title={say("移除这张图片", "Remove this image")} symbol="xmark" onPress={() => all.set(all().filter((one) => one !== path()))} />
                      </View>
                    )}
                  </Each>
                </View>
              </Part>
            </View>
          </Scroll>
        </View>
      </View>
    </Desk>
  );
}
function Part(props: { title: string; value?: string; children?: JSX.Element | JSX.Element[] }) {
  return (
    <View style={{ gap: 9 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ fontSize: 12, fontWeight: 600, color: page().sub }}>{props.title}</Text>
        <If when={props.value}>{(value) => <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{value()}</Text>}</If>
      </View>
      {props.children}
    </View>
  );
}
function Small(props: { path: string }) {
  const src = resource(() => picture(props.path));
  return (
    <View style={{ width: 62, height: 40, borderRadius: 6, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: page().water, boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}` }}>
      <If when={src()} else={<Symbol name="photo" size={13} />}>{(data) => <Image src={data()} style={{ width: 62, height: 40, objectFit: "cover", objectPosition: "top" }} />}</If>
    </View>
  );
}
