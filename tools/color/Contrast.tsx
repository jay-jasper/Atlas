// 面板里的对比度检查。
import { Button, colors, copyText, Field, Form, say, TextField } from "atlas-sdk";
import { computed, signal, Text, View } from "nsh";
import { parseColor } from "../shared/color";
import { judge } from "./store";

export function Contrast(props: { text?: string }) {
  const front = signal(parseColor(props.text ?? "") ? props.text!.trim() : "#6b7280");
  const back = signal("#ffffff");
  const two = computed(() => judge(front(), back()));
  return (
    <Form>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <View style={{ flex: 1 }}><TextField testID="front" label={say("文字颜色", "Text color")} value={front()} onChange={(v) => front.set(v)} /></View>
        <View style={{ flex: 1 }}><TextField testID="back" label={say("底色", "Background")} value={back()} onChange={(v) => back.set(v)} /></View>
      </View>
      <If when={two()} else={<Text style={{ fontSize: 13, color: colors().text }}>{say("有一个颜色认不出来", "One of these is not a color")}</Text>}>
        {(now) => (
          <View style={{ gap: 16 }}>
            <View style={{ padding: 18, gap: 8, borderRadius: 12, backgroundColor: now().back, borderWidth: 1, borderColor: colors().selected }}>
              <Text style={{ fontSize: 24, fontWeight: 600, color: now().front }}>{say("大字看着怎么样", "Large text")}</Text>
              <Text style={{ fontSize: 14, color: now().front }}>{say("正文看着怎么样，能不能轻松读完这一行", "Body text, and whether this line reads easily")}</Text>
            </View>
            <Text accessibilityLiveRegion="polite" testID="verdict" style={{ fontSize: 17, fontWeight: 600, color: colors().text }}>{now().text}</Text>
            <If when={now().better}>
              {(better) => (
                <Field label={say("最接近的合格颜色", "Closest color that passes")}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: better() }} />
                    <Text style={{ fontSize: 14, color: colors().text }}>{better()}</Text>
                    <Button title={say("用它", "Use it")} onPress={() => front.set(better())} />
                    <Button title={say("复制", "Copy")} onPress={() => void copyText(better())} />
                  </View>
                </Field>
              )}
            </If>
          </View>
        )}
      </If>
    </Form>
  );
}
