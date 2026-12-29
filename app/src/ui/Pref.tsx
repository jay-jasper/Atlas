// 设置页里的一项：开关、选择、滑块。改过的旁边有“恢复”，不常用的收在“更多”里。
import { cleanup, type JSX, signal, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { FINDABLE, type Findable, isSought } from "../find";
import { changed, type FlagName, pref, type PrefName, type Prefs, resetPrefs, setPref } from "../prefs";
import { pageColors } from "../state";
import { t } from "../text";
import { alpha } from "../theme";
import { accent, Button, Choice, Heading, Line, Symbol, Toggle } from "./parts";

export type Titled = Extract<Findable, `pref.${string}`> extends `pref.${infer N}` ? N & PrefName : never;
const nameOf = (name: Titled) => t(`pref.${name}`);

export function Reset(props: { name: Titled }) {
  return <If when={changed(props.name)}><Button colors={pageColors()} title={t("home.reset")} label={`${t("home.reset")}，${nameOf(props.name)}`} onPress={() => resetPrefs(props.name)} /></If>;
}
export function PrefToggle(props: { name: Titled & FlagName; note?: string; children?: JSX.Element }) {
  return (
    <Line colors={pageColors()} find={`pref.${props.name}`} title={nameOf(props.name)} note={props.note}>
      {props.children}
      <Reset name={props.name} />
      <Toggle label={nameOf(props.name)} on={pref(props.name)} onChange={(on) => setPref(props.name, on)} />
    </Line>
  );
}
/** `options` 按顺序写：存的是什么，显示什么。 */
export function PrefChoice<K extends Titled>(props: { name: K; note?: string; options: [Prefs[K], string][]; after?: (next: Prefs[K]) => void; children?: JSX.Element }) {
  return (
    <Line colors={pageColors()} find={`pref.${props.name}`} title={nameOf(props.name)} note={props.note}>
      <Reset name={props.name} />
      {props.children}
      <Choice
        colors={pageColors()}
        label={nameOf(props.name)}
        value={String(pref(props.name))}
        options={props.options.map(([value, title]) => ({ value: String(value), title }))}
        onChange={(next) => {
          const [value] = props.options.find(([one]) => String(one) === next)!;
          setPref(props.name, value);
          props.after?.(value);
        }}
      />
    </Line>
  );
}
export function PrefRange(props: { name: Titled & { [K in PrefName]: Prefs[K] extends number ? K : never }[PrefName]; min: number; max: number; step: number; /** 没改时滑块停在哪。 */ rest?: number; unit?: string; note?: string }) {
  const value = () => (changed(props.name) || props.rest === undefined ? (pref(props.name) as number) : props.rest);
  return (
    <Line colors={pageColors()} find={`pref.${props.name}`} title={nameOf(props.name)} note={props.note}>
      <Reset name={props.name} />
      <Range name={nameOf(props.name)} min={props.min} max={props.max} step={props.step} value={value()} unit={props.unit} change={(to) => setPref(props.name, to as never)} />
    </Line>
  );
}

/** 一条滑块，右边写数。 */
export function Range(props: { name: string; min: number; max: number; step: number; value: number; unit?: string; change: (to: number) => void }) {
  return (
    <>
      <Slider
        accessibilityLabel={props.name}
        min={props.min} max={props.max} step={props.step} value={props.value}
        onChange={({ value }) => props.change(value as number)}
        style={{ width: 220 }}
        trackStyle={{ height: 22, justifyContent: "center" }}
        indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: alpha(pageColors().text, 0.18) }}
        rangeStyle={{ height: 4, borderRadius: 2, backgroundColor: accent() }}
        thumbStyle={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#FFFFFF", boxShadow: "0 0 0 0.5px rgba(0, 0, 0, 0.2), 0 1px 3px rgba(0, 0, 0, 0.3)" }}
      />
      <Text style={{ width: 40, fontSize: 13, textAlign: "right", color: pageColors().sub }}>{`${props.value}${props.unit ?? ""}`}</Text>
    </>
  );
}

/** 不常改的收在这里。要找的那一项在里面时，自己打开。 */
export function More(props: { has: readonly Findable[]; children?: JSX.Element }) {
  const open = signal(false);
  const shown = () => open() || props.has.some(isSought);
  return (
    <>
      <View
        role="button"
        accessibilityLabel={t("pref.more")}
        accessibilityState={{ expanded: shown() }}
        onPress={() => open.set(!shown())}
        style={{ height: 28, gap: 7, flexDirection: "row", alignItems: "center", alignSelf: "flex-start" }}
      >
        <Symbol name={shown() ? "chevron.down" : "chevron.right"} size={10} color={pageColors().sub} or={shown() ? "⌄" : "›"} />
        <Heading colors={pageColors()}>{t("pref.more")}</Heading>
      </View>
      <If when={shown()}>{props.children}</If>
    </>
  );
}

/** 要按两下才算的按钮：第一下问一句，几秒没理就算了。 */
export function Sure(props: { title: string; label?: string; ask: string; run: () => unknown }) {
  const asked = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  return (
    <Button
      colors={pageColors()}
      title={asked() ? props.ask : props.title}
      label={asked() ? props.ask : props.label}
      onPress={() => {
        clearTimeout(timer);
        if (asked()) {
          asked.set(false);
          return void props.run();
        }
        asked.set(true);
        timer = setTimeout(() => asked.set(false), 4000);
      }}
    />
  );
}
export { FINDABLE };
