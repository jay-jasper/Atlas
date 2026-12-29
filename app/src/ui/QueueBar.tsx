// 粘贴队列的提示条：还剩几条、下一条是什么、结束。点开能看排了什么、换先后、退回一条。不抢焦点。
import { Tools } from "atlas-native";
import { Scroll, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import type { QueueState } from "../runner";
import { colors, glass } from "../state";
import { Button, Symbol } from "./parts";
import { activeArea } from "./place";
import { mask } from "../../../sdk/src/secret";

const SIZE = { width: 560, height: 56 };
const ROW = 34;
/** 展开时最多露出几条，再多就滚。 */
const ROWS = 7;
const state = signal<QueueState | null>(null);
/** 展开时列的每条开头几个字；收着是 `null`。 */
const list = signal<string[] | null>(null);
let bar: WindowRef | undefined;

export function showQueue(next: QueueState | null): void {
  const fresh = state() === null;
  state.set(next);
  if (!next) {
    list.set(null);
    return void bar?.hide();
  }
  if (!fresh) return void (list() && refresh());
  bar ??= Window.open(() => <QueueBar />, {
    id: "queue", kind: "popup", focusable: false, activate: false, closeOnBlur: false, closeOnEscape: false, transparent: true, shadow: false, defaultSize: SIZE,
  });
  spot = activeArea();
  fit();
  bar.show();
}
let spot: ReturnType<typeof activeArea>;
/** 底边不动，展开时往上长。 */
function fit(): void {
  if (!spot || !bar) return;
  const height = SIZE.height + (list() ? 12 + ROW * Math.min(ROWS, Math.max(1, list()!.length + (hidden() ? 1 : 0))) : 0);
  // 比提示条高一截，两个一起出现时不会叠住
  bar.setBounds({
    origin: { x: spot.origin.x + (spot.size.width - SIZE.width) / 2, y: spot.origin.y + spot.size.height - SIZE.height - 44 - height },
    size: { width: SIZE.width, height },
  });
}
/** 列不下的还有几条。 */
const hidden = () => Math.max(0, (state()?.left ?? 0) - (list()?.length ?? 0));
async function refresh(): Promise<void> {
  const next = await Tools.queueList();
  if (!state()) return;
  list.set(next.map(mask));
  fit();
}
function toggle(): void {
  if (!list()) return void refresh();
  list.set(null);
  fit();
}
/** 正粘着的那一下不能改，过一会儿再点就行。 */
const edit = (what: "first" | "remove" | "back", at = 0) => void Tools.editQueue(what, at).catch(() => {});

const line = ({ left, next, secure }: QueueState) =>
  left === 0 ? t("queue.empty") : t(secure ? "queue.secure" : "queue.left", { count: left, next: mask(next) || t("queue.picture") });

function QueueBar() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", paddingBottom: 6 }}>
      <View style={{ ...(list() ? { width: SIZE.width - 12 } : { maxWidth: SIZE.width }), ...glass(), borderRadius: 14, overflow: "hidden" }}>
        <If when={list()}>
          {(all) => (
            <Scroll style={{ height: ROW * Math.min(ROWS, Math.max(1, all().length + (hidden() ? 1 : 0))) + 12 }}>
              <View style={{ padding: 6 }}>
              <Each of={all()} key="index">
                {(text, i) => (
                  <View role="group" accessibilityLabel={text() || t("queue.picture")} style={{ height: ROW, paddingLeft: 14, paddingRight: 4, gap: 4, flexDirection: "row", alignItems: "center" }}>
                    <Text style={{ width: 22, fontSize: 12, fontVariant: ["tabular-nums"], color: colors().sub }}>{String(i() + 1)}</Text>
                    <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors().text }}>{text() || t("queue.picture")}</Text>
                    <If when={i() > 0}><Small symbol="arrow.up.to.line" title={t("queue.first")} onPress={() => edit("first", i())} /></If>
                    <Small symbol="xmark" title={t("queue.remove")} onPress={() => edit("remove", i())} />
                  </View>
                )}
              </Each>
              <If when={hidden()}>{(count) => <Text style={{ paddingLeft: 40, lineHeight: ROW, fontSize: 12, color: colors().sub }}>{t("queue.more", { count: count() })}</Text>}</If>
              </View>
            </Scroll>
          )}
        </If>
        <View role="status" style={{ height: 44, paddingLeft: 20, paddingRight: 7, gap: 6, flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flexShrink: 1, flexGrow: list() ? 1 : 0, marginRight: 6, numberOfLines: 1, fontSize: 13, color: colors().text }}>{state() ? line(state()!) : ""}</Text>
          <If when={state()?.back}><Small symbol="arrow.uturn.backward" title={t("queue.back")} onPress={() => edit("back")} /></If>
          <If when={state()?.left}><Small symbol={list() ? "chevron.down" : "chevron.up"} title={t(list() ? "queue.hide" : "queue.show")} onPress={toggle} /></If>
          <Button colors={colors()} title={t("queue.stop")} onPress={() => Tools.endQueue()} />
        </View>
      </View>
    </View>
  );
}

function Small(props: { symbol: string; title: string; onPress: () => void }) {
  return (
    <View role="button" accessibilityLabel={props.title} onPress={() => props.onPress()} hoverStyle={{ backgroundColor: colors().selected }} activeStyle={{ opacity: 0.6 }} style={{ width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center" }}>
      <Symbol name={props.symbol} size={12} color={colors().sub} />
    </View>
  );
}
