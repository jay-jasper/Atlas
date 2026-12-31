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
    ...(scan() && trouble() ? [say(`刚才没读成，下面是上次的。${trouble()}`, `Couldn’t read just now, so this is from last time. ${trouble()}`)] : []),
    ...(scan()?.problems ?? []).map((one) => { const path = short(one.path, scan()!.home); return one.line ? say(`${path} 第 ${one.line} 行读不懂，里面写的都没算进来`, `Can’t read ${path} at line ${one.line}, so nothing in it is counted`) : say(`${path} 打不开，里面写的都没算进来`, `Can’t open ${path}, so nothing in it is counted`); }),
    ...(scan()?.blocked ?? []).map((path) => say(`${short(path, scan()!.home)} 连到了别处，还没让 Atlas 看，里面的都没算进来`, `${short(path, scan()!.home)} points somewhere Atlas can’t look yet, so nothing in it is counted`)),
    ...(scan()?.lost ?? []).map((path) => say(`找不到 ${short(path, scan()!.home)}，可能挪走了，或者磁盘没接上`, `Can’t find ${short(path, scan()!.home)}. It may have moved, or its disk isn’t connected`)),
  ];
  return (
    <Desk>
      <DeskBar clear title={say("编程助手的技能", "Agent skills")}>
        <If when={!nobody() && scan()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <SearchBox handle={(node) => (box = node)} label={say("找一个", "Find one")} width={wide() < 860 ? 116 : 170} value={text()} onChange={text.set} />
            <Segments label={say("看哪些", "Show")} value={at()} options={[{ value: "look" as Page, title: say(`看一眼 ${look().length}`, `To look at ${look().length}`) }, { value: "all" as Page, title: say(`技能 ${skills().length}`, `Skills ${skills().length}`) }, { value: "mcp" as Page, title: `MCP ${servers().length}` }]} onChange={go} />
          </View>
        </If>
      </DeskBar>
      <View onLayout={({ bounds }) => wide.set(bounds.size.width)} style={{ flex: 1 }}>
        <If when={scan()} else={<If when={trouble()} else={<View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 13, color: page().sub }}>{say("正在读", "Reading")}</Text></View>}><Nothing symbol="exclamationmark.triangle" title={say("没读成", "Couldn’t read them")} note={trouble()}><Act title={say("再试一次", "Try again")} onPress={load} /></Nothing></If>}>
          <If when={!nobody()} else={
            <Nothing symbol="circle.grid.3x3" title={say("没找到编程助手", "No coding agents found")} note={say("装了 Claude Code、Codex 或 Grok Build 以后，它们的技能和 MCP 会列在这里。配置文件夹放在别处的话，自己选一下。", "Once you install Claude Code, Codex or Grok Build, their skills and MCP servers appear here. If you keep the config folder somewhere else, pick it yourself.")}>
              <Act strong title={say("选配置文件夹", "Choose a config folder")} onPress={() => openWindow("settings")} />
              <Act title={say("再看一次", "Look again")} onPress={load} />
            </Nothing>
          }>
            <View style={{ flex: 1, flexDirection: "row", borderTopWidth: 1, borderColor: page().shore }}>
              <If when={!(row() && over())}>
                <View style={{ flex: 1 }}>
                  <If when={wrongs().length}>
                    <View role="alert" style={{ paddingVertical: 10, paddingHorizontal: 22, gap: 3, backgroundColor: fade(accent(), 0.1) }}>
                      <Each of={wrongs().slice(0, 4)}>{(line) => <Text style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{line()}</Text>}</Each>
                      <If when={scan()?.blocked.length}><View style={{ flexDirection: "row", paddingTop: 5 }}><Act title={say("选它连到的文件夹", "Choose the folder it points to")} onPress={() => perform(allowFolder)} /></View></If>
                    </View>
                  </If>
                  <View style={{ flex: 1 }}>
                    <If when={shown().length}><Lanes columns={columns()} cell={cell()} /></If>
                    <If when={shown().length || twice()}><Head columns={shown().length ? columns() : []} cell={cell()} rows={at() === "look" ? [] : shown()}>
                      <If when={at() === "look" && look().length > 0}><Act title={say("都知道了", "Got them all")} onPress={() => perform(() => know(look()))} /></If>
                      <If when={at() === "all" && doubled().length > 0}><Act on={twice()} title={say(`放了几份的 ${doubled().length}`, `Several copies ${doubled().length}`)} onPress={() => twice.set(!twice())} /></If>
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
  const under = () => (first() ? `${told(first()!).title}${more() > 0 ? say(`，还有 ${more()} 样`, `, and ${more()} more`) : ""}` : row().same > 1 ? say(`同样的内容放了 ${row().same} 份`, `${row().same} identical copies`) : row().about);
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
    ["own", () => say("在自己的文件夹", "In its own folder")], ["shared", () => say("从共用的或别家的读到", "Read from a shared or another’s folder")],
    ["unknown", () => say("开没开，到 Grok Build 里看", "Check in Grok Build if it’s on")], ["maybe", () => say("文档没写，可能也读", "Not in the docs, may read it")],
  ];
  const there = () => words.filter(([cell]) => props.rows.some((row) => props.columns.some((column) => row.cells[column] === cell)));
  return (
    <View style={{ minHeight: 36, paddingHorizontal: 22, paddingVertical: 8, columnGap: 18, rowGap: 4, flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
      <Each of={there()} key={(one) => one[0]}>{(one) => <View style={{ gap: 7, flexDirection: "row", alignItems: "center" }}><Dot cell={one()[0]} /><Text style={{ fontSize: 12, color: page().sub }}>{one()[1]()}</Text></View>}</Each>
      <If when={busy()}><Text style={{ fontSize: 12, color: page().sub }}>{say("正在读", "Reading")}</Text></If>
    </View>
  );
}
function Empty(props: { page: Page; text: string; all: () => void }) {
  return (
    <If when={!props.text.trim()} else={<Nothing symbol="magnifyingglass" title={say("没有找到", "Nothing found")} note={say("换个词试试，名字和说明里都会找", "Try another word. Names and descriptions are both searched")} />}>
      <If when={props.page === "look"} else={props.page === "mcp"
        ? <Nothing symbol="powerplug" title={say("还没有 MCP", "No MCP servers yet")} note={say("在编程助手里加了以后，会列在这里", "The ones you add in your coding agents appear here")} />
        : <Nothing symbol="circle.grid.3x3" title={say("还没有技能", "No skills yet")} note={say("放进技能文件夹以后，会列在这里。项目里的要先在设置里加上项目", "Skills appear here once they’re in a skills folder. For a project’s skills, add the project in settings")}><Act title={say("加项目", "Add a project")} onPress={() => openWindow("settings")} /></Nothing>}>
        <Nothing symbol="eye" title={say("没有要看一眼的", "Nothing to look at")} note={say("有坏了的、改过的、能不问就运行命令的，会出现在这里", "Anything broken, changed or able to run commands without asking shows up here")}><Act title={say("看全部技能", "See all skills")} onPress={props.all} /></Nothing>
      </If>
    </If>
  );
}
