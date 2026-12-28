// 安装页。所有来源都先到这里：先看清楚它是什么、要什么，再装；后台工具装好接着问权限。
import { Tools } from "atlas-native";
import { Scroll, signal, Text, View } from "nsh";
import { Window, type WindowRef } from "nsh/desktop";
import { t } from "../text";
import { invite, start } from "../runner";
import { chinese } from "../settings";
import { windowColors } from "../state";
import { alpha } from "../theme";
import { reasonOf, refreshMarket } from "../market";
import { fromNative, refreshTools, type Tool, toolOf } from "../tools";
import { Button, Dark, Group, Line, systemDark } from "./parts";
import { AskCard, permissionName } from "./Permissions";

let installWindow: WindowRef | undefined;

export async function openInstall(folders: string[]): Promise<void> {
  const found = await Promise.all(folders.map(async (folder) => fromNative(await Tools.inspect(folder, chinese()))));
  installWindow?.close();
  installWindow = Window.open(() => <Install tools={found} done={() => installWindow?.close()} />, {
    id: "install", title: t("install.title"), defaultSize: { width: 560, height: 560 }, minSize: { width: 460, height: 360 },
    defaultPosition: "center",
  });
  installWindow.focus();
}

/** 既看得到隐私内容，又能联网。 */
const canLeak = (tool: Tool) =>
  !!tool.permissions?.some((p) => p.name.startsWith("network:")) && !!tool.permissions.some((p) => p.sensitive);

export function Install(props: { tools: Tool[]; done: () => void }) {
  const installed = signal<string[]>([]);
  const failed = signal("");
  const good = () => props.tools.filter((tool) => !tool.problem);
  const questions = () =>
    installed().flatMap((id) => {
      const tool = toolOf(id);
      const open = tool?.background ? (tool.permissions ?? []).filter((p) => p.sensitive && !p.decision) : [];
      return open.map((p) => ({ tool: id, permission: p.name }));
    });
  const install = () => {
    try {
      const ids = good().map((tool) => Tools.install(tool.folder!));
      refreshTools();
      for (const id of ids) {
        if (!toolOf(id)?.background) continue;
        invite(id, 10);
        start(id);
      }
      refreshMarket();
      installed.set(ids);
      if (!questions().length) props.done();
    } catch (error) {
      failed.set(reasonOf(error));
    }
  };
  return (
    <Dark.Provider value={systemDark}>
    <View style={{ flex: 1, backgroundColor: windowColors().panel }}>
      <If
        when={installed().length === 0}
        else={
          <Scroll style={{ flex: 1 }}>
            <Each of={questions()} key={(q) => `${q.tool} ${q.permission}`}>{(ask) => <AskCard ask={ask()} colors={windowColors()} />}</Each>
            <If when={questions().length === 0}>
              <View style={{ padding: 20, gap: 12, alignItems: "flex-start" }}>
                <Text style={{ fontSize: 17, fontWeight: 600, color: windowColors().text }}>{t("install.done")}</Text>
                <Button colors={windowColors()} title={t("install.close")} onPress={props.done} />
              </View>
            </If>
          </Scroll>
        }
      >
        <Scroll style={{ flex: 1 }}>
          <Each of={props.tools} key={(tool) => tool.folder ?? tool.id}>{(tool) => <About tool={tool()} />}</Each>
        </Scroll>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: 1, borderColor: alpha(windowColors().text, 0.1) }}>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 13, color: windowColors().text }}>
            {failed() ? t("install.failed", { reason: failed() }) : ""}
          </Text>
          <Button colors={windowColors()} title={t("card.cancel")} onPress={props.done} />
          <If when={good().length}>
            <Button
              colors={windowColors()}
              title={good().length === 1 ? t("install.one", { name: good()[0]!.name }) : t("install.many", { count: good().length })}
              primary
              onPress={install}
            />
          </If>
        </View>
      </If>
    </View>
    </Dark.Provider>
  );
}

/** 谁做的，从哪来的。 */
export function sourceName(tool: Tool): string {
  if (tool.source === "official") return t("card.official");
  if (tool.source === "listed") return t("card.listed", { author: tool.repo ?? "" });
  if (tool.source === "github") return t("card.github", { author: tool.repo ?? "" });
  return t(tool.source === "file" ? "card.file" : "card.unlisted");
}

export const sizeText = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

function About(props: { tool: Tool }) {
  const facts = () => [
    sourceName(props.tool),
    t("card.version", { version: props.tool.version ?? "" }),
    t("install.size", { size: sizeText(props.tool.size ?? 0) }),
    t("install.category", { name: t(`category.${props.tool.category}`) }),
  ];
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 8 }}>
      <Text role="header" style={{ fontSize: 17, fontWeight: 600, color: windowColors().text }}>{props.tool.name}</Text>
      <If
        when={!props.tool.problem}
        else={
          <Text style={{ fontSize: 13, color: windowColors().text }}>
            {props.tool.problem ? t(props.tool.problem.key, { detail: props.tool.problem.detail }) : ""}
          </Text>
        }
      >
        <Text style={{ fontSize: 13, color: windowColors().text }}>{props.tool.summary ?? ""}</Text>
        <Text style={{ fontSize: 13, color: windowColors().sub }}>{facts().join("，")}</Text>
        <If when={props.tool.background}>
          <Text style={{ fontSize: 13, color: windowColors().text }}>{t("install.background")}</Text>
        </If>
        <If when={canLeak(props.tool)}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: windowColors().text }}>{t("install.leak")}</Text>
        </If>
        <If when={props.tool.permissions?.length}>
        <Group colors={windowColors()}>
        <Each of={props.tool.permissions!} key={(p) => p.name}>
          {(permission) => (
            <Line colors={windowColors()} title={permissionName(permission().name)} note={permission().why}>
              <Text style={{ fontSize: 13, color: windowColors().sub }}>{t(permission().sensitive ? "install.asksLater" : "install.agrees")}</Text>
            </Line>
          )}
        </Each>
        </Group>
        </If>
      </If>
    </View>
  );
}
