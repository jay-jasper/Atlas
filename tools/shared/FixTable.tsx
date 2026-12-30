// 替换词表：听成了什么，改成什么。语音输入、转写、会议记录都用这一张，各存各的；整张能写成文字，拿到另外两个里贴。
import { accent, Act, page, say, Symbol } from "atlas-sdk";
import { cleanup, type InputRef, signal, Text, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { type Fix, tableOf, tableText, withFix } from "./fixes";

export function FixTable(props: { fixes: Fix[]; onChange: (next: Fix[]) => unknown }) {
  const from = signal("");
  const to = signal("");
  /** 正在改的整张表；没在改是 `null`。 */
  const whole = signal<string | null>(null);
  const bad = signal<string[]>([]);
  let right: InputRef | undefined;
  let left: InputRef | undefined;
  const full = () => from().trim() !== "" && to().trim() !== "" && from().trim() !== to().trim();
  const add = () => {
    if (!full()) return;
    props.onChange(withFix(props.fixes, { from: from(), to: to() }));
    from.set("");
    to.set("");
    left?.focus();
  };
  /** 去掉的放回下面的格子里，点错了再加上就行；要改也是这样改。 */
  const take = (one: Fix) => {
    from.set(one.from);
    to.set(one.to);
    props.onChange(props.fixes.filter((old) => old.from !== one.from));
  };
  const done = () => {
    const typed = whole();
    if (typed === null) return;
    const read = tableOf(typed);
    bad.set(read.bad);
    if (tableText(read.fixes) !== tableText(props.fixes)) props.onChange(read.fixes);
    // 有看不懂的就不关，让用户看着改
    whole.set(read.bad.length ? typed : null);
  };
  cleanup(() => untracked(done));
  const box = () => ({ height: 32, paddingHorizontal: 11, borderRadius: 9, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected });
  const single = () => /^\p{Script=Han}$/u.test(from().trim());
  return (
    <View style={{ gap: 8 }}>
      <If when={whole() !== null} else={
        <>
          <If when={props.fixes.length}>
            <View style={{ paddingVertical: 4, borderRadius: 12, backgroundColor: page().water }}>
              <Each of={props.fixes} key={(one) => one.from}>
                {(one) => (
                  <View role="group" accessibilityLabel={say(`听成“${one().from}”，改成“${one().to}”`, `Heard “${one().from}”, changed to “${one().to}”`)} style={{ minHeight: 32, paddingLeft: 12, paddingRight: 5, gap: 10, flexDirection: "row", alignItems: "center" }}>
                    <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().sub }}>{one().from}</Text>
                    <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, numberOfLines: 1, color: page().text }}>{one().to}</Text>
                    <View role="button" accessibilityLabel={say(`去掉 ${one().from}`, `Remove ${one().from}`)} onPress={() => take(one())} hoverStyle={{ backgroundColor: page().shore }} style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" }}><Symbol name="xmark" size={8} color={page().sub} /></View>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <View style={{ gap: 6, flexDirection: "row", alignItems: "center" }}>
            <Input ref={(node: InputRef) => (left = node)} testID="heard" autoCorrect={false} autoCapitalize="none" submitBehavior="submit" accessibilityLabel={say("听成了什么", "Heard as")} placeholder={say("听成了", "Heard as")} value={from()} onChange={({ value }) => from.set(value)} onSubmit={() => (full() ? add() : right?.focus())} style={{ flex: 1, minWidth: 0, ...box() }} />
            <Input ref={(node: InputRef) => (right = node)} testID="meant" autoCorrect={false} autoCapitalize="none" submitBehavior="submit" accessibilityLabel={say("改成什么", "Change to")} placeholder={say("改成", "Change to")} value={to()} onChange={({ value }) => to.set(value)} onSubmit={add} style={{ flex: 1, minWidth: 0, ...box() }} />
            <Act title={say("加上", "Add")} disabled={!full()} onPress={add} />
            <Act bare symbol="square.and.pencil" title={say("一次改整张", "Edit as text")} onPress={() => { bad.set([]); whole.set(tableText(props.fixes)); }} />
          </View>
          <If when={single()}><Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{say("只有一个字，别的词里的这个字也会改掉", "A single character is also changed inside other words")}</Text></If>
        </>
      }>
        <Input
          multiline testID="table" autoCorrect={false} autoCapitalize="none" accessibilityLabel={say("整张词表", "The whole table")} placeholder={say("科瑟 = Cursor\n周雨安 = 周予安", "cursed = Cursor\ncloud code = Claude Code")} value={whole() ?? ""} onChange={({ value }) => whole.set(value)}
          style={{ height: 132, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, fontSize: 13, lineHeight: 20, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }}
        />
        <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 12, lineHeight: 17, color: bad().length ? accent() : page().sub }}>{bad().length ? say(`这行少了一半：${bad()[0]}`, `This line is missing a half: ${bad()[0]}`) : say("一行一个。复制下来，能贴到语音输入、转写和会议记录里", "One per line. Copy it to use in Dictation, Transcribe and Meeting notes")}</Text>
          <Act title={say("好了", "Done")} onPress={done} />
        </View>
      </If>
    </View>
  );
}
