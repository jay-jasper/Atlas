// 权限：一项叫什么、问用户、逐项开关。
import { Text, View } from "nsh";
import { t } from "../text";
import { type Ask, asks, decide } from "../runner";
import type { Colors } from "../theme";
import { type Permission, type Tool, toolOf } from "../tools";
import { Button, Buttons, Line } from "./parts";

/** 名字固定的权限，和 Rust 那边的权限表对应。 */
type Fixed = "notifications" | "clipboard.write" | "clipboard.read" | "text.insert" | "text.triggers" | "windows.control" | "selection.read" | "network.custom" | "activity.read" | "tools.open" | "tools.run" | "program";

export const permissionName = (name: string) =>
  name.startsWith("network:") ? t("permission.network", { host: name.slice(8) }) : t(`permission.${name as Fixed}`);

/** 问一项权限。两个按钮都不预选。 */
export function AskCard(props: { ask: Ask; colors: Colors }) {
  const tool = () => toolOf(props.ask.tool);
  const why = () => tool()?.permissions?.find((p) => p.name === props.ask.permission)?.why ?? "";
  return (
    <View role="group" style={{ padding: 20, gap: 12 }}>
      <Text style={{ fontSize: 15, fontWeight: 600, color: props.colors.text }}>
        {t("ask.title", { tool: tool()?.name ?? "", permission: permissionName(props.ask.permission) })}
      </Text>
      <Text style={{ fontSize: 13, color: props.colors.text }}>{why()}</Text>
      <If when={props.ask.permission === "program" && tool()?.source !== "official"}>
        <Text style={{ fontSize: 13, color: props.colors.text }}>{t("ask.program")}</Text>
      </If>
      <Buttons>
        <Button colors={props.colors} title={t("ask.deny")} onPress={() => decide(props.ask, false)} />
        <Button colors={props.colors} title={t("ask.allow")} onPress={() => decide(props.ask, true)} />
      </Buttons>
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
