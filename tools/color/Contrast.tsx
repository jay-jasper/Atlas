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
        <View style={{ flex: 1 }}><TextField testID="back" label={say("背景色", "Background")} value={back()} onChange={(v) => back.set(v)} /></View>
      </View>
      <If when={two()} else={<Text style={{ fontSize: 13, color: colors().text }}>{say("有一个颜色无法识别", "One of these colors isn’t recognized")}</Text>}>
        {(now) => (
          <View style={{ gap: 16 }}>
            <View style={{ padding: 18, gap: 8, borderRadius: 12, backgroundColor: now().back, borderWidth: 1, borderColor: colors().selected }}>
              <Text style={{ fontSize: 24, fontWeight: 600, color: now().front }}>{say("大号文字", "Large text")}</Text>
              <Text style={{ fontSize: 14, color: now().front }}>{say("正文文字，看看这一行是否易读", "Body text. See if this line is easy to read")}</Text>
            </View>
            <Text accessibilityLiveRegion="polite" testID="verdict" style={{ fontSize: 17, fontWeight: 600, color: colors().text }}>{now().text}</Text>
            <If when={now().better}>
              {(better) => (
                <Field label={say("最接近的合格颜色", "Closest color that passes")}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: better() }} />
                    <Text style={{ fontSize: 14, color: colors().text }}>{better()}</Text>
                    <Button title={say("使用", "Use")} onPress={() => front.set(better())} />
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
