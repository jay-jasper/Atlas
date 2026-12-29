// 大窗口里几处共用的零件：输入框、小标签、选应用。
import { accent, Act, Choices, fade, page, program, say, Symbol, toast } from "atlas-sdk";
import { type JSX, Text, View } from "nsh";
import { Input } from "nsh/base";
import { apps } from "../shared/apps";
import { app } from "./engine";

export const Small = (props: { children: string }) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{props.children}</Text>;
export const Head = (props: { children: string }) => <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.children}</Text>;

export function Write(props: { label: string; value: string; placeholder?: string; lines?: number; note?: string; hidden?: boolean; testID?: string; onChange: (value: string) => void }) {
  const lines = () => props.lines ?? 0;
  return (
    <View style={{ gap: 5 }}>
      <If when={!props.hidden}><Small>{props.label}</Small></If>
      <Input
        testID={props.testID} accessibilityLabel={props.label} placeholder={props.placeholder} autoCorrect={false} autoCapitalize="none" multiline={lines() > 0} value={props.value} onChange={({ value }) => props.onChange(value)}
        style={{ height: lines() ? lines() * 18 + 16 : 30, paddingHorizontal: 10, paddingVertical: lines() ? 8 : 0, borderRadius: 8, fontSize: lines() ? 12 : 13, lineHeight: 18, fontFamily: lines() ? "Menlo" : undefined, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
      />
      <If when={props.note}>{(note) => <Small>{note()}</Small>}</If>
    </View>
  );
}
/** 一件事：图标加一句话。 */
export function Tag(props: { symbol: string; text: string; strong?: boolean }) {
  return (
    <View style={{ minHeight: 26, maxWidth: 300, paddingHorizontal: 10, paddingVertical: 4, gap: 6, borderRadius: 13, flexDirection: "row", alignItems: "center", backgroundColor: props.strong ? fade(accent(), 0.16) : page().selected }}>
      <Symbol name={props.symbol} size={11} color={props.strong ? accent() : page().sub} />
      <Text style={{ flexShrink: 1, fontSize: 12, numberOfLines: 1, color: page().text }}>{props.text}</Text>
    </View>
  );
}
/** 每样都摆出来，点一个。 */
export function Pick<T extends string>(props: { label: string; value: T; options: { value: T; title: string; symbol: string }[]; onChange: (value: T) => void }) {
  return (
    <View role="radiogroup" accessibilityLabel={props.label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      <Each of={props.options} key={(one) => one.value}>
        {(one) => {
          const on = () => props.value === one().value;
          return (
            <View role="radio" accessibilityLabel={one().title} accessibilityState={{ checked: on() }} onPress={() => props.onChange(one().value)} hoverStyle={on() ? undefined : { backgroundColor: page().shore }} style={{ height: 30, paddingHorizontal: 11, gap: 6, borderRadius: 9, flexDirection: "row", alignItems: "center", backgroundColor: on() ? fade(accent(), 0.2) : page().selected }}>
              <Symbol name={one().symbol} size={12} color={on() ? accent() : page().sub} />
              <Text style={{ fontSize: 12, fontWeight: on() ? 600 : 400, color: page().text }}>{one().title}</Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
export const appOptions = (title: string) => [{ value: "", title }, ...apps("automation").map((a) => ({ value: a.id, title: a.name }))];
/** 几个应用：下拉里加，点叉去掉。 */
export function Apps(props: { label: string; add: string; ids: string[]; onChange: (ids: string[]) => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Choices label={props.label} value="" options={appOptions(props.add).filter((a) => !props.ids.includes(a.value))} onChange={(id) => id && props.onChange([...props.ids, id])} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={props.ids} key={(id) => id}>
          {(id) => (
            <View style={{ height: 28, paddingLeft: 11, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: page().selected }}>
              <Text style={{ fontSize: 12, color: page().text }}>{app(id())}</Text>
              <Act bare symbol="xmark" title={say(`去掉 ${app(id())}`, `Remove ${app(id())}`)} onPress={() => props.onChange(props.ids.filter((x) => x !== id()))} />
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
/** 记下现在连着的网络。名字自己起，系统的名字要定位权限。 */
export function Network(props: { name: string; known: boolean; onName: (name: string) => void; onPick: (network: string) => void }): JSX.Element {
  const pick = () => program.json<string>("automation", ["network"]).then((network) => (network ? props.onPick(network) : toast(say("现在没连网络", "Not connected to a network"), true)), (error: Error) => toast(error.message, true));
  return (
    <View style={{ gap: 8 }}>
      <Write testID="network" label={say("给它起个名字", "Name it")} value={props.name} placeholder={say("家里", "Home")} onChange={props.onName} />
      <View style={{ flexDirection: "row" }}><Act symbol={props.known ? "checkmark" : "wifi"} title={props.known ? say("记好了，换成现在这个", "Saved. Use the current one instead") : say("就是现在这个", "Use this one")} onPress={pick} /></View>
      <Small>{say("靠网络的指纹认，只存在这台电脑上，不用定位权限", "Recognized by a fingerprint kept on this Mac. No location access needed")}</Small>
    </View>
  );
}
