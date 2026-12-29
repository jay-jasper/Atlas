// 一个工具的开关、快捷键、设置、权限和卸载，都在这里。
import { Tools } from "atlas-native";
import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "../text";
import { brokenReason, farewell, restart, start, stopTool, troubleOf } from "../runner";
import type { Shape } from "../shapes";
import { type Offer, fetchOffer, isBusy, during, reasonOf, refreshMarket, update, updates } from "../market";
import { alpha } from "../theme";
import { hasCard, isOnHome, refreshTools, seen, type Setting, showCard, type Tool, toggleOnHome, toolOf } from "../tools";
import { AppsSetting } from "./AppsSetting";
import { HotkeyLine } from "./HotkeyLine";
import { openInstall, sizeText, sourceName } from "./Install";
import { accent, Button, Choice, fieldStyle, Group, Heading, Line, Look, Toggle } from "./parts";
import { PermissionLine, permissionName } from "./Permissions";
import { TOOL_HEIGHT } from "./ToolView";

export function ToolCard(props: { tool: string; gone: () => void }) {
  return (
    <Scroll style={{ height: TOOL_HEIGHT }}>
      <If when={toolOf(props.tool)}>{(tool) => <Card tool={tool()} gone={props.gone} />}</If>
    </Scroll>
  );
}

/** 开或者停用一个工具。 */
export async function enable(tool: Tool, on: boolean): Promise<void> {
  if (!on) await farewell(tool.id);
  Tools.enable(tool.id, on);
  refreshTools();
  if (!on) stopTool(tool.id);
  else if (tool.background) start(tool.id);
}

/** `bare`：名字和开关已经在外面画了。 */
export function Card(props: { tool: Tool; gone: () => void; bare?: boolean }) {
  const colors = Look();
  const removing = signal(false);
  const id = () => props.tool.id;
  const offer = () => updates().find((one) => one.id === id());
  const remove = async (deleteData: boolean) => {
    await farewell(id());
    stopTool(id());
    Tools.uninstall(id(), deleteData);
    refreshTools();
    refreshMarket();
    props.gone();
  };
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 8, gap: 20 }}>
      <If when={!props.bare || props.tool.problem || troubleOf(id()) || brokenReason(id()) || (props.tool.widget && props.tool.enabled) || offer()}>
      <Group colors={colors()}>
      <If when={!props.bare}>
        <Line colors={colors()} title={props.tool.name} note={props.tool.summary}>
          <Toggle label={t("card.enabled")} on={props.tool.enabled} onChange={(on) => void enable(props.tool, on)} />
        </Line>
      </If>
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
      <If when={props.tool.widget && props.tool.enabled}>
        <Line colors={colors()} title={t("home.widget")} note={t("home.widgetNote")}>
          <Toggle label={t("home.widget")} on={hasCard(id())} onChange={(on) => showCard(id(), on)} />
        </Line>
      </If>
      <If when={offer()}>{(offer) => <UpdateLine offer={offer()} />}</If>
      </Group>
      </If>
      <If when={seen(props.tool).length}>
        <View style={{ gap: 6 }}>
          <Heading colors={colors()}>{t("card.commands")}</Heading>
          <Group colors={colors()}>
          <Each of={seen(props.tool)} key={(c) => c.id}>
            {(command) => (
              <HotkeyLine command={command()} colors={colors()}>
                <Button colors={colors()} title={t(isOnHome(command().id) ? "home.removeIcon" : "home.addIcon")} onPress={() => toggleOnHome(command().id)} />
              </HotkeyLine>
            )}
          </Each>
          </Group>
        </View>
      </If>
      <If when={props.tool.settings?.length}>
        <View style={{ gap: 6 }}>
          <Heading colors={colors()}>{t("card.settings")}</Heading>
          <Group colors={colors()}>
          <Each of={props.tool.settings!} key={(s) => s.id}>
            {(setting) => (
              <If when={props.tool.commands.some((c) => c.window === setting().id)} else={<SettingLine tool={id()} setting={setting()} />}>
                <WindowSetting tool={id()} setting={setting()} />
              </If>
            )}
          </Each>
          </Group>
        </View>
      </If>
      <If when={props.tool.sync}>
        {(sync) => (
          <Group colors={colors()}>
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
          </Group>
        )}
      </If>
      <If when={props.tool.permissions?.length}>
        <View style={{ gap: 6 }}>
          <Heading colors={colors()}>{t("card.permissions")}</Heading>
          <Group colors={colors()}>
          <Each of={props.tool.permissions!} key={(p) => p.name}>
            {(permission) => <PermissionLine tool={props.tool} permission={permission()} colors={colors()} />}
          </Each>
          </Group>
        </View>
      </If>
      <Group colors={colors()}>
      <Line
        colors={colors()}
        title={sourceName(props.tool)}
        note={[props.tool.version && t("card.version", { version: props.tool.version }), sizeText(props.tool.size ?? 0), props.tool.background && t("card.background")].filter(Boolean).join("，")}
      >
        <If when={!removing()} else={
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button colors={colors()} title={t("card.cancel")} onPress={() => removing.set(false)} />
            <Button colors={colors()} title={t("card.removeKeep")} onPress={() => void remove(false)} />
            <Button colors={colors()} title={t("card.removeAll")} onPress={() => void remove(true)} />
          </View>
        }>
          <Button colors={colors()} title={t("card.remove")} onPress={() => removing.set(true)} />
        </If>
      </Line>
      </Group>
    </View>
  );
}

/** 有新版：直接换上；多要权限的，先到安装页看清楚。 */
export function UpdateLine(props: { offer: Offer }) {
  const colors = Look();
  const failed = signal("");
  const go = async () => {
    failed.set("");
    try {
      if (props.offer.extra.length) await openInstall([await during(props.offer.id, () => fetchOffer(props.offer))]);
      else await update(props.offer);
    } catch (error) {
      failed.set(reasonOf(error));
    }
  };
  return (
    <Line colors={colors()} title={t("market.newVersion", { version: props.offer.version })} note={failed() || (props.offer.extra.length ? t("market.extra", { names: props.offer.extra.map(permissionName).join("、") }) : undefined)}>
      <Button colors={colors()} title={t(isBusy(props.offer.id) ? "market.loading" : "market.update")} onPress={() => void (isBusy(props.offer.id) || go())} />
    </Line>
  );
}

const saveSetting = (tool: string, id: string, value: unknown) => {
  Tools.setSetting(tool, id, value as never);
  refreshTools();
};

/** 工具的窗口打开成什么样，每种画个大概。 */
function WindowSetting(props: { tool: string; setting: Setting }) {
  const colors = Look();
  return (
    <View style={{ marginLeft: 12, paddingRight: 12, paddingVertical: 10, gap: 8, borderBottomWidth: 1, borderColor: alpha(colors().text, 0.1) }}>
      <Text style={{ fontSize: 13, color: colors().text }}>{props.setting.title}</Text>
      <View role="radiogroup" accessibilityLabel={props.setting.title} style={{ flexDirection: "row", gap: 14 }}>
        <Each of={props.setting.options} key={(o) => o.value}>
          {(option) => {
            const on = () => props.setting.value === option().value;
            return (
              <View role="radio" accessibilityLabel={option().title} accessibilityState={{ checked: on() }} onPress={() => saveSetting(props.tool, props.setting.id, option().value)} style={{ width: 132, gap: 6 }}>
                <View style={{ height: 84, borderRadius: 9, overflow: "hidden", backgroundColor: colors().land, borderWidth: on() ? 3 : 1, borderColor: on() ? accent() : alpha(colors().text, 0.16) }}>
                  <Sketch shape={option().value as Shape | "panel"} />
                </View>
                <Text style={{ fontSize: 13, textAlign: "center", color: colors().text }}>{option().title}</Text>
              </View>
            );
          }}
        </Each>
      </View>
      <If when={props.setting.note}>{(note) => <Text style={{ fontSize: 12, color: colors().sub }}>{note()}</Text>}</If>
    </View>
  );
}

/** 一块小屏幕：灰的是用户的文章，深的是工具的窗口。 */
function Sketch(props: { shape: Shape | "panel" }) {
  const colors = Look();
  const ink = (strength: number) => alpha(colors().text, strength);
  const at = { caret: { left: 40, top: 31, width: 40, height: 40 }, bottom: { left: 5, right: 5, bottom: 5, height: 26 }, side: { right: 5, top: 5, bottom: 5, width: 28 }, panel: { left: 26, right: 26, top: 18, height: 42 } }[props.shape];
  return (
    <>
      <Each of={[14, 23]} key="index">{(top, i) => <View style={{ position: "absolute", left: 12, top: top(), width: i() ? 27 : 62, height: 4, borderRadius: 2, backgroundColor: ink(0.18) }} />}</Each>
      <If when={props.shape === "caret"}><View style={{ position: "absolute", left: 40, top: 20, width: 2, height: 9, backgroundColor: accent() }} /></If>
      <View style={{ position: "absolute", borderRadius: 5, backgroundColor: ink(0.42), ...at }} />
    </>
  );
}

function SettingLine(props: { tool: string; setting: Setting }) {
  const colors = Look();
  const save = (value: unknown) => saveSetting(props.tool, props.setting.id, value);
  const field = (value: string, onChange: (text: string) => void, width: number) => (
    <Input
      autoCorrect={false}
      accessibilityLabel={props.setting.title}
      value={value}
      onChange={(event) => onChange(event.value)}
      style={{ ...fieldStyle(colors()), width }}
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
        <Choice colors={colors()} label={props.setting.title} options={props.setting.options ?? []} value={String(props.setting.value ?? "")} onChange={save} />
      </If>
    </Line>
  );
}
