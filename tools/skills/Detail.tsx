// 点一行以后的右边：要看一眼的、放在哪几处、能做什么、原文。原文是别人写的，只当文字显示。
import { Act, copyText, fade, files, page, perform, say, Segments, toast } from "atlas-sdk";
import { type JSX, platform, resource, Scroll, signal, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { here } from "../shared/paths";
import { AGENTS, type Agent, agentName, cellOf, codexLists, type Copy, type Hit, isGone, offLines, type Place, type Row, type Scan, type Server, short, told, verdict } from "./model";
import { levelColor, meaning } from "./parts";
import { allowFolder, know, scan } from "./store";

const mac = platform.os === "macos";
const text = () => ({ fontSize: 13, lineHeight: 19, color: page().text }) as const;
const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
const code = "font-[ui-monospace]";

/** 断了的显示不出来，打开放它的文件夹。 */
export const reveal = async (path: string) => { if (!(await files.reveal(path)) && !(await files.reveal(here.folderOf(path)))) toast(say("找不到这一项，请刷新后再查看", "Couldn’t find this item. Refresh and try again."), true); };
export const openPage = (copy: Copy) => files.launch(copy.page!);
export function menuOf(row: Row, copy?: Copy) {
  const path = copy?.spots[0]!.path ?? row.servers[0]?.file;
  const off = (agent: "claude" | "codex") => copy && !copy.broken && !copy.away && scan() && copy.spots.some((spot) => scan()!.places[spot.place]!.scope !== "plugin" && !["none", "off"].includes(cellOf(scan()!, copy, spot, agent)));
  return [
    !!path && { label: say("在访达中显示", "Show in Finder"), symbol: "folder", onSelect: () => void perform(() => reveal(path)) },
    !!copy?.page && { label: say("用默认应用打开", "Open in default app"), symbol: "arrow.up.forward.app", onSelect: () => void perform(() => openPage(copy)) },
    !!path && { label: say("复制位置", "Copy location"), symbol: "doc.on.doc", onSelect: () => void perform(() => copyText(path)) },
    (off("claude") || off("codex")) && { type: "separator" as const },
    off("claude") && { label: say("复制在 Claude Code 中停用的配置", "Copy the lines that turn it off in Claude Code"), symbol: "pause.circle", onSelect: () => void perform(() => copyText(offLines("claude", copy!))) },
    off("codex") && { label: say("复制在 Codex 中停用的配置", "Copy the lines that turn it off in Codex"), symbol: "pause.circle", onSelect: () => void perform(() => copyText(offLines("codex", copy!))) },
    row.marks.length > 0 && { type: "separator" as const },
    row.marks.length > 0 && { label: say("标为已查看", "Mark as reviewed"), symbol: "checkmark.circle", onSelect: () => void perform(() => know([row])) },
  ];
}

function Part(props: { title: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: 7 }}>
      <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{props.title}</Text>
      {props.children}
    </View>
  );
}
/** `SKILL.md 第 7 行`。 */
const spotOf = (hit: Hit) => (hit.line ? say(`${hit.file} 第 ${hit.line} 行`, `${hit.file}, line ${hit.line}`) : hit.file);

export function Detail(props: { row: Row; width?: number; close: () => void }) {
  const row = () => props.row;
  const at = signal(0);
  const copy = () => row().copies[Math.min(at(), row().copies.length - 1)];
  return (
    <View style={{ width: props.width, flex: props.width ? undefined : 1, borderLeftWidth: props.width ? 1 : 0, borderColor: page().shore }}>
      <View style={{ paddingLeft: 20, paddingRight: 12, paddingTop: 14, paddingBottom: 12, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <Text role="header" style={{ flex: 1, fontSize: 17, lineHeight: 23, fontWeight: 700, numberOfLines: 2, userSelect: "text", color: page().text }}>{row().name}</Text>
          <If when={!isGone(row())}><Act bare={mac} symbol="ellipsis.circle" title={say("更多", "More")} onPress={() => Menu.popup(menuOf(row(), copy()))} /></If>
          <Act bare={mac} symbol="xmark" title={say("收起", "Close")} onPress={props.close} />
        </View>
        <If when={row().kind === "skill" && row().about}><Text style={{ ...small(), paddingRight: 8, numberOfLines: 6, userSelect: "text" }}>{row().about}</Text></If>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 20 }}>
          <If when={row().marks.length}><Marks row={row()} /></If>
          <If when={scan() && row().copies.length}>
            <Part title={row().copies.length > 1 ? say(`共 ${row().copies.length} 个副本`, `${row().copies.length} ${row().copies.length === 1 ? "copy" : "copies"}`) : say("位置", "Location")}>
              <Each of={row().copies} key={(one) => one.key}>{(one, n) => <View style={{ paddingTop: n() ? 9 : 0 }}><Where scan={scan()!} row={row()} copy={one()} /></View>}</Each>
              <If when={codexLists(scan()!, row()) > 1}><Text style={small()}>{say("Codex 不会合并同名技能，因此会列出所有副本", "Codex doesn’t merge skills with the same name, so it lists all of them")}</Text></If>
            </Part>
          </If>
          <If when={row().servers.length}>
            <Part title={say("配置位置", "Configured in")}><Each of={row().servers}>{(one) => <Setup one={one()} home={scan()?.home ?? ""} />}</Each></Part>
          </If>
          <If when={copy()?.broken || copy()?.away ? undefined : copy()}>
            {(one) => (
              <View style={{ gap: 20 }}>
                <If when={row().copies.filter((each) => !each.broken && !each.away).length > 1}>
                  <View style={{ flexDirection: "row" }}><Segments label={say("选择副本", "Choose a copy")} value={String(at())} options={row().copies.slice(0, 5).map((_, n) => ({ value: String(n), title: say(`副本 ${n + 1}`, `Copy ${n + 1}`) }))} onChange={(to) => at.set(Number(to))} /></View>
                </If>
                <Part title={say("功能与权限", "Capabilities")}><Text style={{ ...text(), userSelect: "text" }}>{abilities(one())}</Text></Part>
                <Original copy={one()} />
              </View>
            )}
          </If>
        </View>
      </Scroll>
    </View>
  );
}

function Marks(props: { row: Row }) {
  return (
    <View style={{ padding: 14, gap: 12, borderRadius: 14, backgroundColor: page().water }}>
      <Each of={props.row.marks} key={(mark) => mark.id}>
        {(mark) => (
          <View style={{ gap: 3 }}>
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: mark().level === "note" ? page().text : levelColor(mark().level) }}>{told(mark()).title}</Text>
            <Text style={small()}>{told(mark()).note ?? ""}</Text>
            <Each of={mark().hits.filter((hit) => hit.text || hit.line || mark().id === "gone")}>
              {(hit) => (
                <View style={{ marginTop: 4, gap: 1 }}>
                  <If when={hit().text}><Text class={code} style={{ fontSize: 12, lineHeight: 17, numberOfLines: 3, userSelect: "text", color: page().text }}>{hit().text}</Text></If>
                  <Text style={{ ...small(), userSelect: "text" }}>{spotOf(hit())}</Text>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <If when={props.row.copies.some((copy) => copy.away)}><Act title={say("选择文件夹", "Choose folder")} onPress={() => perform(allowFolder)} /></If>
        <Act title={say("标为已查看", "Mark as reviewed")} onPress={() => perform(() => know([props.row]))} />
      </View>
    </View>
  );
}

const nameOfRoot = (root: string | null) => (root ? here.nameOf(root) : "");
function placeName(place: Place): string {
  if (place.scope === "synced") return say("从 claude.ai 同步，请在 claude.ai 上更改", "Synced from claude.ai. Change it there.");
  if (place.scope === "admin") return say("由管理员添加", "Added by your administrator");
  if (place.scope === "plugin") return say(`来自插件“${place.plugin!.split("@")[0]}”`, `From the plugin “${place.plugin!.split("@")[0]}”`);
  if (place.scope === "project") return say(`仅在项目“${nameOfRoot(place.root)}”中`, `Only in the project “${nameOfRoot(place.root)}”`);
  if (place.scope === "extra") return say(`在其他配置文件夹“${nameOfRoot(place.root)}”中`, `In the other config folder “${nameOfRoot(place.root)}”`);
  return place.readers.codex === "shared" ? say("多个助手共用的文件夹", "The folder agents share") : say("所有项目都可使用", "Available in every project");
}
function Where(props: { scan: Scan; row: Row; copy: Copy }) {
  const home = () => props.scan.home;
  const judged = () => verdict(props.scan, props.row, props.copy);
  return (
    <View style={{ gap: 8 }}>
      <Each of={props.copy.spots}>
        {(spot) => {
          const place = () => props.scan.places[spot().place]!;
          const seen = () => AGENTS.map((agent) => ({ agent, cell: cellOf(props.scan, props.copy, spot(), agent) })).filter((one) => one.cell !== "none" && (props.scan.agents.includes(one.agent) || !props.scan.agents.length));
          const lines = () => [
            placeName(place()),
            ...seen().map(({ agent, cell }) => `${agentName(agent)}${say("：", ": ")}${meaning(cell, "skill", agent)}`),
            ...spot().offIn.map((one) => say(`${agentName(one.agent)} 在项目“${nameOfRoot(one.root)}”中已停用此技能`, `Turned off for ${agentName(one.agent)} in the project “${nameOfRoot(one.root)}”`)),
            ...(spot().limited ? [spot().limited === "name-only" ? say("Claude 只能看到名称，看不到说明", "Claude sees only its name, not the description") : say("Claude 不会自动使用，需要你输入斜杠命令", "Claude won’t use it automatically. You need to type the slash command.")] : []),
            ...(place().path.endsWith(here.windows ? ".grok\\skills" : ".grok/skills") ? [say("只有终端里的 Grok Build 读取此位置", "Only Grok Build in the terminal reads this location")] : []),
          ];
          return (
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text class={code} style={{ fontSize: 12, lineHeight: 17, userSelect: "text", color: page().text }}>{short(spot().path, home())}</Text>
                <Each of={lines()}>{(line) => <Text style={small()}>{line()}</Text>}</Each>
                <If when={spot().link ? props.copy.target : null}>{(target) => <Text style={{ ...small(), userSelect: "text" }}>{say(`快捷方式，指向 ${short(target(), home())}`, `A link to ${short(target(), home())}`)}</Text>}</If>
              </View>
              <Act bare={mac} symbol="folder" title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => reveal(spot().path))} />
            </View>
          );
        }}
      </Each>
      <If when={judged()}><Text style={{ ...small(), fontWeight: 600, color: page().text }}>{judged() === "used" ? say("在同名副本中，Claude 使用这一份", "Claude uses this copy among those with the same name") : say("Claude 不使用这一份：个人技能优先于项目技能，技能优先于命令文件", "Claude doesn’t use this copy: personal skills override project ones, and skills override command files")}</Text></If>
    </View>
  );
}

function abilities(copy: Copy): string {
  const all = [
    copy.tools.length ? say(`在 Claude 中无需询问即可使用：${copy.tools.join("、")}`, `Can use in Claude without asking: ${copy.tools.join(", ")}`) : say("未申请免询问权限，仍会照常询问", "Asks for permission as usual"),
    copy.manual ? say("仅在你主动调用时使用", "Used only when you call it") : say("AI 认为合适时会自动使用", "The AI uses it automatically when it seems relevant"),
    copy.command ? say("旧式命令文件，只有一个文件", "An older command file, just one file") : say(`共 ${copy.files} 个文件${copy.partial ? "，数量过多或过大，未全部检查" : ""}`, `${copy.files} ${copy.files === 1 ? "file" : "files"}${copy.partial ? ". Too many or too large to check them all" : ""}`),
  ];
  return all.join("\n");
}
/** 太长的只显示前面。 */
const MOST = 200_000;
function Original(props: { copy: Copy }) {
  const all = resource(() => props.copy.key, (path) => files.read(path).then((text) => ({ text: text.slice(0, MOST), more: text.length > MOST }), (error: Error) => ({ text: "", more: false, failed: error.message })));
  const failed = () => (all() as { failed?: string } | undefined)?.failed;
  return (
    <Part title={say("原文", "Original text")}>
      <View style={{ padding: 14, borderRadius: 14, backgroundColor: page().water }}>
        <Text class={code} style={{ fontSize: 12, lineHeight: 18, userSelect: "text", color: failed() ? page().sub : page().text }}>{failed() || (all()?.text ?? say("正在读取", "Reading…"))}</Text>
      </View>
      <If when={all()?.more}><Text style={small()}>{say("内容过长，其余部分未显示", "The text is too long, so the rest isn’t shown")}</Text></If>
      <View style={{ flexDirection: "row" }}><Act symbol="arrow.up.forward.app" title={say("用默认应用打开", "Open in default app")} onPress={() => perform(() => openPage(props.copy))} /></View>
    </Part>
  );
}

const PLACES = { env: () => say("环境变量", "environment variables"), headers: () => say("请求头", "headers"), args: () => say("参数", "arguments"), url: () => say("网址", "the address") };
function Setup(props: { one: Server; home: string }) {
  const one = () => props.one;
  const state = (agent: Agent) => (one().untyped && one().state !== "off" ? meaning("wrong", "server", agent) : meaning(one().state, "server", agent));
  const scope = () => (one().scope === "project" ? say(`仅在项目“${nameOfRoot(one().root)}”中`, `Only in the project “${nameOfRoot(one().root)}”`) : one().scope === "local" ? say(`由你为项目“${nameOfRoot(one().root)}”单独添加，不会分享给其他人`, `Added just for you in the project “${nameOfRoot(one().root)}” and not shared with others`) : one().scope === "plugin" ? say("来自插件", "From a plugin") : one().scope === "extra" ? say(`在其他配置文件夹“${nameOfRoot(one().root)}”中`, `In the other config folder “${nameOfRoot(one().root)}”`) : say("所有项目都可使用", "Available in every project"));
  const lines = () => [
    one().host !== null ? (one().host ? say(`连接到 ${one().host}`, `Connects to ${one().host}`) : say("连接到一个网址，格式无法识别，因此不显示", "Connects to an address that isn’t shown because its format wasn’t recognized")) : one().program ? say(`运行本机命令 ${one().program}`, `Runs ${one().program} on this computer`) : say("运行本机命令", "Runs a command on this computer"),
    ...(one().args ? [say(`还有 ${one().args} 个参数，可能包含密钥，因此不显示`, `${one().args} ${one().args === 1 ? "argument" : "arguments"}, hidden because they may contain keys`)] : []),
    one().literal.length ? say(`密钥直接写在${one().literal.map((place) => PLACES[place]()).join("、")}中，内容不显示`, `A key is written in ${one().literal.map((place) => PLACES[place]()).join(", ")}. It isn’t shown.`) : say("未发现直接写在文件里的密钥", "No key found written in the file"),
    scope(),
    ...(one().agent === "codex" && one().scope === "project" ? [say("Codex 信任这个项目以后才生效", "Takes effect once Codex trusts this project")] : []),
    ...one().offIn.map((root) => say(`在项目“${nameOfRoot(root)}”中已关闭`, `Turned off in the project “${nameOfRoot(root)}”`)),
  ];
  return (
    <View style={{ paddingVertical: 4, flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ ...text(), fontWeight: 600 }}>{`${agentName(one().agent)}${say("：", ": ")}${state(one().agent)}`}</Text>
        <Each of={lines()}>{(line) => <Text style={small()}>{line()}</Text>}</Each>
        <Text class={code} style={{ fontSize: 12, lineHeight: 17, userSelect: "text", color: fade(page().text, 0.8) }}>{short(one().file, props.home)}</Text>
      </View>
      <Act bare={mac} symbol="folder" title={say("在访达中显示", "Show in Finder")} onPress={() => perform(() => reveal(one().file))} />
    </View>
  );
}
