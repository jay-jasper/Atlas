// Atlas 替每个工具管的：开关、快捷键一览、权限、更新、卸载。样子和设置在工具自己的窗口里。
import { Tools } from "atlas-native";
import { platform, Scroll, signal, Text, View } from "nsh";
import { canBar, inBar, showInBar } from "../bar";
import { t } from "../text";
import { brokenReason, configure, farewell, restart, start, stopTool, troubleOf } from "../runner";
import { type Offer, fetchOffer, isBusy, during, reasonOf, refreshMarket, update, updates } from "../market";
import { alpha } from "../theme";
import { hasCard, hasSettings, refreshTools, seen, showCard, type Tool, toolOf } from "../tools";
import { openInstall, sizeText, sourceName } from "./Install";
import { openMain } from "./Main";
import { Button, Group, Heading, Keys, Line, Look, Toggle } from "./parts";
import { PermissionLine, permissionName } from "./Permissions";
import { unfold } from "./Shortcuts";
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
  const keyed = () => seen(props.tool).filter((one) => one.hotkey);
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
      <If when={!props.bare || props.tool.problem || troubleOf(id()) || brokenReason(id()) || offer()}>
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
      <If when={offer()}>{(offer) => <UpdateLine offer={offer()} />}</If>
      </Group>
      </If>
      <Group colors={colors()}>
        <If when={hasSettings(props.tool) && !props.bare}>
          <Line colors={colors()} title={t("card.open")} note={t(props.tool.enabled ? "card.openNote" : "card.offNote")}>
            <If when={props.tool.enabled}><Button colors={colors()} title={t("action.open")} label={`${t("action.open")}，${t("card.open")}`} onPress={() => configure(id())} /></If>
          </Line>
        </If>
        <If when={seen(props.tool).length}>
          <Line colors={colors()} title={t("card.keys")} note={keyed().length ? undefined : t("card.noKeys", { count: seen(props.tool).length })}>
            <Button colors={colors()} title={t("card.changeKeys")} onPress={() => { unfold(id()); openMain("shortcuts"); }} />
          </Line>
          <If when={keyed().length}>
            <View style={{ marginLeft: 14, paddingRight: 14, paddingTop: 2, paddingBottom: 12, columnGap: 18, rowGap: 8, flexDirection: "row", flexWrap: "wrap", borderBottomWidth: 1, borderColor: alpha(colors().text, 0.1) }}>
              <Each of={keyed()} key={(one) => one.id}>
                {(one) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                    <Keys keys={one().hotkey!} colors={colors()} />
                    <Text style={{ fontSize: 12, color: colors().sub }}>{one().title}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </If>
        <If when={canBar(props.tool) && props.tool.enabled && platform.os === "macos"}>
          <Line colors={colors()} title={t("bar.title")} note={props.tool.menuBar?.note || t("bar.note")}>
            <Toggle label={t("bar.title")} on={inBar(id())} onChange={(on) => showInBar(id(), on)} />
          </Line>
        </If>
        <If when={props.tool.widget && props.tool.enabled}>
          <Line colors={colors()} title={t("home.widget")} note={t("home.widgetNote")}>
            <Toggle label={t("home.widget")} on={hasCard(id())} onChange={(on) => showCard(id(), on)} />
          </Line>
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
      </Group>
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
        note={[props.tool.version && t("card.version", { version: props.tool.version }), t("card.takes", { size: sizeText(props.tool.size ?? 0) }), props.tool.background && t("card.background")].filter(Boolean).join("，")}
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
