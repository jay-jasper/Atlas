// 自己配的主题：五种颜色和字体，深浅各一版，能导出给别人。改的时候 Atlas 跟着变，所见就是所得。
import { readFile, writeFile } from "fs/promises";
import { colorScheme, signal, Text, View } from "nsh";
import { ColorArea, ColorPicker, ColorSlider, Input } from "nsh/base";
import { FileDialog } from "nsh/desktop";
import { isMyTheme, isPalette, type MyTheme, pref, setPref } from "../prefs";
import { chooseTheme, currentTheme, mineId, pageColors, skin } from "../state";
import { t } from "../text";
import { alpha, contrast, type Font, FONTS, over, type Palette, type Scheme, type Skin } from "../theme";
import { Button, Choice, fieldStyle, Group, Heading, Line } from "./parts";
import { accentOf } from "./parts";
import { Sure } from "./Pref";
import { ThemeCard } from "./Settings";

const PARTS = ["panel", "text", "sub", "selected", "accent"] as const;
const FILTERS = [{ name: "Atlas", extensions: ["json"] }];
/** 正在改哪一套。 */
const editing = signal<string | null>(null);

/** 从现在的样子开始配。半透明的先叠成看到的颜色。 */
const paletteOf = (of: Skin): Palette => {
  const base = over(of.colors.panel, 1, "#FFFFFF");
  return { panel: base, text: over(of.colors.text, 1, base), sub: over(of.colors.sub, 1, base), selected: over(of.colors.selected, 1, base), accent: over(accentOf(of), 1, base) };
};
const save = (next: MyTheme) => setPref("mine", pref("mine").some((one) => one.id === next.id) ? pref("mine").map((one) => (one.id === next.id ? next : one)) : [...pref("mine"), next]);
const add = (theme: Omit<MyTheme, "id">) => {
  const made = { ...theme, id: Date.now().toString(36) };
  save(made);
  chooseTheme(mineId(made));
  return made;
};
/** 别人给的文件：颜色都要对，多出来的不要。 */
export function readTheme(text: string): Omit<MyTheme, "id"> | null {
  try {
    const raw = JSON.parse(text) as { atlas?: unknown; theme?: MyTheme } | null;
    const it = raw?.atlas === "theme" ? raw.theme : undefined;
    if (!it || !isMyTheme({ ...it, id: "x" })) return null;
    const only = (one?: Palette) => one && isPalette(one) ? (Object.fromEntries(PARTS.map((part) => [part, one[part]])) as unknown as Palette) : undefined;
    const [light, dark] = [only(it.light), only(it.dark)];
    return { name: it.name.slice(0, 40), ...(it.font && Object.hasOwn(FONTS, it.font) && { font: it.font }), ...(light && { light }), ...(dark && { dark }) };
  } catch {
    return null;
  }
}

export function MyThemes() {
  const c = pageColors;
  const wrong = signal(false);
  const start = () => editing.set(add({ name: t("theme.new"), [skin().dark ? "dark" : "light"]: paletteOf(skin()) }).id);
  const load = async () => {
    const path = await FileDialog.openFile({ filters: FILTERS });
    if (!path) return;
    const found = await readFile(path, "utf8").then(readTheme, () => null);
    wrong.set(!found);
    if (found) add(found);
  };
  const now = () => pref("mine").find((one) => mineId(one) === currentTheme());
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}><Heading colors={c()}>{t("theme.mine")}</Heading></View>
        <Button colors={c()} title={t("theme.import")} onPress={() => void load()} />
        <Button colors={c()} title={t("theme.make")} onPress={start} />
      </View>
      <If when={wrong()}><Text style={{ fontSize: 12, color: c().text }}>{t("theme.wrong")}</Text></If>
      <If when={pref("mine").length} else={<Text style={{ fontSize: 12, color: c().sub }}>{t("theme.mineNote")}</Text>}>
        <View role="radiogroup" accessibilityLabel={t("theme.mine")} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(156px, 1fr))", gap: 16 }}>
          <Each of={pref("mine")} key={(one) => one.id}>{(one) => <ThemeCard id={mineId(one())} name={one().name} />}</Each>
        </View>
      </If>
      <If when={now()}>{(one) => <Editor theme={one()} open={editing() === one().id} />}</If>
    </View>
  );
}

function Editor(props: { theme: MyTheme; open: boolean }) {
  const c = pageColors;
  const scheme = signal<Scheme>(props.theme[colorScheme() as Scheme] ? (colorScheme() as Scheme) : props.theme.light ? "light" : "dark");
  const part = signal<(typeof PARTS)[number]>("panel");
  const said = signal("");
  const colors = () => props.theme[scheme()] ?? props.theme.light ?? props.theme.dark!;
  const set = (color: string) => save({ ...props.theme, [scheme()]: { ...colors(), [part()]: color.slice(0, 7) } });
  /** 字看不清的，说出是哪一种。 */
  const faint = () => (["text", "sub"] as const).filter((one) => Math.min(contrast(colors()[one], colors().panel), contrast(colors()[one], colors().selected)) < 4.5);
  const share = async () => {
    const path = await FileDialog.saveFile({ fileName: `${props.theme.name || "Atlas"}.json`, filters: FILTERS });
    if (!path) return;
    const { id: _, ...theme } = props.theme;
    await writeFile(path, JSON.stringify({ atlas: "theme", version: 1, theme }, null, 2)).then(() => said.set(t("backup.saved")), (error: Error) => said.set(t("backup.failed", { reason: error.message })));
  };
  const remove = () => {
    chooseTheme("system");
    setPref("mine", pref("mine").filter((one) => one.id !== props.theme.id));
  };
  const other = () => (scheme() === "light" ? "dark" : "light");
  return (
    <Group colors={c()}>
      <Line colors={c()} title={props.theme.name || t("theme.new")} note={said() || undefined}>
        <Button colors={c()} title={t(props.open ? "home.done" : "theme.edit")} onPress={() => editing.set(props.open ? null : props.theme.id)} />
        <Button colors={c()} title={t("theme.export")} onPress={() => void share()} />
        <Sure title={t("chains.delete")} label={`${t("chains.delete")}，${props.theme.name}`} ask={t("chains.sure")} run={remove} />
      </Line>
      <If when={props.open}>
        <Line colors={c()} title={t("chains.name")}>
          <Input accessibilityLabel={t("chains.name")} value={props.theme.name} onChange={({ value }) => save({ ...props.theme, name: value })} style={{ ...fieldStyle(c()), width: 200 }} />
        </Line>
        <Line colors={c()} title={t("pref.font")}>
          <Choice colors={c()} label={t("pref.font")} value={props.theme.font ?? "system"} options={(Object.keys(FONTS) as Font[]).map((value) => ({ value, title: t(`font.${value}`) }))} onChange={(font) => save({ ...props.theme, font })} />
        </Line>
        <Line colors={c()} title={t("theme.version")} note={props.theme[other()] ? undefined : t(`theme.only.${scheme()}`)}>
          <If when={props.theme[other()]} else={<Button colors={c()} title={t(`theme.add.${other()}`)} onPress={() => { const next = other(); save({ ...props.theme, [next]: colors() }); scheme.set(next); }} />}>
            <Choice colors={c()} label={t("theme.version")} value={scheme()} options={(["light", "dark"] as const).map((value) => ({ value, title: t(`theme.${value}`) }))} onChange={(next) => scheme.set(next)} />
          </If>
        </Line>
        <View style={{ padding: 14, gap: 16, flexDirection: "row" }}>
          <View role="radiogroup" accessibilityLabel={t("theme.colors")} style={{ flex: 1, gap: 4 }}>
            <Each of={PARTS}>
              {(one) => (
                <View
                  role="radio"
                  accessibilityLabel={t(`theme.part.${one()}`)}
                  accessibilityState={{ checked: part() === one() }}
                  onPress={() => part.set(one())}
                  style={{ height: 40, paddingHorizontal: 10, gap: 10, borderRadius: 10, flexDirection: "row", alignItems: "center", backgroundColor: part() === one() ? c().selected : "transparent" }}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: alpha(c().text, 0.2), backgroundColor: colors()[one()] }} />
                  <Text style={{ flex: 1, fontSize: 13, color: c().text }}>{t(`theme.part.${one()}`)}</Text>
                  <Text style={{ fontSize: 12, color: c().sub }}>{colors()[one()].toUpperCase()}</Text>
                </View>
              )}
            </Each>
            <If when={faint().length}><Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 10, fontSize: 12, lineHeight: 17, color: c().text }}>{t("theme.faint", { what: faint().map((one) => t(`theme.part.${one}`)).join(t("guide.and")) })}</Text></If>
          </View>
          <View style={{ width: 260 }}>
            <Each of={[`${scheme()} ${part()}`]} key={(id) => id}>
              {() => (
                <ColorPicker value={colors()[part()]} onChange={({ formatted }) => set(formatted)} style={{ gap: 12 }}>
                  <ColorArea accessibilityLabel={t(`theme.part.${part()}`)} style={{ height: 150 }} panelClass="rounded-lg" thumbClass="size-4 rounded-full border-2 border-white" thumbStyle={{ boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.4)" }} fillThumb />
                  <ColorSlider accessibilityLabel={t("theme.hue")} channel="hue" trackClass="h-3 rounded-full" thumbClass="size-5 rounded-full border-2 border-white" thumbStyle={{ boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.4)" }} fillThumb />
                  <Hex value={colors()[part()]} set={set} />
                </ColorPicker>
              )}
            </Each>
          </View>
        </View>
      </If>
    </Group>
  );
}

/** 直接写颜色；写全了、写对了才算。 */
function Hex(props: { value: string; set: (color: string) => void }) {
  const typed = signal<string | null>(null);
  return (
    <Input
      autoCorrect={false}
      autoCapitalize="none"
      accessibilityLabel={t("theme.hex")}
      value={typed() ?? props.value.toUpperCase()}
      onChange={({ value }) => {
        typed.set(value);
        const plain = value.trim().replace(/^#?/, "#");
        if (/^#[0-9a-f]{6}$/i.test(plain)) props.set(plain);
      }}
      onBlur={() => typed.set(null)}
      style={{ ...fieldStyle(pageColors()), width: 110 }}
    />
  );
}
