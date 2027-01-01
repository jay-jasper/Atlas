// 权限：一项叫什么、问用户、逐项开关。
import { computed, Text, View } from "nsh";
import { linkFor } from "../ai";
import { t } from "../text";
import { type Ask, asks, decide } from "../runner";
import { alpha, type Colors } from "../theme";
import { type Permission, type Tool, toolOf } from "../tools";
import { Act, Acts } from "./Dialog";
import { accent, Line, Symbol, Toggle } from "./parts";
import { Badge } from "./RowIcon";

/** 名字固定的权限，和 Rust 那边的权限表对应。 */
type Fixed = "notifications" | "clipboard.write" | "clipboard.read" | "text.insert" | "text.triggers" | "windows.control" | "selection.read" | "network.custom" | "activity.read" | "tools.open" | "links.open" | "links.handle" | "links.visit" | "rates.read" | "tools.run" | "program" | "ai.ask" | "shell.script" | "shortcuts.run" | "apps.read" | "apps.open" | "overlay" | "overlay.cover" | "screen.capture" | "screen.background" | "input.show" | "input.sound" | "displays.control" | "input.keyboard" | "input.mouse" | "input.lock" | "camera" | "system.stage" | "apps.control" | "apps.terminal" | "agents.hooks" | "menus.finder" | "apps.updates" | "apps.remove" | "apps.install" | "processes.read" | "processes.end" | "system.awake" | "input.sources" | "system.read" | "system.hosts" | "system.proxy" | "system.power" | "system.disks" | "system.switches" | "system.trash" | "media.control" | "network.any" | "network.share" | "files.scan" | "files.tidy" | "caches.clear" | "browser.bookmarks" | "browser.history" | "messages.codes" | "calendar.read" | "calendar.write" | "reminders.read" | "reminders.write" | "browser.tab" | "elements.read" | "elements.press" | "elements.control" | "windows.switcher" | "windows.dock" | "overlay.shortcuts" | "shell.env" | "microphone" | "audio.system" | "audio.mix" | "audio.control" | "schedule";

/** 用户认得的文件夹说名字，别的写位置。 */
const FOLDERS = { "~": "home", "~/Downloads": "downloads", "~/Desktop": "desktop", "~/Documents": "documents", "~/Pictures": "pictures", "~/Movies": "movies", "~/Music": "music" } as const;
const folderName = (path: string) => (path in FOLDERS ? t(`folder.${FOLDERS[path as keyof typeof FOLDERS]}`) : t("folder.other", { path }));

export function permissionName(name: string): string {
  const at = name.indexOf(":");
  const [kind, rest] = at < 0 ? [name, ""] : [name.slice(0, at), name.slice(at + 1)];
  if (kind === "network") return t("permission.network", { host: rest });
  if (kind === "shell") return t("permission.shell", { program: rest.split("/").at(-1)! });
  if (kind === "files.read") return t("permission.files.read", { folder: folderName(rest) });
  if (kind === "files.write") return t("permission.files.write", { folder: folderName(rest) });
  return t(`permission.${name as Fixed}`);
}
const symbolOf = (name: string) => SYMBOLS[name as Fixed] ?? (name.startsWith("files.") ? "folder.fill" : name.startsWith("shell:") ? "terminal.fill" : "network");

const SYMBOLS: Record<Fixed, string> = {
  notifications: "bell.fill", "clipboard.write": "doc.on.clipboard", "clipboard.read": "doc.on.clipboard", "text.insert": "character.cursor.ibeam", "text.triggers": "keyboard",
  "windows.control": "macwindow", "selection.read": "text.cursor", "network.custom": "network", "activity.read": "waveform.path.ecg", "tools.open": "square.grid.2x2", "links.open": "link", "links.handle": "arrow.triangle.branch", "links.visit": "arrow.up.forward.square", "rates.read": "dollarsign.circle", "tools.run": "play.fill", program: "terminal.fill", "shell.script": "applescript.fill", "shortcuts.run": "square.stack.3d.up.fill", "ai.ask": "sparkles", "apps.read": "square.grid.2x2", "apps.open": "arrow.up.forward.app", overlay: "macwindow.on.rectangle", "overlay.cover": "rectangle.inset.filled", "screen.capture": "camera.viewfinder", "screen.background": "eye.fill", "input.show": "command", "input.sound": "speaker.wave.2.fill", "displays.control": "sun.max.fill", "input.keyboard": "keyboard", "input.mouse": "computermouse.fill", "input.lock": "lock.fill", camera: "video.fill", "system.stage": "play.rectangle", "apps.control": "xmark.app", "apps.terminal": "terminal", "agents.hooks": "point.topleft.down.curvedto.point.bottomright.up", "menus.finder": "filemenu.and.selection", "apps.updates": "arrow.down.app", "apps.remove": "trash", "apps.install": "square.and.arrow.down", "processes.read": "cpu", "processes.end": "xmark.octagon", "system.awake": "cup.and.saucer", "input.sources": "keyboard", "system.read": "info.circle", "system.hosts": "server.rack", "system.proxy": "arrow.triangle.branch", "system.power": "power", "system.disks": "externaldrive", "system.switches": "switch.2", "system.trash": "trash", "media.control": "playpause", "network.any": "globe", "network.share": "iphone.radiowaves.left.and.right", "files.scan": "internaldrive", "files.tidy": "trash", "caches.clear": "sparkles", "browser.bookmarks": "book.fill", "browser.history": "clock.arrow.circlepath", "messages.codes": "message.fill", "calendar.read": "calendar", "calendar.write": "calendar.badge.plus", "reminders.read": "checklist", "reminders.write": "checklist.checked", "browser.tab": "safari", "elements.read": "filemenu.and.selection", "elements.control": "cursorarrow.rays", "elements.press": "cursorarrow.click", "windows.switcher": "rectangle.on.rectangle", "windows.dock": "dock.rectangle", "overlay.shortcuts": "command", "shell.env": "terminal", microphone: "mic.fill", "audio.system": "waveform", "audio.mix": "slider.vertical.3", "audio.control": "hifispeaker.fill", schedule: "clock",
};
/** 工具的图标，右下角是它要的那项权限。 */
export function Asking(props: { tool?: Tool; permission?: string; colors: Colors }) {
  return (
    <View style={{ width: 52, height: 48 }}>
      <Badge size={48} color={props.tool ?? "gray"} />
      <If when={props.permission}>
        {(name) => (
          <View style={{ position: "absolute", right: -2, bottom: -4, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: props.colors.panel, boxShadow: "0 1px 4px rgba(0, 0, 0, 0.25)" }}>
            <Symbol name={symbolOf(name())} size={11} color={accent()} />
          </View>
        )}
      </If>
    </View>
  );
}

/** 一项权限的符号，圆底。 */
export function PermissionIcon(props: { name: string; colors: Colors }) {
  return (
    <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: alpha(accent(), 0.14) }}>
      <Symbol name={symbolOf(props.name)} size={13} color={accent()} />
    </View>
  );
}

const permissionOf = (ask: Ask) => toolOf(ask.tool)?.permissions?.find((p) => p.name === ask.permission);
/** Atlas 管不住本地程序，不是官方的要提醒。 */
const unbound = (ask: Ask) => ask.permission === "program" && toolOf(ask.tool)?.source !== "official";
function Warning(props: { colors: Colors }) {
  return (
    <View style={{ padding: 10, gap: 8, borderRadius: 10, flexDirection: "row", backgroundColor: alpha("#D1600A", 0.13) }}>
      <View style={{ paddingTop: 1 }}><Symbol name="exclamationmark.triangle.fill" size={12} color="#D1600A" /></View>
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 17, color: props.colors.text }}>{t("ask.program")}</Text>
    </View>
  );
}

/** 用 AI 的要说清会发给哪一家；还没接的，先说一声。 */
const about = (ask: Ask) => {
  const why = permissionOf(ask)?.why ?? "";
  if (ask.permission !== "ai.ask") return why;
  const link = linkFor(ask.tool);
  return [why, link ? t("ai.sendTo", { name: link.name }) : t("ai.sendNone")].filter(Boolean).join("\n");
};
const allowTitle = (ask: Ask) => t(ask.permission === "ai.ask" && !linkFor(ask.tool) ? "ai.allowConnect" : "ask.allow");
const allow = (ask: Ask) => {
  const none = ask.permission === "ai.ask" && !linkFor(ask.tool);
  decide(ask, true);
  if (none) connectAi();
};
/** 去“AI”页。由 App 给，免得两边互相引。 */
let connectAi = () => {};
export const onConnectAi = (open: () => void) => void (connectAi = open);

/** 一行一项：是什么、为什么，右边两个按钮；定了的写结果，行不消失，下面的不会跳上来。 */
export function AskRow(props: { ask: Ask; colors: Colors }) {
  const decision = () => permissionOf(props.ask)?.decision;
  const name = () => permissionName(props.ask.permission);
  const act = (title: string, yes: boolean) => <Act small colors={props.colors} title={title} label={`${title}，${name()}`} onPress={() => (yes ? allow(props.ask) : decide(props.ask, false))} />;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <PermissionIcon name={props.ask.permission} colors={props.colors} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: props.colors.text }}>{name()}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: props.colors.sub }}>{about(props.ask)}</Text>
        </View>
        <If when={!decision()} else={
          <View accessibilityLiveRegion="polite" style={{ gap: 5, flexDirection: "row", alignItems: "center" }}>
            <Symbol name={decision() === "allowed" ? "checkmark.circle.fill" : "minus.circle"} size={13} color={decision() === "allowed" ? "#248A3D" : props.colors.sub} />
            <Text style={{ fontSize: 12, color: props.colors.sub }}>{t(decision() === "allowed" ? "permission.is.allowed" : "permission.is.denied")}</Text>
          </View>
        }>
          <View style={{ flexDirection: "row", gap: 6 }}>{act(t("ask.deny"), false)}{act(allowTitle(props.ask), true)}</View>
        </If>
      </View>
      <If when={!decision() && unbound(props.ask)}><Warning colors={props.colors} /></If>
    </View>
  );
}

/** 一个工具要的。只有一项就问一句话，几项一起列出来。所有按钮都不预选。 */
function AskTool(props: { tool: string; asks: Ask[]; colors: Colors; later?: () => void }) {
  const tool = () => toolOf(props.tool);
  /** 问过的都留着：答了一项，剩下的不变样子。 */
  let asked: Ask[] = [];
  const all = computed(() => (asked = [...asked, ...props.asks.filter((ask) => !asked.some((one) => one.permission === ask.permission))]));
  const only = () => (all().length === 1 ? all()[0]! : undefined);
  const later = () => <If when={props.later}>{(later) => <Act colors={props.colors} title={t("ask.later")} onPress={later()} />}</If>;
  return (
    <View role="group" style={{ padding: 22, gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: only() ? "flex-start" : "center", gap: 16 }}>
        <Asking tool={tool()} permission={only()?.permission} colors={props.colors} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text role="header" style={{ fontSize: 15, lineHeight: 21, fontWeight: 700, color: props.colors.text }}>
            {only() ? t("ask.title", { tool: tool()?.name ?? "", permission: permissionName(only()!.permission) }) : t("ask.several", { tool: tool()?.name ?? "", count: all().length })}
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: props.colors.sub }}>{only() ? about(only()!) : t("ask.severalNote")}</Text>
        </View>
      </View>
      <If when={only()} else={
        <>
          <Each of={all()} key={(ask) => ask.permission}>{(ask) => <AskRow ask={ask()} colors={props.colors} />}</Each>
          <If when={props.later}><Acts colors={props.colors}>{later()}</Acts></If>
        </>
      }>
        {(ask) => (
          <>
            <If when={unbound(ask())}><Warning colors={props.colors} /></If>
            <Acts colors={props.colors} note={t("ask.change")}>
              <Act colors={props.colors} title={t("ask.deny")} onPress={() => decide(ask(), false)} />
              <Act colors={props.colors} title={allowTitle(ask())} onPress={() => allow(ask())} />
            </Acts>
          </>
        )}
      </If>
    </View>
  );
}

/** 正等着的问题，一个工具一块。`except` 的在别处问。 */
export function AskAll(props: { tool?: string; except?: (tool: string) => boolean; colors: Colors; later?: () => void }) {
  const mine = () => asks().filter((ask) => (!props.tool || ask.tool === props.tool) && !props.except?.(ask.tool));
  const askers = () => [...new Set(mine().map((ask) => ask.tool))];
  return <Each of={askers()} key={(tool) => tool}>{(tool) => <AskTool tool={tool()} asks={mine().filter((ask) => ask.tool === tool())} colors={props.colors} later={props.later} />}</Each>;
}

/** 一项权限现在怎样，可以允许或收回。 */
export function PermissionLine(props: { tool: Tool; permission: Permission; colors: Colors; showTool?: boolean }) {
  const allowed = () => props.permission.decision === "allowed";
  const name = () => permissionName(props.permission.name);
  return (
    <Line colors={props.colors} title={props.showTool ? props.tool.name : name()} note={props.permission.why}>
      <Text style={{ fontSize: 12, color: props.colors.sub }}>{props.permission.decision ? "" : t("permission.is.unasked")}</Text>
      <Toggle label={props.showTool ? `${props.tool.name}，${name()}` : name()} on={allowed()} onChange={(on) => decide({ tool: props.tool.id, permission: props.permission.name }, on)} />
    </Line>
  );
}
