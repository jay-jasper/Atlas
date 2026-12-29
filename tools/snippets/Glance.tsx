// 菜单栏的小窗：在不在展开、谁占着输入，最近用过的几条，点了就插入。
import { Act, fade, openCommand, openWindow, page, perform, say, Symbol } from "atlas-sdk";
import { Text, View } from "nsh";
import { BarLine } from "../shared/BarLine";
import { pause, paused, pauseNote } from "./pause";
import { alive, type Snippet } from "./store";

const SHOWN = 5;
export const recentOf = (all: Snippet[]) => all.filter((s) => s.used > 0).sort((a, b) => b.used - a.used).slice(0, SHOWN);

export function Glance(props: { problem: string | null; insert: (id: string) => unknown }) {
  const list = () => recentOf(alive());
  const symbol = (name: string) => <Symbol name={name} size={13} color={page().text} />;
  return (
    <View style={{ padding: 6 }}>
      <View style={{ paddingVertical: 8, paddingHorizontal: 12, gap: 8 }}>
        <Text role="status" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{pauseNote()}</Text>
        <If when={!paused() && props.problem}>{(why) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().sub }}>{why()}</Text>}</If>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <If when={paused()} else={
            <>
              <Act title={say("暂停一小时", "Pause for an hour")} onPress={() => perform(() => pause(60))} />
              <Act title={say("一直暂停", "Pause")} onPress={() => perform(() => pause())} />
            </>
          }>
            <Act strong title={say("继续展开", "Resume")} onPress={() => perform(() => pause(0))} />
          </If>
        </View>
      </View>
      <Rule />
      <If when={list().length} else={<Text style={{ padding: 14, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{say("用过的片段会排在这里，点一下就插入", "Snippets you use show up here. Click one to insert it")}</Text>}>
        <Each of={list()} key={(s) => s.id}>
          {(s) => <BarLine title={s().name} icon={symbol("text.quote")} note={s().keyword} onPress={() => props.insert(s().id)} />}
        </Each>
      </If>
      <Rule />
      <BarLine title={say("新建片段", "New snippet")} icon={symbol("square.and.pencil")} onPress={() => openCommand("new")} />
      <BarLine title={say("打开片段库", "Open snippet library")} icon={symbol("macwindow")} onPress={() => openWindow("library")} />
    </View>
  );
}
const Rule = () => <View style={{ height: 1, marginVertical: 5, marginHorizontal: 10, backgroundColor: fade(page().text, 0.1) }} />;
