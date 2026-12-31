// 面板里放工具界面的地方。
import { effect, nativeComponent, type NativeComponentRef, Text, View, type ViewStyle } from "nsh";
import { t } from "../text";
import { asks, brokenReason, restart } from "../runner";
import { Skinned } from "../state";
import { toolOf } from "../tools";
import { Button } from "./parts";
import { AskAll } from "./Permissions";

/** 面板最高 540，减去输入框和底部一行。 */
export const TOOL_HEIGHT = 444;

const Slot = nativeComponent<{ tool: string }>("atlas.tool", { props: ["tool"] });

/** `style` 是放在别处时占哪块地方。 */
export function ToolView(props: { tool: string; focus: boolean; style?: ViewStyle }) {
  const skin = Skinned();
  const colors = () => skin().colors;
  const waiting = () => asks().some((ask) => ask.tool === props.tool);
  let slot: NativeComponentRef | undefined;
  // 没有搜索框的界面，焦点交给工具
  effect(() => {
    if (props.focus) setTimeout(() => slot?.focus(), 0);
  });
  return (
    <View style={props.style ?? { height: TOOL_HEIGHT }}>
      <If
        when={!brokenReason(props.tool)}
        else={
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
            <Text style={{ fontSize: 15, color: colors().text }}>
              {brokenReason(props.tool) === "escaped" ? t("tool.escaped") : t(brokenReason(props.tool) === "silent" ? "tool.silent" : "tool.failed", { tool: toolOf(props.tool)?.name ?? "", reason: brokenReason(props.tool) ?? "" })}
            </Text>
            <Button colors={colors()} title={t("tool.restart")} onPress={() => restart(props.tool)} />
          </View>
        }
      >
        <Slot
          ref={(node) => (slot = node)}
          testID="tool"
          tool={props.tool}
          focusable={props.focus}
          style={{ flex: 1 }}
        />
        <If when={waiting()}>
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, justifyContent: "center", backgroundColor: colors().panel }}>
            <AskAll tool={props.tool} colors={colors()} />
          </View>
        </If>
      </If>
    </View>
  );
}
