// 权限：一项叫什么、问用户、逐项开关。
import { Text, View } from "nsh";
import { t } from "../text";
import { type Ask, asks, decide } from "../runner";
import type { Colors } from "../theme";
import { type Permission, type Tool, toolOf } from "../tools";
import { Act } from "./Dialog";
import { accent, Button, Line, Symbol } from "./parts";
import { Badge } from "./RowIcon";

/** 名字固定的权限，和 Rust 那边的权限表对应。 */
type Fixed = "notifications" | "clipboard.write" | "clipboard.read" | "text.insert" | "text.triggers" | "windows.control" | "selection.read" | "network.custom" | "activity.read" | "tools.open" | "tools.run" | "program";

export const permissionName = (name: string) =>
  name.startsWith("network:") ? t("permission.network", { host: name.slice(8) }) : t(`permission.${name as Fixed}`);

const SYMBOLS: Record<Fixed, string> = {
  notifications: "bell.fill", "clipboard.write": "doc.on.clipboard", "clipboard.read": "doc.on.clipboard", "text.insert": "character.cursor.ibeam", "text.triggers": "keyboard",
  "windows.control": "macwindow", "selection.read": "text.cursor", "network.custom": "network", "activity.read": "waveform.path.ecg", "tools.open": "square.grid.2x2", "tools.run": "play.fill", program: "terminal.fill",
};
/** 工具的图标，右下角是它要的那项权限。 */
export function Asking(props: { tool?: Tool; permission?: string; colors: Colors }) {
  return (
    <View style={{ width: 52, height: 48 }}>
      <Badge size={48} color={props.tool ?? "gray"} icon={props.tool?.commands[0]?.icon} />
      <If when={props.permission}>
        {(name) => (
          <View style={{ position: "absolute", right: -2, bottom: -4, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: props.colors.panel, boxShadow: "0 1px 4px rgba(0, 0, 0, 0.25)" }}>
            <Symbol name={SYMBOLS[name() as Fixed] ?? "network"} size={11} color={accent()} />
          </View>
        )}
      </If>
    </View>
  );
}

/** 问一项权限。两个按钮都不预选。 */
export function AskCard(props: { ask: Ask; colors: Colors }) {
  const tool = () => toolOf(props.ask.tool);
  const why = () => tool()?.permissions?.find((p) => p.name === props.ask.permission)?.why ?? "";
  return (
    <View role="group" style={{ padding: 22, gap: 18 }}>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Asking tool={tool()} permission={props.ask.permission} colors={props.colors} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text role="header" style={{ fontSize: 15, lineHeight: 21, fontWeight: 700, color: props.colors.text }}>
            {t("ask.title", { tool: tool()?.name ?? "", permission: permissionName(props.ask.permission) })}
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: props.colors.sub }}>{why()}</Text>
          <If when={props.ask.permission === "program" && tool()?.source !== "official"}>
            <Text style={{ fontSize: 13, lineHeight: 19, color: props.colors.text }}>{t("ask.program")}</Text>
          </If>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Act colors={props.colors} title={t("ask.deny")} onPress={() => decide(props.ask, false)} />
        <Act colors={props.colors} title={t("ask.allow")} onPress={() => decide(props.ask, true)} />
      </View>
    </View>
  );
}

/** 某个工具正等着的问题，一项一项问。 */
export function AskAll(props: { tool?: string; colors: Colors }) {
  const mine = () => asks().filter((ask) => !props.tool || ask.tool === props.tool);
  return <Each of={mine()} key={(ask) => `${ask.tool} ${ask.permission}`}>{(ask) => <AskCard ask={ask()} colors={props.colors} />}</Each>;
}

/** 一项权限现在怎样，可以允许或收回。 */
export function PermissionLine(props: { tool: Tool; permission: Permission; colors: Colors; showTool?: boolean }) {
  const allowed = () => props.permission.decision === "allowed";
  const name = () => permissionName(props.permission.name);
  return (
    <Line colors={props.colors} title={props.showTool ? props.tool.name : name()} note={props.permission.why}>
      <Text style={{ fontSize: 13, color: props.colors.sub }}>
        {t(props.permission.decision ? `permission.is.${props.permission.decision}` : "permission.is.unasked")}
      </Text>
      <Button
        colors={props.colors}
        title={t(allowed() ? "permission.revoke" : "ask.allow")}
        onPress={() => decide({ tool: props.tool.id, permission: props.permission.name }, !allowed())}
      />
    </Line>
  );
}
