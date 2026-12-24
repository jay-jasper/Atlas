// 粘贴队列的提示条：还剩几条、下一条是什么、结束。不抢焦点。
import { Tools } from "atlas-native";
import { signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "nsh/i18n";
import type { QueueState } from "../runner";
import { colors } from "../state";
import { Button } from "./parts";
import { activeArea } from "./place";

const SIZE = { width: 560, height: 56 };
const state = signal<QueueState | null>(null);
let bar: WindowRef | undefined;

export function showQueue(next: QueueState | null): void {
  const fresh = state() === null;
  state.set(next);
  if (!next) return void bar?.hide();
  if (!fresh) return;
  bar ??= Window.open(() => <QueueBar />, {
    id: "queue", kind: "popup", focusable: false, activate: false, closeOnBlur: false, closeOnEscape: false, transparent: true, shadow: false, defaultSize: SIZE,
  });
  const area = activeArea();
  if (area) {
    // 比提示条高一截，两个一起出现时不会叠住
    bar.setBounds({
      origin: { x: area.origin.x + (area.size.width - SIZE.width) / 2, y: area.origin.y + area.size.height - 2 * SIZE.height - 44 },
      size: SIZE,
    });
  }
  bar.show();
}

const line = ({ left, next, secure }: QueueState) =>
  left === 0 ? t("queue.empty") : t(secure ? "queue.secure" : "queue.left", { count: left, next: next || t("queue.picture") });

function QueueBar() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <View
        role="status"
        style={{
          maxWidth: SIZE.width, height: 44, paddingLeft: 20, paddingRight: 7, gap: 12, flexDirection: "row", alignItems: "center", borderRadius: 14,
          backgroundColor: colors().panel, borderWidth: 1, borderColor: colors().selected,
        }}
      >
        <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 13, color: colors().text }}>{state() ? line(state()!) : ""}</Text>
        <Button colors={colors()} title={t("queue.stop")} onPress={() => Tools.endQueue()} />
      </View>
    </View>
  );
}
