// 工作台里一组结果的零件：标题、一行一个答案。
import { accent, copyText, fade, page, perform, type Result, say, Sheet, Symbol } from "atlas-sdk";
import { platform, Text, View } from "nsh";

export const MONO = platform.os === "macos" ? "Menlo" : "Consolas";
export function Title(props: { symbol: string; title: string; children?: unknown }) {
  return (
    <View style={{ minHeight: 26, paddingHorizontal: 4, gap: 8, flexDirection: "row", alignItems: "center" }}>
      <Symbol name={props.symbol} size={12} color={accent()} />
      <Text role="header" style={{ flex: 1, fontSize: 13, fontWeight: 600, color: page().text }}>{props.title}</Text>
      {props.children as never}
    </View>
  );
}
export const Group = (props: { title: string; symbol: string; rows: Result[] }) => <View style={{ gap: 8 }}><Title symbol={props.symbol} title={props.title} /><Lines rows={props.rows} /></View>;
/** 一行一个答案，点了就复制。 */
export function Lines(props: { rows: Result[]; marked?: string }) {
  return (
    <Sheet style={{ paddingVertical: 4 }}>
      <Each of={props.rows} key="index">
        {(row) => {
          const on = () => props.marked !== undefined && props.marked === row().note;
          return (
            <View role="button" accessibilityLabel={say(`复制 ${row().note ?? ""}`, `Copy ${row().note ?? ""}`)} onPress={() => void perform(() => copyText(row().copy ?? row().title))} hoverStyle={{ backgroundColor: page().selected }} style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 14, flexDirection: "row", backgroundColor: on() ? fade(accent(), 0.16) : "transparent" }}>
              <Text style={{ width: 128, fontSize: 12, lineHeight: 19, numberOfLines: 2, color: page().sub }}>{row().note ?? ""}</Text>
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 19, numberOfLines: 4, fontFamily: MONO, color: page().text }}>{row().title.slice(0, 1500)}</Text>
              <View style={{ height: 19, justifyContent: "center" }}><Symbol name={on() ? "checkmark" : "doc.on.doc"} size={11} color={on() ? accent() : page().sub} /></View>
            </View>
          );
        }}
      </Each>
    </Sheet>
  );
}
