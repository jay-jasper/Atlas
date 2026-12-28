import { colors, copyText, Field, Form, say, Button, TextField, tool } from "atlas-sdk";
import { signal, Text, View } from "nsh";
import { contrast, nearest, over, parseColor, toHex } from "../shared/color";

const BODY = 4.5;
const LARGE = 3;

function Check(props: { text?: string }) {
  const front = signal(parseColor(props.text ?? "") ? props.text!.trim() : "#6b7280");
  const back = signal("#ffffff");
  const pair = () => {
    const [a, b] = [parseColor(front()), parseColor(back())];
    return a && b ? { front: over(a, over(b, parseColor("#fff")!)), back: over(b, parseColor("#fff")!) } : null;
  };
  const ratio = () => {
    const two = pair();
    return two ? contrast(two.front, two.back) : 0;
  };
  /** 往下取，4.498 不能写成 4.5。 */
  const shown = () => (Math.floor(ratio() * 100) / 100).toFixed(2);
  const verdict = () => (ratio() >= BODY ? say("正文合格", "Good for body text") : ratio() >= LARGE ? say("大字合格，正文不合格", "Good for large text only") : say("不合格", "Not readable enough"));
  const better = () => {
    const two = pair();
    return two && ratio() < BODY ? nearest(two.front, two.back, BODY) : null;
  };
  return (
    <Form>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <View style={{ flex: 1 }}><TextField testID="front" label={say("文字颜色", "Text color")} value={front()} onChange={(v) => front.set(v)} /></View>
        <View style={{ flex: 1 }}><TextField testID="back" label={say("底色", "Background")} value={back()} onChange={(v) => back.set(v)} /></View>
      </View>
      <If when={pair()} else={<Text style={{ fontSize: 13, color: colors().text }}>{say("有一个颜色认不出来", "One of these is not a color")}</Text>}>
        {(two) => (
          <View style={{ gap: 16 }}>
            <View style={{ padding: 18, gap: 8, borderRadius: 12, backgroundColor: toHex(two().back), borderWidth: 1, borderColor: colors().selected }}>
              <Text style={{ fontSize: 24, fontWeight: 600, color: toHex(two().front) }}>{say("大字看着怎么样", "Large text")}</Text>
              <Text style={{ fontSize: 14, color: toHex(two().front) }}>{say("正文看着怎么样，能不能轻松读完这一行", "Body text, and whether this line reads easily")}</Text>
            </View>
            <Text accessibilityLiveRegion="polite" testID="verdict" style={{ fontSize: 17, fontWeight: 600, color: colors().text }}>{`${verdict()}，${shown()} : 1`}</Text>
            <If when={better()}>
              {(color) => (
                <Field label={say("最接近的合格颜色", "Closest color that passes")}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: toHex(color()) }} />
                    <Text style={{ fontSize: 14, color: colors().text }}>{toHex(color())}</Text>
                    <Button title={say("用它", "Use it")} onPress={() => front.set(toHex(color()))} />
                    <Button title={say("复制", "Copy")} onPress={() => void copyText(toHex(color()))} />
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

tool({ check: { view: (input) => <Check text={input.text} /> } });
