// 大窗口：技能乘助手的一张表。每家一条竖道，横着看一个技能装在哪几家，竖着看一家有哪些。
import { accent, Act, Desk, DeskBar, fade, Nothing, openWindow, page, perform, say, SearchBox, Segments } from "atlas-sdk";
import { computed, effect, type InputRef, keymap, List, type ListRef, signal, Text, untracked, View } from "nsh";
import { currentWindow, Menu } from "nsh/desktop";
import { Detail, menuOf } from "./Detail";
import { type Cell, type Column, columnsOf, type Row, short, told, wanting } from "./model";
import { columnName, columnShort, Dot, levelColor, meaning } from "./parts";
import { allowFolder, busy, know, load, refresh, rows, scan, trouble } from "./store";

const here = { when: "always", scope: "window" } as const;
const calm = { when: "notEditing", scope: "window" } as const;
const ROW = 50;
type Page = "look" | "all" | "mcp";

export function Table(props: { at?: string }) {
  /** 用户没挑过：有要看的先给他看，没有就全部。 */
  const chosen = signal<Page | null>(props.at === "mcp" ? "mcp" : props.at ? "all" : null);
  const text = signal("");
  const twice = signal(false);
  const picked = signal<string | null>(props.at && props.at !== "mcp" ? props.at : null);
  const wide = signal(1040);
  let box: InputRef | undefined;
  let list: ListRef | undefined;
  void load();
  currentWindow().on("focusChange", ({ focused }) => { if (focused) refresh(); });

  const look = computed(() => wanting(rows()));
  // 读好的那一刻定下来，之后点“知道了”不会忽然换页
  effect(() => { if (scan() && untracked(chosen) === null) chosen.set(untracked(look).length ? "look" : "all"); });
  const at = () => chosen() ?? "all";
  const skills = computed(() => rows().filter((row) => row.kind === "skill" && row.copies.length));
  const servers = computed(() => rows().filter((row) => row.kind === "server" && row.servers.length));
  const doubled = computed(() => skills().filter((row) => row.same > 1));
  const shown = computed(() => {
    const base = at() === "look" ? look() : at() === "mcp" ? servers() : twice() ? doubled() : skills();
    const word = text().trim().toLowerCase();
    return word ? base.filter((row) => `${row.name}\n${row.about}`.toLowerCase().includes(word)) : base;
  });
  const columns = computed((): Column[] => {
    const all = scan();
    if (!all) return [];
    const of = (kind: Row["kind"]) => columnsOf(all, rows(), kind);
    return at() === "mcp" ? of("server") : at() === "all" ? of("skill") : [...new Set([...of("skill"), ...of("server")])];
  });
  const row = () => rows().find((one) => one.id === picked());
  /** 窄的时候，详情盖住表。 */
  const over = () => wide() < 860;
  const side = () => Math.min(400, Math.round(wide() * 0.38));
  const cell = () => (wide() - (row() && !over() ? side() : 0) < 620 ? 66 : 96);
  const go = (page: Page) => { chosen.set(page); twice.set(false); picked.set(null); };
  const step = (by: number) => {
    const all = shown();
    if (!all.length) return;
    const from = all.findIndex((one) => one.id === picked());
    const to = from < 0 ? (by > 0 ? 0 : all.length - 1) : Math.min(all.length - 1, Math.max(0, from + by));
    picked.set(all[to]!.id);
    list?.scrollToIndex({ index: to, viewPosition: 0.5, animated: false });
  };
  keymap.bind("mod+f", () => box?.focus(), here);
  keymap.bind("mod+r", () => void load(), here);
  keymap.bind("mod+1", () => go("look"), here);
  keymap.bind("mod+2", () => go("all"), here);
  keymap.bind("mod+3", () => go("mcp"), here);
  keymap.bind("escape", () => (picked() ? picked.set(null) : text() ? text.set("") : twice.set(false)), here);
  keymap.bind("up", () => step(-1), { ...calm, repeat: true });
  keymap.bind("down", () => step(1), { ...calm, repeat: true });

  const nobody = () => scan() !== null && !scan()!.agents.length && !rows().length;
  const wrongs = () => [
    ...(scan() && trouble() ? [say(`读取失败，以下是上次的结果。${trouble()}`, `Couldn’t read the skills, so these are the last results. ${trouble()}`)] : []),
    ...(scan()?.problems ?? []).map((one) => { const path = short(one.path, scan()!.home); return one.line ? say(`无法识别 ${path} 第 ${one.line} 行，其中的内容未计入`, `Couldn’t read ${path} at line ${one.line}, so its contents aren’t included`) : say(`无法打开 ${path}，其中的内容未计入`, `Couldn’t open ${path}, so its contents aren’t included`); }),
    ...(scan()?.blocked ?? []).map((path) => say(`${short(path, scan()!.home)} 指向其他位置，尚未允许 Atlas 读取，其中的内容未计入`, `${short(path, scan()!.home)} points to a location Atlas isn’t allowed to read yet, so its contents aren’t included`)),
    ...(scan()?.lost ?? []).map((path) => say(`找不到 ${short(path, scan()!.home)}，可能已移动，或磁盘未连接`, `Couldn’t find ${short(path, scan()!.home)}. It may have moved, or its disk isn’t connected.`)),
  ];
  return (
    <Desk>
      <DeskBar clear title={say("编程助手的技能", "Agent skills")}>
        <If when={!nobody() && scan()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <SearchBox handle={(node) => (box = node)} label={say("查找", "Find")} width={wide() < 860 ? 116 : 170} value={text()} onChange={text.set} />
            <Segments label={say("显示", "Show")} value={at()} options={[{ value: "look" as Page, title: say(`待查看 ${look().length}`, `To review ${look().length}`) }, { value: "all" as Page, title: say(`技能 ${skills().length}`, `Skills ${skills().length}`) }, { value: "mcp" as Page, title: `MCP ${servers().length}` }]} onChange={go} />
          </View>
        </If>
      </DeskBar>
      <View onLayout={({ bounds }) => wide.set(bounds.size.width)} style={{ flex: 1 }}>
        <If when={scan()} else={<If when={trouble()} else={<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 13, color: page().sub }}>{say("正在读取", "Reading…")}</Text></View>}><Nothing symbol="exclamationmark.triangle" title={say("读取失败", "Couldn’t read the skills")} note={trouble()}><Act title={say("重试", "Try again")} onPress={load} /></Nothing></If>}>
          <If when={!nobody()} else={
            <Nothing symbol="circle.grid.3x3" title={say("没有找到编程助手", "No coding agents found")} note={say("安装 Claude Code、Codex 或 Grok Build 后，它们的技能和 MCP 会显示在这里。如果配置文件夹在其他位置，请手动选择。", "Once you install Claude Code, Codex or Grok Build, their skills and MCP servers appear here. If the config folder is somewhere else, choose it yourself.")}>
              <Act strong title={say("选择配置文件夹…", "Choose config folder…")} onPress={() => openWindow("settings")} />
              <Act title={say("重新读取", "Read again")} onPress={load} />
            </Nothing>
          }>
            <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
              <If when={!(row() && over())}>
                <View style={{ flex: 1 }}>
                  <If when={wrongs().length}>
                    <View role="alert" style={{ paddingVertical: 10, paddingHorizontal: 22, gap: 3, backgroundColor: fade(accent(), 0.1) }}>
                      <Each of={wrongs().slice(0, 4)}>{(line) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{line()}</Text>}</Each>
                      <If when={scan()?.blocked.length}><View style={{ flexDirection: "row", paddingTop: 5 }}><Act title={say("选择指向的文件夹…", "Choose the folder it points to…")} onPress={() => perform(allowFolder)} /></View></If>
                    </View>
                  </If>
                  <View style={{ flex: 1 }}>
                    <If when={shown().length}><Lanes columns={columns()} cell={cell()} /></If>
                    <If when={shown().length || twice()}><Head columns={shown().length ? columns() : []} cell={cell()} rows={at() === "look" ? [] : shown()}>
                      <If when={at() === "look" && look().length > 0}><Act title={say("全部标为已查看", "Mark all as reviewed")} onPress={() => perform(() => know(look()))} /></If>
                      <If when={at() === "all" && doubled().length > 0}><Act on={twice()} title={say(`有多个副本 ${doubled().length}`, `Several copies ${doubled().length}`)} onPress={() => twice.set(!twice())} /></If>
                    </Head></If>
                    <If when={shown().length} else={<Empty page={at()} text={text()} all={() => go("all")} />}>
                      <List ref={(node) => (list = node)} each={shown()} keyExtractor={(one) => one.id} estimatedItemSize={ROW} style={{ flex: 1 }}>
                        {(one) => <Line row={one()} columns={columns()} cell={cell()} on={picked() === one().id} onPress={() => picked.set(picked() === one().id ? null : one().id)} />}
                      </List>
                    </If>
                  </View>
                  <If when={shown().length}><Legend rows={shown()} columns={columns()} /></If>
                </View>
              </If>
              <Each of={row() ? [row()!] : []} key={(one) => one.id}>{(one) => <Detail row={one()} width={over() ? undefined : side()} close={() => picked.set(null)} />}</Each>
            </View>
          </If>
        </If>
      </View>
    </Desk>
  );
}

/** 竖道画在表的底下，从表头一直到底，行少的时候也不断。 */
function Lanes(props: { columns: Column[]; cell: number }) {
  return (
    <View style={{ position: "absolute", top: 0, bottom: 0, right: 14, flexDirection: "row", pointerEvents: "none" }}>
      <Each of={props.columns} key={(column) => column}>{(_, n) => <View style={{ width: props.cell, backgroundColor: n() % 2 ? "transparent" : fade(page().text, 0.035) }} />}</Each>
    </View>
  );
}
function Head(props: { columns: Column[]; cell: number; rows: Row[]; children?: unknown }) {
  const count = (column: Column) => props.rows.filter((row) => ["own", "shared", "on", "unknown"].includes(row.cells[column])).length;
  return (
    <View style={{ height: 46, paddingLeft: 22, paddingRight: 14, flexDirection: "row", borderBottomWidth: 1, borderColor: page().shore }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>{props.children as never}</View>
      <Each of={props.columns} key={(column) => column}>
        {(column) => (
          <View accessibilityLabel={columnName(column())} style={{ width: props.cell, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: 12, fontWeight: 600, numberOfLines: 1, color: page().text }}>{props.cell < 90 ? columnShort(column()) : columnName(column())}</Text>
            <If when={props.rows.length}><Text style={{ fontSize: 11, fontVariant: ["tabular-nums"], color: page().sub }}>{String(count(column()))}</Text></If>
          </View>
        )}
      </Each>
    </View>
  );
}
function Line(props: { row: Row; columns: Column[]; cell: number; on: boolean; onPress: () => void }) {
  const row = () => props.row;
  const first = () => row().marks[0];
  const more = () => row().marks.length - 1;
  const under = () => (first() ? `${told(first()!).title}${more() > 0 ? say(`，还有 ${more()} 项`, `, and ${more()} more`) : ""}` : row().same > 1 ? say(`${row().same} 个内容相同的副本`, `${row().same} identical copies`) : row().about);
  const spoken = () => [row().name, under(), ...props.columns.filter((column) => row().cells[column] !== "none").map((column) => `${columnName(column)}${say("：", ": ")}${meaning(row().cells[column], row().kind, column)}`)].join(say("，", ", "));
  return (
    <View
      role="button" accessibilityLabel={spoken()} accessibilityState={{ pressed: props.on }} onPress={props.onPress}
      onContextMenu={({ pagePosition }) => void Menu.popup(menuOf(row(), row().copies[0]), pagePosition)}
      hoverStyle={props.on ? undefined : { backgroundColor: fade(page().text, 0.05) }}
      style={{ height: ROW, paddingLeft: 22, paddingRight: 14, flexDirection: "row", backgroundColor: props.on ? fade(accent(), 0.16) : "transparent" }}
    >
      <View style={{ flex: 1, paddingRight: 14, justifyContent: "center", gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, numberOfLines: 1, color: page().text }}>{row().name}</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, numberOfLines: 1, color: first() ? levelColor(first()!.level) : page().sub }}>{under()}</Text>
      </View>
      <Each of={props.columns} key={(column) => column}>
        {(column) => <View style={{ width: props.cell, alignItems: "center", justifyContent: "center" }}><Dot cell={row().cells[column()]} /></View>}
      </Each>
    </View>
  );
}
/** 只解释现在表里有的几种。 */
function Legend(props: { rows: Row[]; columns: Column[] }) {
  const words: [Cell, () => string][] = [
    ["own", () => say("在自己的文件夹里", "In its own folder")], ["shared", () => say("从共用或其他助手的文件夹读取", "Read from a shared or another agent’s folder")],
    ["unknown", () => say("是否启用请在 Grok Build 中查看", "Check in Grok Build whether it’s on")], ["maybe", () => say("文档未说明，可能也会读取", "Not documented, but may read it")],
  ];
  const there = () => words.filter(([cell]) => props.rows.some((row) => props.columns.some((column) => row.cells[column] === cell)));
  return (
    <View style={{ minHeight: 36, paddingHorizontal: 22, paddingVertical: 8, columnGap: 18, rowGap: 4, flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
      <Each of={there()} key={(one) => one[0]}>{(one) => <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}><Dot cell={one()[0]} /><Text style={{ fontSize: 12, color: page().sub }}>{one()[1]()}</Text></View>}</Each>
      <If when={busy()}><Text style={{ fontSize: 12, color: page().sub }}>{say("正在读取", "Reading…")}</Text></If>
    </View>
  );
}
function Empty(props: { page: Page; text: string; all: () => void }) {
  return (
    <If when={!props.text.trim()} else={<Nothing symbol="magnifyingglass" title={say("没有找到", "Nothing found")} note={say("请换个词再试。会同时搜索名称和说明。", "Try another word. Names and descriptions are both searched.")} />}>
      <If when={props.page === "look"} else={props.page === "mcp"
        ? <Nothing symbol="powerplug" title={say("还没有 MCP", "No MCP servers yet")} note={say("在编程助手里添加后，会显示在这里", "The ones you add in your coding agents appear here")} />
        : <Nothing symbol="circle.grid.3x3" title={say("还没有技能", "No skills yet")} note={say("将技能放进技能文件夹后，会显示在这里。要查看项目里的技能，请先在设置中添加项目。", "Skills appear here once they’re in a skills folder. For a project’s skills, add the project in settings.")}><Act title={say("添加项目…", "Add project…")} onPress={() => openWindow("settings")} /></Nothing>}>
        <Nothing symbol="eye" title={say("没有需要查看的内容", "Nothing to review")} note={say("已损坏、已更改或无需询问即可运行命令的项目会显示在这里", "Anything broken, changed or able to run commands without asking appears here")}><Act title={say("查看全部技能", "See all skills")} onPress={props.all} /></Nothing>
      </If>
    </If>
  );
}
