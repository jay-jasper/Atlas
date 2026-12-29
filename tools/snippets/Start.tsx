// 第一次用：放三条常用的，打一次看它展开，再问要不要从别的软件搬过来。每一步都能跳过。
import { accent, Act, BAR, fade, inkOn, page, perform, say } from "atlas-sdk";
import { type JSX, Scroll, signal, Text, View } from "nsh";
import { Input, TitleBar } from "nsh/base";
import { alive, draftOf, EMPTY, save, taken } from "./store";
import { TryBox } from "./TryBox";

export function Start(props: { /** 选文件导入。 */ load: () => unknown; done: () => void }) {
  const mail = signal("");
  const home = signal("");
  const tried = signal(false);
  const samples = () => [
    { keyword: say(";rq", ";date"), name: say("今天的日期", "Today’s date"), body: "{date}" },
    { keyword: say(";yx", ";mail"), name: say("邮箱", "Email"), body: mail().trim() },
    { keyword: say(";dz", ";addr"), name: say("地址", "Address"), body: home().trim() },
  ];
  const put = async () => {
    for (const { keyword, name, body } of samples()) if (body && !taken({ keyword, apps: "" })) await save({ ...EMPTY, name, body, keyword });
  };
  const ready = () => alive().filter((s) => s.keyword);
  const field = (label: string, hint: string, value: () => string, set: (next: string) => void) => (
    <Input autoCorrect={false} autoCapitalize="none" accessibilityLabel={label} placeholder={hint} value={value()} onChange={(event) => set(event.value)} style={{ flex: 1, height: 30, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: page().text, placeholderColor: page().sub, backgroundColor: page().selected }} />
  );
  return (
    <View style={{ flex: 1 }}>
      <TitleBar style={{ height: BAR, paddingRight: 14, alignItems: "center", justifyContent: "flex-end" }}><Act title={say("跳过", "Skip")} onPress={props.done} /></TitleBar>
      <Scroll style={{ flex: 1 }}>
        <View style={{ maxWidth: 560, paddingHorizontal: 32, paddingTop: 10, paddingBottom: 32, gap: 30 }}>
          <Text role="header" style={{ fontSize: 24, fontWeight: 700, color: page().text }}>{say("打几个字，换成一整段", "Type a few letters, get the whole thing")}</Text>
          <Step n={1} done={ready().length > 0} title={say("先放几条常用的", "Start with a few you’ll use")}>
            <Each of={[0, 1, 2]}>
              {(i) => (
                <View style={{ minHeight: 30, flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Text style={{ width: 52, fontSize: 13, fontFamily: "ui-monospace", color: accent() }}>{samples()[i()]!.keyword}</Text>
                  {i() === 0 ? <Text style={{ flex: 1, fontSize: 13, color: page().text }}>{say("今天的日期，每次都是当天的", "Today’s date, always up to date")}</Text>
                    : i() === 1 ? field(say("你的邮箱", "Your email"), say("你的邮箱，可以不填", "Your email, optional"), mail, mail.set)
                    : field(say("你的地址", "Your address"), say("你的地址，可以不填", "Your address, optional"), home, home.set)}
                </View>
              )}
            </Each>
            <View style={{ flexDirection: "row" }}><Act strong={!ready().length} title={say("放进片段库", "Add them")} onPress={() => perform(put)} /></View>
          </Step>
          <Step n={2} done={tried()} title={say("在这里打一次", "Try it here")}>
            <TryBox
              label={ready().length ? say(`打 ${ready().at(-1)!.keyword} 试试`, `Type ${ready().at(-1)!.keyword}`) : say("放好上面几条，再来这里打它的缩写", "Add the snippets above, then type a keyword here")}
              all={() => ready().map((s) => ({ keyword: s.keyword, draft: draftOf(s) }))}
              done={() => tried.set(true)}
            />
          </Step>
          <Step n={3} done={false} title={say("以前用别的软件？", "Coming from another app?")}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: page().sub }}>{say("Raycast、Espanso、Alfred、TextExpander 导出的文件，和系统“文本替换”里拖出来的，都能搬过来", "Bring in files from Raycast, Espanso, Alfred or TextExpander, or drag them out of Text Replacements")}</Text>
            <View style={{ flexDirection: "row" }}><Act title={say("选文件", "Choose a file")} onPress={props.load} /></View>
          </Step>
          <View style={{ flexDirection: "row" }}><Act strong={tried()} title={say("开始用", "Start using it")} onPress={props.done} /></View>
        </View>
      </Scroll>
    </View>
  );
}

function Step(props: { n: number; done: boolean; title: string; children?: JSX.Element }) {
  return (
    <View style={{ flexDirection: "row", gap: 14 }}>
      <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: props.done ? accent() : fade(accent(), 0.16) }}>
        <Text style={{ fontSize: 12, fontWeight: 700, color: props.done ? inkOn(accent()) : page().text }}>{props.done ? "✓" : String(props.n)}</Text>
      </View>
      <View style={{ flex: 1, gap: 10 }}>
        <Text style={{ fontSize: 15, lineHeight: 24, fontWeight: 600, color: page().text }}>{props.title}</Text>
        {props.children}
      </View>
    </View>
  );
}
