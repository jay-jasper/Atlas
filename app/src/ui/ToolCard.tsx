// 一个工具的开关、快捷键、设置、权限和卸载，都在这里。
import { Tools } from "atlas-native";
import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { brokenReason, restart, start, stopTool, troubleOf } from "../runner";
import { colors } from "../state";
import { isOnMap, refreshTools, type Setting, type Tool, toggleOnMap, toolOf } from "../tools";
import { AppsSetting } from "./AppsSetting";
import { HotkeyLine } from "./HotkeyLine";
import { Button, Heading, Line, Toggle } from "./parts";
import { PermissionLine } from "./Permissions";
import { TOOL_HEIGHT } from "./ToolView";

export function ToolCard(props: { tool: string; gone: () => void }) {
  return (
    <Scroll style={{ height: TOOL_HEIGHT }}>
      <If when={toolOf(props.tool)}>{(tool) => <Card tool={tool()} gone={props.gone} />}</If>
    </Scroll>
  );
}

function Card(props: { tool: Tool; gone: () => void }) {
  const removing = signal(false);
  const id = () => props.tool.id;
  const enable = (on: boolean) => {
    Tools.enable(id(), on);
    refreshTools();
    if (!on) stopTool(id());
    else if (props.tool.background) start(id());
  };
  const remove = (deleteData: boolean) => {
    stopTool(id());
    Tools.uninstall(id(), deleteData);
    refreshTools();
    props.gone();
  };
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 8, gap: 20 }}>
      <Line colors={colors()} title={props.tool.name} note={props.tool.summary}>
        <Toggle label={t("card.enabled")} on={props.tool.enabled} onChange={enable} />
      </Line>
      <If when={props.tool.problem}>
        {(problem) => (
          <Line colors={colors()} title={t(problem().key, { detail: problem().detail })}>
            <Button
              colors={colors()}
              title={t("card.reload")}
              onPress={() => {
                Tools.reload(id());
                refreshTools();
              }}
            />
          </Line>
        )}
      </If>
      <If when={troubleOf(id())}>
        {(text) => (
          <Line colors={colors()} title={text()}>
            <Button colors={colors()} title={t("tool.restart")} onPress={() => restart(id())} />
          </Line>
        )}
      </If>
      <If when={brokenReason(id())}>
        <Line colors={colors()} title={t("tool.silent", { tool: props.tool.name })}>
          <Button colors={colors()} title={t("tool.restart")} onPress={() => restart(id())} />
        </Line>
      </If>
      <If when={props.tool.commands.length}>
        <View style={{ gap: 4 }}>
          <Heading colors={colors()}>{t("card.commands")}</Heading>
          <Each of={props.tool.commands} key={(c) => c.id}>
            {(command) => (
              <HotkeyLine tool={id()} command={command()} colors={colors()}>
                <Button colors={colors()} title={t(isOnMap(command().id) ? "action.removeFromMap" : "action.addToMap")} onPress={() => toggleOnMap(command().id)} />
              </HotkeyLine>
            )}
          </Each>
        </View>
      </If>
      <If when={props.tool.settings?.length}>
        <View style={{ gap: 4 }}>
          <Heading colors={colors()}>{t("card.settings")}</Heading>
          <Each of={props.tool.settings!} key={(s) => s.id}>{(setting) => <SettingLine tool={id()} setting={setting()} />}</Each>
        </View>
      </If>
      <If when={props.tool.sync}>
        {(sync) => (
          <Line colors={colors()} title={t("card.sync")} note={Tools.syncStatus() ? sync().what : `${sync().what}\n${t("card.syncFirst")}`}>
            <Toggle
              label={t("card.sync")}
              on={sync().on}
              onChange={(on) => {
                Tools.setSync(id(), on);
                refreshTools();
              }}
            />
          </Line>
        )}
      </If>
      <If when={props.tool.permissions?.length}>
        <View style={{ gap: 4 }}>
          <Heading colors={colors()}>{t("card.permissions")}</Heading>
          <Each of={props.tool.permissions!} key={(p) => p.name}>
            {(permission) => <PermissionLine tool={props.tool} permission={permission()} colors={colors()} />}
          </Each>
        </View>
      </If>
      <Line
        colors={colors()}
        title={t(props.tool.source === "official" ? "card.official" : "card.unlisted")}
        note={[props.tool.version && t("card.version", { version: props.tool.version }), props.tool.background && t("card.background")].filter(Boolean).join("，")}
      >
        <If when={!removing()} else={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button colors={colors()} title={t("card.cancel")} onPress={() => removing.set(false)} />
            <Button colors={colors()} title={t("card.removeKeep")} onPress={() => remove(false)} />
            <Button colors={colors()} title={t("card.removeAll")} onPress={() => remove(true)} />
          </View>
        }>
          <Button colors={colors()} title={t("card.remove")} onPress={() => removing.set(true)} />
        </If>
      </Line>
    </View>
  );
}

function SettingLine(props: { tool: string; setting: Setting }) {
  const save = (value: unknown) => {
    Tools.setSetting(props.tool, props.setting.id, value as never);
    refreshTools();
  };
  const field = (value: string, onChange: (text: string) => void, width: number) => (
    <Input
      autoCorrect={false}
      accessibilityLabel={props.setting.title}
      value={value}
      onChange={(event) => onChange(event.value)}
      style={{ width, height: 28, paddingHorizontal: 10, borderRadius: 8, fontSize: 13, color: colors().text, backgroundColor: colors().shore }}
    />
  );
  const { type } = props.setting;
  const apps = () => (Array.isArray(props.setting.value) ? (props.setting.value as string[]) : []);
  return (
    <Line colors={colors()} title={props.setting.title} note={props.setting.note}>
      <If when={type === "switch"}>
        <Toggle label={props.setting.title} on={props.setting.value === true} onChange={save} />
      </If>
      <If when={type === "text"}>{field(String(props.setting.value ?? ""), save, 220)}</If>
      <If when={type === "number"}>
        {field(String(props.setting.value ?? ""), (text) => text.trim() && Number.isFinite(Number(text)) && save(Number(text)), 80)}
      </If>
      <If when={type === "apps"}>
        <AppsSetting label={props.setting.title} value={apps()} onChange={save} />
      </If>
      <If when={type === "select"}>
        <View role="radiogroup" accessibilityLabel={props.setting.title} style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, maxWidth: 420 }}>
          <Each of={props.setting.options} key={(o) => o.value}>
            {(option) => (
              <View
                role="radio"
                accessibilityState={{ checked: props.setting.value === option().value }}
                onPress={() => save(option().value)}
                style={{
                  height: 28, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center",
                  backgroundColor: props.setting.value === option().value ? colors().selected : "transparent",
                }}
              >
                <Text style={{ fontSize: 13, color: colors().text }}>{option().title}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </Line>
  );
}
