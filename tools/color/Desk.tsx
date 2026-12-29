// 颜色的主窗口：左边是取过的颜色和一条条色板，右边把选中的铺成一大块，下面是全部写法和对比度。
import { accent, Act, BAR, copyText, Desk, DeskBar, fade, files, inkOn, Nothing, page, perform, say, Segments, Sheet, toast } from "atlas-sdk";
import { computed, Image, type InputRef, type JSX, keymap, platform, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { formats, isWide, parseColor } from "../shared/color";
import { here } from "../shared/paths";
import { addPalette, changePalette, forget, type Found, fromScreen, hex, IMAGES, isImage, judge, lines, type Palette, palettes, pick, picked, readImage, remember, removePalette, typed, variables, written } from "./store";

/** 取色和读图片只有 Mac 能用；只有图标的按钮在别处没有图标，要写字。 */
const mac = platform.os === "macos";
const EDGE = 22;
interface Chosen {
  color: string;
  /** 在哪个色板里选的。 */
  palette?: string;
}
/** 半透明的先叠在白底上，再挑上面的字用什么颜色。 */
const inkFor = (color: string) => inkOn(judge(color, "#fff")!.front);
const Title = (props: { children: string }) => <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

export function Swatches(props: { /** 一打开就看这个颜色。 */ start?: string }) {
  const given = untracked(() => props.start);
  const chosen = signal<Chosen | null>(given && parseColor(given) ? { color: given } : null);
  const found = signal<(Found & { name: string }) | null>(null);
  /** 正在给哪个色板起名字。 */
  const naming = signal<string | null>(null);
  const gone = signal<Palette | null>(null);
  const ready = resource(() => true, () => Promise.all([picked.ready, palettes.ready]).then(() => true));
  const width = signal(684);
  /** 窗口小的时候，顶上的按钮只留图标，输入框才放得下。 */
  const tight = () => width() < 600;
  let box: InputRef | undefined;

  const take = async () => {
    const color = await pick();
    if (color) chosen.set({ color });
  };
  const read = async (from: string) => {
    const next = await readImage(from);
    if (next) found.set({ ...next, name: isImage(from) ? here.nameOf(from).replace(/\.\w+$/, "") : say("图片的颜色", "Image colors") });
  };
  const choose = async () => {
    const [path] = await files.pick({ types: IMAGES });
    if (path) await read(path);
  };
  const fresh = async (colors: string[], name = say("新色板", "New palette")) => naming.set(await addPalette(name, colors));
  const put = (id: string, color: string) => changePalette(id, (p) => (p.colors.includes(color) ? p : { ...p, colors: [...p.colors, color] }));
  /** 从色板里选的就从色板拿掉，不然从取过的里删掉。 */
  const drop = async () => {
    const one = chosen();
    if (!one) return;
    chosen.set(null);
    await (one.palette ? changePalette(one.palette, (p) => ({ ...p, colors: p.colors.filter((c) => c !== one.color) })) : forget(one.color));
  };
  const menuFor = (palette: Palette): MenuItem[] => [
    { label: say("复制全部色号", "Copy all colors"), disabled: !palette.colors.length, onSelect: () => void perform(() => copyText(lines(palette.colors))) },
    { label: say("复制成 CSS 变量", "Copy as CSS variables"), disabled: !palette.colors.length, onSelect: () => void perform(() => copyText(variables(palette.colors))) },
    { type: "separator" },
    { label: say("改名", "Rename"), onSelect: () => naming.set(palette.id) },
    { label: say("删掉色板", "Delete palette"), onSelect: () => void perform(async () => {
      if (chosen()?.palette === palette.id) chosen.set(null);
      await removePalette(palette.id);
      gone.set(palette);
    }) },
  ];
  const undo = () => perform(async () => {
    const old = gone();
    gone.set(null);
    if (old) await palettes.set([old, ...palettes()]);
  });

  const always = { when: "always", scope: "window" } as const;
  /** 正在打字时，这些键归输入框。 */
  const quiet = { when: "notEditing", scope: "window" } as const;
  keymap.bind("mod+n", () => box?.focus(), always);
  if (mac) keymap.bind("mod+p", () => void perform(take), always);
  keymap.bind("mod+c", () => { const one = chosen(); if (one) void perform(() => copyText(written(one.color))); }, quiet);
  keymap.bind("backspace", () => void perform(drop), quiet);
  keymap.bind("escape", () => (naming() ? naming.set(null) : chosen.set(null)), always);

  const bare = () => !picked().length && !palettes().length && !found() && !chosen();
  return (
    <Desk>
      <View style={{ flex: 1, flexDirection: "row" }} onFileDrop={({ uris }) => { const path = uris.map(here.pathOf).find(isImage); if (mac && path) void perform(() => read(path)); }}>
        <View style={{ flex: 1 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
          <DeskBar clear title={say("颜色", "Color")}>
            <Typing handle={(node) => (box = node)} done={(color) => perform(async () => { await remember(color); chosen.set({ color }); })} />
            <If when={mac}>
              <Act bare={tight()} title={say("从图片取", "From an image")} symbol="photo" onPress={() => Menu.popup([
                { label: say("选一张图片", "Choose an image"), onSelect: () => void perform(choose) },
                { label: say("用剪贴板里的图片", "Use the clipboard image"), onSelect: () => void perform(() => read("clipboard")) },
                { label: say("从屏幕上框一块", "Capture part of the screen"), onSelect: () => void perform(() => read("screen")) },
              ])} />
              <Act strong bare={tight()} title={say("取色", "Pick")} symbol="eyedropper" onPress={() => perform(take)} />
            </If>
          </DeskBar>
          <If when={!bare()} else={
            <If when={ready()}>
              <Nothing
                symbol="paintpalette"
                title={say("还没有颜色", "No colors yet")}
                note={mac ? say("在屏幕上点一个，拖一张图片进来，或者在上面打一个色号", "Pick one from the screen, drop an image here, or type a color above") : say("在上面打一个色号，按回车就留下了", "Type a color above and press Return to keep it")}
              >
                <If when={mac}><Act title={say("在屏幕上取一个", "Pick from the screen")} onPress={() => perform(take)} /></If>
              </Nothing>
            </If>
          }>
            <Scroll style={{ flex: 1 }}>
              <View style={{ paddingHorizontal: EDGE, paddingTop: 6, paddingBottom: 28, gap: 26 }}>
                <If when={found()}>
                  {(image) => (
                    <FromImage
                      image={image()}
                      chosen={chosen()}
                      choose={(color) => chosen.set({ color })}
                      keep={() => perform(async () => { const { name, colors } = image(); found.set(null); await addPalette(name, colors.map((c) => c.color)); })}
                      close={() => found.set(null)}
                    />
                  )}
                </If>
                <View style={{ gap: 10 }}>
                  <Title>{mac ? say("取过的", "Picked") : say("留着的", "Kept")}</Title>
                  <If when={picked().length} else={<Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("还没有", "None yet")}</Text>}>
                    <View style={{ gap: 10, flexDirection: "row", flexWrap: "wrap" }}>
                      <Each of={picked()} key={(c) => c}>
                        {(color) => {
                          const on = () => chosen()?.color === color() && !chosen()?.palette;
                          return (
                            <View
                              role="button"
                              accessibilityLabel={written(color())}
                              accessibilityState={{ selected: on() }}
                              dragValue={color()}
                              dragPreview={<Held color={color()} />}
                              onPress={(event) => (event.clickCount === 2 ? void perform(() => copyText(written(color()))) : chosen.set({ color: color() }))}
                              hoverStyle={on() ? undefined : { boxShadow: `0 0 0 2.5px ${page().panel}, 0 0 0 4px ${fade(page().text, 0.35)}` }}
                              style={{ width: 52, height: 52, borderRadius: 15, backgroundColor: hex(color()), boxShadow: on() ? `0 0 0 2.5px ${page().panel}, 0 0 0 5px ${accent()}` : `inset 0 0 0 1px ${fade(page().text, 0.14)}` }}
                            />
                          );
                        }}
                      </Each>
                    </View>
                  </If>
                </View>
                <View style={{ gap: 16 }}>
                  <View style={{ height: 28, flexDirection: "row", alignItems: "center" }}>
                    <Title>{say("色板", "Palettes")}</Title>
                    <Act title={say("新色板", "New palette")} symbol="plus" onPress={() => perform(() => fresh([]))} />
                  </View>
                  <If when={!palettes().length}><Text style={{ fontSize: 12, lineHeight: 18, color: page().sub }}>{say("把常一起用的颜色放成一条，能一次全部复制", "Keep colors you use together in one strip and copy them all at once")}</Text></If>
                  <Each of={palettes()} key={(p) => p.id}>
                    {(palette) => (
                      <Strip
                        palette={palette()}
                        chosen={chosen()?.palette === palette().id ? chosen()!.color : null}
                        choose={(color) => chosen.set({ color, palette: palette().id })}
                        naming={naming() === palette().id}
                        named={(name) => { naming.set(null); if (name.trim()) void perform(() => changePalette(palette().id, (p) => ({ ...p, name: name.trim() }))); }}
                        put={(color) => perform(() => put(palette().id, color))}
                        menu={menuFor(palette())}
                      />
                    )}
                  </Each>
                </View>
              </View>
            </Scroll>
          </If>
          <If when={gone()}>
            {(old) => (
              <View role="alert" style={{ minHeight: 46, paddingHorizontal: EDGE, gap: 10, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
                <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: page().text }}>{say(`删掉了色板“${old().name}”`, `Deleted the palette “${old().name}”`)}</Text>
                <Act title={say("放回来", "Undo")} onPress={undo} />
                <Act title={say("好", "OK")} onPress={() => gone.set(null)} />
              </View>
            )}
          </If>
        </View>
        <If when={!bare()}>
          <View style={{ width: 316, borderLeftWidth: 1, borderColor: page().shore }}>
            <If when={chosen()} else={
              <View style={{ flex: 1, padding: 34, justifyContent: "center" }}><Text style={{ fontSize: 13, lineHeight: 20, textAlign: "center", color: page().sub }}>{say("点一个颜色，看它的全部写法，和放在别的颜色上清不清楚", "Click a color to see every way of writing it, and how it reads against another")}</Text></View>
            }>
              {(one) => (
                <About
                  one={one()}
                  palettes={palettes()}
                  put={(id) => perform(() => put(id, one().color))}
                  fresh={() => perform(() => fresh([one().color]))}
                  drop={one().palette || picked().includes(one().color) ? () => perform(drop) : undefined}
                  swap={(color) => perform(async () => { await remember(color); chosen.set({ color }); })}
                />
              )}
            </If>
          </View>
        </If>
      </View>
    </Desk>
  );
}

/** 打一个颜色留下来，前面的圆点边打边变。 */
function Typing(props: { handle: (input: InputRef) => void; done: (color: string) => unknown }) {
  const text = signal("");
  const focused = signal(false);
  const submit = () => {
    if (!text().trim()) return;
    const color = typed(text());
    if (!color) return void toast(say("认不出这个颜色", "Not a color"), true);
    text.set("");
    props.done(color);
  };
  return (
    <View style={{ flexShrink: 1, width: 210, height: 28, paddingHorizontal: 9, gap: 7, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${fade(accent(), 0.55)}` : "none" }}>
      <Dot color={typed(text())} />
      <Input
        ref={(node) => props.handle(node)}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={say("打一个颜色", "Type a color")}
        placeholder={say("打一个颜色，按回车", "Type a color, then Return")}
        value={text()}
        onChange={({ value }) => text.set(value)}
        onSubmit={submit}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        style={{ flex: 1, height: 26, fontSize: 13, color: page().text, placeholderColor: page().sub }}
      />
    </View>
  );
}
const Dot = (props: { color: string | null }) => <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderStyle: props.color ? "solid" : "dashed", borderColor: fade(page().text, props.color ? 0.2 : 0.45), backgroundColor: props.color ? hex(props.color) : "transparent" }} />;

/** 拖着的时候跟着指针的一小块。 */
const Held = (props: { color: string }) => <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: hex(props.color), boxShadow: "0 6px 18px rgba(0, 0, 0, 0.3)" }} />;

/** 色条里的一格。选中的中间有个点，不然相邻的颜色会盖住边框。 */
function Cell(props: { color: string; on: boolean; grow?: number; text?: string; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={written(props.color)}
      accessibilityState={{ selected: props.on }}
      dragValue={props.color}
      dragPreview={<Held color={props.color} />}
      onPress={props.onPress}
      style={{ flexGrow: props.grow ?? 1, flexBasis: 0, minWidth: 10, alignItems: "center", justifyContent: "flex-end", backgroundColor: hex(props.color) }}
    >
      <If when={props.on}><View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: inkFor(props.color) }} /></View></If>
      <If when={props.text}>{(text) => <Text style={{ paddingBottom: 6, fontSize: 11, numberOfLines: 1, color: inkFor(props.color) }}>{text()}</Text>}</If>
    </View>
  );
}
const EDGED = () => ({ borderRadius: 14, overflow: "hidden", flexDirection: "row", boxShadow: `0 0 0 1px ${fade(page().text, 0.1)}` }) as const;

function Strip(props: { palette: Palette; chosen: string | null; choose: (color: string) => void; naming: boolean; named: (name: string) => void; put: (color: string) => unknown; menu: MenuItem[] }) {
  return (
    <View style={{ gap: 6 }} onContextMenu={(event) => void Menu.popup(props.menu, event.pagePosition)} onDrop={({ value }) => void props.put(String(value))} class="data-drag-over:opacity-60">
      <View style={{ height: 28, gap: 8, flexDirection: "row", alignItems: "center" }}>
        <If when={props.naming} else={<Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{props.palette.name}</Text>}>
          <Naming value={props.palette.name} done={props.named} />
        </If>
        <Act bare={mac} symbol="ellipsis" title={say("更多", "More")} onPress={() => Menu.popup(props.menu)} />
      </View>
      <If when={props.palette.colors.length} else={
        <View style={{ height: 64, borderRadius: 14, borderWidth: 1, borderStyle: "dashed", borderColor: fade(page().sub, 0.5), alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 12, color: page().sub }}>{say("把颜色拖进来", "Drag colors here")}</Text></View>
      }>
        <View style={{ height: 64, ...EDGED() }}>
          <Each of={props.palette.colors} key={(c) => c}>{(color) => <Cell color={color()} on={props.chosen === color()} text={props.palette.colors.length <= 7 ? hex(color()) : undefined} onPress={() => props.choose(color())} />}</Each>
        </View>
      </If>
    </View>
  );
}
function Naming(props: { value: string; done: (name: string) => void }) {
  const name = signal(untracked(() => props.value));
  return (
    <Input
      autoFocus
      autoCorrect={false}
      accessibilityLabel={say("色板的名字", "Palette name")}
      value={name()}
      onChange={({ value }) => name.set(value)}
      onSubmit={() => props.done(name())}
      onBlur={() => props.done(name())}
      style={{ flex: 1, height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, backgroundColor: page().selected }}
    />
  );
}

/** 刚从图片里取出来的，每种颜色占多少就画多宽。 */
function FromImage(props: { image: Found & { name: string }; chosen: Chosen | null; choose: (color: string) => void; keep: () => unknown; close: () => void }) {
  return (
    <Sheet style={{ padding: 14, gap: 14, flexDirection: "row" }}>
      <Image src={props.image.image} style={{ width: 96, height: 96, borderRadius: 9, objectFit: "contain" }} />
      <View style={{ flex: 1, gap: 12, justifyContent: "center" }}>
        <View style={{ height: 28, gap: 8, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{props.image.name}</Text>
          <Act title={say("存成色板", "Save as a palette")} onPress={props.keep} />
          <Act bare symbol="xmark" title={say("收起", "Close")} onPress={props.close} />
        </View>
        <View style={{ height: 52, ...EDGED(), borderRadius: 11 }}>
          <Each of={props.image.colors} key={(c) => c.color}>{(one) => <Cell color={one().color} grow={one().part} on={!props.chosen?.palette && props.chosen?.color === one().color} onPress={() => props.choose(one().color)} />}</Each>
        </View>
      </View>
    </Sheet>
  );
}

/** 选中的颜色：上面一大块，下面点哪一行就复制哪种写法。 */
function About(props: { one: Chosen; palettes: Palette[]; put: (id: string) => unknown; fresh: () => unknown; drop?: () => unknown; swap: (color: string) => unknown }) {
  const color = () => props.one.color;
  const ink = () => inkFor(color());
  const text = () => written(color());
  const all = computed(() => formats(parseColor(color())!));
  return (
    <View style={{ flex: 1 }}>
      <View testID="plate" style={{ height: 140, backgroundColor: hex(color()) }}>
        <TitleBar style={{ height: BAR }} />
        <View style={{ flex: 1, padding: 18, justifyContent: "flex-end" }}><Text style={{ userSelect: "text", fontSize: text().length > 20 ? 15 : 26, fontWeight: 700, color: ink() }}>{text()}</Text></View>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 16, gap: 18 }}>
          <View style={{ gap: 8, flexDirection: "row" }}>
            <Act strong title={say("复制", "Copy")} onPress={() => perform(() => copyText(text()))} />
            <Act title={say("放进色板", "Add to palette")} onPress={() => Menu.popup([
              ...props.palettes.map((p) => ({ label: p.name, checked: p.colors.includes(color()), onSelect: () => void props.put(p.id) })),
              ...(props.palettes.length ? [{ type: "separator" } as const] : []),
              { label: say("新色板", "New palette"), onSelect: () => void props.fresh() },
            ])} />
            <View style={{ flex: 1 }} />
            <If when={props.drop}>{(drop) => <Act bare={mac} symbol="trash" title={props.one.palette ? say("从色板拿掉", "Remove from palette") : say("删掉", "Remove")} onPress={() => drop()()} />}</If>
          </View>
          <View style={{ marginHorizontal: -8 }}>
            <Each of={all()} key={(f) => f.name}>
              {(f) => (
                <View role="button" accessibilityLabel={say(`复制 ${f().name}：${f().text}`, `Copy ${f().name}: ${f().text}`)} onPress={() => void perform(() => copyText(f().text))} hoverStyle={{ backgroundColor: page().selected }} style={{ minHeight: 28, paddingHorizontal: 8, paddingVertical: 5, gap: 8, borderRadius: 8, flexDirection: "row" }}>
                  <Text style={{ width: 72, fontSize: 12, lineHeight: 18, color: page().sub }}>{f().name}</Text>
                  <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: page().text }}>{f().text}</Text>
                </View>
              )}
            </Each>
            <If when={isWide(parseColor(color())!)}><Text style={{ paddingHorizontal: 8, paddingTop: 6, fontSize: 12, lineHeight: 18, color: page().sub }}>{say("普通屏幕显示不出这么艳的颜色，HEX、RGB、HSL、HWB 和 UIKit 写的是最接近的", "Ordinary screens can’t show a color this vivid. HEX, RGB, HSL, HWB and UIKit give the nearest one")}</Text></If>
          </View>
          <Together color={color()} swap={props.swap} />
        </View>
      </Scroll>
    </View>
  );
}

const Row = (props: { children?: JSX.Element }) => <View style={{ minHeight: 28, gap: 8, flexDirection: "row", alignItems: "center" }}>{props.children}</View>;
/** 和另一个颜色放一起，字清不清楚。 */
function Together(props: { color: string; swap: (color: string) => unknown }) {
  const as = signal<"front" | "back">("front");
  const other = signal("#ffffff");
  const two = computed(() => (as() === "front" ? judge(props.color, other()) : judge(other(), props.color)));
  return (
    <View style={{ paddingTop: 16, gap: 12, borderTopWidth: 1, borderColor: page().shore }}>
      <Title>{say("字看不看得清", "Is text readable?")}</Title>
      <View style={{ flexDirection: "row" }}><Segments label={say("这个颜色用来", "Use this color for")} value={as()} options={[{ value: "front", title: say("当文字", "Text") }, { value: "back", title: say("当底色", "Background") }]} onChange={as.set} /></View>
      <Row>
        <Dot color={typed(other())} />
        <Text style={{ fontSize: 12, color: page().sub }}>{as() === "front" ? say("底色", "Background") : say("文字", "Text")}</Text>
        <Input autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("另一个颜色", "The other color")} value={other()} onChange={({ value }) => other.set(value)} style={{ flex: 1, height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, backgroundColor: page().selected }} />
        <If when={mac}><Act bare symbol="eyedropper" title={say("在屏幕上取另一个颜色", "Pick the other color from the screen")} onPress={() => perform(async () => { const color = await fromScreen(); if (color) other.set(written(color)); })} /></If>
      </Row>
      <If when={two()} else={<Text style={{ fontSize: 13, color: page().text }}>{say("认不出另一个颜色", "The other one is not a color")}</Text>}>
        {(now) => (
          <View style={{ gap: 12 }}>
            <View style={{ padding: 14, gap: 4, borderRadius: 12, backgroundColor: now().back, boxShadow: `inset 0 0 0 1px ${fade(page().text, 0.14)}` }}>
              <Text style={{ fontSize: 22, fontWeight: 600, color: now().front }}>{say("大字这样", "Large text")}</Text>
              <Text style={{ fontSize: 13, lineHeight: 19, color: now().front }}>{say("正文这样，看看能不能轻松读完这一行", "Body text looks like this. See if it reads easily")}</Text>
            </View>
            <Text accessibilityLiveRegion="polite" testID="verdict" style={{ fontSize: 14, fontWeight: 600, color: page().text }}>{now().text}</Text>
            <If when={now().better}>
              {(better) => (
                <Row>
                  <Dot color={better()} />
                  <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: page().text }}>{say(`文字换成 ${better()} 就合格`, `Text in ${better()} would pass`)}</Text>
                  <Act title={say("用它", "Use it")} onPress={() => (as() === "front" ? props.swap(better()) : other.set(better()))} />
                </Row>
              )}
            </If>
          </View>
        )}
      </If>
    </View>
  );
}
